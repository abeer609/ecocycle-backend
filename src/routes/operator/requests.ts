import { Router, type Request } from "express";
import { z } from "zod";
import {
  REQUEST_STATUSES,
  TIME_SLOT_VALUES,
  type RequestStatus,
} from "../../constants/domain.js";
import { HttpError } from "../../middleware/errorHandler.js";
import { CollectionRequest } from "../../models/CollectionRequest.js";
import { RecyclingCenter } from "../../models/RecyclingCenter.js";
import { User } from "../../models/User.js";
import { calculateFinalFee } from "../../services/fee.js";
import { createNotifications, type CreateNotificationInput } from "../../services/notifications.js";
import { buildSort, escapeRegex, parseEnumFilter, parsePagination } from "../../services/query.js";
import { validateRecyclingSplit } from "../../services/recycling.js";
import {
  serializeRequestWithContext,
  serializeRequests,
  type RequestDocument,
} from "../../services/request-serialization.js";
import { isObjectIdString, parseInput } from "../../services/validation.js";
import { parseOperatorObjectId, parseRequestId } from "./helpers.js";

export const operatorRequestsRouter = Router();

const scheduleSchema = z
  .object({
    date: z
      .string()
      .trim()
      .min(1, "Select a confirmed pickup date")
      .refine((value) => !Number.isNaN(Date.parse(value)), "Select a valid pickup date"),
    timeSlot: z.enum(TIME_SLOT_VALUES),
  })
  .strict();

const collectSchema = z
  .object({
    categories: z
      .array(
        z
          .object({
            categoryId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid waste category"),
            actualWeight: z
              .number()
              .finite("Actual weight must be a number")
              .positive("Actual weight must be greater than 0")
              .max(100000, "Actual weight is too large"),
          })
          .strict(),
      )
      .min(1, "Provide actual weights for the selected categories"),
    collectionDate: z
      .string()
      .trim()
      .min(1, "Select the collection date")
      .refine((value) => !Number.isNaN(Date.parse(value)), "Select a valid collection date"),
    proofImage: z.union([z.url("Collection proof must be a valid URL"), z.literal("")]).optional(),
    notes: z.string().trim().max(500, "Collection notes must be 500 characters or fewer").optional(),
  })
  .strict();

const recyclingSchema = z
  .object({
    categoryId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid waste category"),
    recyclableWeight: z
      .number()
      .finite("Recyclable weight must be a number")
      .min(0, "Recyclable weight cannot be negative")
      .max(100000, "Recyclable weight is too large"),
    nonRecyclableWeight: z
      .number()
      .finite("Non-recyclable weight must be a number")
      .min(0, "Non-recyclable weight cannot be negative")
      .max(100000, "Non-recyclable weight is too large"),
    recyclingCenterId: z
      .union([z.string().regex(/^[0-9a-fA-F]{24}$/, "Select a valid recycling center"), z.literal(""), z.null()])
      .optional(),
    processingNotes: z.string().trim().max(500, "Processing notes must be 500 characters or fewer").optional(),
  })
  .strict();

