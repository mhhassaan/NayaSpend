import { normalize } from "./categorizationEngine";

export type SubscriptionInterval = "weekly" | "monthly" | "quarterly" | "yearly";

// Aliases deliberately require the paid product for marketplaces and delivery
// services: a regular Foodpanda order is not Foodpanda Pro.
export const SUBSCRIPTION_VENDORS: { aliases: string[]; displayName: string; interval: SubscriptionInterval }[] = [
  ...[
    ["Netflix", "netflix"], ["Spotify", "spotify"], ["YouTube Premium", "youtube premium|google youtube"],
    ["Google One", "google one"], ["Google Workspace", "google workspace"], ["Apple", "icloud|apple com bill|apple"],
    ["Microsoft 365", "microsoft 365|xbox"], ["Adobe", "adobe"], ["Canva", "canva"], ["Notion", "notion"],
    ["GitHub", "github"], ["OpenAI", "openai|chatgpt"], ["Anthropic", "anthropic|claude"], ["Cursor", "cursor"],
    ["Vercel", "vercel"], ["Cloudflare", "cloudflare"], ["Dropbox", "dropbox"], ["Zoom", "zoom"],
    ["Lucid", "lucid"], ["Figma", "figma"], ["LinkedIn Premium", "linkedin premium"], ["Disney+", "disney"],
    ["Shahid", "shahid"], ["Amazon Prime", "amazon prime"], ["Careem Plus", "careem plus"],
    ["Foodpanda Pro", "foodpanda pro|food panda pro"], ["Daraz Plus", "daraz plus"], ["Tinder", "tinder"],
    ["Bumble", "bumble"], ["NordVPN", "nordvpn"], ["ExpressVPN", "expressvpn"], ["Duolingo", "duolingo"],
    ["Coursera", "coursera"], ["Udemy subscription", "udemy subscription"], ["Medium", "medium"],
    ["Patreon", "patreon"], ["Slack", "slack"], ["Atlassian", "atlassian"], ["1Password", "1password"],
    ["Bitwarden", "bitwarden"], ["Grammarly", "grammarly"], ["Telegram Premium", "telegram premium"],
  ].map(([displayName, aliases]) => ({ displayName, aliases: aliases.split("|"), interval: "monthly" as const })),
  ...["Namecheap", "Namify", "Name.com", "GoDaddy"].map(displayName => ({ displayName,
    aliases: [displayName.toLowerCase().replace(/\./g, " ")], interval: "yearly" as const })),
];

function words(value: string): string {
  return normalize(value).replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}
export function knownSubscriptionVendor(value: string) {
  const haystack = ` ${words(value)} `;
  return SUBSCRIPTION_VENDORS.find(v => v.aliases.some(alias => haystack.includes(` ${alias} `)));
}

// Keep the project's persisted normalizer; this comparison key also tolerates
// legal suffixes and processor punctuation across NayaPay email templates.
export function subscriptionMerchantKey(value: string): string {
  const known = knownSubscriptionVendor(value);
  if (known) return normalize(known.displayName);
  return words(value.replace(/\b(?:inc|llc|ltd|limited|pvt|private)\b/gi, ""))
    .replace(/\b\d+\b/g, "").replace(/\s+/g, " ").trim();
}
