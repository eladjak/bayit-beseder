import { afterEach, describe, expect, it, vi } from "vitest";

// Both reports are deliberately contained until source and recipient binding are verified.
// Restoring report execution requires restoring date and consent coverage as well.
const createClient = vi.fn();
const sendWhatsAppMessage = vi.fn();
vi.mock("@supabase/supabase-js", () => ({ createClient }));
vi.mock("@/lib/whatsapp", () => ({ sendWhatsAppMessage }));

describe("contained daily reports", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.clearAllMocks(); });
  for (const name of ["daily-brief", "daily-summary"] as const) {
    it(`${name} fails closed without reading or sending`, async () => {
      vi.stubEnv("CRON_SECRET", "test-secret");
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-10-01T22:30:00Z"));
      const { GET } = name === "daily-brief" ? await import("../daily-brief/route") : await import("../daily-summary/route");
      const res = await GET(new Request("http://x/api/cron", { headers: { authorization: "Bearer test-secret" } }) as never);
      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toMatchObject({ error: "report_source_or_recipient_unverified", source_read_at: null, evaluated_at: "2026-10-01T22:30:00.000Z" });
      expect(createClient).not.toHaveBeenCalled();
      expect(sendWhatsAppMessage).not.toHaveBeenCalled();
    });
    it(`${name} rejects unauthorized requests`, async () => {
      vi.stubEnv("CRON_SECRET", "test-secret");
      const { GET } = name === "daily-brief" ? await import("../daily-brief/route") : await import("../daily-summary/route");
      const res = await GET(new Request("http://x/api/cron") as never);
      expect(res.status).toBe(401);
      expect(createClient).not.toHaveBeenCalled();
      expect(sendWhatsAppMessage).not.toHaveBeenCalled();
    });
  }
});
