import type { ButtonHTMLAttributes, ReactNode } from "react";

type ButtonVariant = "primary" | "secondary" | "danger";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  children: ReactNode;
};

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: "bg-accent text-[var(--color-on-accent,#1e141e)] rounded-md",
  secondary: "bg-hyper-white text-blackberry rounded-sm border border-mid-grey",
  danger: "bg-hot-red text-hyper-white rounded-md",
};

// Sentence case labels, no uppercase transform, no heavy shadow, subtle
// scale-down on press rather than a color-only active state -- per
// frontend-design-system.md's Button spec.
export function Button({ variant = "primary", className = "", children, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      className={`${VARIANT_CLASSES[variant]} px-6 py-3 font-body font-semibold text-[15px] transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] disabled:active:scale-100 motion-reduce:transition-none ${className}`}
    >
      {children}
    </button>
  );
}
