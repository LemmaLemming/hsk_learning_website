import { expect, test, type Page } from "@playwright/test";
import type { VocabItem, VocabStatus } from "../src/types";

const unlearned = (n: number): VocabStatus[] => Array(n).fill("unlearned");
const filters = { all: "ALL", unlearned: "Unlearned", learnt: "Learnt", skipped: "Skipped" };
const suffix = "/sets/guest-study";
test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort()
  );
});

interface Fixture {
  labels: VocabStatus[];
  size?: number | null;
  lastPage?: number;
  ids?: number[];
  tutorial?: boolean;
  front?: string[];
  back?: string[];
}

async function openStudy(page: Page, options: Fixture) {
  // Same-origin blank page. Seed only the isolated Playwright context's
  // guest database, with the schema and keys used by the shipping app.
  await page.route("**/study-fixture", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto("/study-fixture");
  await page.evaluate(async ({ labels, size = 2, lastPage = 0, ids, tutorial, front, back }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("hsk-offline-v1", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("meta");
        request.result.createObjectStore("sets", { keyPath: "id" });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction(["meta", "sets"], "readwrite");
    const createdAt = "2026-10-05T12:00:00.000Z";
    tx.objectStore("meta").put(true, "guestSession");
    tx.objectStore("meta").put({
      displayName: "Guest", characterType: "simplified", visibleFields: ["pinyin", "meaning"],
      flashcardFrontFields: front ?? ["character"], flashcardBackFields: back ?? ["pinyin", "meaning"],
      pageSize: 10, onboardingComplete: true, occupation: null, targetLevels: [1],
      hasSeenCreateSetTutorial: !tutorial, createdAt, updatedAt: createdAt,
    }, "preferences");
    tx.objectStore("sets").put({
      id: "guest-study", name: "Study test", createdAt, updatedAt: createdAt, lastAccessedAt: null,
      lastDeckPage: lastPage, subsetSize: size, shuffled: false,
      items: labels.map((status, index) => ({ level: 1, vocabId: ids?.[index] ?? index + 1, status })),
    });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, options);
  await page.goto(suffix);
  await expect(page.getByRole("heading", { name: "Study test" })).toBeVisible();
}

async function saved(page: Page) {
  return page.evaluate(async () => new Promise<{
    items: VocabItem[]; lastDeckPage: number; subsetSize: number | null; updatedAt: string;
  }>((resolve, reject) => {
    const request = indexedDB.open("hsk-offline-v1", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction("sets").objectStore("sets").get("guest-study");
      read.onerror = () => reject(read.error);
      read.onsuccess = () => { resolve(read.result); db.close(); };
    };
  }));
}

const filterButton = (page: Page, filter: keyof typeof filters) =>
  page.locator(".filter-link").filter({ hasText: filters[filter] });
const card = (page: Page) => page.locator(".flashcard-wrapper");
const nextCard = (page: Page) => page.getByRole("button", { name: "Next card" });
const prevCard = (page: Page) => page.getByRole("button", { name: "Previous card" });
const nextPage = (page: Page) => page.locator(".pagination-controls button").last();
const prevPage = (page: Page) => page.locator(".pagination-controls button").first();

async function front(page: Page, character: string) {
  await expect(card(page)).toHaveText(character);
  await expect(card(page)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".flashcard-face.back")).toHaveCount(0);
  await expect(page.locator(".flashcard-actions")).toHaveCount(0);
}

async function grade(page: Page, status: VocabStatus) {
  await card(page).tap();
  await expect(page.locator(".flashcard-face.back")).toBeVisible();
  await page.locator(`.flashcard-status-btn.${status}`).tap();
  await expect(page.locator(".flashcard-face.back")).toHaveCount(0);
}

test("Navigation never mounts the next answer, including during the previous card's flip", async ({ page }) => {
  await openStudy(page, { labels: unlearned(4), size: 3 });
  await front(page, "爱");
  await expect(prevCard(page)).toBeDisabled();
  await card(page).tap();
  await expect(page.locator(".flashcard-face.back")).toContainText("ài");
  await nextCard(page).tap();
  await front(page, "八");

  for (const [button, character] of [[prevCard(page), "爱"], [nextCard(page), "八"]] as const) {
    await card(page).press("Enter");
    const frames = await button.evaluate(async (element) => {
      (element as HTMLButtonElement).click();
      const samples = [];
      for (let i = 0; i < 8; i++) {
        await new Promise(requestAnimationFrame);
        const card = document.querySelector(".flashcard-wrapper")!;
        samples.push([card.textContent, !!card.querySelector(".back"), getComputedStyle(card).transform]);
      }
      return samples;
    });
    for (const frame of frames) expect(frame).toEqual([character, false, "none"]);
    await front(page, character);
  }
  await nextCard(page).tap();
  await expect(nextCard(page)).toBeDisabled();
  await card(page).press("Space");
  await card(page).press("Space");
  await front(page, "爸爸");
  await card(page).tap();
  await nextPage(page).tap();
  await front(page, "吧");
  await expect(nextPage(page)).toBeDisabled();
  await prevPage(page).tap();
  await front(page, "爱");
  expect((await saved(page)).items.map((item) => item.status)).toEqual(unlearned(4));
});

for (const filter of ["learnt", "skipped"] as const) {
  test(`Already ${filter} → same label completes, repeats and returns without rewriting progress`, async ({ page }) => {
    await openStudy(page, { labels: [filter] });
    await filterButton(page, filter).tap();
    await front(page, "爱");
    const before = await saved(page);
    await grade(page, filter);
    await expect(page.getByRole("dialog")).toContainText("Review complete");
    await page.getByRole("button", { name: /Redo/ }).tap();
    await front(page, "爱");
    await grade(page, filter);
    await page.getByRole("button", { name: /Back to set/ }).tap();
    await expect(page.locator(`.vocab-card.status-${filter}`)).toHaveCount(1);
    expect(await saved(page)).toEqual(before);
    await page.reload();
    await filterButton(page, filter).tap();
    await front(page, "爱");
  });
}

test("All four filters handle each rating from a mixed set without changing unrelated records", async ({ page }) => {
  const statuses: VocabStatus[] = ["unlearned", "learnt", "skipped"];
  for (const filter of ["all", "learnt", "skipped", "unlearned"] as const) {
    for (const status of statuses) {
      await test.step(`${filter} → ${status}`, async () => {
        await openStudy(page, { labels: statuses, size: 3 });
        await filterButton(page, filter).tap();
        const index = filter === "all" ? 0 : statuses.indexOf(filter);
        await front(page, ["爱", "八", "爸爸"][index]);
        await grade(page, status);
        const expected = [...statuses];
        expected[index] = status;
        await expect.poll(async () => (await saved(page)).items.sort((a, b) => a.vocabId - b.vocabId)
          .map((item) => item.status)).toEqual(expected);
        if (filter === "all") await front(page, "八");
        else if (filter === "unlearned" && status === "unlearned") await front(page, "爱");
        else await expect(page.getByRole("dialog")).toContainText(/complete/i);
      });
    }
  }
});

test("Browse before grading, cycle a miss, replace a skip, redo the day, then continue", async ({ page }) => {
  await openStudy(page, { labels: unlearned(6) });
  await nextCard(page).tap();
  await front(page, "八");
  await grade(page, "learnt");
  await front(page, "爱");
  await grade(page, "skipped");
  await front(page, "爸爸");
  await grade(page, "unlearned");
  await front(page, "爸爸");
  await grade(page, "learnt");
  await expect(page.getByRole("dialog")).toContainText("Day 1 complete");
  await page.getByRole("button", { name: /Redo/ }).tap();
  await front(page, "八");
  await grade(page, "learnt");
  await grade(page, "learnt");
  await page.getByRole("button", { name: /Continue/ }).tap();
  await front(page, "吧");
  await grade(page, "unlearned");
  await front(page, "白天");
  await expect(filterButton(page, "skipped")).toContainText("1");
  await expect(filterButton(page, "learnt")).toContainText("2");
  await expect(filterButton(page, "unlearned")).toContainText("3");
  await expect.poll(async () => (await saved(page)).lastDeckPage).toEqual(1);
  await filterButton(page, "learnt").tap();
  await front(page, "八");
  await page.reload();
  await front(page, "吧");
  await expect(page.locator(".page-indicator")).toHaveText("Page 2 of 3");
});

test("Completing a shrinking Unlearned page never consumes or resets tomorrow's words", async ({ page }) => {
  await openStudy(page, { labels: unlearned(5) });
  await filterButton(page, "unlearned").tap();
  await grade(page, "learnt");
  await front(page, "八");
  await grade(page, "learnt");
  await expect(page.getByRole("dialog")).toContainText("Redo moves these words back to Unlearned.");
  await page.getByRole("button", { name: /Redo/ }).tap();
  await front(page, "爱");
  await expect(filterButton(page, "unlearned")).toContainText("5");
  await grade(page, "learnt");
  await grade(page, "learnt");
  await page.getByRole("button", { name: /Continue/ }).tap();
  await front(page, "爸爸");
  await grade(page, "learnt");
  await grade(page, "learnt");
  await page.getByRole("button", { name: /Continue/ }).tap();
  await front(page, "白天");
  await grade(page, "learnt");
  await page.getByRole("button", { name: /Back to set/ }).tap();
  await expect(page.locator(".vocab-card.status-learnt")).toHaveCount(5);
});

test("One-card skip cascade ends cleanly and the Skipped filter can restore words", async ({ page }) => {
  await openStudy(page, { labels: unlearned(3), size: 1 });
  for (const character of ["爱", "八", "爸爸"]) {
    await front(page, character);
    await grade(page, "skipped");
  }
  await expect(page.getByRole("button", { name: /Redo/ })).toHaveCount(0);
  await page.getByRole("button", { name: /Back to set/ }).tap();
  await expect(page.locator(".vocab-card.status-skipped")).toHaveCount(3);
  await page.reload();
  await expect(page.getByText(/No active words/)).toBeVisible();
  await filterButton(page, "skipped").tap();
  await grade(page, "unlearned");
  await page.getByRole("button", { name: /Continue/ }).tap();
  await front(page, "八");
  await filterButton(page, "all").tap();
  await front(page, "爱");
});

test("Saved day clamps on open, deck sizing validates, shuffle and mode changes clear the revealed face", async ({ page }) => {
  await openStudy(page, { labels: unlearned(5), lastPage: 999 });
  await front(page, "白天");
  await expect.poll(async () => (await saved(page)).lastDeckPage).toBe(2);
  await page.locator(".study-options summary").tap();
  for (const input of ["", "0", "-5", "2.5", "101"]) {
    await page.locator("#subset-size").fill(input);
    await page.locator("[data-tour=deck-size-go]").tap();
    await expect(page.getByRole("alert")).toContainText("whole number");
    expect((await saved(page)).subsetSize).toBe(2);
  }
  await page.locator("#subset-size").fill("3");
  await page.locator("[data-tour=deck-size-go]").tap();
  await front(page, "爱");
  await nextCard(page).tap();
  await card(page).tap();
  await page.locator(".study-options summary").tap();
  for (let i = 0; i < 2; i++) {
    await page.locator("[data-tour=shuffle-btn]").tap();
    await expect(prevCard(page)).toBeDisabled();
    await expect(page.locator(".flashcard-face.back")).toHaveCount(0);
    await nextCard(page).tap();
    await card(page).tap();
  }
  await page.getByRole("button", { name: /List view/ }).tap();
  await expect(page.locator(".vocab-card")).toHaveCount(5);
  await page.getByRole("button", { name: /Flashcards/ }).tap();
  await expect(prevCard(page)).toBeDisabled();
  await expect(page.locator(".flashcard-face.back")).toHaveCount(0);
  await expect.poll(async () => (await saved(page)).lastDeckPage).toBe(0);
});

test("List reorder on page 2 persists, removals clamp the last page and do not alter the first", async ({ page }) => {
  await openStudy(page, { labels: unlearned(12), size: null });
  await nextPage(page).tap();
  await expect(page.locator(".vocab-char")).toHaveText(["边", "便宜"]);
  const handle = page.locator(".drag-handle").first();
  await handle.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect(page.locator(".vocab-char")).toHaveText(["便宜", "边"]);
  await expect.poll(async () => (await saved(page)).items.map((item) => item.vocabId))
    .toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 11]);
  await page.locator(".tri-slot.learnt").first().tap();
  await expect(filterButton(page, "learnt")).toContainText("1");
  await page.locator(".remove-link").first().tap();
  await page.locator(".remove-link").first().tap();
  await expect(page.locator(".page-indicator")).toHaveCount(0);
  await expect(page.locator(".vocab-card")).toHaveCount(10);
  await expect(page.locator(".vocab-char").first()).toHaveText("爱");
});

