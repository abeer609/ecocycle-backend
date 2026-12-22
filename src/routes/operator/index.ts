import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { operatorDashboardRouter } from "./dashboard.js";
import { operatorRecyclingRouter } from "./recycling.js";
import { operatorRequestsRouter } from "./requests.js";

export const operatorRouter = Router();

operatorRouter.use(requireAuth, requireRole("operator"));
operatorRouter.use("/dashboard", operatorDashboardRouter);
operatorRouter.use("/requests", operatorRequestsRouter);
operatorRouter.use("/recycling", operatorRecyclingRouter);
