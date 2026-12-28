import { test, expect, type Locator, type Page } from "@playwright/test";
import type { VocabItem } from "../src/types";

const seedWords: VocabItem[] = [
  { level: 1, vocabId: 1, status: "learnt" },
  { level: 1, vocabId: 2, status: "skipped" },
];

async function guest(page: Page, items?: VocabItem[], setName = "Saved words") {
  await dashboard(page, items ? [{ id: "guest-legacy", name: setName, items }] : []);
}

interface GuestSet {
  id: string;
  name: string;
  items: VocabItem[];
  subsetSize?: number;
  createdAt?: string;
  lastAccessedAt?: string;
}

// Model an installed 1.0.1 guest opening an updated app, without invoking
// Firebase, signed-in accounts, or any of the current app's write helpers.
async function dashboard(page: Page, sets: GuestSet[]) {
  await page.route("**/*", (route) => {
    const { hostname } = new URL(route.request().url());
    return hostname === "127.0.0.1" ? route.continue() : route.abort();
  });
  await page.goto("/credits.html");
  await page.evaluate(async (sets) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("hsk-offline-v1", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("sets", { keyPath: "id" });
        request.result.createObjectStore("meta");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(["meta", "sets"], "readwrite");
    const meta = tx.objectStore("meta");
    const now = "2026-10-05T12:00:00.000Z";
    meta.put(true, "guestSession");
    meta.put({
      displayName: "Guest", characterType: "simplified", pageSize: 50, visibleFields: ["pinyin", "meaning"],
      flashcardFrontFields: ["character"], flashcardBackFields: ["character", "pinyin", "meaning"],
      onboardingComplete: true, hasSeenCreateSetTutorial: true,
      occupation: null, targetLevels: [], createdAt: now, updatedAt: now,
    }, "preferences");
    for (const set of sets) tx.objectStore("sets").put({
      shuffled: false, subsetSize: null,
      lastAccessedAt: null, lastDeckPage: null, createdAt: now, updatedAt: now,
      ...set,
    });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, sets);
  await page.goto("/dashboard");
  await expect(page.locator(sets.length ? ".recent-panel" : ".placeholder").first()).toBeVisible();
}

const setField = (panel: Locator, label: string) => panel.locator(".retro-table tr")
  .filter({ has: panel.page().getByText(label, { exact: true }) }).locator("td:last-child");

async function stored(page: Page): Promise<VocabItem[][]> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open("hsk-offline-v1");
    request.onsuccess = () => {
      const db = request.result;
      const result = db.transaction("sets").objectStore("sets").getAll();
      result.onsuccess = () => { db.close(); resolve(result.result.map((s) => s.items)); };
      result.onerror = () => reject(result.error);
    };
    request.onerror = () => reject(request.error);
  }));
}

const tour = (page: Page, id: string) => page.locator(`[data-tour="${id}"]`);
const noOverflow = async (page: Page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
};

async function begin(page: Page, name: string) {
  await tour(page, "create-btn").click();
  await page.locator("#set-name").fill("   ");
  await expect(tour(page, "name-next")).toBeDisabled();
  await page.locator("#set-name").fill(name);
  await tour(page, "name-next").click();
  await expect(tour(page, "levels-next")).toBeDisabled();
}

