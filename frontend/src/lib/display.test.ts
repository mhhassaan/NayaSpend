import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { applyDisplay, clearDisplay, readDisplay, resetDisplayFromStorage, resolveMode, setMode, setSidebar } from "./display";

describe("display preferences", () => {
  beforeEach(() => { localStorage.clear(); resetDisplayFromStorage(); });
  afterEach(() => { localStorage.clear(); resetDisplayFromStorage(); });

  test("defaults: mode follows the device, sidebar auto-retracts", () => {
    expect(readDisplay()).toEqual({ mode: "auto", sidebar: "rail" });
  });

  test("saves and reads back both preferences", () => {
    setMode("dark");
    setSidebar("pinned");
    expect(readDisplay()).toEqual({ mode: "dark", sidebar: "pinned" });
  });

  test("ignores garbage in storage and falls back to the defaults", () => {
    localStorage.setItem("ns-mode", "purple");
    localStorage.setItem("ns-sidebar", "hidden");
    expect(readDisplay()).toEqual({ mode: "auto", sidebar: "rail" });
  });

  test("auto resolves from the device, explicit modes ignore it", () => {
    expect(resolveMode("auto", true)).toBe("dark");
    expect(resolveMode("auto", false)).toBe("light");
    expect(resolveMode("light", true)).toBe("light");
    expect(resolveMode("dark", false)).toBe("dark");
  });

  test("applyDisplay marks <html> for the shell and clearDisplay removes every mark", () => {
    const root = document.documentElement;
    applyDisplay(root, { mode: "auto", sidebar: "rail" }, true);
    expect(root.dataset).toMatchObject({ app: "shell", mode: "dark", sidebar: "rail" });
    clearDisplay(root);
    expect(root.dataset.app).toBeUndefined();
    expect(root.dataset.mode).toBeUndefined();
    expect(root.dataset.sidebar).toBeUndefined();
  });

  test("a blocked localStorage never throws", () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new Error("blocked"); };
    try { expect(() => setMode("light")).not.toThrow(); } finally { Storage.prototype.setItem = original; }
  });
});
