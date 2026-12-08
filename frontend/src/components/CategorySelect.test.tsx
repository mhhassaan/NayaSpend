import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { act } from "@testing-library/react";
import { resetCustomCategories, setCustomCategories } from "./categories/registry";
import { CategorySelect, CANONICAL_CATEGORIES } from "./CategorySelect";

test("renders canonical categories followed by sorted, deduplicated custom categories", () => {
  render(<CategorySelect aria-label="Category" value="Coffee" onChange={() => {}} extraCategories={["Travel", "Coffee", "Health", "Coffee"]} />);
  expect(screen.getAllByRole("option").map(option => option.textContent)).toEqual([...CANONICAL_CATEGORIES, "Coffee", "Travel"]);
  expect(screen.getByRole("combobox")).toHaveValue("Coffee");
});

test("reports the selected category", async () => {
  const onChange = vi.fn();
  render(<CategorySelect id="category" aria-label="Category" value="Uncategorized" onChange={onChange} />);
  await userEvent.selectOptions(screen.getByRole("combobox"), "Health");
  expect(onChange).toHaveBeenCalledWith("Health");
});

afterEach(() => resetCustomCategories());

test("your own categories sit after the built-ins, before older free-text ones, and appear as soon as they exist", () => {
  render(<CategorySelect aria-label="Category" value="Uncategorized" onChange={() => {}} extraCategories={["Travel", "Ride sharing"]} />);
  expect(screen.getAllByRole("option").map(o => o.textContent)).toEqual([...CANONICAL_CATEGORIES, "Ride sharing", "Travel"]);
  act(() => setCustomCategories([{ id: 1, name: "Rent", icon: "home", color: "c2", builtin: false, rules: 0 }, { id: 2, name: "Ride sharing", icon: "car", color: "c6", builtin: false, rules: 0 }]));
  expect(screen.getAllByRole("option").map(o => o.textContent)).toEqual([...CANONICAL_CATEGORIES, "Rent", "Ride sharing", "Travel"]);
});
