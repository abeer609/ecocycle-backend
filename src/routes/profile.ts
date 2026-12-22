import { Router, type Request } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { HttpError } from "../middleware/errorHandler.js";
import { User } from "../models/User.js";
import { isObjectIdString, parseInput } from "../services/validation.js";

export const profileRouter = Router();

const profileUpdateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Full name must be at least 2 characters")
      .max(80, "Full name must be 80 characters or fewer")
      .optional(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9\s\-()]{7,20}$/, "Enter a valid phone number")
      .optional(),
    image: z.union([z.url("Enter a valid image URL"), z.literal(""), z.null()]).optional(),
  })
  .strict();

function getUserId(req: Request): string {
  const userId = req.user?.id;
  if (!isObjectIdString(userId)) {
    throw new HttpError(401, "Invalid authentication token");
  }
  return userId;
}

function toProfileView(user: {
  _id: unknown;
  name: string;
  email: string;
  phone?: string;
  image?: string | null;
  role?: string;
}) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    phone: user.phone ?? null,
    image: user.image ?? null,
    role: user.role ?? "customer",
  };
}

profileRouter.get("/", requireAuth, async (req, res) => {
  const userId = getUserId(req);
  const user = await User.findById(userId).select("name email phone image role").lean();
  if (!user) {
    throw new HttpError(404, "Profile not found");
  }

  res.status(200).json({ user: toProfileView(user) });
});

profileRouter.patch("/", requireAuth, async (req, res) => {
  const userId = getUserId(req);
  const parsed = parseInput(profileUpdateSchema, req.body ?? {}, "Invalid profile details");

  const update: Record<string, unknown> = {};
  if (parsed.name !== undefined) update.name = parsed.name;
  if (parsed.phone !== undefined) update.phone = parsed.phone;
  if (parsed.image !== undefined) update.image = parsed.image === "" ? null : parsed.image;

  if (Object.keys(update).length === 0) {
    throw new HttpError(400, "Provide at least one profile field to update");
  }

  const updated = await User.findOneAndUpdate(
    { _id: userId },
    { $set: update },
    { new: true, runValidators: true },
  )
    .select("name email phone image role")
    .lean();

  if (!updated) {
    throw new HttpError(404, "Profile not found");
  }

  res.status(200).json({ user: toProfileView(updated) });
});
