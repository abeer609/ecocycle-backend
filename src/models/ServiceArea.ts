import mongoose, { Schema, type Model } from "mongoose";

export interface ServiceAreaDoc {
  name: string;
  city: string;
  description: string;
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const serviceAreaSchema = new Schema<ServiceAreaDoc>(
  {
    name: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    description: { type: String, required: true, trim: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, versionKey: false },
);

serviceAreaSchema.index({ name: 1, city: 1 }, { unique: true, name: "area_name_city_unique" });
serviceAreaSchema.index({ active: 1, city: 1, name: 1 }, { name: "area_active_city_name" });

export const ServiceArea: Model<ServiceAreaDoc> =
  (mongoose.models.ServiceArea as Model<ServiceAreaDoc> | undefined) ??
  mongoose.model<ServiceAreaDoc>("ServiceArea", serviceAreaSchema);
