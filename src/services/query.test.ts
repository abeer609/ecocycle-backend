import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REQUEST_STATUSES } from "../constants/domain.js";
import {
  buildSearchFilter,
  buildSort,
  escapeRegex,
  parseEnumFilter,
  parsePagination,
  parseSortDirection,
} from "./query.js";

describe("parsePagination", () => {
  it("defaults to the first page and default limit", () => {
    assert.deepEqual(parsePagination(undefined, undefined), { page: 1, limit: 10, skip: 0 });
  });

  it("parses query strings and computes skip", () => {
    assert.deepEqual(parsePagination("3", "20"), { page: 3, limit: 20, skip: 40 });
  });

  it("caps the limit and falls back on invalid input", () => {
    assert.deepEqual(parsePagination("0", "500", { defaultLimit: 12, maxLimit: 100 }), {
      page: 1,
      limit: 100,
      skip: 0,
    });
    assert.deepEqual(parsePagination("abc", "-5"), { page: 1, limit: 10, skip: 0 });
  });
});

describe("search helpers", () => {
  it("escapes regex metacharacters", () => {
    assert.equal(escapeRegex("WR-(2026).*"), "WR-\\(2026\\)\\.\\*");
  });

  it("builds a case-insensitive escaped regex filter across fields", () => {
    const filter = buildSearchFilter("  WR-01+  ", ["requestNumber", "categories.name"]);
    assert.deepEqual(filter, {
      $or: [
        { requestNumber: { $regex: "WR-01\\+", $options: "i" } },
        { "categories.name": { $regex: "WR-01\\+", $options: "i" } },
      ],
    });
  });

  it("returns an empty filter for blank searches or no fields", () => {
    assert.deepEqual(buildSearchFilter("   ", ["requestNumber"]), {});
    assert.deepEqual(buildSearchFilter("plastic", []), {});
    assert.deepEqual(buildSearchFilter(undefined, ["requestNumber"]), {});
  });
});

describe("sort helpers", () => {
  it("parses sort direction values", () => {
    assert.equal(parseSortDirection("asc"), 1);
    assert.equal(parseSortDirection("DESC"), -1);
    assert.equal(parseSortDirection("1"), 1);
    assert.equal(parseSortDirection("-1"), -1);
    assert.equal(parseSortDirection(1), 1);
    assert.equal(parseSortDirection("invalid", 1), 1);
  });

  it("maps allowed sort keys and falls back for unknown keys", () => {
    const allowedSorts = {
      createdAt: "createdAt",
      preferredDate: "pickup.preferredDate",
      requestNumber: "requestNumber",
    };

    assert.deepEqual(buildSort("preferredDate", "asc", allowedSorts, "createdAt"), {
      "pickup.preferredDate": 1,
    });
    assert.deepEqual(buildSort("unknown", "invalid", allowedSorts, "createdAt"), {
      createdAt: -1,
    });
  });
});

describe("parseEnumFilter", () => {
  it("returns allowed values and rejects unknown ones", () => {
    assert.equal(parseEnumFilter("PAID", REQUEST_STATUSES), "PAID");
    assert.equal(parseEnumFilter("  SCHEDULED  ", REQUEST_STATUSES), "SCHEDULED");
    assert.equal(parseEnumFilter("INVALID", REQUEST_STATUSES), undefined);
    assert.equal(parseEnumFilter(undefined, REQUEST_STATUSES), undefined);
  });
});
