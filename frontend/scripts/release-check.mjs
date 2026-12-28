import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { loadEnv } from "vite";

const env = loadEnv("production", process.cwd(), "VITE_");
const text = path => readFileSync(path, "utf8");
const json = path => JSON.parse(text(path));
const plist = path => JSON.parse(execFileSync("plutil", ["-convert","json","-o","-",path], {encoding:"utf8"}));
const bundle = "app.hskflashcards.mobile";
const project = "hsk-learning-webapp";
const nativeApp = process.argv[2];
const native = nativeApp ?? "ios/App/App";
const version = json("package.json").version;
const build = "11";

assert.equal(env.VITE_ADS_MODE, "live", "Set VITE_ADS_MODE=live for a distribution archive");
assert.equal(env.VITE_FIREBASE_PROJECT_ID, project);
assert.ok(env.VITE_FIREBASE_APP_ID && env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_AUTH_DOMAIN);
assert.notEqual(env.VITE_USE_EMULATORS, "true");
const google = plist(join(native,"GoogleService-Info.plist"));
const info = plist(join(native,"Info.plist"));
assert.equal(google.BUNDLE_ID, bundle);
assert.equal(google.PROJECT_ID, project);
assert.equal(info.GADApplicationIdentifier, "ca-app-pub-5919867805404672~8557031840");
assert.equal(info.CFBundleDisplayName, "HSK Learner");
const resources = nativeApp ? join(nativeApp,"public") : "public";
const expected = [294,197,487,972,1547,1684,4876];
const keys = new Set();
for (const [i, count] of expected.entries()) {
  const file = (i+1)+".min.json";
  const canonical = json(join("../hsk_vocab_list", file));
  const entries = json(join(resources,"data", file));
  assert.deepEqual(entries, canonical);
  assert.equal(entries.length, count);
  for (const entry of entries) {
    assert.ok(entry.s && Number.isSafeInteger(entry.id));
    const key = (i+1) + ":" + entry.id;
    assert.ok(!keys.has(key));
    keys.add(key);
  }
  if (i === 3) {
    const chili = entries.find(e=>e.id === 1417);
    assert.equal(chili.s,"辣");
    assert.ok(!JSON.stringify(chili).includes("辢"));
  }
}
assert.equal(keys.size,10057);
if (nativeApp) {
  assert.equal(info.CFBundleIdentifier,bundle);
  assert.equal(info.CFBundleShortVersionString,version);
  assert.equal(info.CFBundleVersion,build);
  assert.ok(info.CFBundleURLTypes.some(t=>t.CFBundleURLSchemes.includes(google.REVERSED_CLIENT_ID)));
  const config = json(join(native,"capacitor.config.json"));
  assert.equal(config.appId,bundle);
  assert.equal(config.server.hostname,"localhost");
  assert.equal(config.server.iosScheme,"capacitor");
  assert.ok(!config.server.url);
  assert.ok(config.packageClassList.includes("AdMobPlugin"));
  assert.ok(config.packageClassList.includes("FirebaseAuthenticationPlugin"));
  assert.deepEqual(config.plugins.FirebaseAuthentication.providers.sort(),["apple.com","google.com"]);
  const assets = join(resources,"assets");
  const files = readdirSync(assets);
  const code = files.filter(f=>f.endsWith(".js")).map(f=>text(join(assets,f))).join("");
  assert.ok(code.includes(env.VITE_FIREBASE_APP_ID) && code.includes(env.VITE_FIREBASE_API_KEY), "Wrong Firebase web client");
  for (const marker of ["ca-app-pub-5919867805404672/3398852742","hsk-offline-v1","Next card","Review","Remove split","guestSession","showBanner","BOTTOM_CENTER"]) {
    assert.ok(code.includes(marker), "Missing " + marker);
  }
  assert.ok(code.includes("hsk-study-edits-v1"));
  assert.ok(code.includes("(max-height: 500px)"), "Missing short-screen banner guard");
  for (const marker of ["recent-panel", "Days learnt", "Study this set", "delete-link"])
    assert.ok(code.includes(marker), "Missing dashboard feature: " + marker);
  assert.ok(!code.includes("sets-table") && !code.includes("Pick Up Where You Left Off"),
    "Old duplicate dashboard still present");
  for (const marker of ["127.0.0.1:9099","demo-hsk","VITE_USE_EMULATORS"])
    assert.ok(!code.includes(marker), "Emulator marker in release bundle: " + marker);
  assert.match(code,/tagForUnderAgeOfConsent:(!0|true)/);
  assert.match(code,/tagForChildDirectedTreatment:(!1|false)/);
  assert.match(code,/npa:(!0|true)/);
  assert.match(code,/isTesting:(!1|false)/);
  assert.ok(existsSync(join(resources,"credits.html")));
  assert.ok(files.some(f=>f.endsWith(".woff2")));
  for (const file of readdirSync("dist/assets")) {
    assert.ok(readFileSync(join(assets,file)).equals(readFileSync(join("dist/assets",file))), "Stale asset: "+file);
  }
  assert.equal(text(join(resources,"index.html")),text("dist/index.html"));
  console.log("Native identity, version, both Firebase clients, callback, plugins, production banner, offline assets and compiled output match.");
}
console.log("HSK Learner", version, "("+build+")", keys.size, "unique level/word references verified.");
