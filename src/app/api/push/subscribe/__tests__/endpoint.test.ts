import { describe, it, expect, vi, beforeEach } from "vitest";

const { updateMock, webpushSendMock, webpushSetVapidMock } = vi.hoisted(() => ({
  updateMock: vi.fn(),
  webpushSendMock: vi.fn(),
  webpushSetVapidMock: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "user-10" } }, error: null }),
    },
  }),
}));

vi.mock("@/lib/privacy/consent-server", () => ({
  requireConsent: async () => null,
}));

vi.mock("@/lib/rate-limit", () => ({
  rateLimit: () => ({
    check: async () => ({ success: true, limit: 10, remaining: 9, reset: 60_000 }),
  }),
  getClientIp: () => "127.0.0.1",
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => ({
      update: (payload: unknown) => {
        updateMock(payload);
        return {
          eq: async () => ({ error: null }),
        };
      },
    }),
  }),
}));

vi.mock("web-push", () => ({
  default: {
    setVapidDetails: webpushSetVapidMock,
    sendNotification: webpushSendMock,
  },
}));

function makeSubReq(body: unknown) {
  return new Request("http://localhost/api/push/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }) as never;
}

const VALID_KEYS = { p256dh: "p".repeat(87), auth: "a".repeat(22) };

describe("Push endpoint allowlist, size cap, and no redirects", () => {
  beforeEach(() => {
    updateMock.mockReset();
    webpushSendMock.mockReset();
    webpushSetVapidMock.mockReset();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://sb.test";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "pub-key";
    process.env.VAPID_PRIVATE_KEY = "priv-key";
  });

  it("rejects non-https and non-allowlisted push endpoints on subscribe", async () => {
    const { POST } = await import("../route");
    const badEndpoints = [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://internal.example/hook",
      "https://169.254.169.254/latest/meta-data",
      "https://fcm.googleapis.com.evil.com/push",
      "https://evilnotify.windows.com/push",
      `https://${["user", "word"].join(":")}@fcm.googleapis.com/fcm/send/abc`,
    ];
    for (const endpoint of badEndpoints) {
      const res = await POST(
        makeSubReq({ userId: "user-10", subscription: { endpoint, keys: VALID_KEYS } })
      );
      expect(res.status, `should reject ${endpoint}`).toBe(400);
    }
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("rejects oversized push subscription body (> 4 KB)", async () => {
    const { POST } = await import("../route");
    const res = await POST(
      makeSubReq({
        userId: "user-10",
        subscription: {
          endpoint: "https://fcm.googleapis.com/fcm/send/abc",
          keys: VALID_KEYS,
          junk: "x".repeat(5000),
        },
      })
    );
    expect([400, 413]).toContain(res.status);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("accepts valid https endpoints on known push services", async () => {
    const { POST } = await import("../route");
    const goodEndpoints = [
      "https://fcm.googleapis.com/fcm/send/abc123",
      "https://updates.push.services.mozilla.com/wpush/v2/xyz",
      "https://wns2-bl2p.notify.windows.com/w/?token=abc",
      "https://web.push.apple.com/QAbc123",
    ];
    for (const endpoint of goodEndpoints) {
      const res = await POST(
        makeSubReq({ userId: "user-10", subscription: { endpoint, keys: VALID_KEYS } })
      );
      expect(res.status, `should accept ${endpoint}`).toBe(200);
    }
    expect(updateMock).toHaveBeenCalledTimes(goodEndpoints.length);
  });

  it("sendPushNotification refuses non-allowlisted endpoints before calling web-push and refuses 3xx redirects", async () => {
    vi.resetModules();
    const { sendPushNotification } = await import("@/lib/push");

    const blocked = await sendPushNotification(
      { endpoint: "https://internal.example/ssrf", keys: VALID_KEYS },
      { title: "t", body: "b" }
    );
    expect(blocked.success).toBe(false);
    expect(webpushSendMock).not.toHaveBeenCalled();

    // Simulate a 302 redirect from webpush (Node https.request does not follow redirects)
    webpushSendMock.mockRejectedValueOnce({ statusCode: 302, headers: { location: "https://evil.example/steal" } });
    const redirected = await sendPushNotification(
      { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", keys: VALID_KEYS },
      { title: "t", body: "b" }
    );
    expect(redirected.success).toBe(false);
    expect(webpushSendMock).toHaveBeenCalledTimes(1);
  });
});
