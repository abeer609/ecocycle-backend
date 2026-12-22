import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateRecyclingSplit } from "./recycling.js";

describe("validateRecyclingSplit", () => {
  it("accepts splits that add up to the actual weight", () => {
    assert.equal(
      validateRecyclingSplit({ actualWeight: 20, recyclableWeight: 15, nonRecyclableWeight: 5 }),
      null,
    );
    assert.equal(
      validateRecyclingSplit({ actualWeight: 3.5, recyclableWeight: 2.7, nonRecyclableWeight: 0.8 }),
      null,
    );
  });

  it("rejects splits that do not match the actual weight", () => {
    const error = validateRecyclingSplit({
      actualWeight: 20,
      recyclableWeight: 15,
      nonRecyclableWeight: 4,
    });
    assert.match(error ?? "", /must add up to the actual collected weight \(20 kg\)/);
  });

  it("rejects negative or non-finite values", () => {
    assert.match(
      validateRecyclingSplit({ actualWeight: 5, recyclableWeight: -1, nonRecyclableWeight: 6 }) ?? "",
      /cannot be negative/,
    );
    assert.match(
      validateRecyclingSplit({
        actualWeight: 5,
        recyclableWeight: Number.NaN,
        nonRecyclableWeight: 5,
      }) ?? "",
      /valid recycling weights/,
    );
  });
});
