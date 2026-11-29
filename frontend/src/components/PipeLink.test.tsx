import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PipeLink, type PipeState } from "./PipeLink";

const link = (c: HTMLElement) => c.querySelector(".cp-lk") as HTMLElement;

describe("PipeLink", () => {
  it.each<PipeState>(["ok", "off", "warn", "bad"])("exposes state %s", (s) => {
    const { container } = render(<PipeLink state={s} />);
    expect(link(container).dataset.s).toBe(s);
    expect(link(container).dataset.run).toBe("0");
  });
  it("only runs the sheen while ok", () => {
    expect(link(render(<PipeLink state="ok" run />).container).dataset.run).toBe("1");
    expect(link(render(<PipeLink state="bad" run />).container).dataset.run).toBe("0");
  });
});
