import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      exchangeCodeForSession: async () => ({ error: null }),
      getUser: async () => ({ data: { user: null } }),
    },
  }),
}));

import { GET } from "../route";

describe("first-week confirmation callback", () => {
  it("returns to the draft after exchanging the confirmation code", async () => {
    const request = new Request("https://app.example/callback?code=synthetic&next=%2Ffirst-week");
    const response = await GET(request);
    expect(response.headers.get("location")).toBe("https://app.example/first-week");
  });

  it("keeps the first-week destination on the sign-in retry", async () => {
    const request = new Request("https://app.example/callback?next=%2Ffirst-week");
    const response = await GET(request);
    expect(response.headers.get("location")).toBe("https://app.example/login?error=auth&next=%2Ffirst-week");
  });

  it("keeps the normal sign-in retry for other flows", async () => {
    const response = await GET(new Request("https://app.example/callback"));
    expect(response.headers.get("location")).toBe("https://app.example/login?error=auth");
  });
});
