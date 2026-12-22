import type { Types } from "mongoose";
import type { NotificationType } from "../constants/domain.js";
import { Notification } from "../models/Notification.js";

export interface CreateNotificationInput {
  userId: Types.ObjectId | string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
}

export interface NotificationView {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  link: string | null;
  read: boolean;
  createdAt: string | null;
}

export interface NotificationRecord {
  _id: Types.ObjectId | string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
  read: boolean;
  createdAt?: Date | string | null;
}

export function serializeNotification(doc: NotificationRecord): NotificationView {
  const createdAt = doc.createdAt ? new Date(doc.createdAt) : null;
  return {
    id: String(doc._id),
    type: doc.type,
    title: doc.title,
    message: doc.message,
    link: doc.link ?? null,
    read: Boolean(doc.read),
    createdAt: createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt.toISOString() : null,
  };
}

export async function createNotification(input: CreateNotificationInput) {
  return Notification.create({
    userId: input.userId,
    type: input.type,
    title: input.title,
    message: input.message,
    ...(input.link ? { link: input.link } : {}),
  });
}

export async function createNotifications(inputs: readonly CreateNotificationInput[]) {
  if (inputs.length === 0) {
    return [];
  }

  return Notification.insertMany(
    inputs.map((input) => ({
      userId: input.userId,
      type: input.type,
      title: input.title,
      message: input.message,
      ...(input.link ? { link: input.link } : {}),
    })),
  );
}
