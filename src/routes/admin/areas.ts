import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { HttpError } from "../../middleware/errorHandler.js";
import { CollectionRequest } from "../../models/CollectionRequest.js";
import { ServiceArea, type ServiceAreaDoc } from "../../models/ServiceArea.js";
import {
  canDeleteWithUsage,
  isMongoDuplicateKeyError,
} from "../../services/admin-helpers.js";
import { isObjectIdString, parseInput } from "../../services/validation.js";

export const adminAreasRouter = Router();

type AreaLean = ServiceAreaDoc & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};

const areaFields = "name city description active createdAt updatedAt";

const nameSchema = z
  .string()
  .trim()
  .min(2, "Area name must be at least 2 characters")
  .max(80, "Area name must be 80 characters or fewer");
const citySchema = z
  .string()
  .trim()
  .min(2, "City or district must be at least 2 characters")
  .max(80, "City or district must be 80 characters or fewer");
const descriptionSchema = z
  .string()
  .trim()
  .min(5, "Description must be at least 5 characters")
  .max(500, "Description must be 500 characters or fewer");

const createAreaSchema = z
  .object({
    name: nameSchema,
    city: citySchema,
    description: descriptionSchema,
    active: z.boolean().default(true),
  })
  .strict();

const updateAreaSchema = z
  .object({
    name: nameSchema.optional(),
    city: citySchema.optional(),
    description: descriptionSchema.optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, "Provide at least one area field to update");

function toIso(value: Date | undefined | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function getAreaId(id: string): string {
  if (!isObjectIdString(id)) {
    throw new HttpError(404, "Service area not found");
  }
  return id;
}

async function getAreaUsageCounts(ids: Types.ObjectId[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await CollectionRequest.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { "pickup.areaId": { $in: ids } } },
    { $group: { _id: "$pickup.areaId", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
}

function serializeArea(area: AreaLean, usageCount: number) {
  return {
    id: area._id.toString(),
    name: area.name,
    city: area.city,
    description: area.description,
    active: area.active,
    usageCount,
    canDelete: canDeleteWithUsage(usageCount),
    createdAt: toIso(area.createdAt),
    updatedAt: toIso(area.updatedAt),
  };
}

adminAreasRouter.get("/", async (_req, res) => {
  const areas = await ServiceArea.find({}).sort({ city: 1, name: 1 }).select(areaFields).lean();
  const counts = await getAreaUsageCounts(areas.map((area) => area._id));
  res.status(200).json({
    areas: areas.map((area) =>
      serializeArea(area as unknown as AreaLean, counts.get(String(area._id)) ?? 0),
    ),
  });
});

adminAreasRouter.get("/:id", async (req, res) => {
  const id = getAreaId(req.params.id);
  const area = await ServiceArea.findById(id).select(areaFields).lean();
  if (!area) {
    throw new HttpError(404, "Service area not found");
  }

  const usageCount = await CollectionRequest.countDocuments({ "pickup.areaId": area._id });
  res.status(200).json({ area: serializeArea(area as unknown as AreaLean, usageCount) });
});

adminAreasRouter.post("/", async (req, res) => {
  const parsed = parseInput(createAreaSchema, req.body ?? {}, "Invalid service area details");

  try {
    const created = await ServiceArea.create(parsed);
    const area = created.toObject() as unknown as AreaLean;
    res.status(201).json({ area: serializeArea(area, 0) });
  } catch (error) {
    if (isMongoDuplicateKeyError(error)) {
      throw new HttpError(409, "A service area with this name and city already exists");
    }
    throw error;
  }
});

adminAreasRouter.patch("/:id", async (req, res) => {
  const id = getAreaId(req.params.id);
  const parsed = parseInput(updateAreaSchema, req.body ?? {}, "Invalid service area details");

  let updated: AreaLean | null;
  try {
    updated = (await ServiceArea.findByIdAndUpdate(
      id,
      { $set: parsed },
      { new: true, runValidators: true },
    )
      .select(areaFields)
      .lean()) as unknown as AreaLean | null;
  } catch (error) {
    if (isMongoDuplicateKeyError(error)) {
      throw new HttpError(409, "A service area with this name and city already exists");
    }
    throw error;
  }

  if (!updated) {
    throw new HttpError(404, "Service area not found");
  }

  const usageCount = await CollectionRequest.countDocuments({ "pickup.areaId": updated._id });
  res.status(200).json({ area: serializeArea(updated, usageCount) });
});

adminAreasRouter.delete("/:id", async (req, res) => {
  const id = getAreaId(req.params.id);
  const area = await ServiceArea.findById(id).select("_id").lean();
  if (!area) {
    throw new HttpError(404, "Service area not found");
  }

  const usageCount = await CollectionRequest.countDocuments({ "pickup.areaId": area._id });
  if (!canDeleteWithUsage(usageCount)) {
    throw new HttpError(
      409,
      "This service area is used in existing collection requests and cannot be deleted. Deactivate it instead.",
    );
  }

  await ServiceArea.deleteOne({ _id: area._id });
  res.status(200).json({ success: true });
});
