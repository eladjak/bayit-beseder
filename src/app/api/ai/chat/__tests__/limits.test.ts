import { describe, it, expect, vi, beforeEach } from "vitest";
import { POLICY_VERSION } from "@/lib/privacy/policy";

let signedIn = true;
let hasHousehold = true;
let userId = "user-f7";
const FULL_CONSENT = {
  policy_version: POLICY_VERSION,
  age_confirmed: true,
  privacy_accepted: true,
  terms_accepted: true,
};

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => (signedIn ? [{ name: "sb-proj-auth-token", value: "tok" }] : []),
    set: () => undefined,
  }),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => ({
        data: { user: signedIn ? { id: userId } : null },
        error: null,
      }),
    },
    from(table: string) {
      const b = {
        select: () => b,
        eq: () => b,
        in: () => b,
        order: () => b,
        limit: () => b,
        maybeSingle: () => {
          if (table === "privacy_consents") {
            return Promise.resolve({ data: FULL_CONSENT, error: null });
          }
          if (table === "household_members") {
            return Promise.resolve({
              data: hasHousehold ? { household_id: "hh-f7" } : null,
              error: null,
            });
          }
          return Promise.resolve({ data: null, error: null });
        },
        single: () => {
          if (table === "profiles") {
            return Promise.resolve({
              data: hasHousehold ? { household_id: "hh-f7" } : { household_id: null },
              error: null,
            });
          }
          return Promise.resolve({ data: null, error: null });
        },
      };
      return b;
    },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: signedIn ? { id: userId } : null },
        error: null,
      }),
    },
    from(table: string) {
      const b = {
        select: () => b,
        eq: () => b,
        limit: () => b,
        maybeSingle: () => {
          if (table === "privacy_consents") {
            return Promise.resolve({ data: FULL_CONSENT, error: null });
          }
          if (table === "subscriptions") {
            return Promise.resolve({ data: { tier: "plus" }, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        single: () => {
          if (table === "profiles") {
            return Promise.resolve({
              data: hasHousehold ? { household_id: "hh-f7" } : { household_id: null },
              error: null,
            });
          }
          return Promise.resolve({ data: null, error: null });
        },
      };
      return b;
    },
  }),
}));

vi.mock("@/lib/prices/assistant-context", () => ({
  buildPriceContext: async () => null,
}));

const geminiCalls = vi.fn();

function makeChatReq(body: unknown, ip = "10.0.0.1") {
  return new Request("http://x.local/api/ai/chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }) as never;
}

function makeTipReq(body: unknown, ip = "10.0.0.2") {
  return new Request("http://x.local/api/ai/coaching-tip", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }) as never;
}

describe("AI chat & coaching-tip hardening", () => {
  beforeEach(() => {
    signedIn = true;
    hasHousehold = true;
    userId = `user-f7-${Math.random().toString(36).slice(2)}`;
    geminiCalls.mockReset();
    process.env.GEMINI_API_KEY = "test-gemini-key";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://sb.test";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon";
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    vi.stubGlobal("fetch", async (...args: unknown[]) => {
      geminiCalls(...args);
      const url = String(args[0] ?? "");
      if (url.includes("streamGenerateContent")) {
        return new Response(
          'data: {"candidates":[{"content":{"parts":[{"text":"שלום!"}]}}]}\n',
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "טיפ יומי!" }] } }] }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
  });

  it("anonymous visitor gets a friendly Hebrew example answer WITHOUT calling Gemini", async () => {
    signedIn = false;
    const { POST } = await import("../route");
    const res = await POST(makeChatReq({ message: "איך מתכננים את השבוע?" }, "10.1.0.1"));
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Auth")).toBe("demo");
    const text = await res.text();
    expect(text).toMatch(/[\u0590-\u05FF]/);
    expect(geminiCalls).not.toHaveBeenCalled();
  });

  it("signed-in user without a household is refused (403) WITHOUT calling Gemini", async () => {
    hasHousehold = false;
    const { POST } = await import("../route");
    const res = await POST(makeChatReq({ message: "שלום" }, "10.1.0.2"));
    expect(res.status).toBe(403);
    expect(geminiCalls).not.toHaveBeenCalled();
  });

  it("rejects oversized message (> 2000 chars) and oversized history item without calling Gemini", async () => {
    const { POST } = await import("../route");
    const res1 = await POST(makeChatReq({ message: "א".repeat(2001) }, "10.1.0.3"));
    expect(res1.status).toBe(400);
    expect(geminiCalls).not.toHaveBeenCalled();

    const res2 = await POST(
      makeChatReq(
        {
          message: "שלום",
          history: [{ role: "user", content: "א".repeat(2001) }],
        },
        "10.1.0.4"
      )
    );
    expect(res2.status).toBe(400);
    expect(geminiCalls).not.toHaveBeenCalled();
  });

  it("rejects oversized raw body (> 32 KB) with 413 without calling Gemini", async () => {
    const { POST } = await import("../route");
    const huge = JSON.stringify({ message: "שלום", pad: "x".repeat(40_000) });
    const res = await POST(makeChatReq(huge, "10.1.0.5"));
    expect(res.status).toBe(413);
    expect(geminiCalls).not.toHaveBeenCalled();
  });

  it("enforces per-user rate limit even when rotating client IPs", async () => {
    const { POST } = await import("../route");
    let blocked = false;
    for (let i = 0; i < 15; i++) {
      const res = await POST(makeChatReq({ message: "שלום" }, `10.2.0.${i + 1}`));
      if (res.status === 429) {
        blocked = true;
        break;
      }
    }
    expect(blocked).toBe(true);
  });

  it("coaching-tip rejects oversized trigger string without calling Gemini", async () => {
    const { POST } = await import("../../coaching-tip/route");
    const res = await POST(
      makeTipReq({ completedCount: 1, totalCount: 5, trigger: "x".repeat(5000) }, "10.3.0.1")
    );
    expect([400, 413]).toContain(res.status);
    expect(geminiCalls).not.toHaveBeenCalled();
  });

  it("coaching-tip enforces per-user rate limit even across rotating IPs", async () => {
    const { POST } = await import("../../coaching-tip/route");
    let blocked = false;
    for (let i = 0; i < 15; i++) {
      const res = await POST(
        makeTipReq({ completedCount: 1, totalCount: 5, trigger: "daily" }, `10.4.0.${i + 1}`)
      );
      if (res.status === 429) {
        blocked = true;
        break;
      }
    }
    expect(blocked).toBe(true);
  });
});
