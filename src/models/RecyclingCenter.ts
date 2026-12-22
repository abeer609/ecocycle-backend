import mongoose, { Schema, type Model } from "mongoose";

export interface RecyclingCenterDoc {
  name: string;
  description?: string;
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const recyclingCenterSchema = new Schema<RecyclingCenterDoc>(
  {
    name: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, versionKey: false },
);

recyclingCenterSchema.index({ name: 1 }, { unique: true, name: "recycling_center_name_unique" });
recyclingCenterSchema.index({ active: 1, name: 1 }, { name: "recycling_center_active_name" });

export const RecyclingCenter: Model<RecyclingCenterDoc> =
  (mongoose.models.RecyclingCenter as Model<RecyclingCenterDoc> | undefined) ??
  mongoose.model<RecyclingCenterDoc>("RecyclingCenter", recyclingCenterSchema);
