import { expect, test, type Page } from "@playwright/test";

// Run with one worker against a dedicated loopback app and scripts/ux/mock-supabase.cjs.
const fixture = process.env.BAYIT_DRAFT_FIXTURE_URL;
test.skip(!fixture, "Requires a dedicated local shopping fixture");
test.use({ serviceWorkers: "block" });

async function openShopping(page: Page) {
  const mock = new URL(fixture!);
  if (!["127.0.0.1", "localhost"].includes(mock.hostname) || mock.protocol !== "http:") {
    throw new Error("The shopping fixture must be local");
  }
  const baseURL = test.info().project.use.baseURL!;
  const app = new URL(baseURL);
  if (!["127.0.0.1", "localhost"].includes(app.hostname) || app.protocol !== "http:") {
    throw new Error("The shopping app must be local");
  }
  const reset = await page.request.post(new URL("/__reset", mock).href);
  expect(reset.ok()).toBe(true);
  await page.context().route("**/*", (route) => {
    const origin = new URL(route.request().url()).origin;
    return [app.origin, mock.origin].includes(origin) ? route.continue() : route.abort();
  });
  await page.context().routeWebSocket("**/*", (socket) => {
    if (new URL(socket.url()).host === app.host) socket.connectToServer();
    else socket.close();
  });
  const session = await page.request.post(new URL("/auth/v1/token?grant_type=password", mock).href, {
    data: { email: "member@example.invalid", password: "fake-password" },
  });
  expect(session.ok()).toBe(true);
  await page.context().addCookies([{
    name: `sb-${mock.hostname.split(".")[0]}-auth-token`,
    value: "base64-" + Buffer.from(JSON.stringify(await session.json())).toString("base64url"),
    url: app.origin,
  }]);
  await page.goto("/shopping");
  await expect(page).toHaveURL(/\/shopping$/);
}

for (const width of [390, 1440]) {
  test.describe(`shopping at ${width}px`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: width === 390 });
    test("retains a failed shopping title across redraw and retries once", async ({ page }) => {
      await openShopping(page);
      const original = "עגבניות";
      const draft = "  עגבניות שרי  ";
      const newTitle = draft.trim();
      const submitted: string[] = [];
      let rejectFirst!: () => void;
      const failure = new Promise<void>((resolve) => { rejectFirst = resolve; });

      await page.route("**/rest/v1/shopping_items?*", async (route) => {
        if (route.request().method() !== "PATCH") return route.continue();
        const { title } = route.request().postDataJSON() as { title?: string };
        if (!title) return route.continue();
        submitted.push(title);
        if (submitted.length > 1) return route.continue();
        await failure;
        await route.fulfill({ status: 500, json: { message: "Synthetic rejected write" } });
      });

      const edit = page.getByRole("button", { name: `ערוך שם פריט: ${original}`, exact: true });
      const input = page.getByRole("textbox", { name: `שם הפריט: ${original}`, exact: true });
      const category = page.getByRole("button", { name: /^ירקות/ }).first();

      await edit.click();
      await input.fill(draft);
      await input.press("Enter");
      try {
        await expect.poll(() => submitted).toEqual([newTitle]);
        await expect(input, "pending save keeps the exact draft").toHaveValue(draft, { timeout: 3000 });
        await page.keyboard.press("Enter");
        await category.click();
        await expect(input).toHaveCount(0);
      } finally {
        rejectFirst();
      }

      await expect(category).toHaveAttribute("aria-expanded", "false");
      await category.press("Enter");
      await expect(input).toHaveValue(draft);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      expect(submitted).toEqual([newTitle]);
      await input.scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath(`shopping-rejected-${width}.png`) });

      if (width === 390) await page.getByRole("button", { name: "שמירה", exact: true }).tap();
      else await input.press("Enter");
      const updated = page.getByRole("button", { name: `ערוך שם פריט: ${newTitle}`, exact: true });
      await expect(updated).toBeFocused();
      expect(submitted).toEqual([newTitle, newTitle]);

      const actions = page.getByRole("button", { name: `פעולות עבור ${newTitle}`, exact: true });
      await actions.click();
      await expect(actions).toHaveAttribute("aria-expanded", "true");
      const addQuantity = page.getByRole("button", { name: `הוסף כמות: ${newTitle}`, exact: true });
      const move = page.getByRole("button", { name: `העבר לקטגוריה אחרת: ${newTitle}`, exact: true });
      await addQuantity.click();
      await move.click();
      await expect(page.getByRole("heading", { name: "בחר קטגוריה" })).toBeVisible();
      await page.getByRole("button", { name: "חזרה", exact: true }).click();
      await expect(page.getByRole("heading", { name: "בחר קטגוריה" })).toHaveCount(0);
      await page.screenshot({ path: test.info().outputPath(`shopping-saved-${width}.png`) });

      const lowerActions = page.getByRole("button", { name: "פעולות עבור שמן", exact: true });
      if (width === 390) await lowerActions.tap();
      else await lowerActions.click();
      await expect(lowerActions).toHaveAttribute("aria-expanded", "true");
      const add = page.getByRole("button", { name: "הוספת פריט", exact: true });
      await expect(add).toBeVisible();
      expect((await add.boundingBox())?.width).toBeGreaterThanOrEqual(44);

      await updated.click();
      const savedInput = page.getByRole("textbox", { name: `שם הפריט: ${newTitle}`, exact: true });
      await savedInput.fill("טיוטה שבוטלה");
      await savedInput.press("Escape");
      await expect(updated).toBeFocused();
      expect(submitted).toEqual([newTitle, newTitle]);

      await page.reload();
      await expect(updated).toBeVisible();
    });
  });
}

