import { useLayoutEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Capacitor, SystemBars, SystemBarsStyle } from "@capacitor/core";

const android = Capacitor.getPlatform() === "android";

// MainActivity sends a cancelable event before using the WebView's history.
// Screen controls get first refusal, then the application handles the route.
export function useAndroidBack(handle: () => boolean) {
  useLayoutEffect(() => {
    if (!android) return;
    const back = (event: Event) => {
      if (!event.defaultPrevented && handle()) event.preventDefault();
    };
    window.addEventListener("hsk:back", back, true);
    return () => window.removeEventListener("hsk:back", back, true);
  }, [handle]);
}

export function useAndroidNavigation(isGuest: boolean) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  useLayoutEffect(() => {
    if (!android) return;
    document.documentElement.classList.add("hsk-android");
    // The app background is always light, including in device dark mode.
    void SystemBars.setStyle({ style: SystemBarsStyle.Light }).catch(() => {});
    return () => document.documentElement.classList.remove("hsk-android");
  }, []);

  useLayoutEffect(() => {
    if (!android) return;
    const back = (event: Event) => {
      if (event.defaultPrevented) return;
      if (pathname.startsWith("/sets/") ||
          (pathname === "/login" && isGuest && new URLSearchParams(search).get("link") === "1")) {
        event.preventDefault();
        navigate("/dashboard", { replace: true });
      } else if (["/", "/login", "/dashboard", "/onboarding"].includes(pathname)) {
        // Never pop through sign-out into an earlier account or quit the app.
        event.preventDefault();
        (event as CustomEvent<{background: boolean}>).detail.background = true;
      }
      // Support and privacy links use the WebView's regular Back behavior.
    };
    window.addEventListener("hsk:back", back);
    return () => window.removeEventListener("hsk:back", back);
  }, [pathname, search, isGuest, navigate]);
}
