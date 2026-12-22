import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { adminAreasRouter } from "./areas.js";
import { adminCategoriesRouter } from "./categories.js";
import { adminCustomersRouter } from "./customers.js";
import { adminDashboardRouter } from "./dashboard.js";
import { adminOperatorsRouter } from "./operators.js";
import { adminRequestsRouter } from "./requests.js";

export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole("admin"));
adminRouter.use("/dashboard", adminDashboardRouter);
adminRouter.use("/categories", adminCategoriesRouter);
adminRouter.use("/areas", adminAreasRouter);
adminRouter.use("/customers", adminCustomersRouter);
adminRouter.use("/operators", adminOperatorsRouter);
adminRouter.use("/requests", adminRequestsRouter);
