import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MerchantLogo, resetLogoCache } from "./MerchantLogo";

const PLACEHOLDER = <i data-testid="placeholder" />;
const ID = "UPLOAD_DIRECTORY/THIRDPARTY/ROUND/abc.png";

beforeEach(() => {
  resetLogoCache();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:logo", revokeObjectURL: () => {} }));
});
afterEach(() => vi.unstubAllGlobals());

const pngOk = () => new Response(new Blob(["png"], { type: "image/png" }), { status: 200 });

describe("MerchantLogo", () => {
  test("shows the placeholder while loading, then the proxied image fetched with credentials", async () => {
    const spy = vi.fn(async () => pngOk());
    vi.stubGlobal("fetch", spy);
    const { container } = render(<MerchantLogo fileId={ID}>{PLACEHOLDER}</MerchantLogo>);
    expect(screen.getByTestId("placeholder")).toBeInTheDocument();
    await waitFor(() => expect(container.querySelector("img")).toHaveAttribute("src", "blob:logo"));
    expect(container.querySelector("img")).toHaveAttribute("alt", "");
    expect(screen.queryByTestId("placeholder")).toBeNull();
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/logos?f=UPLOAD_DIRECTORY/THIRDPARTY/ROUND/abc.png");
    expect(url).not.toContain("nayapay.com");
    expect(init.credentials).toBe("include");
  });

  test("no fileId renders the placeholder and fetches nothing", () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    render(<MerchantLogo fileId={null}>{PLACEHOLDER}</MerchantLogo>);
    expect(screen.getByTestId("placeholder")).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  test("a failed load keeps the placeholder", async () => {
    const spy = vi.fn(async () => new Response("no", { status: 404 }));
    vi.stubGlobal("fetch", spy);
    const { container } = render(<MerchantLogo fileId={ID}>{PLACEHOLDER}</MerchantLogo>);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByTestId("placeholder")).toBeInTheDocument();
  });

  test("each logo is fetched once per session", async () => {
    const spy = vi.fn(async () => pngOk());
    vi.stubGlobal("fetch", spy);
    const { container } = render(<><MerchantLogo fileId={ID}>{PLACEHOLDER}</MerchantLogo><MerchantLogo fileId={ID}>{PLACEHOLDER}</MerchantLogo></>);
    await waitFor(() => expect(container.querySelectorAll("img")).toHaveLength(2));
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
