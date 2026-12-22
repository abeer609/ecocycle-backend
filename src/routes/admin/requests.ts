import { Router, type Request } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import {
  CANCELLABLE_REQUEST_STATUSES,
  PAYMENT_STATUSES,
  REQUEST_STATUSES,
  type PaymentStatus,
  type RequestStatus,
} from "../../constants/domain.js";
import { HttpError } from "../../middleware/errorHandler.js";
import { CollectionRequest } from "../../models/CollectionRequest.js";
import { User } from "../../models/User.js";
import { isAccountActive } from "../../services/admin-helpers.js";
import { createNotifications, type CreateNotificationInput } from "../../services/notifications.js";
import {
  buildSort,
  escapeRegex,
  parseEnumFilter,
  parsePagination,
} from "../../services/query.js";
import {
  serializeRequestWithContext,
  serializeRequests,
  type RequestDocument,
} from "../../services/request-serialization.js";
import { isObjectIdString, parseInput } from "../../services/validation.js";

export const adminRequestsRouter = Router();

const assignmentSchema = z
  .object({
    operatorId: z
      .string()
      .trim()
      .regex(/^[0-9a-fA-F]{24}$/, "Select an active operator"),
  })
  .strict();

const rejectRequestSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, "Enter a clear rejection reason")
      .max(500, "Rejection reason must be 500 characters or fewer"),
  })
  .strict();

const cancelRequestSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .max(300, "Cancellation reason must be 300 characters or fewer")
      .optional(),
  })
  .strict();

function getAdminObjectId(req: Request): Types.ObjectId {
  const userId = req.user?.id;
  if (!isObjectIdString(userId)) {
    throw new HttpError(401, "Invalid authentication token");
  }
  return new Types.ObjectId(userId);
}

function getRequestId(id: string): string {
  if (!isObjectIdString(id)) {
    throw new HttpError(404, "Collection request not found");
  }
  return id;
}

async function notifySafely(inputs: CreateNotificationInput[]): Promise<void> {
  try {
    await createNotifications(inputs);
  } catch (error) {
    console.error(
      "[notifications] Failed to create admin request notifications:",
      error instanceof Error ? error.message : error,
    );
  }
}

async function findActiveOperator(operatorId: string) {
  const operator = await User.findOne({ _id: operatorId, role: "operator" })
    .select("name email phone banned banExpires")
    .lean();
  if (!operator) {
    throw new HttpError(400, "Selected operator was not found");
  }
  if (!isAccountActive({ banned: operator.banned, banExpires: operator.banExpires })) {
    throw new HttpError(400, "Selected operator is inactive and cannot be assigned");
  }
  return operator;
}

adminRequestsRouter.get("/", async (req, res) => {
  const pagination = parsePagination(req.query.page, req.query.limit, {
    defaultLimit: 8,
    maxLimit: 50,
  });
  const filter: Record<string, unknown> = {};
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

  if (search) {
    const pattern = escapeRegex(search.slice(0, 80));
    const customers = await User.find({
      role: "customer",
      name: { $regex: pattern, $options: "i" },
    })
      .select("_id")
      .lean();
    filter.$or = [
      { requestNumber: { $regex: pattern, $options: "i" } },
      { customerId: { $in: customers.map((customer) => customer._id) } },
    ];
  }

  if (req.query.status !== undefined && req.query.status !== "") {
    const status = parseEnumFilter<RequestStatus>(req.query.status, REQUEST_STATUSES);
    if (!status) {
      throw new HttpError(400, "Invalid request status filter");
    }
    filter.status = status;
  }

  if (req.query.paymentStatus !== undefined && req.query.paymentStatus !== "") {
    const paymentStatus = parseEnumFilter<PaymentStatus>(req.query.paymentStatus, PAYMENT_STATUSES);
    if (!paymentStatus) {
      throw new HttpError(400, "Invalid payment status filter");
    }
    filter.paymentStatus = paymentStatus;
  }

  const sort = buildSort(
    req.query.sortBy,
    req.query.sortOrder,
    {
      createdAt: "createdAt",
      preferredDate: "pickup.preferredDate",
      estimatedFee: "estimatedFee",
      finalFee: "finalFee",
    },
    "createdAt",
    -1,
  );

  const [docs, total] = await Promise.all([
    CollectionRequest.find(filter)
      .sort(sort)
      .skip(pagination.skip)
      .limit(pagination.limit)
      .lean(),
    CollectionRequest.countDocuments(filter),
  ]);

  const requests = await serializeRequests(docs as unknown as RequestDocument[]);
  const totalPages = total === 0 ? 0 : Math.ceil(total / pagination.limit);

  res.status(200).json({
    requests,
    pagination: {
      page: pagination.page,
      limit: pagination.limit,
      total,
      totalPages,
      hasNextPage: pagination.page < totalPages,
      hasPreviousPage: pagination.page > 1,
    },
  });
});

