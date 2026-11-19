import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { ScrollMascotBar } from "./ScrollMascotBar";

afterEach(cleanup);

test("renders the scroll rail with a gradient track and the running mascot's two frames", () => {
  render(<ScrollMascotBar reduce lenis={{ current: null }} />);

  const rail = screen.getByRole("scrollbar", { name: "Page scroll position" });
  expect(rail).toHaveClass("sbar");
  expect(rail.querySelector(".trk b")).toBeInTheDocument();
  expect(rail.querySelectorAll(".thumb img")).toHaveLength(2);
});
