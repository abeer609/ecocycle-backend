import { Router } from "express";
import { escapeRegex, parsePagination } from "../../services/query.js";
import { serializeRequests, type RequestDocument } from "../../services/request-serialization.js";
import { RecyclingCenter } from "../../models/RecyclingCenter.js";
import { User } from "../../models/User.js";
import { CollectionRequest } from "../../models/CollectionRequest.js";
import { HttpError } from "../../middleware/errorHandler.js";
import { parseOperatorObjectId } from "./helpers.js";

export const operatorRecyclingRouter = Router();

operatorRecyclingRouter.get("/centers", async (_req, res) => {
  const centers = await RecyclingCenter.find({ active: true })
    .sort({ name: 1 })
    .select("name description")
    .lean();
  res.status(200).json({
    centers: centers.map((center) => ({
      id: String(center._id),
      name: center.name,
      description: center.description ?? null,
    })),
  });
});

operatorRecyclingRouter.get("/", async (req, res) => {
  const operatorId = parseOperatorObjectId(req);
  const pagination = parsePagination(req.query.page, req.query.limit, {
    defaultLimit: 8,
    maxLimit: 50,
  });
  const conditions: Record<string, unknown>[] = [];

  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  if (search) {
    const pattern = escapeRegex(search.slice(0, 80));
    const customers = await User.find({
      role: "customer",
      name: { $regex: pattern, $options: "i" },
    })
      .select("_id")
      .lean();
    conditions.push({
      $or: [
        { requestNumber: { $regex: pattern, $options: "i" } },
        { customerId: { $in: customers.map((customer) => customer._id) } },
      ],
    });
  }

  if (req.query.status !== undefined && req.query.status !== "") {
    if (req.query.status !== "PAID" && req.query.status !== "COMPLETED") {
      throw new HttpError(400, "Invalid recycling status filter");
    }
    conditions.push({ status: req.query.status });
  }

  const filter: Record<string, unknown> = {
    assignedOperatorId: operatorId,
    paymentStatus: "PAID",
    status: { $in: ["PAID", "COMPLETED"] },
  };
  if (conditions.length > 0) {
    filter.$and = conditions;
  }

  const [docs, total] = await Promise.all([
    CollectionRequest.find(filter)
      .sort({ createdAt: -1 })
      .skip(pagination.skip)
      .limit(pagination.limit)
      .lean(),
    CollectionRequest.countDocuments(filter),
  ]);

  const requests = await serializeRequests(docs as unknown as RequestDocument[]);
  const totalPages = total === 0 ? 0 : Math.ceil(total / pagination.limit);

  res.status(200).json({
    requests,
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
