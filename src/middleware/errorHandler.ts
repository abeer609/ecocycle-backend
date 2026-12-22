import type { NextFunction, Request, Response } from "express";
import { InvalidRequestTransitionError } from "../services/request-transitions.js";

export class HttpError extends Error {
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(statusCode: number, message: string, details?: unknown) {
    super(message);
    this.name = "HttpError";
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ message: `Route ${req.method} ${req.originalUrl} not found` });
}

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (error instanceof HttpError) {
    res.status(error.statusCode).json({
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    });
    return;
  }

  if (error instanceof InvalidRequestTransitionError) {
    res.status(error.statusCode).json({
      message: error.message,
      from: error.from,
      to: error.to,
    });
    return;
  }

  if (error instanceof SyntaxError && "body" in error) {
    res.status(400).json({ message: "Invalid JSON request body" });
    return;
  }

  console.error("[error]", error);
  res.status(500).json({ message: "Internal server error" });
}
