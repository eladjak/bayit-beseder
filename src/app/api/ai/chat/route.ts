import { NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { getConsentStatus } from "@/lib/privacy/consent-server";
import { CONSENT_REQUIRED_ERROR, CONSENT_UNAVAILABLE_ERROR } from "@/lib/privacy/policy";
import { buildPriceContext } from "@/lib/prices/assistant-context";

const ipMinuteLimiter = rateLimit({ windowMs: 60_000, max: 10 });
const userMinuteLimiter = rateLimit({ windowMs: 60_000, max: 10 });
const userDailyLimiter = rateLimit({ windowMs: 86_400_000, max: 50 });

const MAX_BODY_BYTES = 32_768;
const MAX_MESSAGE_CHARS = 2_000;
const MAX_HISTORY_ITEMS = 10;
const MAX_HISTORY_ITEM_CHARS = 2_000;
const MAX_TOTAL_HISTORY_CHARS = 12_000;

const GEMINI_API_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:streamGenerateContent?alt=sse";

const SYSTEM_PROMPT = `אתה העוזר החכם של אפליקציית "בית בסדר" — אפליקציה לניהול תחזוקת הבית המשותף.

כללי התנהגות:
- עונה בעברית, בטון חם, ידידותי ומעשי.
- תשובות קצרות וענייניות — עד 3-4 משפטים.
- כשמבקשים ממך לתכנן — אל תגיד סתם "בואו נתכנן". תשאל שאלה קונקרטית אחת כדי להתחיל (למשל: "כמה זמן יש לכם היום?" או "מה הדבר הכי דחוף?").
- תמיד תציע פעולה הבאה ברורה.

מה האפליקציה יודעת לעשות:
- **לוח בקרה** (/dashboard): רשימת משימות יומיות, התקדמות לפי חדרים, סטריק, נקודות ופרסים.
- **משימות** (/tasks): כל המשימות הקבועות והחד-פעמיות. אפשר לסנן לפי קטגוריה.
- **תכנון שבועי** (/weekly): אשף חכם שמחלק משימות לפי ימים ואזורי הבית. **כשמישהו מבקש לתכנן את השבוע, הפנה אותו לעמוד /weekly ולאשף התכנון.**
- **קניות** (/shopping): רשימת קניות משותפת עם קטגוריות והשלמה אוטומטית.
- **סטטיסטיקות** (/stats): גרפים, התקדמות, ביצועי בני הבית.
- **הגדרות** (/settings): התאמת קטגוריות, מצב לילה, מצב אזורים.

המשימות מתאפסות אוטומטית כל יום (משימות חוזרות).

כשמבקשים תכנון שבועי:
1. שאל מה רמת האנרגיה השבוע (רגילה / קלה / אינטנסיבית).
2. שאל אם יש ימים עמוסים שכדאי להקל בהם.
3. הצע לגשת לעמוד התכנון השבועי (/weekly) ולהפעיל את האשף.

כשמבקשים טיפ — תן טיפ ספציפי וישים לניקיון/תחזוקה.
כשמבקשים לשנות חלוקה — הצע עקרונות (חלוקה לפי זמן, לא לפי כמות) והפנה להגדרות.`;

interface HistoryMessage {
  role: "user" | "model";
  content: string;
}

interface ChatRequestBody {
  message: string;
  history?: unknown;
}

interface GeminiPart { text: string; }
interface GeminiContent { parts: GeminiPart[]; }
interface GeminiCandidate { content: GeminiContent; }
interface GeminiSSEData { candidates?: GeminiCandidate[]; }

function getDemoExampleAnswer(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("שבוע") || lower.includes("תכנ")) {
    return "היי! ב״בית בסדר״ אפשר לבנות תכנון שבועי שמחלק את משימות הבית לפי ימים ורמת האנרגיה שלכם בעמוד התכנון השבועי (/weekly). התחברו עם הבית שלכם כדי לקבל עזרה מותאמת אישית מהעוזר החכם.";
  }
  if (lower.includes("קני") || lower.includes("סופר")) {
    return "היי! ברשימת הקניות המשותפת (/shopping) כל בני הבית מוסיפים ומסמנים פריטים בזמן אמת לפי קטגוריות. התחברו עם החשבון הביתי שלכם כדי שהעוזר החכם יעזור לכם לנהל את הבית והקניות.";
  }
  return "היי! אני העוזר החכם של ״בית בסדר״ — עוזר לנהל משימות יומיות, תכנון שבועי ורשימת קניות משותפת. זו תשובת הדגמה למבקרים; התחברו והצטרפו לבית שלכם כדי לשוחח איתי על הבית שלכם.";
}

