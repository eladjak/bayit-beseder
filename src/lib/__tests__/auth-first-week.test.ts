import { beforeEach, describe, expect, it, vi } from "vitest";

const signUpWithProvider = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({ auth: { signUp: signUpWithProvider } }),
}));

import { signUp } from "@/lib/auth";

describe("first-week email confirmation", () => {
  beforeEach(() => {
    localStorage.clear();
    signUpWithProvider.mockReset();
    signUpWithProvider.mockResolvedValue({ data: { user: null }, error: null });
  });

  it("preserves an existing invitation through the confirmation callback", async () => {
    localStorage.setItem("bayit-pending-invite", "ABCD1234");
    await signUp("parent@example.invalid", "synthetic-password", "משתמש בדיקה", { firstWeek: true });

    const [{ options }] = signUpWithProvider.mock.calls[0];
    expect(new URL(options.emailRedirectTo).searchParams.get("next")).toBe("/invite/ABCD1234");
    expect(localStorage.getItem("bayit-pending-invite")).toBe("ABCD1234");
  });

  it("uses the draft when the stored invitation cannot be a path segment", async () => {
    localStorage.setItem("bayit-pending-invite", "../outside");
    await signUp("parent@example.invalid", "synthetic-password", "משתמש בדיקה", { firstWeek: true });

    const [{ options }] = signUpWithProvider.mock.calls[0];
    expect(new URL(options.emailRedirectTo).searchParams.get("next")).toBe("/first-week");
  });

  it("preserves an existing invitation for registration without a first-week draft", async () => {
    localStorage.setItem("bayit-pending-invite", "ABCD1234");
    await signUp("parent@example.invalid", "synthetic-password", "משתמש בדיקה");

    const [{ options }] = signUpWithProvider.mock.calls[0];
    expect(new URL(options.emailRedirectTo).searchParams.get("next")).toBe("/invite/ABCD1234");
  });

  it("uses the current site's callback and returns to the first-week draft", async () => {
    await signUp("parent@example.invalid", "synthetic-password", "משתמש בדיקה", { firstWeek: true });

    const [{ options }] = signUpWithProvider.mock.calls[0];
    const redirect = new URL(options.emailRedirectTo);
    expect(redirect.origin).toBe(window.location.origin);
    expect(redirect.pathname).toBe("/callback");
    expect(redirect.searchParams.get("next")).toBe("/first-week");
    expect(options.data).toEqual({ full_name: "משתמש בדיקה" });
  });

  it("keeps the existing provider defaults for other registrations", async () => {
    await signUp("parent@example.invalid", "synthetic-password", "משתמש בדיקה");

    const [{ options }] = signUpWithProvider.mock.calls[0];
    expect(options).toEqual({ data: { full_name: "משתמש בדיקה" } });
  });
});
