import { expect, test } from "@playwright/test";

const draftKey = "bayit-first-week-v1";
const resumeKey = "bayit-first-week-confirm-return-v1";

for (const width of [375, 1440]) {
  test(`a returning registration can resume the first-week draft at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    let confirmationRequested = false;
    await page.route("**/auth/v1/signup*", async (route) => {
      if (route.request().method() === "OPTIONS") {
        return route.fulfill({ status: 204, headers: {
          "access-control-allow-origin": "http://127.0.0.1:3177",
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "POST, OPTIONS",
        }});
      }
      confirmationRequested = true;
      return route.fulfill({
        headers: { "access-control-allow-origin": "http://127.0.0.1:3177" },
        json: {
          id: "00000000-0000-4000-8000-000000000002",
          aud: "authenticated",
          role: "authenticated",
          email: "member@example.invalid",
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
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), draftKey)).toContain('"servings":3');
    await page.goto("/register?next=/first-week");
    await page.locator("#reg-name").fill("משתמש בדיקה");
    await page.locator("#reg-email").fill("member@example.invalid");
    await page.locator("#reg-password").fill("Synthetic-password-only!");
    await page.locator("#reg-confirm").fill("Synthetic-password-only!");
    await page.locator("#reg-age").check();
    await page.locator("#reg-privacy").check();
    await page.getByRole("button", { name: "הרשמו", exact: true }).click();
    await expect(page).toHaveURL(/\/login\?next=\/first-week$/);
    expect(confirmationRequested).toBe(true);
    const marker = await page.evaluate((key) => localStorage.getItem(key), resumeKey);
    expect(marker).toBeTruthy();

    // Model an email handler dropping the destination and returning via ordinary login.
    await page.goto("/login");
    await page.locator("#login-email").fill("member@example.invalid");
    await page.locator("#login-password").fill("fake-password");
    await page.locator("form").first().locator("button[type=submit]").click();
    await expect(page).toHaveURL(/\/dashboard$/);
    const banner = page.getByTestId("first-week-resume-banner");
    await expect(banner).toBeVisible();
    await page.screenshot({path: test.info().outputPath(`resume-banner-${width}.png`)});
    await banner.getByRole("button", {name: "לא עכשיו"}).click();
    await expect(banner).toHaveCount(0);
    await page.reload();
    await expect(banner).toHaveCount(0);

    await page.evaluate(({key, value}) => localStorage.setItem(key, value!), {key: resumeKey, value: marker});
    await page.reload();
    await banner.getByRole("link", {name: "להמשיך לטיוטה"}).click();
    await expect(page).toHaveURL(/\/first-week$/);
    await expect(page.locator("#servings")).toHaveValue("3");
    expect(await page.evaluate((key) => localStorage.getItem(key), resumeKey)).toBeNull();
    await page.screenshot({path: test.info().outputPath(`resumed-draft-${width}.png`)});
  });
}
