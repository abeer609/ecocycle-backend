import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateRequestNumber, isValidRequestNumber } from "./request-number.js";

describe("generateRequestNumber", () => {
  it("builds WR-YYYYMMDD-XXXXXX using the UTC date", () => {
    const value = generateRequestNumber(new Date("2026-03-05T23:30:00.000Z"));
    assert.match(value, /^WR-20260305-\d{6}$/);
    assert.equal(isValidRequestNumber(value), true);
  });

  it("pads month and day", () => {
    const value = generateRequestNumber(new Date("2026-01-09T00:00:00.000Z"));
    assert.match(value, /^WR-20260109-\d{6}$/);
  });

  it("produces a valid number by default", () => {
    assert.equal(isValidRequestNumber(generateRequestNumber()), true);
  });

  it("validates malformed request numbers", () => {
    assert.equal(isValidRequestNumber("WR-20260305-12345"), false);
    assert.equal(isValidRequestNumber("WR-20260305-1234567"), false);
    assert.equal(isValidRequestNumber("XX-20260305-123456"), false);
    assert.equal(isValidRequestNumber("WR-2026030A-123456"), false);
  });
});
