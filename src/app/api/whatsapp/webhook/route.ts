import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createHash, timingSafeEqual } from "crypto";
import * as Sentry from "@sentry/nextjs";
import { sendWhatsAppMessage, extractPhoneFromChatId } from "@/lib/whatsapp";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { ilToday } from "@/lib/il-date";
import { filterConsentedUserIds } from "@/lib/privacy/consent-server";

// 30 requests per minute — allows burst traffic from Green API retries
// while blocking abusive callers.
const limiter = rateLimit({ windowMs: 60_000, max: 30 });

let missingTokenSentryReported = false;

function logMissingWebhookToken() {
  const msg =
    "[whatsapp/webhook] WHATSAPP_WEBHOOK_TOKEN is not set — refusing webhook request (503). " +
    "Set WHATSAPP_WEBHOOK_TOKEN in Vercel AND the same value as webhookUrlToken in Green API.";

  console.error(msg);

  if (!missingTokenSentryReported && process.env.NODE_ENV === "production") {
    missingTokenSentryReported = true;
    Sentry.captureMessage(msg, {
      level: "error",
      tags: { area: "webhook-auth", endpoint: "whatsapp" },
    });
  }
}

/**
 * Constant-time string comparison using fixed-length SHA-256 digests so
 * neither token contents nor token length can leak through timing.
 */
function safeEqual(a: string, b: string): boolean {
  const digestA = createHash("sha256").update(a, "utf8").digest();
  const digestB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(digestA, digestB);
}

/**
 * POST /api/whatsapp/webhook
 * Receives incoming WhatsApp messages from Green API webhook.
 * Parses reply-to-complete: user replies with task number to mark it done.
 */
