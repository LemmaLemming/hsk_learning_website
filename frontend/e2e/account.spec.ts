import { test, expect, type Page } from "@playwright/test";

async function start(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", {name: "Continue as guest"}).tap();
  await expect(page).toHaveURL(/onboarding/);
  await expect(page.getByRole("button", {name:/Next/})).toBeDisabled();
  await page.getByRole("radio", {name: "Student"}).check();
  await page.getByRole("button", {name:/Next/}).tap();
  await expect(page.getByRole("button", {name:/Finish/})).toBeDisabled();
  await page.getByText("HSK 7-9").tap();
  await page.getByText("HSK 1", {exact:true}).tap();
  await page.getByRole("button", {name:/Back/}).tap();
  await expect(page.getByRole("radio", {name:"Student"})).toBeChecked();
  await page.getByRole("button", {name:/Next/}).tap();
  await expect(page.locator(".level-check input:checked")).toHaveCount(2);
  await page.getByRole("button", {name:/Finish/}).tap();
  await page.locator(".driver-popover-prev-btn").tap();
  await expect(page.locator(".driver-popover")).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  // All automated account tests are isolated; never contact the real sign-in service.
  await page.route("https://**", route => route.abort());
});

test("Login, reset and registration validate locally, offline sign-in falls back to guest", async ({ page, context }) => {
  await page.goto("/login");
  await expect(page.getByRole("button", {name:"[ Sign In ]"})).toBeDisabled();
  await page.getByText("Forgot password?").tap();
  await expect(page.getByRole("alert")).toContainText("Enter your email");
  await page.locator("#reg-email").fill("tester@example.invalid");
  await page.locator("#reg-password").fill("123");
  await page.locator("#reg-confirm").fill("456");
  await page.getByRole("button", {name:/Register/}).tap();
  await expect(page.getByRole("alert")).toContainText("do not match");
  await page.locator("#reg-confirm").fill("123");
  await page.getByRole("button", {name:/Register/}).tap();
  await expect(page.getByRole("alert")).toContainText("6 characters");
  await context.setOffline(true);
  await expect(page.locator(".connection-status")).toBeVisible();
  await page.locator("#login-email").fill("tester@example.invalid");
  await page.locator("#login-password").fill("offline");
  for (const name of ["[ Sign In ]", "Sign in with Google", "Sign in with Apple", "Forgot password?"]) {
    await page.getByRole("button", {name,exact:true}).tap();
    await expect(page.getByRole("alert")).toContainText("Connect to the internet");
  }
  await page.getByRole("button", {name: "Continue as guest"}).tap();
  await expect(page.getByText("Welcome to HSK Learner")).toBeVisible();
});

test("Settings save, field validation, guest link and sign out retain preferences", async ({ page }) => {
  await start(page);
  await page.locator('[data-tour="open-settings"]').tap();
  const modal = page.getByRole("dialog", {name: "Settings"});
  await modal.getByRole("button", {name:"Traditional"}).tap();
  await modal.getByRole("button",{name:"25",exact:true}).tap();
  await modal.locator('[data-tour="flashcard-front"]').getByText("Chinese characters").tap();
  for (const field of ["Chinese characters","Pinyin","Meaning"]) {
    await modal.locator('[data-tour="flashcard-back"]').getByText(field, {exact:true}).tap();
  }
  await modal.getByRole("button",{name:"Save"}).tap();
  await expect(modal.getByRole("alert")).toContainText("at least one field");
  await modal.locator('[data-tour="flashcard-front"]').getByText("Meaning").tap();
  await modal.locator('[data-tour="flashcard-back"]').getByText("Chinese characters").tap();
  await modal.locator('[data-tour="visible-fields"]').getByText("Pinyin", {exact:true}).tap();
  await modal.getByRole("button",{name:"Save"}).tap();
  await expect(modal.getByRole("status")).toBeVisible();
  await modal.getByRole("button",{name:/Close/}).tap();
  await page.getByText("Sign in & sync").tap();
  await expect(page.locator("#login-email")).toBeVisible();
  await page.getByRole("button", {name: "Continue as guest"}).tap();
  await page.locator("summary").tap();
  await page.getByText(/Exit guest study/).tap();
  await expect(page.locator("#login-email")).toBeVisible();
  await page.reload();
  await page.getByRole("button", {name: "Continue as guest"}).tap();
  await expect(page).toHaveURL(/dashboard/);
  await page.locator('[data-tour="open-settings"]').tap();
  await expect(modal.locator(".btn.active")).toHaveText(["Traditional","25"]);
  await expect(modal.locator('[data-tour="flashcard-front"] input:checked')).toHaveCount(1);
  await expect(modal.locator('[data-tour="flashcard-front"]').getByLabel("Meaning")).toBeChecked();
  await expect(modal.locator('[data-tour="visible-fields"]').getByLabel("Pinyin", {exact:true})).not.toBeChecked();
});

test("Settings tour can finish, skip, and restart create tour on a short screen", async ({ page }) => {
  await page.setViewportSize({width:375,height:667});
  await start(page);
  await page.locator("summary").tap();
  await page.getByText("Settings & display guide").tap();
  const guide = page.locator(".driver-popover");
  await expect(guide).toContainText("Tap Settings");
  await page.locator('[data-tour="open-settings"]').tap();
  for (let i = 2; i <= 6; i++) {
    await expect(guide).toContainText(i + " / 8");
    await guide.getByText("Continue guide").tap();
  }
  await page.locator('[data-tour="settings-save"]').tap();
  await expect(guide).toContainText("8 / 8");
  await page.locator('[data-tour="close-settings"]').tap();
  await expect(guide).toHaveCount(0);
  await page.locator("summary").tap();
  await page.getByText("Create & study guide").tap();
  await expect(guide).toContainText("1 / 16");
  await guide.locator(".driver-popover-close-btn").tap();
  await expect(guide).toHaveCount(0);
});

test("Support, credits, privacy and deletion instructions fit phone and iPad", async ({page}) => {
  for (const [width, height] of [[320,568],[430,932],[844,390],[768,1024]]) {
    await page.setViewportSize({width,height});
    await page.goto("/login");
    await expect(page.locator("#login-email")).toBeVisible();
    for (const name of ["Privacy policy", "Delete account", "Support", "Dictionary sources and licenses"]) {
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await page.getByRole("link",{name, exact:true}).tap();
    }
    await expect(page.getByRole("heading",{name:"Dictionary sources and licenses"})).toBeVisible();
    await page.getByText("Back to support").tap();
    await expect(page.getByText("HSK Learner support")).toBeVisible();
  }
});
