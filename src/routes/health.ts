import { Router } from "express";
import { connectDB, isDBConnected } from "../config/db.js";
import { env } from "../config/env.js";

export const healthRouter = Router();

healthRouter.get("/", async (_req, res) => {
  if (env.MONGODB_URI && !isDBConnected()) {
    try {
      await connectDB();
    } catch (error) {
      console.warn(
        "[health] MongoDB connection failed:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  res.status(200).json({
    status: "ok",
    service: "waste-management-api",
    timestamp: new Date().toISOString(),
    database: isDBConnected() ? "connected" : "disconnected",
  });
});
