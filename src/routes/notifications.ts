import { Router, type Request } from "express";
import { requireAuth } from "../middleware/auth.js";
import { HttpError } from "../middleware/errorHandler.js";
import { Notification } from "../models/Notification.js";
import { serializeNotification } from "../services/notifications.js";
import { parsePagination } from "../services/query.js";
import { isObjectIdString } from "../services/validation.js";

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);

function getUserId(req: Request): string {
  const userId = req.user?.id;
  if (!isObjectIdString(userId)) {
    throw new HttpError(401, "Invalid authentication token");
  }
  return userId;
}

notificationsRouter.get("/", async (req, res) => {
  const userId = getUserId(req);
  const pagination = parsePagination(req.query.page, req.query.limit, {
    defaultLimit: 20,
    maxLimit: 50,
  });
  const filter = { userId };

  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(pagination.skip)
      .limit(pagination.limit)
      .lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId, read: false }),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / pagination.limit);

  res.status(200).json({
    notifications: notifications.map(serializeNotification),
    unreadCount,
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

notificationsRouter.patch("/read-all", async (req, res) => {
  const userId = getUserId(req);
  const result = await Notification.updateMany(
    { userId, read: false },
    { $set: { read: true } },
  );

  res.status(200).json({ updatedCount: result.modifiedCount, unreadCount: 0 });
});

notificationsRouter.patch("/:id/read", async (req, res) => {
  const userId = getUserId(req);
  const notificationId = req.params.id;
  if (!isObjectIdString(notificationId)) {
    throw new HttpError(404, "Notification not found");
  }

  const updated = await Notification.findOneAndUpdate(
    { _id: notificationId, userId },
    { $set: { read: true } },
    { new: true },
  ).lean();
  if (!updated) {
    throw new HttpError(404, "Notification not found");
  }

  const unreadCount = await Notification.countDocuments({ userId, read: false });
  res.status(200).json({ notification: serializeNotification(updated), unreadCount });
});
