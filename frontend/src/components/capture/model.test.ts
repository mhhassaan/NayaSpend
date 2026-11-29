import { describe, expect, test } from "vitest";
import { CONNECTING_MAX_MS, CONNECTING_POLL_MS, connectingPoll, displayFor, situationOf, type CaptureHealthData } from "./model";
import { captureRow } from "../nav/model";

const NOW = new Date("2026-11-28T10:00:00").getTime();
const revoked: CaptureHealthData = { runStatus: "api_call_failed", lastAttemptedRun: "2026-11-27T08:00:00", lastSuccessfulRun: "2026-11-27T08:00:00", errorType: "token_revoked" };
const ctx = (over: Partial<Parameters<typeof situationOf>[1]> = {}) => ({ accountStatus: "needs_reconnect" as const, justConnected: false, bf: "idle" as const, now: NOW, ...over });

describe("situationOf after a reconnect", () => {
  test("a revoked error is still revoked in the normal case", () => {
    expect(situationOf(revoked, ctx()).key).toBe("revoked");
  });

  test("a revoked error right after coming back from Google is connecting, not revoked", () => {
    const sit = situationOf(revoked, ctx({ justConnected: true }));
    expect(sit).toMatchObject({ key: "connecting", checking: true, errorType: null });
  });

  test("awaitingFirstCheck from the server is connecting even without the ?connected flag", () => {
    const sit = situationOf({ ...revoked, errorType: null, awaitingFirstCheck: true, connectedAt: "2026-11-28T09:59:00" }, ctx({ accountStatus: "connected" }));
    expect(sit).toMatchObject({ key: "connecting", checking: true });
  });

  test("the server saying a fresh error is not awaiting beats justConnected", () => {
    expect(situationOf({ ...revoked, awaitingFirstCheck: false }, ctx({ justConnected: true })).key).toBe("revoked");
  });

  test("after 3 minutes the real state shows", () => {
    const health = { ...revoked, awaitingFirstCheck: true, connectedAt: new Date(NOW - CONNECTING_MAX_MS - 1000).toISOString() };
    expect(situationOf(health, ctx()).key).toBe("revoked");
  });

  test("the connecting display says checking, with no reconnect button", () => {
    const d = displayFor(situationOf(revoked, ctx({ justConnected: true })), { now: NOW, waiting: 0, recent: 0, bf: "idle" });
    expect(d).toMatchObject({ pre: "Gmail is reconnected. ", fx: "Checking your inbox now", pill: { text: "Checking…" }, next: { v: "Now" }, pipe: { sub: "Connected · checking" } });
    expect(d.primary.act).not.toBe("reconnect");
    expect(d.problem).toBe(false);
  });
});

describe("connectingPoll", () => {
  test("polls every 5 s while awaiting, and stops when not or past 3 minutes", () => {
    const awaiting = { ...revoked, awaitingFirstCheck: true, connectedAt: new Date(NOW - 10_000).toISOString() };
    expect(connectingPoll(awaiting, NOW)).toBe(CONNECTING_POLL_MS);
    expect(connectingPoll({ ...awaiting, awaitingFirstCheck: false }, NOW)).toBe(false);
    expect(connectingPoll({ ...awaiting, connectedAt: new Date(NOW - CONNECTING_MAX_MS).toISOString() }, NOW)).toBe(false);
    expect(connectingPoll(undefined, NOW)).toBe(false);
  });
});

describe("the sidebar capture row", () => {
  test("says checking, not sign in again, right after a reconnect", () => {
    const row = captureRow({ ...revoked, errorType: null, awaitingFirstCheck: true, connectedAt: "2026-11-28T09:59:00" }, "connected", NOW);
    expect(row).toMatchObject({ key: "connecting", title: "Checking Gmail", reconnect: false, attention: false });
    expect(row.detail).toContain("Checking your inbox now");
  });
  test("still says sign in again for a real revoked error", () => {
    expect(captureRow(revoked, "needs_reconnect", NOW)).toMatchObject({ key: "revoked", reconnect: true });
  });
});
