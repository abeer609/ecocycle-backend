import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getTimeSlotStartMinutes,
  getTimeSlotStartOnDate,
  isTimeSlotPassed,
} from "./pickup-time.js";

const preferredDate = new Date(Date.UTC(2026, 11, 20));

function localDateTime(hours: number, minutes: number): Date {
  return new Date(2026, 11, 20, hours, minutes, 0, 0);
}

describe("pickup time slots", () => {
  it("parses slot start minutes", () => {
    assert.equal(getTimeSlotStartMinutes("09:00-12:00"), 540);
    assert.equal(getTimeSlotStartMinutes("12:00-15:00"), 720);
    assert.equal(getTimeSlotStartMinutes("15:00-18:00"), 900);
  });

  it("builds the slot start on the selected calendar date", () => {
    const start = getTimeSlotStartOnDate(preferredDate, "15:00-18:00");
    assert.equal(start.getFullYear(), 2026);
    assert.equal(start.getMonth(), 11);
    assert.equal(start.getDate(), 20);
    assert.equal(start.getHours(), 15);
    assert.equal(start.getMinutes(), 0);
  });

  it("marks slots whose start time has passed on the same date", () => {
    const now = localDateTime(11, 15);
    assert.equal(isTimeSlotPassed(preferredDate, "09:00-12:00", now), true);
    assert.equal(isTimeSlotPassed(preferredDate, "12:00-15:00", now), false);
    assert.equal(isTimeSlotPassed(preferredDate, "15:00-18:00", now), false);
  });

  it("marks all slots passed late in the evening", () => {
    const now = localDateTime(23, 15);
    assert.equal(isTimeSlotPassed(preferredDate, "09:00-12:00", now), true);
    assert.equal(isTimeSlotPassed(preferredDate, "12:00-15:00", now), true);
    assert.equal(isTimeSlotPassed(preferredDate, "15:00-18:00", now), true);
  });

  it("treats the exact slot start time as passed", () => {
    const now = localDateTime(15, 0);
    assert.equal(isTimeSlotPassed(preferredDate, "12:00-15:00", now), true);
    assert.equal(isTimeSlotPassed(preferredDate, "15:00-18:00", now), true);
  });

  it("allows every slot on a future date and blocks past dates", () => {
    const now = localDateTime(23, 15);
    const future = new Date(Date.UTC(2026, 11, 21));
    const past = new Date(Date.UTC(2026, 11, 19));
    for (const slot of ["09:00-12:00", "12:00-15:00", "15:00-18:00"] as const) {
      assert.equal(isTimeSlotPassed(future, slot, now), false);
      assert.equal(isTimeSlotPassed(past, slot, now), true);
    }
  });
});
