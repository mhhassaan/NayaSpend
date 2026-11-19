import { describe, expect, test } from "vitest";
import { parseCardAuthorization } from "../src/adapters/parseCardAuthorization";
import { authorizationEmail, realAuthorizationSamples } from "./fixtures/cardAuthorizations";

describe("parseCardAuthorization", () => {
  test.each(realAuthorizationSamples)("parses $raw", sample => {
    const email = authorizationEmail(sample.raw);
    email.bodyText = email.bodyText.replace("Visa Virtual-6548", sample.card);
    expect(parseCardAuthorization(email)).toMatchObject({ merchantRaw: sample.merchant, originalRaw: sample.raw,
      phone: sample.phone, country: sample.country, cardLabel: sample.card, authorizedOn: "2026-11-02",
      isHold: sample.raw.includes("TEMPORARY HOLD") ? 1 : 0 });
  });
  test("accepts no phone or country", () => {
    expect(parseCardAuthorization(authorizationEmail("Canva"))).toMatchObject({ merchantRaw: "Canva", phone: null, country: null });
  });
  test("accepts Mastercard and collapsed whitespace", () => {
    const email = authorizationEmail("Canva US");
    email.bodyText = email.bodyText.replace(/ /g, " \n\t ").replace("Visa", "Mastercard");
    expect(parseCardAuthorization(email)).toMatchObject({ merchantRaw: "Canva", cardLabel: "Mastercard Virtual-6548" });
  });
  test("rejects another subject even with matching body", () => {
    expect(parseCardAuthorization(authorizationEmail("Canva", { subject: "You spent Rs. 100 at Canva" }))).toBeNull();
  });
  test("rejects missing date or broken layout without inventing fields", () => {
    expect(parseCardAuthorization(authorizationEmail("Canva", { internalDate: "invalid" }))).toBeNull();
    expect(parseCardAuthorization(authorizationEmail("Canva", { bodyText: "Card Authorization" }))).toBeNull();
  });
  test("flags TEMP HOLD", () => expect(parseCardAuthorization(authorizationEmail("ACME TEMP HOLD US"))?.isHold).toBe(1));
});
