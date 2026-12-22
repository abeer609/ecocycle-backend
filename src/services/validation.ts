import type { z } from "zod";
import { HttpError } from "../middleware/errorHandler.js";

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

export function isObjectIdString(value: unknown): value is string {
  return typeof value === "string" && OBJECT_ID_PATTERN.test(value);
}

export function parseInput<T>(schema: z.ZodType<T>, input: unknown, fallbackMessage = "Invalid request data"): T {
  const result = schema.safeParse(input);
  if (result.success) {
    return result.data;
  }

  const issues = result.error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
  const first = issues[0];
  const message = first
    ? first.path
      ? `${first.path}: ${first.message}`
      : first.message
    : fallbackMessage;

  throw new HttpError(400, message, { issues });
}
