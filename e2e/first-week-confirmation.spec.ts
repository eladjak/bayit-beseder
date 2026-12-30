import { expect, test } from "@playwright/test";

for (const width of [375, 1440]) {
  test(`email confirmation request preserves the first-week destination at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    const requestUrls: URL[] = [];
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.hostname === "127.0.0.1" || url.hostname === "localhost") {
        return route.continue();
      }
      if (url.hostname !== "fixture-bayit.supabase.co" || url.pathname !== "/auth/v1/signup") {
        return route.abort();
      }
      const headers = {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-headers": "*",
      };
      if (request.method() === "OPTIONS") {
        return route.fulfill({ status: 204, headers });
      }
      if (request.method() !== "POST") {
        return route.abort();
      }
      requestUrls.push(url);
      return route.fulfill({
        headers,
        json: {
          id: "00000000-0000-4000-8000-000000000057",
          aud: "authenticated",
          role: "authenticated",
          email: "synthetic-parent@example.invalid",
          email_confirmed_at: null,
          user_metadata: { full_name: "משתמש בדיקה" },
          app_metadata: { provider: "email", providers: ["email"] },
          identities: [],
        },
      });
    });

    await page.goto("/first-week");
    await page.getByRole("button", { name: "בואו נכין שבוע" }).click();
    await page.locator("#servings").selectOption("3");
    const savedDraft = () => page.evaluate(() => localStorage.getItem("bayit-first-week-v1"));
    await expect.poll(savedDraft).toContain('"servings":3');
    const before = await savedDraft();

    await page.goto("/register?next=/first-week");
    await page.screenshot({ path: test.info().outputPath(`register-${width}.png`) });
    await page.locator("#reg-name").fill("משתמש בדיקה");
    await page.locator("#reg-email").fill("synthetic-parent@example.invalid");
    await page.locator("#reg-password").fill("Synthetic-password-only!");
    await page.locator("#reg-confirm").fill("Synthetic-password-only!");
    await page.locator("#reg-age").check();
    await page.locator("#reg-privacy").check();
    await page.getByRole("button", { name: "הרשמו", exact: true }).click();

    await expect.poll(() => requestUrls.length).toBe(1);
    const redirect = new URL(requestUrls[0].searchParams.get("redirect_to") ?? "");
    expect(redirect.origin).toBe(new URL(page.url()).origin);
    expect(redirect.pathname).toBe("/callback");
    expect(redirect.searchParams.get("next")).toBe("/first-week");
    await expect(page).toHaveURL(/\/login\?next=\/first-week$/);
    expect(await savedDraft()).toBe(before);

    // A confirmation opened without the browser's code still leads to the same draft's sign-in retry.
    await page.goto(redirect.href);
    await expect(page).toHaveURL(/\/login\?error=auth&next=%2Ffirst-week$/);
    expect(new URL(page.url()).origin).toBe(redirect.origin);
    expect(await savedDraft()).toBe(before);
    await page.screenshot({ path: test.info().outputPath(`login-retry-${width}.png`) });
  });
}