function formatDateLabel(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

async function notifySafely(inputs: CreateNotificationInput[]): Promise<void> {
  try {
    await createNotifications(inputs);
  } catch (error) {
    console.error(
      "[notifications] Failed to create operator notifications:",
      error instanceof Error ? error.message : error,
    );
  }
}

async function findOwnedRequest(id: string, operatorId: ReturnType<typeof parseOperatorObjectId>): Promise<RequestDocument> {
  const request = await CollectionRequest.findOne({ _id: id, assignedOperatorId: operatorId }).lean();
  if (!request) {
    throw new HttpError(404, "Collection request not found");
  }
  return request as unknown as RequestDocument;
}

function assertCollectionDateNotFuture(collectionDate: Date, now: Date): void {
  const endOfToday = new Date(now);
  endOfToday.setUTCHours(23, 59, 59, 999);
  if (collectionDate.getTime() > endOfToday.getTime()) {
    throw new HttpError(400, "Collection date cannot be in the future");
  }
}

operatorRequestsRouter.get("/", async (req, res) => {
  const operatorId = parseOperatorObjectId(req);
  const pagination = parsePagination(req.query.page, req.query.limit, {
    defaultLimit: 8,
    maxLimit: 50,
  });
  const filter: Record<string, unknown> = { assignedOperatorId: operatorId };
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

operatorRequestsRouter.get("/:id", async (req, res) => {
  const operatorId = parseOperatorObjectId(req);
  const id = parseRequestId(req.params.id);
  const request = await findOwnedRequest(id, operatorId);

  res.status(200).json({ request: await serializeRequestWithContext(request) });
});

operatorRequestsRouter.patch("/:id/schedule", async (req, res) => {
  const operatorId = parseOperatorObjectId(req);
  const id = parseRequestId(req.params.id);
  const existing = await findOwnedRequest(id, operatorId);
  const parsed = parseInput(scheduleSchema, req.body ?? {}, "Invalid pickup schedule");

  if (existing.status !== "APPROVED" && existing.status !== "SCHEDULED") {
    throw new HttpError(
      400,
      existing.status === "REQUESTED"
        ? "This request must be approved and assigned before scheduling"
        : "The pickup schedule can only be changed before collection starts",
    );
  }

  const now = new Date();
  const pickupDate = new Date(parsed.date);
  if (Number.isNaN(pickupDate.getTime())) {
    throw new HttpError(400, "Select a valid pickup date");
  }
  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);
  if (pickupDate.getTime() < startOfToday.getTime()) {
    throw new HttpError(400, "Pickup date cannot be in the past");
  }

  const rescheduling = existing.status === "SCHEDULED";
  const updated = await CollectionRequest.findOneAndUpdate(
    { _id: id, assignedOperatorId: operatorId, status: { $in: ["APPROVED", "SCHEDULED"] } },
    {
      $set: {
        status: "SCHEDULED",
        schedule: { date: pickupDate, timeSlot: parsed.timeSlot },
      },
      $push: {
        statusHistory: {
          status: "SCHEDULED",
          at: now,
          by: operatorId,
          byRole: "operator",
          note: `${rescheduling ? "Pickup rescheduled" : "Pickup scheduled"} for ${formatDateLabel(pickupDate)} (${parsed.timeSlot})`,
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
      type: "REQUEST_SCHEDULED",
      title: rescheduling ? "Pickup rescheduled" : "Pickup scheduled",
      message: `Your collection request ${updated.requestNumber} pickup has been ${rescheduling ? "rescheduled" : "scheduled"} for ${formatDateLabel(pickupDate)} (${parsed.timeSlot}).`,
      link: `/dashboard/requests/${id}`,
    },
  ]);

  res.status(200).json({
    request: await serializeRequestWithContext(updated as unknown as RequestDocument),
  });
});

operatorRequestsRouter.patch("/:id/collect", async (req, res) => {
  const operatorId = parseOperatorObjectId(req);
  const id = parseRequestId(req.params.id);
  const existing = await findOwnedRequest(id, operatorId);
  const parsed = parseInput(collectSchema, req.body ?? {}, "Invalid collection details");

  if (existing.status !== "SCHEDULED") {
    throw new HttpError(
      400,
      existing.status === "APPROVED"
        ? "Confirm the pickup schedule before recording collection"
        : existing.status === "REQUESTED"
          ? "This request must be approved and scheduled before recording collection"
          : "Waste collection has already been recorded for this request",
    );
  }

  const requestedIds = parsed.categories.map((item) => item.categoryId);
  if (new Set(requestedIds).size !== requestedIds.length) {
    throw new HttpError(400, "Provide actual weight for each selected category only once");
  }
  const existingIds = new Set(existing.categories.map((category) => category.categoryId.toString()));
  const missingIds = [...existingIds].filter((categoryId) => !requestedIds.includes(categoryId));
  if (missingIds.length > 0 || requestedIds.length !== existingIds.size) {
    throw new HttpError(400, "Provide actual weight for every selected category");
  }

  const now = new Date();
  const collectionDate = new Date(parsed.collectionDate);
  if (Number.isNaN(collectionDate.getTime())) {
    throw new HttpError(400, "Select a valid collection date");
  }
  assertCollectionDateNotFuture(collectionDate, now);

  const weights = new Map(parsed.categories.map((item) => [item.categoryId, item.actualWeight]));
  const finalFee = calculateFinalFee(
    existing.categories.map((category) => ({
      actualWeight: weights.get(category.categoryId.toString())!,
      unitPrice: category.unitPrice,
    })),
  );

  const updatedCategories = existing.categories.map((category) => ({
    ...category,
    actualWeight: weights.get(category.categoryId.toString())!,
    processingStatus: "PENDING" as const,
  }));

  const proofImage = parsed.proofImage?.trim() || undefined;
  const notes = parsed.notes?.trim() || undefined;

  const updated = await CollectionRequest.findOneAndUpdate(
    { _id: id, assignedOperatorId: operatorId, status: "SCHEDULED" },
    {
      $set: {
        status: "COLLECTED",
        finalFee,
        categories: updatedCategories,
        collection: {
          actualDate: collectionDate,
          ...(proofImage ? { proofImage } : {}),
          ...(notes ? { notes } : {}),
        },
      },
      $push: {
        statusHistory: {
          status: "COLLECTED",
          at: now,
          by: operatorId,
          byRole: "operator",
          note: "Actual collected weights recorded; final fee calculated",
        },
      },
    },
    { new: true },
  ).lean();

  if (!updated) {
    throw new HttpError(409, "This request was updated by another process. Please refresh and try again.");
  }

  res.status(200).json({
    request: await serializeRequestWithContext(updated as unknown as RequestDocument),
  });
});

operatorRequestsRouter.patch("/:id/confirm-fee", async (req, res) => {
  const operatorId = parseOperatorObjectId(req);
  const id = parseRequestId(req.params.id);
  const existing = await findOwnedRequest(id, operatorId);

  if (existing.status === "AWAITING_PAYMENT") {
    throw new HttpError(400, "The final fee has already been confirmed for this request");
  }
  if (existing.status !== "COLLECTED") {
    throw new HttpError(400, "Only collected requests can be moved to awaiting payment");
  }
  if (typeof existing.finalFee !== "number" || !Number.isFinite(existing.finalFee)) {
    throw new HttpError(400, "The final fee has not been calculated for this request");
  }

  const now = new Date();
  const finalFee = existing.finalFee;
  const updated = await CollectionRequest.findOneAndUpdate(
    { _id: id, assignedOperatorId: operatorId, status: "COLLECTED" },
    {
      $set: { status: "AWAITING_PAYMENT" },
      $push: {
        statusHistory: {
          status: "AWAITING_PAYMENT",
          at: now,
          by: operatorId,
          byRole: "operator",
          note: `Final fee ৳${formatAmount(finalFee)} confirmed`,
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
      type: "REQUEST_COLLECTED",
      title: "Collection completed — payment due",
      message: `Your collection request ${updated.requestNumber} has been collected. The final fee is ৳${formatAmount(finalFee)}. Please complete payment from your dashboard.`,
      link: `/dashboard/requests/${id}`,
    },
  ]);

  res.status(200).json({
    request: await serializeRequestWithContext(updated as unknown as RequestDocument),
  });
});

operatorRequestsRouter.patch("/:id/recycling", async (req, res) => {
  const operatorId = parseOperatorObjectId(req);
  const id = parseRequestId(req.params.id);
  const existing = await findOwnedRequest(id, operatorId);
  const parsed = parseInput(recyclingSchema, req.body ?? {}, "Invalid recycling details");

  if (existing.status === "COMPLETED") {
    throw new HttpError(400, "Completed requests cannot be modified");
  }
  if (existing.status !== "PAID" || existing.paymentStatus !== "PAID") {
    throw new HttpError(400, "Recycling can only be recorded after payment is confirmed");
  }

  const category = existing.categories.find(
    (item) => item.categoryId.toString() === parsed.categoryId,
  );
  if (!category) {
    throw new HttpError(400, "Waste category not found in this request");
  }
  if (typeof category.actualWeight !== "number") {
    throw new HttpError(400, "Actual collected weight is missing for this category");
  }

  const splitError = validateRecyclingSplit({
    actualWeight: category.actualWeight,
    recyclableWeight: parsed.recyclableWeight,
    nonRecyclableWeight: parsed.nonRecyclableWeight,
  });
  if (splitError) {
    throw new HttpError(400, splitError);
  }

  let recyclingCenterId: string | null = null;
  if (parsed.recyclingCenterId) {
    if (!isObjectIdString(parsed.recyclingCenterId)) {
      throw new HttpError(400, "Select a valid recycling center");
    }
    const center = await RecyclingCenter.findOne({
      _id: parsed.recyclingCenterId,
      active: true,
    })
      .select("_id")
      .lean();
    if (!center) {
      throw new HttpError(400, "Selected recycling center is not active or does not exist");
    }
    recyclingCenterId = String(center._id);
  }

  const notes = parsed.processingNotes?.trim() || undefined;
  const setFields: Record<string, unknown> = {
    "categories.$[category].recyclableWeight": parsed.recyclableWeight,
    "categories.$[category].nonRecyclableWeight": parsed.nonRecyclableWeight,
    "categories.$[category].processingStatus": "PROCESSED",
  };
  const unsetFields: Record<string, string> = {};
  if (recyclingCenterId) {
    setFields["categories.$[category].recyclingCenter"] = recyclingCenterId;
  } else {
    unsetFields["categories.$[category].recyclingCenter"] = "";
  }
  if (notes) {
    setFields["categories.$[category].processingNotes"] = notes;
  } else {
    unsetFields["categories.$[category].processingNotes"] = "";
  }

  const update: Record<string, unknown> = { $set: setFields };
  if (Object.keys(unsetFields).length > 0) {
    update.$unset = unsetFields;
  }

  const updated = await CollectionRequest.findOneAndUpdate(
    { _id: id, assignedOperatorId: operatorId, status: "PAID", paymentStatus: "PAID" },
    update,
    {
      new: true,
      arrayFilters: [{ "category.categoryId": category.categoryId }],
    },
  ).lean();

  if (!updated) {
    throw new HttpError(409, "This request was updated by another process. Please refresh and try again.");
  }

  const wasFullyProcessed = existing.categories.every(
    (item) => item.processingStatus === "PROCESSED",
  );
  const isFullyProcessed = updated.categories.every(
    (item) => item.processingStatus === "PROCESSED",
  );
  if (!wasFullyProcessed && isFullyProcessed) {
    await notifySafely([
      {
        userId: updated.customerId,
        type: "RECYCLING_COMPLETED",
        title: "Recycling completed",
        message: `Recycling has been recorded for all waste categories in request ${updated.requestNumber}.`,
        link: `/dashboard/requests/${id}`,
      },
    ]);
  }

  res.status(200).json({
    request: await serializeRequestWithContext(updated as unknown as RequestDocument),
  });
});

operatorRequestsRouter.patch("/:id/complete", async (req, res) => {
  const operatorId = parseOperatorObjectId(req);
  const id = parseRequestId(req.params.id);
  const existing = await findOwnedRequest(id, operatorId);

  if (existing.status === "COMPLETED") {
    throw new HttpError(400, "This request has already been completed");
  }
  if (existing.status !== "PAID" || existing.paymentStatus !== "PAID") {
    throw new HttpError(400, "Complete the request after payment and recycling are recorded");
  }

  if (
    existing.categories.length === 0 ||
    existing.categories.some((category) => category.processingStatus !== "PROCESSED")
  ) {
    throw new HttpError(
      400,
      "Record recycling for every waste category before completing this request",
    );
  }
  for (const category of existing.categories) {
    if (typeof category.actualWeight !== "number") {
      throw new HttpError(400, `Actual collected weight is missing for ${category.name}`);
    }
    const splitError = validateRecyclingSplit({
      actualWeight: category.actualWeight,
      recyclableWeight: category.recyclableWeight ?? Number.NaN,
      nonRecyclableWeight: category.nonRecyclableWeight ?? Number.NaN,
    });
    if (splitError) {
      throw new HttpError(400, `${category.name}: ${splitError}`);
    }
  }

  const now = new Date();
  const updated = await CollectionRequest.findOneAndUpdate(
    { _id: id, assignedOperatorId: operatorId, status: "PAID", paymentStatus: "PAID" },
    {
      $set: { status: "COMPLETED" },
      $push: {
        statusHistory: {
          status: "COMPLETED",
          at: now,
          by: operatorId,
          byRole: "operator",
          note: "All waste categories processed and recycling recorded",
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
      type: "REQUEST_COMPLETED",
      title: "Collection request completed",
      message: `Your collection request ${updated.requestNumber} has been fully processed and completed. Recycling details are now available in your dashboard.`,
      link: `/dashboard/requests/${id}`,
    },
  ]);

  res.status(200).json({
    request: await serializeRequestWithContext(updated as unknown as RequestDocument),
  });
});
