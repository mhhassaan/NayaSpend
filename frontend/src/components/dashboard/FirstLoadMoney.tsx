import { useEffect, useRef, useState } from "react";
import { formatCents } from "../../utils/money";
import { useReducedDashboardMotion } from "./useReducedDashboardMotion";
/** Count once; month changes always show the new amount directly. */
export function FirstLoadMoney({
  cents
}: {
  cents: number;
}) {
  const reduced = useReducedDashboardMotion();
  const first = useRef(true);
  const [display, setDisplay] = useState(cents);
  useEffect(() => {
    if (!first.current || reduced || document.documentElement.dataset.nsInput === "keyboard") {
      first.current = false;
      setDisplay(cents);
      return;
    }
    first.current = false;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / 700);
      setDisplay(Math.round(cents * (1 - Math.pow(1 - progress, 3))));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [cents, reduced]);
  return <><span className="sr-only">{formatCents(cents)}</span><span aria-hidden="true">{formatCents(display)}</span></>;
}
