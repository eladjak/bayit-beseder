import { expect, test, type Page } from "@playwright/test";

const draftKey = "bayit-first-week-v1";
const resumeKey = "bayit-first-week-confirm-return-v1";
const fixtureOrigin = "http://127.0.0.1:3177";

async function submitRegistration(page: Page) {
  await page.locator("#reg-name").fill("משתמש בדיקה");
  await page.locator("#reg-email").fill("member@example.invalid");
  await page.locator("#reg-password").fill("Synthetic-password-only!");
  await page.locator("#reg-confirm").fill("Synthetic-password-only!");
  await page.locator("#reg-age").check();
  await page.locator("#reg-privacy").check();
  await page.getByRole("button", { name: "הרשמו", exact: true }).click();
}

for (const width of [375, 1440]) {
  test(`a returning registration can resume the first-week draft at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    let confirmationRequested = false;
    await page.route("**/auth/v1/signup*", async (route) => {
      if (route.request().method() === "OPTIONS") {
        return route.fulfill({ status: 204, headers: {
          "access-control-allow-origin": fixtureOrigin,
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "POST, OPTIONS",
        }});
      }
      confirmationRequested = true;
      return route.fulfill({
        headers: { "access-control-allow-origin": fixtureOrigin },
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
    await submitRegistration(page);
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

  for (const registerPath of ["/register", "/register?next=/first-week"]) {
    test(`a previously opened invite wins after Google registration from ${registerPath} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      await page.goto(registerPath);
      await page.evaluate(() => localStorage.setItem("bayit-pending-invite", "ABCD1234"));
      await page.route("**/auth/v1/authorize*", (route) => route.fulfill({ body: "Synthetic provider" }));
      const request = page.waitForRequest("**/auth/v1/authorize*");
      await page.getByRole("button", { name: /Google|גוגל/ }).click();
      const redirect = new URL(new URL((await request).url()).searchParams.get("redirect_to") ?? "");
      expect(redirect.origin).toBe(fixtureOrigin);
      expect(redirect.pathname).toBe("/callback");
      expect(redirect.searchParams.get("next")).toBe("/invite/ABCD1234");
    });

    test(`a previously opened invite wins after confirmed email registration from ${registerPath} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      await page.goto(registerPath);
      await page.evaluate(() => localStorage.setItem("bayit-pending-invite", "ABCD1234"));
      await page.route("**/auth/v1/signup*", async (route) => {
        if (route.request().method() === "OPTIONS") {
          return route.fulfill({ status: 204, headers: {
            "access-control-allow-origin": fixtureOrigin,
            "access-control-allow-headers": "*",
            "access-control-allow-methods": "POST, OPTIONS",
          }});
        }
        const requestURL = new URL(route.request().url());
        const redirect = new URL(requestURL.searchParams.get("redirect_to") ?? "");
        expect(redirect.searchParams.get("next")).toBe("/invite/ABCD1234");
        const response = await route.fetch({
          url: new URL("/auth/v1/token?grant_type=password", requestURL.origin).href,
          postData: { email: "member@example.invalid", password: "fake-password" },
        });
        const session = await response.json();
        expect(response.ok()).toBe(true);
        return route.fulfill({
          response,
          json: { ...session, user: { ...session.user, email_confirmed_at: new Date().toISOString() } },
        });
      });
      await submitRegistration(page);
      await expect(page).toHaveURL(/\/invite\/ABCD1234$/);
    });
  }
}
