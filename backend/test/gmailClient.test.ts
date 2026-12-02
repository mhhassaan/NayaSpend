import { describe, expect, test, vi } from "vitest";
import { createGmailClient, fetchGmailAddress, GmailApiError, NAYAPAY_QUERY } from "../src/adapters/gmailClient";

function base64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

describe("createGmailClient", () => {
  test("listMessages defaults to the shared sender/subject query", async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      expect(new URL(url).searchParams.get("q")).toBe(NAYAPAY_QUERY);
      return new Response(JSON.stringify({ messages: [{ id: "m1" }], nextPageToken: "tok2" }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const client = createGmailClient("fake-access-token");
    const result = await client.listMessages("tok1", 50);

    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(result.messages).toEqual([{ id: "m1" }]);
    expect(result.nextPageToken).toBe("tok2");
  });

  test("listMessages accepts the dedicated authorization rescan query", async () => {
    const query = 'from:nayapay.com subject:"Card Authorization"';
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      expect(new URL(url).searchParams.get("q")).toBe(query);
      return new Response(JSON.stringify({ messages: [] }), { status: 200 });
    }));
    await createGmailClient("fake-access-token").listMessages(undefined, 50, query);
  });

  test("listMessages passes maxResults through so a full page is never silently truncated", async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      expect(new URL(url).searchParams.get("maxResults")).toBe("50");
      return new Response(JSON.stringify({ messages: [] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const client = createGmailClient("fake-access-token");
    await client.listMessages(undefined, 50);

    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  test("listMessages throws a typed GmailApiError with errorType 'auth_failure' on a 401", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 401 }))
    );
    const client = createGmailClient("expired-token");

    await expect(client.listMessages(undefined, 50)).rejects.toMatchObject({
      errorType: "auth_failure",
    });
  });

  test("listMessages throws a typed GmailApiError with errorType 'rate_limit' on a 429", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "rate limited" }), { status: 429 }))
    );
    const client = createGmailClient("fake-access-token");

    await expect(client.listMessages(undefined, 50)).rejects.toMatchObject({
      errorType: "rate_limit",
    });
  });

  test("getMessage throws a typed GmailApiError (not a generic TypeError) on a non-ok response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "not found" }), { status: 404 }))
    );
    const client = createGmailClient("fake-access-token");

    await expect(client.getMessage("missing-id")).rejects.toBeInstanceOf(GmailApiError);
  });

  test("getMessage parses subject, sender, and plain-text body from the Gmail API response shape", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: "m1",
          threadId: "t1",
          internalDate: "1730000000000",
          payload: {
            headers: [
              { name: "Subject", value: "You spent PKR 500" },
              { name: "From", value: "NayaPay <noreply@nayapay.com>" },
            ],
            body: { data: base64url("Transaction body text") },
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchSpy);

    const client = createGmailClient("fake-access-token");
    const message = await client.getMessage("m1");

    expect(message.subject).toBe("You spent PKR 500");
    expect(message.from).toBe("NayaPay <noreply@nayapay.com>");
    expect(message.bodyText).toBe("Transaction body text");
  });

  test("getMessage decodes a multipart message's first text/plain part", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: "m2",
          threadId: "t2",
          internalDate: "1730000000000",
          payload: {
            headers: [
              { name: "Subject", value: "You spent Rs. 100" },
              { name: "From", value: "NayaPay <noreply@nayapay.com>" },
            ],
            parts: [
              { mimeType: "text/html", body: { data: base64url("<p>html</p>") } },
              { mimeType: "text/plain", body: { data: base64url("Plain part body") } },
            ],
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchSpy);

    const client = createGmailClient("fake-access-token");
    const message = await client.getMessage("m2");

    expect(message.bodyText).toBe("Plain part body");
  });

  test("[real-world] getMessage finds text/plain nested inside a multipart/alternative wrapped in multipart/mixed (an inline-image attachment pushes the real parts one level deeper)", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: "m3",
          threadId: "t3",
          internalDate: "1730000000000",
          payload: {
            headers: [
              { name: "Subject", value: "You spent Rs. 2,471 at KHAYABAN PHARMACYY Lahore PK" },
              { name: "From", value: "NayaPay <service@nayapay.com>" },
            ],
            mimeType: "multipart/mixed",
            parts: [
              {
                mimeType: "multipart/alternative",
                parts: [
                  { mimeType: "text/plain", body: { data: base64url("Amount Paid Rs. 2,471") } },
                  { mimeType: "text/html", body: { data: base64url("<p>Amount Paid Rs. 2,471</p>") } },
                ],
              },
              { mimeType: "image/png", body: { data: base64url("fake-inline-banner-bytes") } },
            ],
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchSpy);

    const client = createGmailClient("fake-access-token");
    const message = await client.getMessage("m3");

    expect(message.bodyText).toBe("Amount Paid Rs. 2,471");
  });

  test("[real-world] getMessage falls back to the HTML part, stripped of tags, when no text/plain part exists anywhere", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: "m4",
          threadId: "t4",
          internalDate: "1730000000000",
          payload: {
            headers: [
              { name: "Subject", value: "You spent Rs. 500 at Daraz" },
              { name: "From", value: "NayaPay <service@nayapay.com>" },
            ],
            mimeType: "multipart/related",
            parts: [
              { mimeType: "text/html", body: { data: base64url("<div>Amount Paid<br/>Rs. 500</div>") } },
              { mimeType: "image/png", body: { data: base64url("fake-logo-bytes") } },
            ],
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchSpy);

    const client = createGmailClient("fake-access-token");
    const message = await client.getMessage("m4");

    expect(message.bodyText).toContain("Amount Paid");
    expect(message.bodyText).toContain("Rs. 500");
    expect(message.bodyText).not.toContain("<div>");
    expect(message.bodyText).not.toContain("<br");
  });

  test("getMessage falls back to the HTML part when the text/plain part exists but is blank/whitespace-only", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: "m5",
          threadId: "t5",
          internalDate: "1730000000000",
          payload: {
            headers: [],
            mimeType: "multipart/alternative",
            parts: [
              { mimeType: "text/plain", body: { data: base64url(" ") } },
              { mimeType: "text/html", body: { data: base64url("<div>Amount Paid<br/>Rs. 2,471</div>") } },
            ],
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchSpy);

    const client = createGmailClient("fake-access-token");
    const message = await client.getMessage("m5");

    expect(message.bodyText).toContain("Amount Paid");
    expect(message.bodyText).toContain("Rs. 2,471");
    expect(message.bodyText).not.toContain("<div>");
  });

  test("fetchGmailAddress reads users/me/profile and returns the address lower-cased", async () => {
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/profile");
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer fake-access-token");
      return new Response(JSON.stringify({ emailAddress: "Sara.K@Gmail.com", historyId: "999" }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchSpy);
    expect(await fetchGmailAddress("fake-access-token")).toBe("sara.k@gmail.com");
  });

  test("fetchGmailAddress returns null when Google sends no usable address", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ historyId: "1" }), { status: 200 })));
    expect(await fetchGmailAddress("t")).toBeNull();
  });

  test("fetchGmailAddress throws a typed GmailApiError on failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    await expect(fetchGmailAddress("t")).rejects.toBeInstanceOf(GmailApiError);
  });

  test("the client no longer exposes history polling", () => {
    const client = createGmailClient("t") as Record<string, unknown>;
    expect(Object.keys(client).sort()).toEqual(["getMessage", "listMessages"]);
  });
});
