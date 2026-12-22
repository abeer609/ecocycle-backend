import { Router, type Request } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import {
  CANCELLABLE_REQUEST_STATUSES,
  REQUEST_STATUSES,
  TIME_SLOT_VALUES,
  type RequestStatus,
} from "../constants/domain.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errorHandler.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { Payment } from "../models/Payment.js";
import { ServiceArea } from "../models/ServiceArea.js";
import { User } from "../models/User.js";
import { WasteCategory } from "../models/WasteCategory.js";
import { calculateEstimatedFee } from "../services/fee.js";
import { createNotifications, type CreateNotificationInput } from "../services/notifications.js";
import {
  isTimeSlotPassed,
  PASSED_TIME_SLOT_MESSAGE,
} from "../services/pickup-time.js";
import {
  buildSort,
  escapeRegex,
  parseEnumFilter,
  parsePagination,
} from "../services/query.js";
import { generateRequestNumber } from "../services/request-number.js";
import {
  serializeRequests,
  serializeRequestWithContext,
  type RequestDocument,
} from "../services/request-serialization.js";
import { isObjectIdString, parseInput } from "../services/validation.js";

export const requestsRouter = Router();
requestsRouter.use(requireAuth, requireRole("customer"));

const createRequestSchema = z
  .object({
    categories: z
      .array(
        z
          .object({
            categoryId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid waste category"),
            estimatedWeight: z
              .number()
              .finite()
              .positive("Estimated weight must be greater than 0")
              .max(100000, "Estimated weight is too large"),
            description: z
              .string()
              .trim()
              .max(500, "Description must be 500 characters or fewer")
              .optional(),
            wasteImage: z.union([z.url("Waste image must be a valid URL"), z.literal("")]).optional(),
          })
          .strict(),
      )
      .min(1, "Select at least one waste category")
      .max(20, "You can select up to 20 waste categories"),
    pickup: z
      .object({
        address: z
          .string()
          .trim()
          .min(5, "Enter a complete pickup address")
          .max(300, "Pickup address is too long"),
        areaId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Select a valid service area"),
        preferredDate: z
          .string()
          .trim()
          .min(1, "Choose a preferred pickup date")
          .refine((value) => !Number.isNaN(Date.parse(value)), "Choose a valid pickup date"),
        timeSlot: z.enum(TIME_SLOT_VALUES),
        instructions: z
          .string()
          .trim()
          .max(500, "Instructions must be 500 characters or fewer")
          .optional(),
      })
      .strict(),
  })
  .strict();

const cancelRequestSchema = z
  .object({
    reason: z.string().trim().max(300, "Cancellation reason must be 300 characters or fewer").optional(),
  })
  .strict();

function getCustomerObjectId(req: Request): Types.ObjectId {
  const userId = req.user?.id;
  if (!isObjectIdString(userId)) {
    throw new HttpError(401, "Invalid authentication token");
  }
  return new Types.ObjectId(userId);
}

function isRequestNumberCollision(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const duplicate = error as { code?: number; keyPattern?: Record<string, unknown> };
  return duplicate.code === 11000 && Boolean(duplicate.keyPattern?.requestNumber);
}