adminRequestsRouter.get("/:id", async (req, res) => {
  const id = getRequestId(req.params.id);
  const request = await CollectionRequest.findById(id).lean();
  if (!request) {
    throw new HttpError(404, "Collection request not found");
  }

  res.status(200).json({
    request: await serializeRequestWithContext(request as unknown as RequestDocument),
  });
});

adminRequestsRouter.patch("/:id/approve", async (req, res) => {
  const id = getRequestId(req.params.id);
  const adminId = getAdminObjectId(req);
  const parsed = parseInput(assignmentSchema, req.body ?? {}, "Select an operator to assign");

  const existing = await CollectionRequest.findById(id).select("status requestNumber customerId").lean();
  if (!existing) {
    throw new HttpError(404, "Collection request not found");
  }
  if (existing.status !== "REQUESTED") {
    throw new HttpError(
      400,
      existing.status === "APPROVED"
        ? "This collection request has already been approved"
        : "Only requests awaiting review can be approved",
    );
  }

  const operator = await findActiveOperator(parsed.operatorId);
  const now = new Date();
  const updated = await CollectionRequest.findOneAndUpdate(
    { _id: id, status: "REQUESTED" },
    {
      $set: {
        status: "APPROVED",
        assignedOperatorId: operator._id,
      },
      $push: {
        statusHistory: {
          status: "APPROVED",
          at: now,
          by: adminId,
          byRole: "admin",
          note: `Assigned to ${operator.name}`,
        },
      },
    },
    { new: true },
  ).lean();

  if (!updated) {
    throw new HttpError(409, "This request was updated by another process. Please refresh and try again.");
  }

  const requestNumber = updated.requestNumber;
  const operatorId = String(operator._id);
  await notifySafely([
    {
      userId: updated.customerId,
      type: "REQUEST_APPROVED",
      title: "Request approved",
      message: `Your collection request ${requestNumber} has been approved and assigned to ${operator.name}.`,
      link: `/dashboard/requests/${id}`,
    },
    {
      userId: operatorId,
      type: "REQUEST_APPROVED",
      title: "New request assigned",
      message: `Request ${requestNumber} has been approved and assigned to you.`,
      link: `/operator/requests/${id}`,
    },
  ]);

  res.status(200).json({
    request: await serializeRequestWithContext(updated as unknown as RequestDocument),
  });
});

adminRequestsRouter.patch("/:id/reassign", async (req, res) => {
  const id = getRequestId(req.params.id);
  const adminId = getAdminObjectId(req);
  const parsed = parseInput(assignmentSchema, req.body ?? {}, "Select an operator to assign");

  const existing = await CollectionRequest.findById(id)
    .select("status requestNumber customerId assignedOperatorId")
    .lean();
  if (!existing) {
    throw new HttpError(404, "Collection request not found");
  }

  const status = existing.status;
  if (status !== "APPROVED" && status !== "SCHEDULED") {
    throw new HttpError(400, "Operators can only be reassigned before collection starts");
  }

  if (existing.assignedOperatorId && existing.assignedOperatorId.toString() === parsed.operatorId) {
    throw new HttpError(400, "This operator is already assigned to the request");
  }

  const [operator, previousOperator] = await Promise.all([
    findActiveOperator(parsed.operatorId),
    existing.assignedOperatorId
      ? User.findById(existing.assignedOperatorId).select("name").lean()
      : Promise.resolve(null),
  ]);

  const now = new Date();
  const updated = await CollectionRequest.findOneAndUpdate(
    { _id: id, status: { $in: ["APPROVED", "SCHEDULED"] } },
    {
      $set: { assignedOperatorId: operator._id },
      $push: {
        statusHistory: {
          status,
          at: now,
          by: adminId,
          byRole: "admin",
          note: `Reassigned from ${previousOperator?.name ?? "Unassigned"} to ${operator.name}`,
        },
      },
    },
    { new: true },
  ).lean();

  if (!updated) {
    throw new HttpError(409, "This request was updated by another process. Please refresh and try again.");
  }

  const requestNumber = updated.requestNumber;
  const notifications: CreateNotificationInput[] = [
    {
      userId: operator._id,
      type: "REQUEST_REASSIGNED",
      title: "Request reassigned to you",
      message: `Request ${requestNumber} has been reassigned to you.`,
      link: `/operator/requests/${id}`,
    },
    {
      userId: updated.customerId,
      type: "REQUEST_REASSIGNED",
      title: "Request operator updated",
      message: `Your collection request ${requestNumber} has been reassigned to ${operator.name}.`,
      link: `/dashboard/requests/${id}`,
    },
  ];
  if (existing.assignedOperatorId) {
    notifications.push({
      userId: existing.assignedOperatorId,
      type: "REQUEST_REASSIGNED",
      title: "Request reassigned",
      message: `Request ${requestNumber} is no longer assigned to you.`,
      link: "/operator/dashboard",
    });
  }
  await notifySafely(notifications);

  res.status(200).json({
    request: await serializeRequestWithContext(updated as unknown as RequestDocument),
  });
});

