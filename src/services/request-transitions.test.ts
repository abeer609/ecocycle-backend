import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REQUEST_STATUSES, type RequestStatus } from "../constants/domain.js";
import {
  InvalidRequestTransitionError,
  allowedNextStatuses,
  assertRequestTransition,
  canTransitionRequest,
} from "./request-transitions.js";

describe("request status transitions", () => {
  it("allows every step in the normal workflow", () => {
    const workflow: RequestStatus[] = [
      "REQUESTED",
      "APPROVED",
      "SCHEDULED",
      "COLLECTED",
      "AWAITING_PAYMENT",
      "PAID",
      "COMPLETED",
    ];

    for (let index = 0; index < workflow.length - 1; index += 1) {
      const from = workflow[index] as RequestStatus;
      const to = workflow[index + 1] as RequestStatus;
      assert.equal(canTransitionRequest(from, to), true, `${from} -> ${to}`);
    }
  });

  it("allows rejection and cancellation only from the permitted statuses", () => {
    assert.equal(canTransitionRequest("REQUESTED", "REJECTED"), true);
    assert.equal(canTransitionRequest("REQUESTED", "CANCELLED"), true);
    assert.equal(canTransitionRequest("APPROVED", "CANCELLED"), true);
    assert.equal(canTransitionRequest("SCHEDULED", "CANCELLED"), true);

    assert.equal(canTransitionRequest("APPROVED", "REJECTED"), false);
    assert.equal(canTransitionRequest("COLLECTED", "CANCELLED"), false);
    assert.equal(canTransitionRequest("PAID", "CANCELLED"), false);
  });

  it("rejects skipped or backwards transitions", () => {
    assert.equal(canTransitionRequest("REQUESTED", "SCHEDULED"), false);
    assert.equal(canTransitionRequest("REQUESTED", "CANCELLED"), true);
    assert.equal(canTransitionRequest("REQUESTED", "APPROVED"), true);
    assert.equal(canTransitionRequest("APPROVED", "REQUESTED"), false);
    assert.equal(canTransitionRequest("AWAITING_PAYMENT", "COMPLETED"), false);
    assert.equal(canTransitionRequest("COMPLETED", "PAID"), false);
    assert.equal(canTransitionRequest("SCHEDULED", "AWAITING_PAYMENT"), false);
  });

  it("keeps terminal statuses immutable", () => {
    const terminalStatuses: RequestStatus[] = ["REJECTED", "COMPLETED", "CANCELLED"];

    for (const status of terminalStatuses) {
      assert.deepEqual(allowedNextStatuses(status), []);
      for (const target of REQUEST_STATUSES) {
        assert.equal(canTransitionRequest(status, target), false, `${status} -> ${target}`);
      }
    }
  });

  it("throws a typed error from the assert helper", () => {
    assert.doesNotThrow(() => assertRequestTransition("APPROVED", "SCHEDULED"));

    assert.throws(
      () => assertRequestTransition("COLLECTED", "CANCELLED"),
      (error: unknown) => {
        assert.ok(error instanceof InvalidRequestTransitionError);
        assert.equal(error.statusCode, 400);
        assert.equal(error.from, "COLLECTED");
        assert.equal(error.to, "CANCELLED");
        return true;
      },
    );
  });
});