function roundAmount(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

async function notifyAdminsOfNewRequest(request: RequestDocument, customerName: string): Promise<void> {
  try {
    const admins = await User.find({ role: "admin", banned: { $ne: true } }).select("_id").lean();
    const notifications: CreateNotificationInput[] = admins.map((admin) => ({
      userId: admin._id,
      type: "REQUEST_CREATED",
      title: "New collection request",
      message: `${customerName} submitted request ${request.requestNumber}.`,
      link: `/admin/requests/${request._id.toString()}`,
    }));
    await createNotifications(notifications);
  } catch (error) {
    console.error(
      "[notifications] Failed to notify admins of new request:",
      error instanceof Error ? error.message : error,
    );
  }
}

async function notifyRequestCancelled(request: RequestDocument): Promise<void> {
  try {
    const admins = await User.find({ role: "admin", banned: { $ne: true } }).select("_id").lean();
    const notifications: CreateNotificationInput[] = admins.map((admin) => ({
      userId: admin._id,
      type: "REQUEST_CANCELLED",
      title: "Collection request cancelled",
      message: `Request ${request.requestNumber} was cancelled by the customer.`,
      link: `/admin/requests/${request._id.toString()}`,
    }));

    if (request.assignedOperatorId) {
      notifications.push({
        userId: request.assignedOperatorId,
        type: "REQUEST_CANCELLED",
        title: "Assigned request cancelled",
        message: `Request ${request.requestNumber} was cancelled by the customer.`,
        link: `/operator/requests/${request._id.toString()}`,
      });
    }

    await createNotifications(notifications);
  } catch (error) {
    console.error(
      "[notifications] Failed to notify cancellation:",
      error instanceof Error ? error.message : error,
    );
  }
}

requestsRouter.get("/stats", async (req, res) => {
  const customerId = getCustomerObjectId(req);

  const [statusRows, wasteRows, paidRows, recentDocs] = await Promise.all([
    CollectionRequest.aggregate([
      { $match: { customerId } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    CollectionRequest.aggregate([
      { $match: { customerId } },
      { $unwind: "$categories" },
      { $match: { "categories.actualWeight": { $exists: true, $ne: null } } },
      { $group: { _id: null, total: { $sum: "$categories.actualWeight" } } },
    ]),
    Payment.aggregate([
      { $match: { customerId, status: "PAID" } },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]),
    CollectionRequest.find({ customerId }).sort({ createdAt: -1 }).limit(5).lean(),
  ]);

  const statusCounts = Object.fromEntries(REQUEST_STATUSES.map((status) => [status, 0])) as Record<
    RequestStatus,
    number
  >;
  for (const row of statusRows as Array<{ _id: unknown; count: number }>) {
    if (typeof row._id === "string" && (REQUEST_STATUSES as readonly string[]).includes(row._id)) {
      statusCounts[row._id as RequestStatus] = row.count;
    }
  }

  const totalRequests = Object.values(statusCounts).reduce((sum, count) => sum + count, 0);
  const recentRequests = await serializeRequests(recentDocs as unknown as RequestDocument[]);

  res.status(200).json({
    summary: {
      totalRequests,
      pendingRequests: statusCounts.REQUESTED + statusCounts.APPROVED,
      scheduledPickups: statusCounts.SCHEDULED,
      completedCollections: statusCounts.COMPLETED,
      totalWasteCollected: roundAmount((wasteRows[0] as { total?: number } | undefined)?.total ?? 0),
      totalAmountPaid: roundAmount((paidRows[0] as { total?: number } | undefined)?.total ?? 0),
    },
    statusCounts,
    recentRequests,
  });
});

requestsRouter.get("/my", async (req, res) => {
  const customerId = getCustomerObjectId(req);
  const pagination = parsePagination(req.query.page, req.query.limit, {
    defaultLimit: 8,
    maxLimit: 50,
  });
  const filter: Record<string, unknown> = { customerId };

  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  if (search) {
    filter.requestNumber = { $regex: escapeRegex(search.slice(0, 64)), $options: "i" };
  }

  if (req.query.status !== undefined && req.query.status !== "") {
    const status = parseEnumFilter(req.query.status, REQUEST_STATUSES);
    if (!status) {
      throw new HttpError(400, "Invalid request status filter");
    }
    filter.status = status;
  }

  const sort = buildSort(
    req.query.sortBy,
    req.query.sortOrder,
    {
      createdAt: "createdAt",
      preferredDate: "pickup.preferredDate",
      estimatedFee: "estimatedFee",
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

requestsRouter.get("/:id", async (req, res) => {
  const customerId = getCustomerObjectId(req);
  const { id } = req.params;
  if (!isObjectIdString(id)) {
    throw new HttpError(404, "Collection request not found");
  }

  const request = await CollectionRequest.findOne({ _id: id, customerId }).lean();
  if (!request) {
    throw new HttpError(404, "Collection request not found");
  }

  res.status(200).json({
    request: await serializeRequestWithContext(request as unknown as RequestDocument),
  });
});

requestsRouter.patch("/:id/cancel", async (req, res) => {
  const customerId = getCustomerObjectId(req);
  const { id } = req.params;
  if (!isObjectIdString(id)) {
    throw new HttpError(404, "Collection request not found");
  }

  const parsed = parseInput(cancelRequestSchema, req.body ?? {}, "Invalid cancellation details");
  const reason = parsed.reason || undefined;

  const existing = await CollectionRequest.findOne({ _id: id, customerId }).select("status").lean();
  if (!existing) {
    throw new HttpError(404, "Collection request not found");
  }

  if (!(CANCELLABLE_REQUEST_STATUSES as readonly RequestStatus[]).includes(existing.status)) {
    throw new HttpError(
      400,
      "This request can no longer be cancelled.",
    );
  }

  const now = new Date();
  const cancelled = await CollectionRequest.findOneAndUpdate(
    { _id: id, customerId, status: { $in: [...CANCELLABLE_REQUEST_STATUSES] } },
    {
      $set: {
        status: "CANCELLED",
        cancellation: {
          cancelledAt: now,
          cancelledBy: customerId,
          cancelledByRole: "customer",
          ...(reason ? { reason } : {}),
        },
      },
      $push: {
        statusHistory: {
          status: "CANCELLED",
          at: now,
          by: customerId,
          byRole: "customer",
          ...(reason ? { note: reason } : {}),
        },
      },
    },
    { new: true },
  ).lean();

  if (!cancelled) {
    const latest = await CollectionRequest.findOne({ _id: id, customerId }).select("status").lean();
    if (!latest) {
      throw new HttpError(404, "Collection request not found");
    }
    throw new HttpError(
      400,
      "This request can no longer be cancelled.",
    );
  }

  const cancelledDoc = cancelled as unknown as RequestDocument;
  await notifyRequestCancelled(cancelledDoc);

  res.status(200).json({
    request: await serializeRequestWithContext(cancelledDoc),
  });
});

requestsRouter.post("/", async (req, res) => {
  const customerId = getCustomerObjectId(req);
  const parsed = parseInput(createRequestSchema, req.body, "Invalid collection request");

  const preferredDate = new Date(parsed.pickup.preferredDate);
  if (Number.isNaN(preferredDate.getTime())) {
    throw new HttpError(400, "Choose a valid pickup date");
  }
  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);
  if (preferredDate.getTime() < startOfToday.getTime()) {
    throw new HttpError(400, "Preferred pickup date cannot be in the past");
  }
  if (isTimeSlotPassed(preferredDate, parsed.pickup.timeSlot, new Date())) {
    throw new HttpError(400, PASSED_TIME_SLOT_MESSAGE);
  }

  const requestedIds = parsed.categories.map((category) => category.categoryId);
  if (new Set(requestedIds).size !== requestedIds.length) {
    throw new HttpError(400, "Each waste category can be selected only once");
  }

  const [categoryDocs, area] = await Promise.all([
    WasteCategory.find({ _id: { $in: requestedIds }, active: true })
      .select("name image pricePerKg")
      .lean(),
    ServiceArea.findOne({ _id: parsed.pickup.areaId, active: true }).select("_id").lean(),
  ]);

  const categoryById = new Map(categoryDocs.map((category) => [String(category._id), category]));
  const unavailableCategoryIds = requestedIds.filter((id) => !categoryById.has(id));
  if (unavailableCategoryIds.length > 0) {
    throw new HttpError(400, "One or more selected waste categories are no longer available", {
      unavailableCategoryIds,
    });
  }
  if (!area) {
    throw new HttpError(400, "The selected service area is not available");
  }

  const items = parsed.categories.map((item) => {
    const category = categoryById.get(item.categoryId)!;
    return {
      categoryId: category._id,
      name: category.name,
      image: category.image,
      unitPrice: category.pricePerKg,
      estimatedWeight: item.estimatedWeight,
      ...(item.description ? { description: item.description } : {}),
      ...(item.wasteImage ? { wasteImage: item.wasteImage } : {}),
      processingStatus: "PENDING" as const,
    };
  });

  const estimatedFee = calculateEstimatedFee(items);
  const now = new Date();
  let created: RequestDocument | null = null;

  for (let attempt = 0; attempt < 5 && !created; attempt += 1) {
    try {
      const document = await CollectionRequest.create({
        requestNumber: generateRequestNumber(now),
        customerId,
        categories: items,
        estimatedFee,
        status: "REQUESTED",
        paymentStatus: "UNPAID",
        pickup: {
          address: parsed.pickup.address,
          areaId: new Types.ObjectId(parsed.pickup.areaId),
          preferredDate,
          timeSlot: parsed.pickup.timeSlot,
          ...(parsed.pickup.instructions ? { instructions: parsed.pickup.instructions } : {}),
        },
        statusHistory: [
          {
            status: "REQUESTED",
            at: now,
            by: customerId,
            byRole: "customer",
          },
        ],
      });
      created = document.toObject() as unknown as RequestDocument;
    } catch (error) {
      if (isRequestNumberCollision(error) && attempt < 4) {
        continue;
      }
      throw error;
    }
  }

  if (!created) {
    throw new HttpError(500, "Unable to generate a unique request number");
  }

  const customer = await User.findById(customerId).select("name").lean();
  const customerName = customer?.name ?? req.user?.name ?? "A customer";
  await notifyAdminsOfNewRequest(created, customerName);

  res.status(201).json({
    request: await serializeRequestWithContext(created),
  });
});
