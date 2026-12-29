import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { requirePlus } from "@/lib/require-plus";
import { requireConsent } from "@/lib/privacy/consent-server";

const ipMinuteLimiter = rateLimit({ windowMs: 60_000, max: 10 });
const userMinuteLimiter = rateLimit({ windowMs: 60_000, max: 10 });
const userDailyLimiter = rateLimit({ windowMs: 86_400_000, max: 30 });

const MAX_BODY_BYTES = 4_096;
const MAX_TRIGGER_CHARS = 64;

// Gemini API for generating smart coaching tips
const GEMINI_API_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent";

const SYSTEM_PROMPT = `אתה מאמן ביתי חכם ומצחיק באפליקציית "בית בסדר" — אפליקציה לניהול תחזוקת הבית לכל סוג בית: זוגות, משפחות עם ילדים, שותפים לדירה וגם מי שגר לבד. התאם את הטון לסוג הבית ואל תניח שמדובר בזוג.
תפקידך לתת טיפ אחד קצר ומעשי (2-3 משפטים) על ניהול בית, ניקיון, ארגון, מוטיבציה או שיתוף פעולה.

כללים:
- עברית בלבד
- טון חם, הומוריסטי, עם הומור עצמי בריא
- טיפ מעשי שאפשר ליישם עכשיו
- אל תחזור על טיפים
- התאם את הטיפ למצב: אם השלימו הרבה משימות — עודד, אם מעט — תן מוטיבציה
- אורך: 2-3 משפטים בלבד, לא יותר`;

export async function POST(req: NextRequest) {
  // Per-IP rate limiting
  const rateLimitResult = await ipMinuteLimiter.check(`coaching-tip:ip:${getClientIp(req)}`);
  if (!rateLimitResult.success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  // Auth check
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ tip: getRandomFallbackTip() });
  }
  {
    const consentGuard = await requireConsent(supabase, user);
    if (consentGuard) return consentGuard;
  }

  // "coaching" is a Plus-gated feature (see useSubscription's FEATURE_MATRIX).
  // requirePlus also verifies the user belongs to a household.
  const { allowed } = await requirePlus(supabase, user.id);
  if (!allowed) {
    return NextResponse.json({ error: "plus_required" }, { status: 403 });
  }

  // Per-person rate limits (per minute and per day)
  const userMin = await userMinuteLimiter.check(`coaching-tip:user:min:${user.id}`);
  if (!userMin.success) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil(userMin.reset / 1000))) } }
    );
  }
  const userDay = await userDailyLimiter.check(`coaching-tip:user:day:${user.id}`);
  if (!userDay.success) {
    return NextResponse.json(
      { error: "Daily limit reached" },
      { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil(userDay.reset / 1000))) } }
    );
  }

  // Body size and input validation BEFORE calling the model
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const rawTrigger = body.trigger ?? "general";
  if (typeof rawTrigger !== "string" || rawTrigger.trim().length === 0 || rawTrigger.length > MAX_TRIGGER_CHARS) {
    return NextResponse.json({ error: "Invalid trigger" }, { status: 400 });
  }
  const trigger = rawTrigger.replace(/[\r\n\t]+/g, " ").trim();

  const rawCompleted = Number(body.completedCount ?? 0);
  const rawTotal = Number(body.totalCount ?? 0);
  const completedCount = Number.isFinite(rawCompleted) ? Math.min(1000, Math.max(0, Math.trunc(rawCompleted))) : 0;
  const totalCount = Number.isFinite(rawTotal) ? Math.min(1000, Math.max(0, Math.trunc(rawTotal))) : 0;

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ tip: getRandomFallbackTip() });
  }

  try {
    const contextPrompt = `מצב נוכחי: ${completedCount} מתוך ${totalCount} משימות הושלמו היום.
סוג הטריגר: ${trigger}.
תן טיפ אחד קצר ומעשי:`;

    const response = await fetch(`${GEMINI_API_URL}?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: "user", parts: [{ text: contextPrompt }] }],
        generationConfig: {
          // thinkingBudget:0 — Gemini 3.5 Flash enables "thinking" by default, which would
          // consume maxOutputTokens and leave no room for the visible tip (it then came back
          // empty and the coach silently fell back to a canned tip every time).
          maxOutputTokens: 600,
          temperature: 0.9,
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "unknown");
      console.error(`[coaching-tip] Gemini API error ${response.status}: ${errorText}`);
      return NextResponse.json({ tip: getRandomFallbackTip() });
    }

    const data = await response.json();
    const tip = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();

    if (!tip) {
      console.error("[coaching-tip] Gemini returned no tip. Response:", JSON.stringify(data).slice(0, 500));
      return NextResponse.json({ tip: getRandomFallbackTip() });
    }

    return NextResponse.json({ tip });
  } catch {
    return NextResponse.json({ tip: getRandomFallbackTip() });
  }
}

// Fallback tips when API is unavailable
function getRandomFallbackTip(): string {
  const tips = [
    "טיפ: 10 דקות ניקיון ביום חוסכות שעה של ניקיון גדול בסוף השבוע. תכוונו טיימר ותעצרו כשהוא מצלצל! ⏱️",
    "הבית לא חייב להיות מושלם — הוא צריך להיות מספיק טוב כדי שתרגישו בנוח. זה הסוד. 🏠",
    "כלל הזהב: אם משימה לוקחת פחות מ-2 דקות — תעשו אותה עכשיו. לא מחר, לא ׳אחר כך׳. עכשיו. ✨",
    "שמעתם על שיטת ה-5 דברים? כל פעם שנכנסים לחדר, מחזירים 5 דברים למקומם. פשוט ועובד! 🖐️",
    "הניקיון הכי טוב הוא זה שלא שמים לב אליו — כי הוא קורה כל יום, קצת-קצת. כמו מדיטציה, רק עם מטאטא. 🧹",
    "מוזיקה טובה + 15 דקות = בית נקי. זה באמת כל הסוד. נסו את זה. 🎵",
    "במקום לריב על מי ינקה — תעשו ׳ניקיון מהיר׳ של 10 דקות ביחד. תחרות? אם רוצים. שלום בית? בטוח. 🤝",
  ];
  return tips[Math.floor(Math.random() * tips.length)];
}
