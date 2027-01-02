import { test, expect } from "@playwright/test";

test.describe("Landing Page", () => {
  test("should load and display Hebrew content", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/בית בסדר/);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  });

  test("should have login CTA", async ({ page }) => {
    await page.goto("/");
    const loginButton = page.getByRole("link", { name: /התחברו|כניסה/i });
    await expect(loginButton).toBeVisible();
  });

  test("should navigate to login page", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "כבר יש לי חשבון" }).click();
    await expect(page).toHaveURL(/login/);
  });

  test("should display FAQ section", async ({ page }) => {
    await page.goto("/");
    // Look for FAQ-related content
    const faqSection = page
      .locator("text=שאלות נפוצות")
      .or(page.locator("text=FAQ"));
    await expect(faqSection.first()).toBeVisible();
  });

  test("should have working language switcher", async ({ page }) => {
    await page.goto("/");
    const langSwitcher = page
      .locator("[data-testid='language-switcher']")
      .or(page.getByText("EN").or(page.getByText("עב")));
    if (await langSwitcher.first().isVisible()) {
      await langSwitcher.first().click();
    }
  });
});

test("divide chores by keyboard, finish folding and start over", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator('a[href="#divide"]').first().click();
  for (const name of ["נועה", "יואב", "תמר"]) {
    await page.getByRole("button", { name, exact: true }).press("Enter");
  }
  await expect(
    page.getByRole("status").filter({ hasText: "כל המשימות חולקו" }),
  ).toBeVisible();
  await page.locator('a[href="#pair"]').click();
  await page.getByRole("button", { name: "סיימתי לקפל" }).click();
  await expect(
    page.getByRole("heading", { name: "גם הגרביים מצאו זוג." }),
  ).toBeVisible();
  await page.getByText("לחלק מחדש").click();
  await expect(page.locator("#divide button[data-assigned=true]")).toHaveCount(
    0,
  );
});

test.describe("Landing page without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("all visible questions and answers match FAQPage", async ({ page }) => {
    await page.goto("/");
    const questions = page.locator("#faq dt");
    const answers = page.locator("#faq dd");
    await expect(questions).toHaveCount(5);
    await expect(answers).toHaveCount(5);
    const schema = JSON.parse(
      await page.locator('#faq script[type="application/ld+json"]').innerText(),
    );
    expect(schema["@type"]).toBe("FAQPage");
    expect(schema.mainEntity).toHaveLength(5);
    for (const [i, entry] of schema.mainEntity.entries()) {
      await expect(questions.nth(i)).toBeVisible();
      await expect(answers.nth(i)).toBeVisible();
      expect(await questions.nth(i).innerText()).toBe(entry.name);
      expect(await answers.nth(i).innerText()).toBe(entry.acceptedAnswer.text);
    }
  });
});