test("browse only → three words → review → back → save → dashboard → cancel and confirm deletion", async ({ page }) => {
  await guest(page);
  await begin(page, " My three ");
  await tour(page, "level-1-browse").click();
  const boxes = page.locator(".vocab-row input");
  for (let n = 0; n < 3; n++) await boxes.nth(n).check();
  await expect(tour(page, "level-1-check")).toHaveJSProperty("indeterminate", true);
  await tour(page, "level-1-browse").click();
  await expect(page.locator(".selection-count")).toContainText("3 words from 1 level");
  await expect(tour(page, "levels-next")).toBeEnabled();
  await tour(page, "level-2-check").check();
  await expect(page.locator(".selection-count")).toContainText("200 words from 2 levels");
  await tour(page, "level-2-check").uncheck();
  await tour(page, "levels-next").click();
  await boxes.first().uncheck();
  await expect(page.locator(".selection-count")).toContainText("2 words from 1 level");
  await page.locator(".vocab-row").first().click();
  await expect(page.locator(".selection-count")).toContainText("3 words from 1 level");
  await page.locator(".step-actions button").first().click();
  await expect(tour(page, "level-1-check")).toHaveJSProperty("indeterminate", true);
  await tour(page, "levels-next").click();
  await tour(page, "review-next").click();
  await expect(page.getByText(/saved on this device/)).toBeVisible();
  await tour(page, "create-set-btn").click();
  await expect(page.locator(".vocab-card")).toHaveCount(3);
  await expect(page.locator(".vocab-card .vocab-char")).toHaveText(["爱", "八", "爸爸"]);
  expect(await stored(page)).toEqual([[1, 2, 3].map(vocabId => ({ level: 1, vocabId, status: "unlearned" }))]);
  await page.locator(".back-link").click();
  const panel = page.locator(".recent-panel");
  await expect(panel).toHaveCount(1);
  await expect(panel.locator("h3 a")).toHaveText("My three");
  await expect(page.getByText("My three", { exact: true })).toHaveCount(1);
  await expect(page.locator(".sets-table, .set-name-cell")).toHaveCount(0);
  await expect(setField(panel, "Items")).toHaveText("3");
  await expect(setField(panel, "Learnt")).toHaveText("0 / 3 (0%)");
  const remove = panel.getByRole("button", { name: "Delete My three" });
  page.once("dialog", (dialog) => dialog.dismiss());
  await remove.click();
  await page.reload();
  await expect(remove).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await remove.click();
  await expect(page.locator(".placeholder")).toBeVisible();
  await page.reload();
  await expect(page.locator(".placeholder")).toBeVisible();
  await expect(panel).toHaveCount(0);
  expect(await stored(page)).toEqual([]);
});

test("dashboard shows one panel per set, ordered by access with unopened sets last", async ({ page }) => {
  const createdAt = "2024-01-02T12:00:00.000Z";
  const lastAccessedAt = "2024-05-20T12:00:00.000Z";
  const three: VocabItem[] = [...seedWords, { level: 1, vocabId: 3, status: "unlearned" }];
  await dashboard(page, [
    { id: "guest-a", name: "Unopened", items: seedWords },
    { id: "guest-b", name: "Same name", items: seedWords, createdAt, lastAccessedAt: "2024-02-01T12:00:00.000Z" },
    { id: "guest-c", name: "Same name", items: three, subsetSize: 1, createdAt, lastAccessedAt },
    { id: "guest-d", name: "Middle", items: seedWords, createdAt, lastAccessedAt: "2024-04-08T12:00:00.000Z" },
  ]);
  const panels = page.locator(".recent-panel");
  const headings = panels.locator("h3 a");
  const panelFor = (id: string) => panels.filter({ has: page.locator(`h3 a[href="/sets/${id}"]`) });
  const order = async (...ids: string[]) => {
    await expect(panels).toHaveCount(ids.length);
    await expect(headings).toHaveCount(ids.length);
    for (const [index, id] of ids.entries()) {
      await expect(headings.nth(index)).toHaveAttribute("href", `/sets/${id}`);
      await expect(panels.nth(index).locator(".set-actions-row").getByRole("link", { name: /Study this set/ }))
        .toHaveAttribute("href", `/sets/${id}`);
    }
  };
  await order("guest-c", "guest-d", "guest-b", "guest-a");
  await expect(headings).toHaveText(["Same name", "Middle", "Same name", "Unopened"]);
  await expect(page.locator(".user-info span")).toContainText("4 learnt · 4 skipped across 4 sets");
  await expect(page.locator(".sets-table, .set-name-cell")).toHaveCount(0);
  const latest = panelFor("guest-c");
  const dates = await page.evaluate(values => values.map(value => new Date(value).toLocaleDateString()), [createdAt, lastAccessedAt]);
  await expect(setField(latest, "Items")).toHaveText("3");
  await expect(setField(latest, "Learnt")).toHaveText("1 / 3 (33%)");
  await expect(setField(latest, "Skipped")).toHaveText("1");
  await expect(setField(latest, "Days learnt")).toHaveText("1/2");
  await expect(setField(latest, "Created")).toHaveText(dates[0]);
  await expect(setField(latest, "Last accessed")).toHaveText(dates[1]);
  await expect(setField(panelFor("guest-a"), "Last accessed")).toHaveText("never");
  await expect(setField(panelFor("guest-a"), "Days learnt")).toHaveText("—");
  await noOverflow(page);

  await panelFor("guest-b").locator("h3 a").click();
  await expect(page).toHaveURL(/\/sets\/guest-b$/);
  await expect(page.locator(".vocab-card")).toHaveCount(2);
  await page.locator(".back-link").click();
  await order("guest-b", "guest-c", "guest-d", "guest-a");

  await panelFor("guest-a").getByRole("link", { name: /Study this set/ }).click();
  await expect(page).toHaveURL(/\/sets\/guest-a$/);
  await expect(page.locator(".vocab-card")).toHaveCount(2);
  await page.locator(".back-link").click();
  await order("guest-a", "guest-b", "guest-c", "guest-d");

  // The other same-named set must keep its own progress across deletion and reload.
  page.once("dialog", dialog => dialog.accept());
  await panelFor("guest-b").getByRole("button", { name: "Delete Same name" }).click();
  await expect(panels).toHaveCount(3);
  await page.reload();
  await order("guest-a", "guest-c", "guest-d");
  await expect(page.locator(".user-info span")).toContainText("3 learnt · 3 skipped across 3 sets");
  await expect(setField(latest, "Items")).toHaveText("3");
  await expect(setField(latest, "Learnt")).toHaveText("1 / 3 (33%)");
});

