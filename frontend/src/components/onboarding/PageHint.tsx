import { useEffect, useRef, useState } from "react";
import { showSuccess } from "../index";
import { HINTS, needsSetupScreen, type HintPage } from "./model";
import { Art, useReducedMotion } from "./parts";
import { useOnboardingState, usePatchOnboarding } from "./useOnboarding";
import "./onboarding.css";

/**
 * One tip per page, the first time it is seen: a quiet card at the top of the page, never a modal and never a tour.
 * "Got it" retires this page's tip for good (saved with the account, so another device agrees); "Skip tips" retires them all.
 * Nobody who was already using the app sees any (the server marks them tips-off), and nobody mid-setup does either.
 */
export function PageHint({ page, when = true }: { page: HintPage; when?: boolean }) {
  // Nothing is asked of the server until the page has something to say.
  const { state } = useOnboardingState(when);
  const patch = usePatchOnboarding();
  const reduced = useReducedMotion();
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  if (!when || !state || state.tipsOff || state.hintsSeen.includes(page) || needsSetupScreen(state)) return null;
  const hint = HINTS[page];
  const close = (all: boolean) => {
    if (leaving) return;
    setLeaving(true);
    timer.current = setTimeout(() => {
      patch(all ? { tipsOff: true, hintsSeen: [page] } : { hintsSeen: [page] });
      if (all) showSuccess("Tips off. No more of these.");
    }, reduced ? 0 : 180);
  };
  return (
    <aside className={`ob-hint${leaving ? " is-leaving" : ""}`} role="note" aria-label="Tip">
      <Art name="mascot-runner-1" className="ob-hint-art" />
      <div>
        <b>{hint.title}</b>
        <p>{hint.body}</p>
        <div className="ob-hint-btns">
          <button type="button" onClick={() => close(false)}>Got it</button>
          <button type="button" className="is-quiet" onClick={() => close(true)}>Skip tips</button>
        </div>
      </div>
    </aside>
  );
}
