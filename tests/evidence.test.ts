import { describe, expect, it } from "vitest";
import { quotesIn, unsupportedQuotes } from "../src/team/evidence.js";

const log = JSON.stringify({ testId: "t-002", lines: ['14: 14:02:45.090 [api] GET /api/cart 200 {"subtotal":100.00,"discount":0,"total":100.00}'] });
const brief = "<error>expect(received).toBe(expected)\n\nExpected: \"€90.00\"\nReceived: \"€100.00\"</error>";

describe("unsupportedQuotes (lesson 58)", () => {
  it("accepts quotes from the brief and from JSON tool results, without line numbers", () => {
    expect(unsupportedQuotes(['"discount":0,"total":100.00', 'Received: "€100.00"', "[api] GET /api/cart 200"], [brief, log])).toEqual([]);
  });

  it("flags an invented log line", () => {
    expect(unsupportedQuotes(["PricingService threw NullPointerException"], [brief, log])).toEqual(["PricingService threw NullPointerException"]);
  });

  it("accepts a quote shortened with an ellipsis when every piece is real", () => {
    expect(unsupportedQuotes(["GET /api/cart 200 ... \"total\":100.00"], [log])).toEqual([]);
  });

  it("finds the quotes in either shape of evidence", () => {
    expect(quotesIn({ evidence: [{ source: "log", reference: "x", quote: "a quote" }, "a plain quote"] })).toEqual(["a quote", "a plain quote"]);
  });

  it("finds quotes inside a brief that embeds the finding as JSON (found by the first traced run)", () => {
    const bugBrief = `Confirmed finding:\n${JSON.stringify({ evidence: [{ quote: 'GET /api/cart 200 {"subtotal":100.00,"discount":0}' }, { quote: 'Expected: "€90.00"\nReceived: "€100.00"' }] }, null, 2)}`;
    expect(unsupportedQuotes(['GET /api/cart 200 {"subtotal":100.00,"discount":0}', 'Expected: "€90.00"\nReceived: "€100.00"'], [bugBrief])).toEqual([]);
  });

  it("accepts a quote written as 'reference: quote'", () => {
    expect(unsupportedQuotes(["run-1099/t-029 log: [api] GET /api/cart 200"], [log])).toEqual([]);
  });
});