adminRequestsRouter.patch("/:id/reject", async (req, res) => {
  const id = getRequestId(req.params.id);
  const adminId = getAdminObjectId(req);
  const parsed = parseInput(rejectRequestSchema, req.body ?? {}, "Enter a rejection reason");

  const existing = await CollectionRequest.findById(id).select("status requestNumber").lean();
  if (!existing) {
    throw new HttpError(404, "Collection request not found");
  }
  if (existing.status !== "REQUESTED") {
    throw new HttpError(400, "Only requests awaiting review can be rejected");
  }

  const now = new Date();
  const updated = await CollectionRequest.findOneAndUpdate(
    { _id: id, status: "REQUESTED" },
    {
      $set: {
        status: "REJECTED",
        rejectionReason: parsed.reason,
      },
      $push: {
        statusHistory: {
          status: "REJECTED",
          at: now,
          by: adminId,
          byRole: "admin",
          note: parsed.reason,
        },
      },
    },
    { new: true },
  ).lean();

  if (!updated) {
    throw new HttpError(409, "This request was updated by another process. Please refresh and try again.");
  }

  await notifySafely([
    {
      userId: updated.customerId,
      type: "REQUEST_REJECTED",
      title: "Request rejected",
      message: `Your collection request ${updated.requestNumber} was rejected. Reason: ${parsed.reason}`,
      link: `/dashboard/requests/${id}`,
    },
  ]);

  res.status(200).json({
    request: await serializeRequestWithContext(updated as unknown as RequestDocument),
  });
});

adminRequestsRouter.patch("/:id/cancel", async (req, res) => {
  const id = getRequestId(req.params.id);
  const adminId = getAdminObjectId(req);
  const parsed = parseInput(cancelRequestSchema, req.body ?? {}, "Invalid cancellation details");
  const reason = parsed.reason || undefined;

  const existing = await CollectionRequest.findById(id)
    .select("status requestNumber assignedOperatorId")
    .lean();
  if (!existing) {
    throw new HttpError(404, "Collection request not found");
  }
  if (!(CANCELLABLE_REQUEST_STATUSES as readonly RequestStatus[]).includes(existing.status)) {
    throw new HttpError(400, "This collection request can no longer be cancelled");
  }

  const now = new Date();
  const updated = await CollectionRequest.findOneAndUpdate(
    { _id: id, status: { $in: [...CANCELLABLE_REQUEST_STATUSES] } },
    {
      $set: {
        status: "CANCELLED",
        cancellation: {
          cancelledAt: now,
          cancelledBy: adminId,
          cancelledByRole: "admin",
          ...(reason ? { reason } : {}),
        },
      },
      $push: {
        statusHistory: {
          status: "CANCELLED",
          at: now,
          by: adminId,
          byRole: "admin",
          ...(reason ? { note: reason } : { note: "Cancelled by administrator" }),
        },
      },
    },
    { new: true },
  ).lean();

  if (!updated) {
    throw new HttpError(409, "This request was updated by another process. Please refresh and try again.");
  }

  const notifications: CreateNotificationInput[] = [
    {
      userId: updated.customerId,
      type: "REQUEST_CANCELLED",
      title: "Request cancelled",
      message: `Your collection request ${updated.requestNumber} was cancelled by the EcoCycle team.${reason ? ` Reason: ${reason}` : ""}`,
      link: `/dashboard/requests/${id}`,
    },
  ];
  if (existing.assignedOperatorId) {
    notifications.push({
      userId: existing.assignedOperatorId,
      type: "REQUEST_CANCELLED",
      title: "Assigned request cancelled",
      message: `Request ${updated.requestNumber} was cancelled by an administrator.`,
      link: "/operator/dashboard",
    });
  }
  await notifySafely(notifications);

  res.status(200).json({
    request: await serializeRequestWithContext(updated as unknown as RequestDocument),
  });
});