test("an unreadable set keeps its own panel and does not hide working sets", async ({ page }) => {
  await dashboard(page, [
    { id: "guest-invalid", name: "Damaged", items: [{ level: 1, vocabId: 0, status: "learnt" }] },
    { id: "guest-good", name: "Working", items: seedWords },
  ]);
  await expect(page.locator(".recent-panel")).toHaveCount(2);
  const damaged = page.locator(".recent-panel").filter({ hasText: "Damaged" });
  await expect(damaged.locator(".error")).toContainText("invalid word");
  await expect(damaged.getByRole("link")).toHaveCount(0);
  await expect(damaged.getByRole("button", { name: "Delete Damaged" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Working" })).toHaveAttribute("href", "/sets/guest-good");
  await expect(page.locator(".user-info span")).toContainText("1 learnt · 1 skipped across 2 sets");
});

test("all levels create 10,057 unique words, review paging and filtered actions stay bounded", async ({ page }) => {
  await guest(page);
  await begin(page, "All levels");
  for (let n = 1; n <= 7; n++) await tour(page, `level-${n}-check`).check();
  await expect(page.locator(".selection-count")).toContainText("10057 words from 7 levels");
  await tour(page, "levels-next").click();
  await expect(page.locator(".vocab-row")).toHaveCount(50);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.locator(".pagination-controls span")).toHaveText("51–100 / 10057");
  await noOverflow(page);
  await page.locator("#vocab-search").fill("愛");
  await expect(page.locator(".vocab-row .vocab-char").first()).toHaveText("爱");
  await page.getByRole("button", { name: "Clear matches" }).click();
  await expect(page.locator(".vocab-row input:checked")).toHaveCount(0);
  await page.getByRole("button", { name: "Select matches" }).click();
  await page.locator("#vocab-search").fill("");
  await page.getByRole("button", { name: "Clear All" }).click();
  await expect(tour(page, "review-next")).toBeDisabled();
  await page.getByRole("button", { name: "Select All" }).click();
  await tour(page, "review-next").click();
  await tour(page, "create-set-btn").click();
  await expect(page.locator(".vocab-card")).toHaveCount(50);
  const [saved] = await stored(page);
  expect(saved).toHaveLength(10057);
  expect(new Set(saved.map(({ level, vocabId }) => `${level}:${vocabId}`)).size).toBe(10057);
  await page.reload();
  await expect(page.locator(".page-indicator")).toHaveText("Page 1 of 202");
});

test("adding from multiple levels keeps prior choices, excludes existing words and preserves grades", async ({ page }) => {
  await guest(page, seedWords);
  await page.getByRole("link", { name: "Saved words" }).click();
  await tour(page, "add-vocab-btn").click();
  const dialog = page.getByRole("dialog", { name: "Add vocabulary" });
  await dialog.getByText("HSK 1", { exact: true }).first().click();
  await expect(dialog.locator(".vocab-char").first()).toHaveText("爸爸");
  await dialog.locator(".vocab-row input").first().check();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await stored(page)).toEqual([seedWords]);
  await tour(page, "add-vocab-btn").click();
  await dialog.locator(".level-chip input").nth(0).check();
  await dialog.locator(".vocab-row input").first().check();
  await dialog.locator(".level-chip input").nth(1).check();
  await dialog.getByRole("searchbox").fill("啊");
  await dialog.locator(".vocab-row input").first().check();
  await expect(dialog.getByRole("button", { name: "Add 2 items" })).toBeEnabled();
  await dialog.locator(".level-chip input").nth(1).uncheck();
  await expect(dialog.getByRole("button", { name: "Add 1 item" })).toBeEnabled();
  await dialog.locator(".level-chip input").nth(1).check();
  await dialog.getByRole("searchbox").fill("啊");
  await dialog.locator(".vocab-row input").first().check();
  await dialog.getByRole("button", { name: "Add 2 items" }).click();
  await expect(page.locator(".vocab-card")).toHaveCount(4);
  await expect(page.locator(".save-indicator")).toContainText("Saved");
  expect(await stored(page)).toEqual([[
    ...seedWords, { level: 1, vocabId: 3, status: "unlearned" }, { level: 2, vocabId: 295, status: "unlearned" },
  ]]);
  await page.reload();
  await expect(page.locator(".vocab-card")).toHaveCount(4);
  await expect(page.locator(".status-learnt .vocab-char")).toHaveText("爱");
  await expect(page.locator(".status-skipped .vocab-char")).toHaveText("八");
});

test("duplicate legacy words, list status transitions, filters, empty set and re-add survive reload", async ({ page }) => {
  await guest(page, [...seedWords, { ...seedWords[0], status: "unlearned" }]);
  await expect(setField(page.locator(".recent-panel"), "Items")).toHaveText("2");
  await page.getByRole("link", { name: "Saved words" }).click();
  await expect(page.locator(".vocab-card")).toHaveCount(2);
  const first = page.locator(".vocab-card").filter({ hasText: "爱" });
  await first.locator(".tri-slot.learnt").click();
  await expect(first.locator(".tri-slot.learnt")).toHaveAttribute("aria-pressed", "true");
  await page.locator(".filter-bar button").nth(2).click();
  await expect(page.locator(".vocab-card")).toHaveCount(1);
  await first.locator(".tri-slot.skipped").click();
  await expect(page.getByText("No matching words.")).toBeVisible();
  await page.locator(".filter-bar button").nth(3).click();
  await expect(page.locator(".vocab-card")).toHaveCount(2);
  await first.locator(".tri-slot.unlearned").click();
  await page.locator(".filter-bar button").first().click();
  await expect(first.locator(".tri-slot.unlearned")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".vocab-card")).toHaveCount(2);
  for (let n = 0; n < 2; n++) await page.locator(".remove-link").first().click();
  await expect(page.getByText(/Use Add vocab/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Use Add vocab/)).toBeVisible();
  expect(await stored(page)).toEqual([[]]);
  await tour(page, "add-vocab-btn").click();
  await page.locator(".level-chip input").first().check();
  await page.locator(".vocab-row input").first().check();
  await page.getByRole("button", { name: "Add 1 item" }).click();
  await expect(page.locator(".vocab-card")).toHaveCount(1);
});

