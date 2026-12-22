import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculateEstimatedFee, calculateFee, calculateFinalFee } from "./fee.js";

describe("calculateFee", () => {
  it("sums weight multiplied by unit price", () => {
    assert.equal(
      calculateFee([
        { weight: 2, unitPrice: 25 },
        { weight: 1.5, unitPrice: 15 },
      ]),
      72.5,
    );
  });

  it("returns zero for an empty list", () => {
    assert.equal(calculateFee([]), 0);
  });

  it("rounds the total to two decimals without floating point artifacts", () => {
    assert.equal(calculateFee([{ weight: 2.5, unitPrice: 1.15 }]), 2.88);
    assert.equal(calculateFee([{ weight: 0.333, unitPrice: 15 }]), 5);
    assert.equal(calculateFee([{ weight: 0.1, unitPrice: 0.2 }]), 0.02);
  });

  it("rejects negative or non-finite input", () => {
    assert.throws(() => calculateFee([{ weight: -1, unitPrice: 10 }]), RangeError);
    assert.throws(() => calculateFee([{ weight: 1, unitPrice: -10 }]), RangeError);
    assert.throws(() => calculateFee([{ weight: Number.NaN, unitPrice: 10 }]), RangeError);
    assert.throws(() => calculateFee([{ weight: Number.POSITIVE_INFINITY, unitPrice: 10 }]), RangeError);
  });
});

describe("calculateEstimatedFee", () => {
  it("uses estimated weights and saved unit prices", () => {
    assert.equal(
      calculateEstimatedFee([
        { estimatedWeight: 4, unitPrice: 25 },
        { estimatedWeight: 3, unitPrice: 40 },
        { estimatedWeight: 2, unitPrice: 15 },
      ]),
      250,
    );
  });
});

describe("calculateFinalFee", () => {
  it("uses actual weights instead of estimated weights", () => {
    assert.equal(
      calculateFinalFee([
        { actualWeight: 3.25, unitPrice: 25 },
        { actualWeight: 2.4, unitPrice: 40 },
        { actualWeight: 1.15, unitPrice: 15 },
      ]),
      194.5,
    );
  });

  it("fails when a category is missing its actual weight", () => {
    assert.throws(
      () =>
        calculateFinalFee([
          { actualWeight: 2, unitPrice: 20 },
          { unitPrice: 30 },
        ]),
      RangeError,
    );
  });
});
