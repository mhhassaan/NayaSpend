import { useId, type ReactNode } from "react";
export function Expand({
  open,
  children,
  id
}: {
  open: boolean;
  children: ReactNode;
  id?: string;
}) {
  const generated = useId();
  return <div id={id ?? generated} className="ns-expand" data-open={open} {...!open ? {
    inert: ""
  } : {}} aria-hidden={!open}><div><div className="ns-expand-content">{children}</div></div></div>;
}
