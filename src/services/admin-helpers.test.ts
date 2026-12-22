import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canDeleteWithUsage, isAccountActive, isMongoDuplicateKeyError, roundAmount } from "./admin-helpers.js";

describe("isAccountActive", () => {
  const now = new Date("2026-12-19T12:00:00.000Z");

  it("treats users without an active ban as active", () => {
    assert.equal(isAccountActive({ banned: false }, now), true);
    assert.equal(isAccountActive({}, now), true);
    assert.equal(isAccountActive({ banned: true, banExpires: null }, now), false);
  });

  it("treats expired bans as inactive no longer", () => {
    assert.equal(isAccountActive({ banned: true, banExpires: new Date("2026-12-19T11:59:59.000Z") }, now), true);
    assert.equal(isAccountActive({ banned: true, banExpires: "2026-12-20T00:00:00.000Z" }, now), false);
  });
});

describe("canDeleteWithUsage", () => {
  it("only allows deletion when there are no linked records", () => {
    assert.equal(canDeleteWithUsage(0), true);
    assert.equal(canDeleteWithUsage(1), false);
  });
});

describe("isMongoDuplicateKeyError", () => {
  it("detects duplicate key errors only", () => {
    assert.equal(isMongoDuplicateKeyError({ code: 11000 }), true);
    assert.equal(isMongoDuplicateKeyError({ code: 11001 }), false);
    assert.equal(isMongoDuplicateKeyError(null), false);
  });
});

describe("roundAmount", () => {
  it("rounds currency amounts to two decimal places", () => {
    assert.equal(roundAmount(12.345), 12.35);
    assert.equal(roundAmount(0.1 + 0.2), 0.3);
  });
});
