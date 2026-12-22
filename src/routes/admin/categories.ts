import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { HttpError } from "../../middleware/errorHandler.js";
import { CollectionRequest } from "../../models/CollectionRequest.js";
import { WasteCategory, type WasteCategoryDoc } from "../../models/WasteCategory.js";
import {
  canDeleteWithUsage,
  isMongoDuplicateKeyError,
} from "../../services/admin-helpers.js";
import { isObjectIdString, parseInput } from "../../services/validation.js";

export const adminCategoriesRouter = Router();

type CategoryLean = WasteCategoryDoc & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};

const categoryFields = "name description image acceptedExamples pricePerKg active createdAt updatedAt";

const nameSchema = z
  .string()
  .trim()
  .min(2, "Category name must be at least 2 characters")
  .max(80, "Category name must be 80 characters or fewer");
const descriptionSchema = z
  .string()
  .trim()
  .min(10, "Description must be at least 10 characters")
  .max(1000, "Description must be 1000 characters or fewer");
const imageSchema = z.url("Category image must be a valid URL");
const priceSchema = z
  .number()
  .finite("Price per kg must be a number")
  .min(0, "Price per kg cannot be negative")
  .max(1000000, "Price per kg is too large");

const createCategorySchema = z
  .object({
    name: nameSchema,
    description: descriptionSchema,
    image: imageSchema,
    pricePerKg: priceSchema,
    active: z.boolean().default(true),
  })
  .strict();

const updateCategorySchema = z
  .object({
    name: nameSchema.optional(),
    description: descriptionSchema.optional(),
    image: imageSchema.optional(),
    pricePerKg: priceSchema.optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, "Provide at least one category field to update");

function toIso(value: Date | undefined | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function getCategoryId(id: string): string {
  if (!isObjectIdString(id)) {
    throw new HttpError(404, "Category not found");
  }
  return id;
}

async function getCategoryUsageCounts(ids: Types.ObjectId[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await CollectionRequest.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $unwind: "$categories" },
    { $match: { "categories.categoryId": { $in: ids } } },
    { $group: { _id: "$categories.categoryId", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
}

function serializeCategory(category: CategoryLean, usageCount: number) {
  return {
    id: category._id.toString(),
    name: category.name,
    description: category.description,
    image: category.image,
    acceptedExamples: category.acceptedExamples ?? [],
    pricePerKg: category.pricePerKg,
    active: category.active,
    usageCount,
    canDelete: canDeleteWithUsage(usageCount),
    createdAt: toIso(category.createdAt),
    updatedAt: toIso(category.updatedAt),
  };
}

adminCategoriesRouter.get("/", async (_req, res) => {
  const categories = await WasteCategory.find({}).sort({ name: 1 }).select(categoryFields).lean();
  const counts = await getCategoryUsageCounts(categories.map((category) => category._id));
  res.status(200).json({
    categories: categories.map((category) =>
      serializeCategory(category as unknown as CategoryLean, counts.get(String(category._id)) ?? 0),
    ),
  });
});

adminCategoriesRouter.get("/:id", async (req, res) => {
  const id = getCategoryId(req.params.id);
  const category = await WasteCategory.findById(id).select(categoryFields).lean();
  if (!category) {
    throw new HttpError(404, "Category not found");
  }

  const usageCount = await CollectionRequest.countDocuments({ "categories.categoryId": category._id });
  res.status(200).json({
    category: serializeCategory(category as unknown as CategoryLean, usageCount),
  });
});

adminCategoriesRouter.post("/", async (req, res) => {
  const parsed = parseInput(createCategorySchema, req.body ?? {}, "Invalid category details");

  try {
    const created = await WasteCategory.create(parsed);
    const category = created.toObject() as unknown as CategoryLean;
    res.status(201).json({ category: serializeCategory(category, 0) });
  } catch (error) {
    if (isMongoDuplicateKeyError(error)) {
      throw new HttpError(409, "A waste category with this name already exists");
    }
    throw error;
  }
});

adminCategoriesRouter.patch("/:id", async (req, res) => {
  const id = getCategoryId(req.params.id);
  const parsed = parseInput(updateCategorySchema, req.body ?? {}, "Invalid category details");

  let updated: CategoryLean | null;
  try {
    updated = (await WasteCategory.findByIdAndUpdate(
      id,
      { $set: parsed },
      { new: true, runValidators: true },
    )
      .select(categoryFields)
      .lean()) as unknown as CategoryLean | null;
  } catch (error) {
    if (isMongoDuplicateKeyError(error)) {
      throw new HttpError(409, "A waste category with this name already exists");
    }
    throw error;
  }

  if (!updated) {
    throw new HttpError(404, "Category not found");
  }

  const usageCount = await CollectionRequest.countDocuments({ "categories.categoryId": updated._id });
  res.status(200).json({ category: serializeCategory(updated, usageCount) });
});

adminCategoriesRouter.delete("/:id", async (req, res) => {
  const id = getCategoryId(req.params.id);
  const category = await WasteCategory.findById(id).select("_id").lean();
  if (!category) {
    throw new HttpError(404, "Category not found");
  }

  const usageCount = await CollectionRequest.countDocuments({ "categories.categoryId": category._id });
  if (!canDeleteWithUsage(usageCount)) {
    throw new HttpError(
      409,
      "This category is used in existing collection requests and cannot be deleted. Deactivate it instead.",
    );
  }

  await WasteCategory.deleteOne({ _id: category._id });
  res.status(200).json({ success: true });
});
