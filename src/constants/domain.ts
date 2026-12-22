export const USER_ROLES = ["customer", "operator", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const REQUEST_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "REJECTED",
  "SCHEDULED",
  "COLLECTED",
  "AWAITING_PAYMENT",
  "PAID",
  "COMPLETED",
  "CANCELLED",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const CANCELLABLE_REQUEST_STATUSES = ["REQUESTED", "APPROVED", "SCHEDULED"] as const;

export const PAYMENT_STATUSES = ["UNPAID", "PENDING", "PAID", "FAILED"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PROCESSING_STATUSES = ["PENDING", "PROCESSED"] as const;
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];

export const TIME_SLOT_VALUES = ["09:00-12:00", "12:00-15:00", "15:00-18:00"] as const;
export type TimeSlot = (typeof TIME_SLOT_VALUES)[number];

export const NOTIFICATION_TYPES = [
  "REQUEST_CREATED",
  "REQUEST_APPROVED",
  "REQUEST_REJECTED",
  "REQUEST_SCHEDULED",
  "REQUEST_COLLECTED",
  "PAYMENT_COMPLETED",
  "PAYMENT_FAILED",
  "RECYCLING_COMPLETED",
  "REQUEST_COMPLETED",
  "REQUEST_CANCELLED",
  "REQUEST_REASSIGNED",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