test("Transient vocabulary error offers Retry, unmatched IDs survive progress edits", async ({ page }) => {
  await page.route("**/data/1.min.json", (route) => route.fulfill({ status: 503 }), { times: 1 });
  await openStudy(page, { labels: unlearned(3), ids: [1, 999999, 3] });
  await expect(page.getByRole("alert")).toContainText("503");
  await page.getByRole("button", { name: "Retry" }).tap();
  await front(page, "爱");
  await expect(page.getByRole("alert")).toContainText("unavailable vocabulary");
  await grade(page, "learnt");
  await front(page, "爸爸");
  await expect.poll(async () => (await saved(page)).items.map((item) => item.vocabId)).toEqual([1, 999999, 3]);
});

test("Custom faces and long text fit compact phone, landscape and tablet widths", async ({ page }) => {
  await openStudy(page, {
    labels: unlearned(3), ids: [142, 1, 2], front: ["pinyin"], back: ["character", "meaning", "classifiers"],
  });
  for (const [width, height] of [[320, 568], [844, 390], [768, 1024]]) {
    await page.setViewportSize({ width, height });
    await expect(card(page)).toContainText("Pinyin:ne");
    await expect(card(page)).not.toContainText("呢");
    await card(page).tap();
    await expect(page.locator(".flashcard-face.back")).toContainText("呢");
    await expect.poll(() => page.locator(".flashcard-face.back").evaluate((el) =>
      el.scrollHeight - el.clientHeight
    )).toBeLessThanOrEqual(1);
    await expect.poll(() => page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth
    )).toBeLessThanOrEqual(1);
    await card(page).tap();
    await expect(card(page)).toHaveAttribute("aria-pressed", "false");
  }
});