test("keeps the category name and color when the update returns no row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openShopping(page);
  const mock = new URL(fixture!);
  const initial = await page.request.post(new URL("/rest/v1/shopping_categories", mock).href, {
    data: {
      household_id: "00000000-0000-4000-8000-000000000002",
      name: "קטגוריית בדיקה",
      icon: "🛒",
      color: "#6366f1",
      sort_order: 0,
    },
  });
  expect(initial.ok()).toBe(true);
  await page.reload();

  const submitted: Array<{ name: string; color: string }> = [];
  await page.route("**/rest/v1/shopping_categories?*", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    submitted.push(route.request().postDataJSON());
    if (submitted.length > 1) return route.continue();
    // A write that affected zero rows must not clear the edit form or report success.
    await route.fulfill({ json: [] });
  });

  await page.getByText("אפשרויות", { exact: true }).click();
  await page.getByRole("button", { name: "ניהול קטגוריות", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "ניהול קטגוריות קניות" });
  await dialog.getByRole("button", { name: "ערוך קטגוריה" }).click();
  const name = dialog.getByRole("textbox");
  const color = "#3B82F6";
  const draft = "  קטגוריה חדשה לבדיקה  ";
  await name.fill(draft);
  await dialog.getByRole("button", { name: `בחר צבע ${color}`, exact: true }).click();
  const save = dialog.getByRole("button", { name: "שמור", exact: true });
  await save.click();
  await expect(name).toHaveValue(draft);
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveAccessibleName("שם הקטגוריה");
  await expect(name).toBeFocused();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(submitted).toHaveLength(1);
  await page.screenshot({ path: test.info().outputPath("category-rejected-390.png") });
  await save.click();
  await expect(dialog.getByText(draft.trim(), { exact: true })).toBeVisible();
  expect(submitted).toHaveLength(2);
  submitted.forEach((request) => expect(request).toMatchObject({ name: draft.trim(), color }));
});

test("keeps a new category draft after a rejected insert", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openShopping(page);
  await page.getByText("אפשרויות", { exact: true }).click();
  await page.getByRole("button", { name: "ניהול קטגוריות", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "ניהול קטגוריות קניות" });
  const addCategory = dialog.getByRole("button", { name: "הוסף קטגוריה חדשה" });
  await addCategory.click();

  const submitted: string[] = [];
  await page.route("**/rest/v1/shopping_categories*", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const data = route.request().postDataJSON() as { name?: string };
    if (!data.name) return route.continue();
    submitted.push(data.name);
    if (submitted.length > 1) return route.continue();
    await route.fulfill({ status: 500, json: { message: "Synthetic rejected insert" } });
  });

  const draft = "  קניות לסוף השבוע  ";
  const input = dialog.getByRole("textbox");
  await input.fill(draft);
  const add = dialog.getByRole("button", { name: "הוסף", exact: true });
  await add.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(input).toHaveValue(draft);
  await expect(input).toBeFocused();
  expect(submitted).toEqual([draft.trim()]);
  await add.click();
  await expect(dialog.getByText(draft.trim(), { exact: true })).toBeVisible();
  expect(submitted).toEqual([draft.trim(), draft.trim()]);
  await expect(addCategory).toBeFocused();
  await addCategory.click();
  await input.fill("טיוטה שבוטלה");
  await input.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(input).toHaveCount(0);
  await expect(addCategory).toBeFocused();
});