test("unavailable file can retry and delayed results cannot enter the wrong level on a small screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await guest(page);
  await begin(page, "Slow load");
  await page.route("**/data/1.min.json", (route) => route.fulfill({ status: 503 }), { times: 1 });
  await tour(page, "level-1-check").check();
  await expect(page.getByRole("alert")).toContainText("503");
  await expect(tour(page, "levels-next")).toBeDisabled();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator(".selection-count")).toContainText("294 words");
  const release = Promise.withResolvers<void>();
  const requested = Promise.withResolvers<void>();
  await page.route("**/data/7.min.json", async (route) => {
    requested.resolve();
    await release.promise;
    await route.continue();
  });
  await tour(page, "level-7-browse").click();
  await requested.promise;
  await tour(page, "level-2-browse").click();
  await expect(page.locator(".vocab-row .vocab-char").first()).toHaveText("啊");
  const response = page.waitForResponse("**/data/7.min.json");
  release.resolve();
  await (await response).finished();
  await expect(page.locator(".vocab-row .vocab-char").first()).toHaveText("啊");
  await page.locator(".vocab-row input").first().check();
  await expect(page.locator(".selection-count")).toContainText("295 words from 2 levels");
  await noOverflow(page);
});

test("long legacy guest names stay intact through grading, reload and dashboard return", async ({ page }) => {
  const name = "汉".repeat(98) + "𠮷中文";
  await guest(page, seedWords, name);
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.locator("h1")).toHaveText(name);
  await page.locator(".vocab-card").first().locator(".tri-slot.unlearned").click();
  await expect(page.locator(".save-indicator")).toContainText("Saved");
  await page.reload();
  await expect(page.locator("h1")).toHaveText(name);
  await expect(page.locator(".status-unlearned .vocab-char")).toHaveText("爱");
  await page.locator(".back-link").click();
  await expect(page.locator(".recent-panel h3 a")).toHaveText(name);
  await noOverflow(page);
});

