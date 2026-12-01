import type { ElementType, ReactNode } from "react";
import { useSeen } from "./hooks";
import { cx, vars } from "./primitives";

/** Wraps any element in the scroll reveal: it fades up once, after `delay` ms. */
export function Reveal({ as: Tag = "div", className, delay = 0, id, children }: { as?: ElementType; className?: string; delay?: number; id?: string; children: ReactNode }) {
  const [ref, seen] = useSeen<HTMLElement>();
  return <Tag ref={ref} id={id} className={cx("rv", className, seen && "in")} style={vars({ "--delay": `${delay}ms` })}>{children}</Tag>;
}
