import assert from "node:assert/strict";
import test from "node:test";
import { serializeNotification } from "./notifications.js";

test("serializeNotification converts a notification into an API-friendly view", () => {
  const view = serializeNotification({
    _id: "6b280a680063684782df720a",
    type: "REQUEST_APPROVED",
    title: "Request approved",
    message: "Your collection request was approved.",
    link: "/dashboard/requests/abc",
    read: false,
    createdAt: new Date("2026-12-20T12:30:00.000Z"),
  });

  assert.deepEqual(view, {
    id: "6b280a680063684782df720a",
    type: "REQUEST_APPROVED",
    title: "Request approved",
    message: "Your collection request was approved.",
    link: "/dashboard/requests/abc",
    read: false,
    createdAt: "2026-12-20T12:30:00.000Z",
  });
});

test("serializeNotification normalizes optional link and invalid timestamps", () => {
  const view = serializeNotification({
    _id: { toString: () => "abc123" } as unknown as string,
    type: "PAYMENT_COMPLETED",
    title: "Payment successful",
    message: "Payment verified.",
    read: true,
    createdAt: "not-a-date",
  });

  assert.equal(view.id, "abc123");
  assert.equal(view.link, null);
  assert.equal(view.read, true);
  assert.equal(view.createdAt, null);
});

test("serializeNotification preserves a missing createdAt as null", () => {
  const view = serializeNotification({
    _id: "abc123",
    type: "REQUEST_COMPLETED",
    title: "Completed",
    message: "Your request is complete.",
    read: true,
  });

  assert.equal(view.createdAt, null);
});
