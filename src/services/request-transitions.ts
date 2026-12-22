import type { RequestStatus } from "../constants/domain.js";

export const REQUEST_STATUS_TRANSITIONS: Record<RequestStatus, readonly RequestStatus[]> = {
  REQUESTED: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["SCHEDULED", "CANCELLED"],
  SCHEDULED: ["COLLECTED", "CANCELLED"],
  COLLECTED: ["AWAITING_PAYMENT"],
  AWAITING_PAYMENT: ["PAID"],
  PAID: ["COMPLETED"],
  REJECTED: [],
  COMPLETED: [],
  CANCELLED: [],
};

export class InvalidRequestTransitionError extends Error {
  readonly statusCode = 400;
  readonly from: RequestStatus;
  readonly to: RequestStatus;

  constructor(from: RequestStatus, to: RequestStatus) {
    super(`Invalid request status transition: ${from} -> ${to}`);
    this.name = "InvalidRequestTransitionError";
    this.from = from;
    this.to = to;
  }
}

export function allowedNextStatuses(from: RequestStatus): readonly RequestStatus[] {
  return REQUEST_STATUS_TRANSITIONS[from];
}

export function canTransitionRequest(from: RequestStatus, to: RequestStatus): boolean {
  return REQUEST_STATUS_TRANSITIONS[from].includes(to);
}

export function assertRequestTransition(from: RequestStatus, to: RequestStatus): void {
  if (!canTransitionRequest(from, to)) {
    throw new InvalidRequestTransitionError(from, to);
  }
}
