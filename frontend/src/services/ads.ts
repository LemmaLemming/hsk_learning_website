import { Capacitor } from "@capacitor/core";
import { AdMob, AdmobConsentStatus, BannerAdPosition, BannerAdSize, MaxAdContentRating } from "@capacitor-community/admob";

const mode = import.meta.env.VITE_ADS_MODE;
const platform = Capacitor.getPlatform();
export const enabled = (platform === "ios" || platform === "android") &&
  (mode === "test" || mode === "live");
const bannerId = platform === "android"
  ? (mode === "test" ? "ca-app-pub-3940256099942544/6300978111" : "ca-app-pub-5919867805404672/9870113513")
  : (mode === "test" ? "ca-app-pub-3940256099942544/2934735716" : "ca-app-pub-5919867805404672/3398852742");
let started = false;
let queue = Promise.resolve();

function enqueue<T>(task: () => Promise<T>) {
  const run = queue.then(task);
  queue = run.then(() => {}, () => {});
  return run;
}

async function initialize() {
  if (!started) {
    await AdMob.initialize({
      initializeForTesting: mode === "test",
      tagForChildDirectedTreatment: false,
      tagForUnderAgeOfConsent: true,
      maxAdContentRating: MaxAdContentRating.General,
    });
    started = true;
  }
  return AdMob.requestConsentInfo({tagForUnderAgeOfConsent: true});
}

export function showPrivacyOptions() {
  return enqueue(async () => {
    if (!navigator.onLine) throw new Error("Offline");
    await initialize();
    await AdMob.showPrivacyOptionsForm();
  });
}

export function showStudyBanner(active: () => boolean) {
  return enqueue(async () => {
    if (!enabled || !active() || !navigator.onLine) return false;
    let consent = await initialize();
    if (!active()) return false;
    if (consent.isConsentFormAvailable && consent.status === AdmobConsentStatus.REQUIRED) {
      consent = await AdMob.showConsentForm();
    }
    if (!active() || !navigator.onLine || !consent.canRequestAds) return false;
    await AdMob.showBanner({
      adId: bannerId,
      adSize: BannerAdSize.BANNER,
      position: BannerAdPosition.BOTTOM_CENTER,
      margin: 0,
      isTesting: mode === "test",
      npa: true,
    });
    return true;
  });
}
export function removeStudyBanner() {
  return enqueue(async () => { if (started) await AdMob.removeBanner(); });
}
