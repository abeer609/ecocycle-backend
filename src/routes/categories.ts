import { Router } from "express";
import mongoose, { type Types } from "mongoose";
import { HttpError } from "../middleware/errorHandler.js";
import { WasteCategory } from "../models/WasteCategory.js";

interface PublicCategorySource {
  _id: Types.ObjectId;
  name: string;
  description: string;
  image: string;
  acceptedExamples: string[];
  pricePerKg: number;
  active: boolean;
}

const CATEGORY_FIELDS = "name description image acceptedExamples pricePerKg active";

function toPublicCategory(category: PublicCategorySource) {
  return {
    id: category._id.toString(),
    name: category.name,
    description: category.description,
    image: category.image,
    acceptedExamples: category.acceptedExamples,
    pricePerKg: category.pricePerKg,
    active: category.active,
  };
}

export const categoriesRouter = Router();

categoriesRouter.get("/", async (_req, res) => {
  const categories = await WasteCategory.find({ active: true })
    .sort({ name: 1 })
    .select(CATEGORY_FIELDS)
    .lean();

  res.status(200).json({ categories: categories.map(toPublicCategory) });
});

categoriesRouter.get("/:id", async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(404, "Category not found");
  }

  const category = await WasteCategory.findOne({ _id: id, active: true })
    .select(CATEGORY_FIELDS)
    .lean();

  if (!category) {
    throw new HttpError(404, "Category not found");
  }

  res.status(200).json({ category: toPublicCategory(category) });
});
