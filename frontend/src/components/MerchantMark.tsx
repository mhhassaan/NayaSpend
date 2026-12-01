import { useState } from "react";

// The little square next to a merchant name. Shows the merchant's real logo
// when one is known (`logoUrl`), and a lettered placeholder otherwise -- so a
// row never has a broken image, and a merchant with no logo still looks
// intentional. The placeholder colour is derived from the name, so the same
// merchant always gets the same tile.

// Fixed pastels with fixed dark ink: the tile reads the same in light and dark
// mode (the palette tokens remap in dark mode, these deliberately do not).
const TONES = [
  "bg-[#ece8fd] text-[#381d2a]",
  "bg-[#ffc6d4] text-[#381d2a]",
  "bg-[#f0eaed] text-[#381d2a]",
  "bg-[#ffe1d6] text-[#381d2a]",
  "bg-[#dcd5ff] text-[#381d2a]",
  "bg-[#ffd9e2] text-[#381d2a]",
];

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

export function merchantInitial(name: string): string {
  const match = name.trim().match(/[\p{L}\p{N}]/u);
  return match ? match[0].toUpperCase() : "?";
}

type Props = { name: string; logoUrl?: string | null; size?: "sm" | "md" };

export function MerchantMark({ name, logoUrl, size = "md" }: Props) {
  const [failed, setFailed] = useState(false);
  const box = size === "sm" ? "h-9 w-9 text-[14px]" : "h-11 w-11 text-[16px]";
  if (logoUrl && !failed) {
    return (
      <span className={`${box} grid shrink-0 place-items-center overflow-hidden rounded-md border border-border bg-white`}>
        <img
          src={logoUrl}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className="h-full w-full object-contain p-1"
          onError={() => setFailed(true)}
        />
      </span>
    );
  }
  const tone = TONES[hash(name.trim().toLowerCase()) % TONES.length];
  return (
    <span aria-hidden="true" className={`${box} ${tone} grid shrink-0 place-items-center rounded-md font-display font-semibold`}>
      {merchantInitial(name)}
    </span>
  );
}