test("Study guide can add vocabulary, finish the label tour and stay dismissed after reload", async ({ page }) => {
  await openStudy(page, { labels: unlearned(2), size: null, tutorial: true });
  const guide = page.locator(".driver-popover");
  await expect(guide).toContainText("Keep current order");
  await guide.getByText("Keep current order").tap();
  await expect(guide).toContainText("Continue without adding");
  await page.locator("[data-tour=add-vocab-btn]").tap();
  const modal = page.getByRole("dialog", { name: "Add vocabulary" });
  await expect(modal).toContainText("Skip tour");
  await modal.getByText("HSK 1", { exact: true }).first().tap();
  await modal.getByRole("searchbox").fill("爸爸");
  await modal.locator(".vocab-row").filter({ hasText: "爸爸" }).first().tap();
  await modal.getByRole("button", { name: "Add 1 item", exact: true }).tap();
  await expect(guide).toContainText("deck size");
  await page.locator("#subset-size").fill("2");
  await page.locator("[data-tour=deck-size-go]").tap();
  await expect(guide).toContainText("Tap the card");
  await card(page).tap();
  await expect(guide).toContainText("Choose Learnt");
  await guide.getByText("Continue guide").tap();
  await expect(guide).toContainText("Skip removes");
  await guide.getByText("Continue guide").tap();
  await expect(guide).toContainText("Choose Not Learnt");
  await guide.getByText("Finish").tap();
  await expect(guide).toHaveCount(0);
  await expect(filterButton(page, "all")).toContainText("3");
  await page.reload();
  await front(page, "爱");
  await expect(guide).toHaveCount(0);
});