export async function POST(request: NextRequest) {
  // A6: Rate limiting — protect against webhook flooding.
  const rateLimitResult = await limiter.check(`whatsapp-webhook:ip:${getClientIp(request)}`);
  if (!rateLimitResult.success) {
    return NextResponse.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rateLimitResult.reset / 1000)) },
      }
    );
  }

  // A2: Fail-closed webhook authentication.
  // When WHATSAPP_WEBHOOK_TOKEN is unset, refuse everything with 503 and do nothing.
  const webhookToken = process.env.WHATSAPP_WEBHOOK_TOKEN?.trim();
  if (!webhookToken) {
    logMissingWebhookToken();
    return NextResponse.json({ error: "Webhook not configured" }, { status: 503 });
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const presented = match?.[1]?.trim();

  if (!presented || !safeEqual(presented, webhookToken)) {
    console.warn("[webhook] Missing or invalid webhook token — request rejected");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawBody = await request.text();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let body: any;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // A1: Validate that this webhook originates from our Green API instance
  const expectedInstance = process.env.GREEN_API_INSTANCE_ID;
  if (expectedInstance) {
    const receivedInstance = body.instanceData?.idInstance?.toString();
    if (receivedInstance !== expectedInstance) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  // Uniform success response for all business-logic outcomes so the webhook
  // never reveals whether a phone number is registered or its household state.
  const ack = () => NextResponse.json({ ok: true });

  const type = body.typeWebhook;
  if (type !== "incomingMessageReceived") {
    return ack();
  }

  const messageData = body.messageData;
  if (!messageData || messageData.typeMessage !== "textMessage") {
    return ack();
  }

  const text = (messageData.textMessageData?.textMessage ?? "").trim();
  const rawSender = body.senderData?.sender as string | undefined;
  const rawChatId = body.senderData?.chatId as string | undefined;

  if (!text || (!rawSender && !rawChatId)) {
    return ack();
  }

  // Parse task number from reply
  const taskNumber = parseTaskNumber(text);
  if (taskNumber === null) {
    return ack();
  }

  // Get Supabase service client
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !supabaseServiceKey) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  const idMessage: string | undefined =
    typeof body.idMessage === "string" && body.idMessage ? body.idMessage : undefined;

  if (idMessage) {
    const { data: existingEvent, error: dedupeCheckErr } = await supabase
      .from("whatsapp_webhook_events")
      .select("id_message")
      .eq("id_message", idMessage)
      .maybeSingle();

    if (dedupeCheckErr) {
      console.error(
        "[webhook] dedupe check failed (table may be missing — see " +
          "supabase/migrations/016_whatsapp_webhook_dedupe.sql), proceeding without it:",
        dedupeCheckErr.message
      );
    } else if (existingEvent) {
      return ack();
    }
  } else {
    console.warn(
      "[webhook] incoming message has no idMessage — cannot dedupe this delivery"
    );
  }

  // C3: Identify the sender strictly by their WhatsApp phone number,
  // and ALWAYS reply to that verified sender's own phone — never to body.senderData.chatId.
  const senderPhone = rawSender
    ? extractPhoneFromChatId(rawSender)
    : extractPhoneFromChatId(rawChatId ?? "");

  if (!senderPhone) {
    return ack();
  }

  const senderChatId = `${senderPhone}@c.us`;

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, household_id")
    .eq("whatsapp_phone", senderPhone)
    .single();

  if (!profile) {
    return ack();
  }

  // Privacy gate: a sender who has not accepted the current policy gets no
  // household data (fails closed: if we cannot check, nobody is served).
  if (!(await filterConsentedUserIds(supabase, [profile.id])).has(profile.id)) {
    return ack();
  }

  if (!profile.household_id) {
    await sendWhatsAppMessage(
      senderPhone,
      "לא נמצא בית מקושר לחשבון שלכם. עדכנו את הגדרות הבית."
    );
    return ack();
  }

  const today = ilToday();

  // C3: Find today's incomplete tasks scoped to this user's household only.
  const { data: tasks } = await supabase
    .from("tasks")
    .select("id, title, status")
    .eq("due_date", today)
    .eq("household_id", profile.household_id)
    .neq("status", "completed")
    .order("created_at", { ascending: true });

  if (!tasks || tasks.length === 0) {
    await sendWhatsAppMessage(senderPhone, "אין משימות פתוחות להיום 🎉");
    return ack();
  }

  if (taskNumber < 1 || taskNumber > tasks.length) {
    await sendWhatsAppMessage(
      senderPhone,
      `מספר לא תקין. יש ${tasks.length} משימות היום (1-${tasks.length})`
    );
    return ack();
  }

  const task = tasks[taskNumber - 1];

  const { error } = await supabase
    .from("tasks")
    .update({ status: "completed", assigned_to: profile.id })
    .eq("id", task.id)
    .eq("household_id", profile.household_id);

  if (error) {
    await sendWhatsAppMessage(senderPhone, "שגיאה בעדכון המשימה, נסו שוב");
    console.error("[webhook] Task update failed:", error.message);
    return NextResponse.json({ error: "Failed to update task" }, { status: 500 });
  }

  if (idMessage) {
    const { error: dedupeInsertErr } = await supabase
      .from("whatsapp_webhook_events")
      .insert({ id_message: idMessage, chat_id: senderChatId, task_id: task.id });

    if (dedupeInsertErr) {
      console.error(
        "[webhook] failed to record dedupe marker — a retry of this delivery " +
          "could double-complete the task:",
        dedupeInsertErr.message
      );
    }
  }

  const remaining = tasks.length - 1;
  const confirmMsg =
    remaining === 0
      ? `✅ ${task.title} הושלמה!\n\n🎉 כל המשימות להיום הושלמו! יום מצוין!`
      : `✅ ${task.title} הושלמה!\n\nנשארו עוד ${remaining} משימות להיום`;

  await sendWhatsAppMessage(senderPhone, confirmMsg);

  return ack();
}

function parseTaskNumber(text: string): number | null {
  if (/^\d+$/.test(text)) {
    return parseInt(text, 10);
  }
  const hebrewMatch = text.match(/(?:בוצע|סיימתי|עשיתי|השלמתי)\s*(\d+)/);
  if (hebrewMatch) {
    return parseInt(hebrewMatch[1], 10);
  }
  const englishMatch = text.match(/(?:done|complete|finished)\s*(\d+)/i);
  if (englishMatch) {
    return parseInt(englishMatch[1], 10);
  }
  const emojiMatch = text.match(/[✅✔️☑️]\s*(\d+)/);
  if (emojiMatch) {
    return parseInt(emojiMatch[1], 10);
  }
  return null;
}
