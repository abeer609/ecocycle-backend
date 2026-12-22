import type { Request } from "express";
import { Types } from "mongoose";
import { HttpError } from "../../middleware/errorHandler.js";
import { isObjectIdString } from "../../services/validation.js";

export function parseOperatorObjectId(req: Request): Types.ObjectId {
  const userId = req.user?.id;
  if (!isObjectIdString(userId)) {
    throw new HttpError(401, "Invalid authentication token");
  }
  return new Types.ObjectId(userId);
}

export function parseRequestId(id: string): string {
  if (!isObjectIdString(id)) {
    throw new HttpError(404, "Collection request not found");
  }
  return id;
}
