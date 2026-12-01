import { landingArt } from "../landing/art";

// Which artwork fits which service (the landing page's icon set, ported from the draft's SUB.ICON).
export function iconName(name: string): string {
  return /netflix|youtube|prime|shahid|tamasha|disney|hbo/i.test(name) ? "ic-stream"
    : /spotify|apple music|music|patari/i.test(name) ? "ic-music"
    : /icloud|google one|drive|dropbox|onedrive/i.test(name) ? "ic-cloud"
    : /gym|shapes|fitness/i.test(name) ? "ic-gym"
    : /jazz|zong|telenor|ufone|mobile/i.test(name) ? "ic-phone"
    : /ptcl|nayatel|stormfiber|internet|broadband|wi-?fi/i.test(name) ? "ic-wifi"
    : /careem|uber|bykea/i.test(name) ? "ic-ride" : "ic-wallet";
}
/** The colour class for a service, used by the share meter, legend and icon rings. */
export const kOf = (name: string) => `sp-k-${iconName(name).slice(3)}`;

export const asset = (name: string): string => landingArt(name);

export function Icon({ name, size, className = "" }: { name: string; size: number; className?: string }) {
  return <span className={`sp-ic ${kOf(name)} ${className}`.trim()}><img src={asset(iconName(name))} alt="" width={size} height={size} /></span>;
}
