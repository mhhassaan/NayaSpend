export function Logo({
  variant = "lockup",
  className,
}: {
  variant?: "mark" | "lockup";
  className?: string;
}) {
  const mark = (
    <svg
      viewBox="0 0 64 64"
      className={variant === "mark" ? className : "h-[1.5em] w-[1.5em] shrink-0"}
      aria-hidden="true"
    >
      <path fill="var(--color-blackberry)" d="M29 8V20A13 13 0 1 0 44 35H56A25 25 0 1 1 29 8Z" />
      <path fill="#FF5018" d="M35 7A25 25 0 0 1 57 29H35Z" />
      <path fill="#FF5018" d="M29 27H37V35H29Z" />
    </svg>
  );

  if (variant === "mark") return mark;

  return (
    <div className={`flex items-center gap-[0.33em] ${className ?? "text-[20px]"}`}>
      {mark}
      <span className="font-display font-bold tracking-[-0.028em] text-blackberry">NayaSpend</span>
    </div>
  );
}
