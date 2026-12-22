import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { connectDB } from "./config/db.js";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { adminRouter } from "./routes/admin/index.js";
import { aiRouter } from "./routes/ai.js";
import { areasRouter } from "./routes/areas.js";
import { operatorRouter } from "./routes/operator/index.js";
import { paymentCallbacksRouter } from "./routes/payment-callbacks.js";
import { categoriesRouter } from "./routes/categories.js";
import { healthRouter } from "./routes/health.js";
import { meRouter } from "./routes/me.js";
import { notificationsRouter } from "./routes/notifications.js";
import { paymentsRouter } from "./routes/payments.js";
import { profileRouter } from "./routes/profile.js";
import { requestsRouter } from "./routes/requests.js";
import { uploadsRouter } from "./routes/uploads.js";

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: env.FRONTEND_URL, credentials: true }));
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true }));

  if (env.NODE_ENV === "development") {
    app.use((req: Request, res: Response, next: NextFunction) => {
      const startedAt = Date.now();
      res.on("finish", () => {
        console.log(`[http] ${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - startedAt}ms`);
      });
      next();
    });
  }

  app.use("/api/health", healthRouter);

  app.use(async (_req: Request, _res: Response, next: NextFunction) => {
    try {
      await connectDB();
      next();
    } catch (error) {
      next(error);
    }
  });

  app.use("/api/ai", aiRouter);
  app.use("/api/categories", categoriesRouter);
  app.use("/api/areas", areasRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/operator", operatorRouter);
  app.use("/api/payments/sslcommerz", paymentCallbacksRouter);
  app.use("/api/requests", requestsRouter);
  app.use("/api/payments", paymentsRouter);
  app.use("/api/profile", profileRouter);
  app.use("/api/me", meRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api/uploads", uploadsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();

export default app;