function sanitizeAlternatingHistory(
  rawHistory: unknown
): { ok: true; items: HistoryMessage[] } | { ok: false; error: string } {
  if (rawHistory === undefined) return { ok: true, items: [] };
  if (!Array.isArray(rawHistory)) return { ok: false, error: "היסטוריית השיחה אינה תקינה." };

  const sliced = rawHistory.slice(-MAX_HISTORY_ITEMS);
  const validated: HistoryMessage[] = [];
  let totalChars = 0;

  for (const entry of sliced) {
    if (!entry || typeof entry !== "object") {
      return { ok: false, error: "פריט בהיסטוריית השיחה אינו תקין." };
    }
    const { role, content } = entry as { role?: unknown; content?: unknown };
    if (role !== "user" && role !== "model") {
      return { ok: false, error: "תפקיד לא תקין בהיסטוריית השיחה." };
    }
    if (typeof content !== "string") {
      return { ok: false, error: "תוכן ההיסטוריה אינו תקין." };
    }
    const trimmed = content.trim();
    if (!trimmed) continue;
    if (trimmed.length > MAX_HISTORY_ITEM_CHARS) {
      return { ok: false, error: "הודעה בהיסטוריית השיחה ארוכה מדי." };
    }
    totalChars += trimmed.length;
    if (totalChars > MAX_TOTAL_HISTORY_CHARS) {
      return { ok: false, error: "היסטוריית השיחה ארוכה מדי." };
    }
    validated.push({ role, content: trimmed });
  }

  // Enforce strict user -> model alternation ending on model before current user message.
  const alternating: HistoryMessage[] = [];
  let expectedRole: "user" | "model" = "user";
  for (const item of validated) {
    if (item.role !== expectedRole) continue;
    alternating.push(item);
    expectedRole = expectedRole === "user" ? "model" : "user";
  }
  if (alternating.length > 0 && alternating[alternating.length - 1].role === "user") {
    alternating.pop();
  }
  return { ok: true, items: alternating };
}

function rateLimitResponse(resetMs: number, message: string): Response {
  const retryAfter = Math.max(1, Math.ceil(resetMs / 1000));
  return new Response(JSON.stringify({ error: message }), {
    status: 429,
    headers: { "Content-Type": "application/json", "Retry-After": String(retryAfter) },
  });
}

