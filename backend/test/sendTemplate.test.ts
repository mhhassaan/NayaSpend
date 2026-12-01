import { afterEach, describe, expect, test, vi } from "vitest";
import { escapeHtml, sendTemplate } from "../src/services/notificationEngine";

const resendEnv = { RESEND_API_KEY: "test-resend-key" };
const email = {
  to: "person@example.com",
  template: "bill-reminder" as const,
  subject: "Bill reminder: Netflix",
  variables: { DISPLAY_NAME: "Ana", VENDOR: "Netflix <b>&</b>", AMOUNT: "Rs. 15", DUE_TEXT: "Mon 1 Dec, in 2 days", APP_URL: "https://nayaspend.app", COUNT: 3 },
};

afterEach(() => vi.unstubAllGlobals());

describe("sendTemplate", () => {
  test("posts the template id and variables (no html/text) with the default sender", async () => {
    const calls: { url: string; body: Record<string, unknown>; auth: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(init.body as string), auth: (init.headers as Record<string, string>).Authorization });
      return new Response("{}", { status: 200 });
    }));

    const result = await sendTemplate(resendEnv, email);

    expect(result.via).toBe("template");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(calls[0].auth).toBe("Bearer test-resend-key");
    expect(calls[0].body).toMatchObject({ from: "NayaSpend <alerts@resend.dev>", to: ["person@example.com"], subject: "Bill reminder: Netflix", template: { id: "bill-reminder" } });
    expect(calls[0].body).not.toHaveProperty("html");
    expect(calls[0].body).not.toHaveProperty("text");
  });

  test("uses EMAIL_FROM when set", async () => {
    const fetchSpy = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    await sendTemplate({ ...resendEnv, EMAIL_FROM: "NayaSpend <alerts@nayaspend.app>" }, email);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body as string).from).toBe("NayaSpend <alerts@nayaspend.app>");
  });

  test("HTML-escapes string variables, keeps numbers, replaces empty values and clips to 2000 characters", async () => {
    const fetchSpy = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    await sendTemplate(resendEnv, { ...email, variables: { ...email.variables, EMPTY: "  ", LONG: "x".repeat(3000) } });
    const variables = JSON.parse(fetchSpy.mock.calls[0][1].body as string).template.variables;
    expect(variables.VENDOR).toBe("Netflix &lt;b&gt;&amp;&lt;/b&gt;");
    expect(variables.COUNT).toBe(3);
    expect(variables.EMPTY).toBe("-");
    expect(variables.LONG).toHaveLength(2000);
  });

  test("a template Resend rejects (404 or 422) is retried once as plain text built from the .txt source, with raw values", async () => {
    for (const status of [404, 422]) {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const bodies: Record<string, unknown>[] = [];
      vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string);
        bodies.push(body);
        return body.template ? new Response(JSON.stringify({ name: "validation_error" }), { status }) : new Response("{}", { status: 200 });
      }));

      const result = await sendTemplate(resendEnv, email);

      expect(result.via).toBe("plain_text");
      expect(bodies).toHaveLength(2);
      expect(bodies[1]).not.toHaveProperty("template");
      expect(bodies[1]).toMatchObject({ to: ["person@example.com"], subject: "Bill reminder: Netflix" });
      const text = bodies[1].text as string;
      expect(text).toContain("Netflix <b>&</b>");
      expect(text).toContain("Rs. 15");
      expect(text).toContain("Mon 1 Dec, in 2 days");
      expect(text).toContain("https://nayaspend.app/bills");
      expect(text).not.toContain("{{{");
      const logged = JSON.stringify(log.mock.calls);
      expect(logged).toContain(`Resend HTTP ${status} for template bill-reminder`);
      expect(logged).toContain("delivered as plain text");
      expect(logged).not.toContain("test-resend-key");
      log.mockRestore();
    }
  });

  test("other failures (429, 500) throw without a plain-text retry", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ name: "rate_limit_exceeded" }), { status: 429 }));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(sendTemplate(resendEnv, email)).rejects.toMatchObject({ code: "notification_failed" });
    expect(fetchSpy).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  test("throws if the plain-text fallback fails too", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => new Response("{}", { status: JSON.parse(init.body as string).template ? 404 : 500 })));
    await expect(sendTemplate(resendEnv, email)).rejects.toMatchObject({ code: "notification_failed" });
    log.mockRestore();
  });

  test("throws a clear error before calling fetch when RESEND_API_KEY is missing", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await expect(sendTemplate({}, email)).rejects.toThrow(/RESEND_API_KEY/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("escapeHtml covers the five HTML-significant characters", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });
});
