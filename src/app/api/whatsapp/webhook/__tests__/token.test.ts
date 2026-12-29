import { describe, it, expect, vi, beforeEach } from "vitest";

const { sendWhatsAppMessageMock, createClientMock, filterConsentedMock } = vi.hoisted(() => ({
  sendWhatsAppMessageMock: vi.fn(),
  createClientMock: vi.fn(),
  filterConsentedMock: vi.fn(),
}));

vi.mock("@/lib/whatsapp", () => ({
  sendWhatsAppMessage: sendWhatsAppMessageMock,
  extractPhoneFromChatId: (chatId: string) => chatId.replace(/@.*$/, ""),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: createClientMock,
}));

vi.mock("@/lib/rate-limit", () => ({
  rateLimit: () => ({
    check: () => ({ success: true, limit: 30, remaining: 29, reset: 60_000 }),
  }),
  getClientIp: () => "127.0.0.1",
}));

vi.mock("@sentry/nextjs", () => ({
  captureMessage: vi.fn(),
}));

vi.mock("@/lib/privacy/consent-server", () => ({
  filterConsentedUserIds: filterConsentedMock,
}));

import { POST } from "../route";

function makePayload(overrides: { sender?: string; chatId?: string; text?: string; idMessage?: string } = {}) {
  return {
    typeWebhook: "incomingMessageReceived",
    idMessage: overrides.idMessage ?? `MSG-${Math.random().toString(36).slice(2)}`,
    instanceData: { idInstance: 12345 },
    senderData: {
      sender: overrides.sender ?? "972501234567@c.us",
      chatId: overrides.chatId ?? "972501234567@c.us",
    },
    messageData: {
      typeMessage: "textMessage",
      textMessageData: { textMessage: overrides.text ?? "1" },
    },
  };
}

function makeReq(payload: unknown, token?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request("http://localhost/api/whatsapp/webhook", {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  }) as never;
}

describe("WhatsApp webhook fail-closed & anti-enumeration", () => {
  beforeEach(() => {
    sendWhatsAppMessageMock.mockReset();
    createClientMock.mockReset();
    filterConsentedMock.mockReset();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://sb.test";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
    process.env.GREEN_API_INSTANCE_ID = "12345";
    delete process.env.WHATSAPP_WEBHOOK_TOKEN;
  });

  it("refuses with 503 and logs a clear error when WHATSAPP_WEBHOOK_TOKEN is unset (nothing done)", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(makeReq(makePayload()));
    expect(res.status).toBe(503);
    expect(errSpy).toHaveBeenCalled();
    expect(createClientMock).not.toHaveBeenCalled();
    expect(sendWhatsAppMessageMock).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("returns identical { ok: true } body for unknown phone, unconsented user, no-tasks user, and invalid task number", async () => {
    process.env.WHATSAPP_WEBHOOK_TOKEN = "secret-tok-123";
    const profiles: Record<string, { id: string; household_id: string | null }> = {
      "972501111111": { id: "u-noconsent", household_id: "hh-1" },
      "972502222222": { id: "u-notasks", household_id: "hh-2" },
      "972503333333": { id: "u-nohh", household_id: null },
    };

    filterConsentedMock.mockImplementation(async (_sb: unknown, ids: string[]) =>
      new Set(ids.filter((id) => id !== "u-noconsent"))
    );

    createClientMock.mockReturnValue({
      from(table: string) {
        let eqVal = "";
        const b = {
          select: () => b,
          eq: (_col: string, val: string) => {
            eqVal = val;
            return b;
          },
          neq: () => b,
          order: () => Promise.resolve({ data: [], error: null }),
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
          single: () => {
            if (table === "profiles") {
              const p = profiles[eqVal] ?? null;
              return Promise.resolve({ data: p, error: p ? null : { message: "not found" } });
            }
            return Promise.resolve({ data: null, error: null });
          },
        };
        return b;
      },
    });

    const rUnknown = await POST(makeReq(makePayload({ sender: "972509999999@c.us", chatId: "972509999999@c.us" }), "secret-tok-123"));
    const rNoConsent = await POST(makeReq(makePayload({ sender: "972501111111@c.us", chatId: "972501111111@c.us" }), "secret-tok-123"));
    const rNoTasks = await POST(makeReq(makePayload({ sender: "972502222222@c.us", chatId: "972502222222@c.us" }), "secret-tok-123"));
    const rNoHh = await POST(makeReq(makePayload({ sender: "972503333333@c.us", chatId: "972503333333@c.us" }), "secret-tok-123"));

    expect(rUnknown.status).toBe(200);
    expect(rNoConsent.status).toBe(200);
    expect(rNoTasks.status).toBe(200);
    expect(rNoHh.status).toBe(200);

    const bUnknown = await rUnknown.json();
    expect(await rNoConsent.json()).toEqual(bUnknown);
    expect(await rNoTasks.json()).toEqual(bUnknown);
    expect(await rNoHh.json()).toEqual(bUnknown);
    expect(bUnknown).toEqual({ ok: true });
  });

  it("replies ONLY to the verified sender phone, never to another chatId", async () => {
    process.env.WHATSAPP_WEBHOOK_TOKEN = "secret-tok-123";
    filterConsentedMock.mockResolvedValue(new Set(["u-1"]));
    createClientMock.mockReturnValue({
      from(table: string) {
        const b = {
          select: () => b,
          eq: () => b,
          neq: () => b,
          order: () => Promise.resolve({ data: [], error: null }),
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
          single: () =>
            Promise.resolve({
              data: table === "profiles" ? { id: "u-1", household_id: "hh-1" } : null,
              error: null,
            }),
        };
        return b;
      },
    });

    const res = await POST(
      makeReq(
        makePayload({
          sender: "972501234567@c.us",
          chatId: "972509999999@c.us",
        }),
        "secret-tok-123"
      )
    );
    expect(res.status).toBe(200);
    expect(sendWhatsAppMessageMock).toHaveBeenCalledTimes(1);
    expect(sendWhatsAppMessageMock.mock.calls[0][0]).toBe("972501234567");
  });
});
