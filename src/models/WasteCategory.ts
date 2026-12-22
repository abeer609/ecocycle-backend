import mongoose, { Schema, type Model } from "mongoose";

export interface WasteCategoryDoc {
  name: string;
  description: string;
  image: string;
  acceptedExamples: string[];
  pricePerKg: number;
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const wasteCategorySchema = new Schema<WasteCategoryDoc>(
  {
    name: { type: String, required: true, trim: true },
    description: { type: String, required: true, trim: true },
    image: { type: String, required: true, trim: true },
    acceptedExamples: { type: [String], default: [] },
    pricePerKg: { type: Number, required: true, min: 0 },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, versionKey: false },
);

wasteCategorySchema.index({ name: 1 }, { unique: true, name: "category_name_unique" });
wasteCategorySchema.index({ active: 1, name: 1 }, { name: "category_active_name" });

export const WasteCategory: Model<WasteCategoryDoc> =
  (mongoose.models.WasteCategory as Model<WasteCategoryDoc> | undefined) ??
  mongoose.model<WasteCategoryDoc>("WasteCategory", wasteCategorySchema);
