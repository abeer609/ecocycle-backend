import type { TimeSlot } from "../constants/domain.js";

export const PASSED_TIME_SLOT_MESSAGE =
  "This pickup time slot has already passed. Choose a later time slot.";

export function getTimeSlotStartMinutes(timeSlot: TimeSlot): number {
  const [start = "00:00"] = timeSlot.split("-");
  const [hoursPart = "0", minutesPart = "0"] = start.split(":");
  const hours = Number(hoursPart);
  const minutes = Number(minutesPart);
  return hours * 60 + minutes;
}

export function getTimeSlotStartOnDate(preferredDate: Date, timeSlot: TimeSlot): Date {
  const totalMinutes = getTimeSlotStartMinutes(timeSlot);
  return new Date(
    preferredDate.getUTCFullYear(),
    preferredDate.getUTCMonth(),
    preferredDate.getUTCDate(),
    Math.floor(totalMinutes / 60),
    totalMinutes % 60,
    0,
    0,
  );
}

export function isTimeSlotPassed(
  preferredDate: Date,
  timeSlot: TimeSlot,
  now: Date = new Date(),
): boolean {
  return getTimeSlotStartOnDate(preferredDate, timeSlot).getTime() <= now.getTime();
}