test("Empty set can be rebuilt with a new level. Cancel discards the selection.", async ({ page }) => {
  await openStudy(page, { labels: [], size: 1 });
  await expect(page.getByText(/Use Add vocab/)).toBeVisible();
  await page.locator(".study-options summary").tap();
  const modal = page.getByRole("dialog", { name: "Add vocabulary" });
  for (const save of [false, true]) {
    await page.locator("[data-tour=add-vocab-btn]").tap();
    await modal.getByText("HSK 2", { exact: true }).first().tap();
    await modal.locator(".vocab-row").first().tap();
    await modal.getByRole("button", { name: save ? "Add 1 item" : "Cancel", exact: true }).tap();
    await expect(filterButton(page, "all")).toContainText(save ? "1" : "0");
  }
  await expect(card(page)).toBeVisible();
  await expect.poll(async () => (await saved(page)).items.map((item) => item.level)).toEqual([2]);
  await page.reload();
  await expect(card(page)).toBeVisible();
});

test("Larger daily set restores on the last day and a filtered review never replaces the daily bookmark", async ({ page }) => {
  await openStudy(page, {
    size: 2, lastPage: 2, labels: ["learnt", "learnt", "learnt", "learnt", "unlearned", "skipped"],
  });
  await front(page, "白天");
  await filterButton(page, "learnt").tap();
  await nextPage(page).tap();
  await front(page, "爸爸");
  await grade(page, "learnt");
  await front(page, "吧");
  await filterButton(page, "all").tap();
  await front(page, "白天");
  expect((await saved(page)).lastDeckPage).toBe(2);
  await grade(page, "skipped");
  await page.getByRole("button", { name: /Back to set/ }).tap();
  await expect.poll(async () => (await saved(page)).lastDeckPage).toBe(1);
  await page.reload();
  await front(page, "爸爸");
});

