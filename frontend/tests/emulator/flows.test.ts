// From the repository root, with Java 21 and the Firebase CLI on PATH:
// firebase emulators:exec --config firebase.test.json --only auth,firestore --project demo-hsk 'cd frontend && npx --no-install tsx --test tests/emulator/flows.test.ts'
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "@playwright/test";
import { createServer } from "vite";

test("signed-in study with the local Firebase emulators", { timeout: 120_000 }, async t => {
  assert.equal(process.env.GCLOUD_PROJECT, "demo-hsk");
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
  process.env.VITE_USE_EMULATORS = "true";
  process.env.VITE_ADS_MODE = "test";
  const server = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false,
    envDir: "tests/emulator",
    cacheDir: "node_modules/.vite-emulator",
    optimizeDeps: { entries: ["tests/emulator/scenarios.ts"] },
    server: { host: "127.0.0.1", port: 0 },
    plugins: [{
      name: "isolated-emulator-page",
      configureServer(vite) {
        vite.middlewares.use("/test", (_request, response) => {
          response.setHeader("Content-Type", "text/html");
          response.setHeader("Content-Security-Policy",
            "default-src 'self'; worker-src 'self' blob:; connect-src 'self' http://127.0.0.1:9099 http://127.0.0.1:8080");
          response.end('<main id="app"></main>');
        });
      },
    }],
    logLevel: "error",
  });
  t.after(() => server.close());
  await server.listen();
  const origin = new URL(server.resolvedUrls!.local[0]).origin;
  const browser = await (process.env.TEST_BROWSER === "webkit" ? webkit : chromium).launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(origin + "/test");

  const run = (action: keyof typeof import("./scenarios")) =>
    page.evaluate(async name => {
      const path = "/tests/emulator/scenarios.ts";
      return (await import(path))[name]();
    }, action);
  const sequence = [
    ["register", "guest import, email registration, profile creation and exact field limits"],
    ["persistence", "auth and Firestore survive a fresh browser load"],
    ["study", "duplicate words, repeated grading, overlapping patches and an offline edit"],
    ["concurrent", "independent edits, rapid undo, offline visibility and per-account isolation"],
    ["reconnect", "queued grades survive reload and merge on reconnect without recreating deleted sets"],
    ["allLevels", "create, edit, reload and delete a deck with every bundled word"],
    ["rules", "reject invalid profile and set updates without damaging the saved copy"],
    ["identity", "sign-out, cross-account isolation and interrupted guest import recovery"],
    ["reset", "invalid credentials and password reset with the local out-of-band code"],
  ] as const;
  for (const [action, title] of sequence) {
    if (action === "persistence" || action === "reconnect") await page.reload();
    let passed = false;
    await t.test(title, async () => { await run(action); passed = true; });
    if (!passed) return;
  }
  await t.test("signed-in buttons save one grade, finish a repeat review and recover from a sync failure", async () => {
    await run("mountStudy");
    const grade = async (label: string) => {
      await page.getByRole("button", { name: "Reveal answer" }).click();
      await page.locator('[data-tour="fc-' + label + '"]').click();
    };
    await grade("learnt");
    await page.getByText("Saved.", {exact: true}).waitFor();
    await run("checkGrade");
    await page.getByRole("button", { name: "(Learnt 1)" }).click();
    await grade("learnt");
    await page.getByRole("heading", {name: "Review complete"}).waitFor();
    await page.getByRole("button", {name: /Redo/}).click();
    await run("checkGrade");
    await grade("notlearnt");
    await page.getByRole("button", {name: /Back to set/}).click();
    await page.getByText("Saved.", {exact: true}).waitFor();
    await page.getByRole("button", { name: /Flashcards/ }).click();
    // Force a failure between the durable local commit and Firestore.
    await run("interruptCommit");
    await grade("learnt");
    await page.getByText(/Simulated interruption/).waitFor();
    await page.evaluate(() => Reflect.deleteProperty(navigator, "locks"));
    await page.getByRole("button", { name: "(Learnt 1)" }).click();
    await grade("notlearnt");
    await page.getByRole("button", {name: /Back to set/}).click();
    await page.getByText("Saved.", {exact: true}).waitFor();
    await run("checkUndo");
  });
  await t.test("signed-in dashboard shows one copy and deletes only the selected set", async () => {
    await page.getByRole("link", { name: /Back to Dashboard/ }).click();
    const name = page.getByText("Button test", { exact: true });
    await name.waitFor();
    const card = page.locator(".recent-panel").filter({ has: name });
    const remove = card.getByRole("button", { name: "Delete Button test" });
    await remove.waitFor();
    assert.equal(await name.count(), 1);
    page.once("dialog", dialog => dialog.accept());
    await remove.click();
    await name.waitFor({ state: "detached" });
    await run("checkDashboardDeletion");
    await page.reload();
    await run("persistence");
  });
  await t.test("cancel and confirm account deletion in the actual settings component", async () => {
    await run("mountSettings");
    const remove = page.getByRole("button", { name: "Delete account and study data" });
    page.once("dialog", dialog => dialog.dismiss());
    await remove.click();
    await run("profileExists");
    page.once("dialog", dialog => dialog.accept());
    await remove.click();
    await page.getByText("Signed out", { exact: true }).waitFor({ timeout: 10_000 });
    await run("deletionComplete");
  });
  // Exercise the iOS branch of the real login form. Only the native SDK response
  // is mocked using Firebase's local emulator format for Google and Apple IDs.
  await page.addInitScript(() => {
    const methods = ["signOut", "signInWithApple", "signInWithGoogle", "revokeAccessToken"];
    const ads = ["initialize", "requestConsentInfo", "showPrivacyOptionsForm", "showBanner", "removeBanner"];
    let authorizationCode: string | undefined;
    Object.assign(window, {
      CapacitorCustomPlatform: { name: "ios" },
      Capacitor: {
        PluginHeaders: [{
          name: "FirebaseAuthentication",
          methods: methods.map(name => ({ name, rtype: "promise" })),
        }, {name: "AdMob", methods: ads.map(name => ({name, rtype: "promise"}))}],
        async nativePromise(plugin: string, method: string, args?: { skipNativeAuth?: boolean; token?: string }) {
          if (plugin === "AdMob" && ads.includes(method)) {
            sessionStorage.adCalls = (sessionStorage.adCalls ?? "") + method + " ";
            if (method === "requestConsentInfo") {
              if (!sessionStorage.adStatus) throw new Error("Consent service unavailable");
              return {canRequestAds: sessionStorage.adStatus === "allowed", status: "UNKNOWN"};
            }
            if (method === "showBanner") sessionStorage.banner = JSON.stringify(args);
            return;
          }
          if (plugin !== "FirebaseAuthentication" || !methods.includes(method))
            throw new Error("Unexpected native call");
          if (method === "signOut") {
            if (authorizationCode) sessionStorage.closed = sessionStorage.scenario;
            authorizationCode = undefined;
            return;
          }
          if (method === "signInWithApple" && args?.skipNativeAuth === false) {
            authorizationCode = crypto.randomUUID();
            const uid = sessionStorage.scenario === "mismatch" ? "other-user" : sessionStorage.owner;
            const credential = sessionStorage.scenario === "missing" ? {} : { authorizationCode };
            return { user: { uid }, credential };
          }
          if (method === "revokeAccessToken") {
            if (!authorizationCode || args?.token !== authorizationCode)
              throw new Error("Revocation requires a signed-in native user and fresh code");
            sessionStorage.revoked = sessionStorage.scenario;
            if (sessionStorage.scenario === "offline") throw new Error("Revocation unavailable");
            return;
          }
          const sub = crypto.randomUUID();
          const idToken = JSON.stringify({ sub, email: sub + "@example.test", email_verified: true });
          const nonce = crypto.randomUUID();
          if (!sessionStorage.retry) {
            sessionStorage.retry = "1";
            return method === "signInWithApple" ? { credential: { idToken } } : {};
          }
          return { credential: { idToken, nonce } };
        },
      },
    });
  });
  await t.test("simulated AdMob failure, consent denied, test banner enabled and removal when paused", async () => {
    await page.reload();
    await run("mountAdSettings");
    await page.getByRole("button", { name: "Advertising privacy choices" }).click();
    await page.getByRole("alert").filter({hasText: "privacy choices are unavailable"}).waitFor();
    await page.locator(".ad-space").waitFor({state: "detached"});
    for (const status of ["denied", "allowed"]) {
      await page.getByRole("button", {name: "Pause"}).click();
      await page.waitForFunction(() => sessionStorage.adCalls.includes("removeBanner"));
      assert.equal(await page.evaluate(() => !!sessionStorage.banner), false);
      await page.evaluate(value => { sessionStorage.adCalls = ""; sessionStorage.adStatus = value; }, status);
      await page.getByRole("button", {name: "Study", exact: true}).click();
      await page.waitForFunction(() => sessionStorage.adCalls.includes("requestConsentInfo"));
    }
    await page.waitForFunction(() => !!sessionStorage.banner);
    const banner = await page.evaluate(() => JSON.parse(sessionStorage.banner));
    assert.equal(banner.isTesting, true);
    assert.equal(banner.npa, true);
    assert.equal(banner.position, "BOTTOM_CENTER");
    const viewport = page.viewportSize()!;
    await page.evaluate(() => { sessionStorage.adCalls = ""; });
    await page.setViewportSize({width: 844, height: 390});
    await page.waitForFunction(() => sessionStorage.adCalls.includes("removeBanner"));
    await page.locator(".ad-space").waitFor({ state: "detached" });
    assert.ok(!await page.evaluate(() => sessionStorage.adCalls.includes("showBanner")));
    await page.evaluate(() => { sessionStorage.adCalls = ""; });
    await page.setViewportSize({width: 390, height: 844});
    await page.waitForFunction(() => sessionStorage.adCalls.includes("showBanner"));
    await page.locator(".ad-space").waitFor();
    await page.getByRole("button", { name: "Pause" }).click();
    await page.waitForFunction(() => sessionStorage.adCalls.includes("removeBanner"));
    await page.setViewportSize(viewport);
  });
  for (const provider of ["Google", "Apple"]) {
    await t.test(provider + " button, incomplete native response, retry and automatic guest sync", async () => {
      await page.reload();
      await run("mountLogin");
      const button = page.getByRole("button", { name: "Sign in with " + provider });
      await button.click();
      await page.getByRole("alert").filter({ hasText: provider + " did not finish" }).waitFor();
      await button.click();
      await page.getByText(provider.toLowerCase() + ".com", { exact: true }).waitFor();
      await run("checkLoginImport");
    });
  }
  await page.reload();
  await run("mountSettings");
  for (const scenario of ["mismatch", "missing", "offline", "success"]) {
    await t.test("Apple account deletion with simulated native revocation: " + scenario, async () => {
      await page.evaluate(value => { sessionStorage.scenario = value; }, scenario);
      page.once("dialog", dialog => dialog.accept());
      await page.getByRole("button", { name: "Delete account and study data" }).click();
      await page.waitForFunction(() => sessionStorage.closed === sessionStorage.scenario);
      const revoked = await page.evaluate(() => sessionStorage.revoked === sessionStorage.scenario);
      assert.equal(revoked, scenario === "offline" || scenario === "success");
      if (scenario === "success") {
        await page.getByText("Signed out", { exact: true }).waitFor();
        await run("noCloudData");
      } else {
        await page.getByRole("alert").waitFor();
        await run("appleProfileIntact");
      }
    });
  }
  await t.test("registration form catches mismatched passwords then syncs guest progress", async () => {
    await page.reload();
    await run("mountLogin");
    await page.locator("#reg-email").fill(crypto.randomUUID() + "@example.test");
    const password = crypto.randomUUID();
    await page.locator("#reg-password").fill(password);
    await page.locator("#reg-confirm").fill(password + "x");
    const register = page.getByRole("button", { name: /Register/ });
    await register.click();
    await page.getByRole("alert").filter({ hasText: "do not match" }).waitFor();
    await page.locator("#reg-confirm").fill(password);
    await register.click();
    await page.getByText("password", { exact: true }).waitFor();
    await run("checkLoginImport");
  });
  assert.deepEqual(errors, []);
});
