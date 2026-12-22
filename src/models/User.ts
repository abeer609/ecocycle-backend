import mongoose, { Schema, type Model } from "mongoose";

export interface UserDoc {
  name: string;
  email: string;
  role: string;
  phone?: string;
  image?: string | null;
  banned?: boolean;
  banReason?: string | null;
  banExpires?: Date | null;
}

// Read-only mirror of the "user" collection managed by Better Auth.
const userSchema = new Schema<UserDoc>(
  {
    name: { type: String, required: true },
    email: { type: String, required: true },
    role: { type: String, default: "customer" },
    phone: { type: String },
    image: { type: String },
    banned: { type: Boolean, default: false },
    banReason: { type: String },
    banExpires: { type: Date },
  },
  {
    collection: "user",
    strict: false,
    versionKey: false,
  },
);

export const User: Model<UserDoc> =
  (mongoose.models.User as Model<UserDoc> | undefined) ??
  mongoose.model<UserDoc>("User", userSchema);
