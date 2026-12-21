export function formatMoney(n: number): string {
  return `${n.toFixed(2)} ₪`;
}

/** Price file timestamps without an offset are local Israel wall time. */
function publicationParts(iso: string | null): { day: string; month: string; year: string; hour: string; minute: string } | null {
  if (!iso) return null;
  const local = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(iso);
  if (local) {
    const [, year, month, day, hour, minute] = local;
    const check = new Date(Date.UTC(+year, +month - 1, +day, +hour, +minute));
    if (check.getUTCFullYear() !== +year || check.getUTCMonth() !== +month - 1 || check.getUTCDate() !== +day || +hour > 23 || +minute > 59) return null;
    return { day, month, year, hour, minute };
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(iso)) return null;
  if (!publicationParts(iso.slice(0, 16))) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { day: get("day"), month: get("month"), year: get("year"), hour: get("hour"), minute: get("minute") };
}

export function formatPublished(iso: string | null): string | null {
  const p = publicationParts(iso);
  return p ? `פרסום מחירים: ${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}` : null;
}

export function storeKey(s: { chain: string; storeId: string }): string {
  return `${s.chain}:${s.storeId}`;
}

export function formatDayIL(iso: string | null): string | null {
  const p = publicationParts(iso);
  return p ? `${p.day}.${p.month}.${p.year}` : null;
}

export function priceAttribution(): string {
  return "הרשתות מפרסמות את המחירים לפי חוק שקיפות המחירים. תאריך הפרסום מוצג לכל סניף.";
}

export const PRICE_DISCLAIMER =
  "המחירים עשויים להשתנות. ההשוואה לפי מחיר המדף; מבצעים ומחירי מועדון משתנים בין סניפים ואינם כלולים. המחיר הקובע הוא המחיר בקופה, ומלאי בסניף לא נבדק.";

export const NO_AFFILIATION = "בית בסדר אינו קשור לרשתות השיווק, ואינו פועל מטעמן או בשיתוף איתן.";
