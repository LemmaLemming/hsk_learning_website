import { useEffect, useRef } from "react";
import { driver, type AllowedButtons } from "driver.js";

interface TutorialPopoverProps {
  targetSelector: string; // e.g. "[data-tour='create-btn']"
  browse?: boolean;
  title?: string;
  body: string;
  onSkip?: () => void;
  primaryLabel?: string; // optional button; omit for pure auto-advance steps
  onPrimary?: () => void;
  placement?: "top" | "bottom" | "left" | "right";
  stepNumber?: number;
  totalSteps?: number;
}

export default function TutorialPopover(props: TutorialPopoverProps) {
  const latest = useRef(props);
  latest.current = props;
  const { targetSelector, body, title, placement = "bottom", stepNumber, totalSteps, primaryLabel, browse } = props;
  useEffect(() => {
    const buttons: AllowedButtons[] = primaryLabel ? ["previous", "next", "close"] : ["previous", "close"];
    const guide = driver({
      animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      overlayOpacity: 0.35, stagePadding: 6, stageRadius: 8,
      popoverClass: "hsk-tour", allowClose: false, allowScroll: true,
      disableActiveInteraction: false, allowKeyboardControl: false,
      showButtons: buttons, showProgress: !!stepNumber && !!totalSteps,
      progressText: stepNumber + " / " + totalSteps,
      nextBtnText: primaryLabel, prevBtnText: "Skip tour",
      onPrevClick: () => latest.current.onSkip?.(),
      onNextClick: () => latest.current.onPrimary?.(),
      onCloseClick: () => latest.current.onSkip?.(),
      onPopoverRender: ({ closeButton }) => closeButton.setAttribute("aria-label", "Skip tour"),
    });
    let target: HTMLElement | null = null;
    const update = () => {
      const next = document.querySelector<HTMLElement>(targetSelector);
      if (next === target) return;
      target?.classList.remove("hsk-tour-browse");
      target = next;
      if (!target) { guide.destroy(); return; }
      if (browse) target.classList.add("hsk-tour-browse");
      const bounds = target.getBoundingClientRect();
      const bodyStyle = getComputedStyle(document.body);
      if (bounds.top < parseFloat(bodyStyle.paddingTop) + 10 ||
          bounds.bottom > window.innerHeight - parseFloat(bodyStyle.paddingBottom) - 10 ||
          target.closest(".modal")) {
        target.scrollIntoView({ block: "center", inline: "nearest" });
      }
      guide.highlight({ element: target, popover: {
        title: title ?? "HSK Learner", description: body, side: placement, align: "center",
        showButtons: buttons, nextBtnText: primaryLabel,
        showProgress: !!stepNumber && !!totalSteps, progressText: stepNumber + " / " + totalSteps,
      }});
    };
    const observer = new MutationObserver(update);
    observer.observe(document.body, {childList: true, subtree: true});
    update();
    const refresh = () => guide.refresh();
    window.visualViewport?.addEventListener("resize", refresh);
    return () => {
      observer.disconnect();
      window.visualViewport?.removeEventListener("resize", refresh);
      guide.destroy();
      target?.classList.remove("hsk-tour-browse");
    };
  }, [targetSelector, title, body, placement, stepNumber, totalSteps, primaryLabel, browse]);
  return null;
}
