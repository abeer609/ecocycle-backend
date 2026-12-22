import mongoose, { Schema, type Model, type Types } from "mongoose";
import { NOTIFICATION_TYPES, type NotificationType } from "../constants/domain.js";

export interface NotificationDoc {
  userId: Types.ObjectId;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
  read: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const notificationSchema = new Schema<NotificationDoc>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    link: { type: String, trim: true },
    read: { type: Boolean, default: false },
  },
  { timestamps: true, versionKey: false },
);

notificationSchema.index({ userId: 1, read: 1, createdAt: -1 }, { name: "notification_user_read_created_at" });
notificationSchema.index({ userId: 1, createdAt: -1 }, { name: "notification_user_created_at" });

export const Notification: Model<NotificationDoc> =
  (mongoose.models.Notification as Model<NotificationDoc> | undefined) ??
  mongoose.model<NotificationDoc>("Notification", notificationSchema);