test("List view is temporary, Remove split persists explicitly and preserves all labels", async ({ page }) => {
  await openStudy(page, { labels: ["learnt", "skipped", "unlearned"], size: 1, lastPage: 1 });
  await front(page, "爸爸");
  await expect(filterButton(page, "all")).toHaveText("(ALL active 2)");
  await page.locator(".study-options summary").tap();
  await page.getByRole("button", { name: /List view/ }).tap();
  await expect(filterButton(page, "all")).toHaveText("(ALL 3)");
  expect((await saved(page)).subsetSize).toBe(1);
  await page.getByRole("button", { name: /Remove split/ }).tap();
  await expect(page.locator(".save-indicator")).toContainText("Saved");
  expect((await saved(page)).lastDeckPage).toBeNull();
  expect((await saved(page)).subsetSize).toBeNull();
  await page.reload();
  await expect(page.locator(".vocab-card")).toHaveCount(3);
  expect((await saved(page)).items.map((item) => item.status)).toEqual(["learnt", "skipped", "unlearned"]);
  await page.locator("#subset-size").fill("2");
  await page.locator("[data-tour=deck-size-go]").tap();
  await front(page, "爱");
});

test("A failed local write can be retried without losing the grade", async ({ page }) => {
  await openStudy(page, { labels: unlearned(2) });
  await front(page, "爱");
  const importLock = (owner: string | null) => page.evaluate((owner) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("hsk-offline-v1", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("meta", "readwrite");
      if (owner) tx.objectStore("meta").put(owner, "importOwner");
      else tx.objectStore("meta").delete("importOwner");
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  }), owner);
  await importLock("test-lock");
  await grade(page, "learnt");
  await expect(page.locator(".save-indicator")).toContainText("Could not save");
  expect((await saved(page)).items[0].status).toBe("unlearned");
  await importLock(null);
  await page.getByRole("button", { name: "Retry save" }).tap();
  await expect(page.locator(".save-indicator")).toContainText("Saved");
  expect((await saved(page)).items[0].status).toBe("learnt");
});