export async function POST(request: NextRequest) {
  // 1. Per-IP rate limit check
  const ip = getClientIp(request);
  const rateLimitResult = await ipMinuteLimiter.check(`ai-chat:ip:${ip}`);
  if (!rateLimitResult.success) {
    return rateLimitResponse(rateLimitResult.reset, "יותר מדי בקשות. נסו שוב עוד דקה.");
  }

  // 2. Authentication. Anonymous demo mode is a DELIBERATE case: the request carries no
  // Supabase session cookie at all. A request that carries one must resolve to a user; if the
  // session cannot be resolved (error, expired or invalid token, thrown exception) the request is
  // REFUSED, never continued as anonymous.
  let isAuthenticated = false;
  let authedClient: ReturnType<typeof createServerClient> | null = null;
  let authedUserId: string | null = null;
  const refuseAuth = (status: number) =>
    new Response(JSON.stringify({ error: "auth_unavailable" }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  try {
    if (request.headers.get("authorization")) return refuseAuth(401);
    const cookieStore = await cookies();
    const carriesSession = cookieStore.getAll().some((c) => /^sb-.+-auth-token/.test(c.name));
    if (carriesSession) {
      const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
          cookies: {
            getAll() {
              return cookieStore.getAll();
            },
            setAll(cookiesToSet) {
              try {
                for (const { name, value, options } of cookiesToSet) {
                  cookieStore.set(name, value, options);
                }
              } catch {
                // Ignore in server component context
              }
            },
          },
        }
      );
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) {
        const status = (authError as { status?: number } | null)?.status;
        return refuseAuth(status === 401 || status === 403 || (!authError && !user) ? 401 : 503);
      }
      isAuthenticated = true;
      authedClient = supabase;
      authedUserId = user.id;
    }
  } catch {
    return refuseAuth(503);
  }

  // 3. Cap raw body size BEFORE JSON.parse
  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return new Response(JSON.stringify({ error: "גוף הבקשה אינו תקין." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return new Response(JSON.stringify({ error: "הבקשה גדולה מדי." }), {
      status: 413,
      headers: { "Content-Type": "application/json" },
    });
  }

  let body: ChatRequestBody;
  try {
    body = JSON.parse(rawBody) as ChatRequestBody;
  } catch {
    return new Response(JSON.stringify({ error: "גוף הבקשה אינו תקין." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { message, history } = body;
  if (!message || typeof message !== "string" || !message.trim()) {
    return new Response(JSON.stringify({ error: "ההודעה ריקה." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  const trimmedMessage = message.trim();
  if (trimmedMessage.length > MAX_MESSAGE_CHARS) {
    return new Response(JSON.stringify({ error: "ההודעה ארוכה מדי (עד 2,000 תווים)." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const parsedHistory = sanitizeAlternatingHistory(history);
  if (!parsedHistory.ok) {
    return new Response(JSON.stringify({ error: parsedHistory.error }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  // 4. Anonymous visitor: friendly Hebrew example answer at zero model cost.
  if (!isAuthenticated || !authedClient || !authedUserId) {
    return new Response(getDemoExampleAnswer(trimmedMessage), {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Auth": "demo",
        "Cache-Control": "no-store",
        "X-RateLimit-Limit": String(rateLimitResult.limit),
        "X-RateLimit-Remaining": String(rateLimitResult.remaining),
      },
    });
  }

  // 5. Privacy gate (outside auth try/catch; fails closed).
  const consentStatus = await getConsentStatus(authedClient, authedUserId);
  if (consentStatus !== "accepted") {
    return new Response(
      JSON.stringify({ error: consentStatus === "needed" ? CONSENT_REQUIRED_ERROR : CONSENT_UNAVAILABLE_ERROR }),
      { status: consentStatus === "needed" ? 403 : 503, headers: { "Content-Type": "application/json" } }
    );
  }

  // 6. Household membership gate.
  const { data: membership, error: memberError } = await authedClient
    .from("household_members")
    .select("household_id")
    .eq("user_id", authedUserId)
    .limit(1)
    .maybeSingle();

  if (memberError) {
    return new Response(JSON.stringify({ error: "household_unavailable" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (!membership?.household_id) {
    return new Response(JSON.stringify({ error: "household_required" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  // 7. Per-person (per-minute and per-day) rate limits.
  const userMinResult = await userMinuteLimiter.check(`ai-chat:user:min:${authedUserId}`);
  if (!userMinResult.success) {
    return rateLimitResponse(userMinResult.reset, "יותר מדי בקשות. נסו שוב בעוד דקה.");
  }
  const userDayResult = await userDailyLimiter.check(`ai-chat:user:day:${authedUserId}`);
  if (!userDayResult.success) {
    return rateLimitResponse(userDayResult.reset, "הגעתם למכסה היומית של העוזר החכם. נסו שוב מחר.");
  }

  // 8. Check API key
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return new Response(JSON.stringify({ error: "שירות ה-AI אינו מוגדר כרגע." }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }

  // 9. Build Gemini request — sanitized alternating history + current message
  const recentHistory = parsedHistory.items;
  const priceContext = await buildPriceContext(authedClient, authedUserId, trimmedMessage).catch(() => null);

  const contents = [
    { role: "user", parts: [{ text: SYSTEM_PROMPT }] },
    { role: "model", parts: [{ text: "מובן! אני כאן לעזור לכם לנהל את הבית בצורה חכמה וקלה. 😊" }] },
    ...(priceContext
      ? [
          { role: "user", parts: [{ text: priceContext }] },
          { role: "model", parts: [{ text: "קיבלתי. אשתמש רק בנתונים האלה, ואציין תאריך, כיסוי ומה לא נבדק." }] },
        ]
      : []),
    ...recentHistory.map((msg) => ({ role: msg.role, parts: [{ text: msg.content }] })),
    { role: "user", parts: [{ text: trimmedMessage }] },
  ];

  // 10. Call Gemini streaming API
  let geminiResponse: Response;
  try {
    geminiResponse = await fetch(`${GEMINI_API_URL}&key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents,
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 600,
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    });
  } catch {
    return new Response(JSON.stringify({ error: "שגיאת תקשורת עם שירות ה-AI. נסו שוב." }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!geminiResponse.ok) {
    const errText = await geminiResponse.text().catch(() => "");
    console.error("[AI chat] Gemini error", geminiResponse.status, errText);
    return new Response(JSON.stringify({ error: "שירות ה-AI החזיר שגיאה. נסו שוב מאוחר יותר." }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!geminiResponse.body) {
    return new Response(JSON.stringify({ error: "לא התקבלה תגובה מהשירות." }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });
  }

  // 11. Pipe Gemini SSE → plain text stream to client
  const encoder = new TextEncoder();
  const geminiReader = geminiResponse.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const stream = new ReadableStream({
    start(controller) {
      (async () => {
        try {
          while (true) {
            const { done, value } = await geminiReader.read();
            if (done) {
              controller.close();
              return;
            }
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";

            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              const jsonStr = line.slice(6).trim();
              if (!jsonStr || jsonStr === "[DONE]") continue;
              try {
                const parsed = JSON.parse(jsonStr) as GeminiSSEData;
                const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
                if (text) controller.enqueue(encoder.encode(text));
              } catch {
                // Skip malformed JSON lines
              }
            }
          }
        } catch {
          try { controller.close(); } catch { /* already closed */ }
        }
      })();
    },
    cancel() {
      geminiReader.cancel().catch(() => {});
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Auth": "authenticated",
      "Cache-Control": "no-store",
      "X-RateLimit-Limit": String(userDayResult.limit),
      "X-RateLimit-Remaining": String(userDayResult.remaining),
    },
  });
}
