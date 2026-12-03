import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";

// CI runners are slower than a dev machine: findBy*/waitFor's 1 s default let a two-request save
// (PATCH then commit) time out on GitHub Actions while passing locally. 5 s keeps real failures
// fast enough to see and stops that flake.
configure({ asyncUtilTimeout: 5000 });

// Some Node versions expose a broken/absent `localStorage` global that shadows
// jsdom's. Provide a small in-memory one so tests behave the same everywhere.
if (typeof globalThis.localStorage === "undefined" || typeof globalThis.localStorage?.clear !== "function") {
  const data = new Map<string, string>();
  const memory = {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => { data.delete(key); },
    setItem: (key: string, value: string) => { data.set(key, String(value)); },
  } as Storage;
  Object.defineProperty(globalThis, "localStorage", { value: memory, configurable: true });
  if (typeof window !== "undefined") Object.defineProperty(window, "localStorage", { value: memory, configurable: true });
}