import { vi } from "vitest";
import { createGmailClient, type GmailMessage } from "../../src/adapters/gmailClient";
import { RAW_EMAILS, type RawEmailName } from "../fixtures/rawEmails";

/** Runs a Gmail API message JSON through the production getMessage (fetch is stubbed, everything after it is real). */
export async function getMessageFromJson(json: unknown): Promise<GmailMessage> {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(json), { status: 200 })));
  try {
    return await createGmailClient("test-token").getMessage((json as { id: string }).id);
  } finally {
    vi.unstubAllGlobals();
  }
}

export const loadRawEmail = (name: RawEmailName) => getMessageFromJson(RAW_EMAILS[name]);

export function base64url(text: string | Uint8Array, padded = false): string {
  const bytes = typeof text === "string" ? new TextEncoder().encode(text) : text;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const encoded = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_");
  return padded ? encoded : encoded.replace(/=+$/, "");
}

export type SyntheticPart = { mime: string; text?: string; bytes?: Uint8Array; charset?: string; padded?: boolean; attachmentId?: string };

/** Builds a Gmail API message with the given text parts under a multipart/alternative. */
export function syntheticGmailJson(options: {
  id?: string; subject: string; from?: string; internalDate?: string; authResults?: string; parts: SyntheticPart[]; headers?: { name: string; value: string }[];
}) {
  const parts = options.parts.map((p, index) => ({
    partId: String(index), mimeType: p.mime,
    headers: [{ name: "Content-Type", value: `${p.mime}; charset=${p.charset ?? "utf-8"}` }],
    body: p.attachmentId ? { attachmentId: p.attachmentId, size: 5000 } : { size: 1, data: base64url(p.bytes ?? p.text ?? "", p.padded) },
  }));
  return {
    id: options.id ?? "synthetic-1", threadId: "synthetic-thread", internalDate: options.internalDate ?? String(Date.parse("2026-11-11T11:00:00Z")),
    payload: {
      mimeType: "multipart/alternative",
      headers: [
        { name: "From", value: options.from ?? "NayaPay <service@nayapay.com>" },
        { name: "Subject", value: options.subject },
        ...(options.authResults ? [{ name: "Authentication-Results", value: options.authResults }] : []),
        ...(options.headers ?? []),
      ],
      body: { size: 0 }, parts,
    },
  };
}

export const NAYAPAY_RECEIPT_HTML = (rows: [string, string][], header = "SAMPLE STORE", date = "11 Nov 2026, 03:41 PM") =>
  `<html><body><table><tr><td>${header}</td></tr><tr><td>POS Transaction</td></tr><tr><td>${date}</td></tr><tr><td>AMOUNT DETAILS</td></tr>${rows
    .map(([label, value]) => `<tr><td>${label}</td><td>${value}</td></tr>`).join("")}<tr><td>Merchant Details</td><td>${header}</td></tr><tr><td>Merchant UIC</td><td>1</td></tr></table></body></html>`;