test("recovery respects newer progress, deleted sets, signed-out sessions and import locks", async ({ page }) => {
  await guest(page, seedWords);
  await expect(page.locator(".recent-panel")).toBeVisible();
  for (const mode of ["stale", "locked", "signedOut", "latest"]) {
    await page.evaluate(async (mode) => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const open = indexedDB.open("hsk-offline-v1");
        open.onsuccess = () => resolve(open.result);
      });
      const tx = db.transaction("meta", "readwrite");
      const meta = tx.objectStore("meta");
      meta.put(mode !== "signedOut", "guestSession");
      if (mode === "locked") meta.put("pending-account", "importOwner");
      else meta.delete("importOwner");
      await new Promise<void>((resolve) => { tx.oncomplete = () => resolve(); });
      db.close();
      const updatedAt = mode === "stale" ? "2025-01-01T00:00:00.000Z" : "2026-10-06T00:00:00.000Z";
      sessionStorage.setItem("hsk-guest-pending-v1", JSON.stringify([
        { id: "removed", fields: { items: [] }, updatedAt },
        { id: "guest-legacy", fields: { items: [] }, updatedAt },
      ]));
    }, mode);
    await page.goto("/dashboard");
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("hsk-guest-pending-v1"))).toBeNull();
    expect(await stored(page)).toEqual([mode === "latest" ? [] : seedWords]);
  }
});

test("dashboard guide runs through name, level, individual word, review and new set", async ({ page }) => {
  await guest(page);
  await page.locator(".dashboard-help summary").click();
  await page.getByRole("button", { name: "Create & study guide" }).click();
  await expect(page.locator(".driver-popover")).toBeVisible();
  await tour(page, "create-btn").click();
  await page.locator("#set-name").fill("Guided");
  await page.locator(".driver-popover-next-btn").click();
  await tour(page, "name-next").click();
  await tour(page, "level-4-check").check();
  await tour(page, "level-5-browse").click();
  await page.locator(".vocab-row input").first().check();
  await page.locator(".driver-popover-next-btn").click();
  await expect(page.locator(".selection-count")).toContainText("973 words from 2 levels");
  await tour(page, "levels-next").click();
  await page.locator(".driver-popover-next-btn").click();
  await tour(page, "review-next").click();
  await tour(page, "create-set-btn").click();
  await expect(page.getByRole("heading", { name: "Guided" })).toBeVisible();
  await expect(page.locator(".driver-popover")).toContainText("Shuffle");
});

test("dashboard display guide opens settings, follows controls and closes only after save", async ({ page }) => {
  await guest(page);
  await page.locator(".dashboard-help summary").click();
  await page.getByRole("button", { name: "Settings & display guide" }).click();
  await tour(page, "open-settings").click();
  const next = page.locator(".driver-popover-next-btn");
  for (const target of ["character-type", "visible-fields", "page-size", "flashcard-front", "flashcard-back"]) {
    await expect(tour(page, target)).toHaveClass(/driver-active-element/);
    await next.click();
  }
  await expect(tour(page, "settings-save")).toHaveClass(/driver-active-element/);
  await tour(page, "settings-save").click();
  await expect(tour(page, "close-settings")).toHaveClass(/driver-active-element/);
  await tour(page, "close-settings").click();
  await expect(page.locator(".driver-popover")).toHaveCount(0);
});
