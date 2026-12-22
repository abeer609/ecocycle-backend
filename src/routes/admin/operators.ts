import { Router } from "express";
import { Types } from "mongoose";
import { HttpError } from "../../middleware/errorHandler.js";
import { CollectionRequest } from "../../models/CollectionRequest.js";
import { User, type UserDoc } from "../../models/User.js";
import { isAccountActive, canDeleteWithUsage, roundAmount } from "../../services/admin-helpers.js";
import { buildSort, escapeRegex, parsePagination } from "../../services/query.js";
import {
  serializeRequests,
  type RequestDocument,
} from "../../services/request-serialization.js";
import { isObjectIdString } from "../../services/validation.js";

export const adminOperatorsRouter = Router();

type OperatorLean = UserDoc & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};

interface OperatorStatsRow {
  _id: Types.ObjectId;
  assignedRequests: number;
  activeRequests: number;
  completedRequests: number;
  totalCollectedWeight: number;
}

const operatorFields = "name email phone image banned banReason banExpires createdAt updatedAt role";

function toIso(value: Date | undefined | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function getOperatorId(id: string): string {
  if (!isObjectIdString(id)) {
    throw new HttpError(404, "Operator not found");
  }
  return id;
}

function parseOperatorStatus(value: unknown): "active" | "inactive" | undefined {
  if (value === undefined || value === "") return undefined;
  if (value === "active" || value === "inactive") return value;
  throw new HttpError(400, "Invalid operator status filter");
}

async function getOperatorStats(ids: Types.ObjectId[]): Promise<Map<string, OperatorStatsRow>> {
  if (ids.length === 0) return new Map();
  const rows = await CollectionRequest.aggregate<OperatorStatsRow>([
    { $match: { assignedOperatorId: { $in: ids } } },
    {
      $group: {
        _id: "$assignedOperatorId",
        assignedRequests: { $sum: 1 },
        activeRequests: {
          $sum: { $cond: [{ $in: ["$status", ["APPROVED", "SCHEDULED"]] }, 1, 0] },
        },
        completedRequests: {
          $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
        },
        totalCollectedWeight: {
          $sum: {
            $reduce: {
              input: "$categories",
              initialValue: 0,
              in: { $add: ["$$value", { $ifNull: ["$$this.actualWeight", 0] }] },
            },
          },
        },
      },
    },
  ]);
  return new Map(rows.map((row) => [String(row._id), row]));
}

function serializeOperator(operator: OperatorLean, stats: OperatorStatsRow | undefined) {
  const assignedRequests = stats?.assignedRequests ?? 0;
  return {
    id: operator._id.toString(),
    name: operator.name,
    email: operator.email,
    phone: operator.phone ?? null,
    image: operator.image ?? null,
    active: isAccountActive({ banned: operator.banned, banExpires: operator.banExpires }),
    banReason: operator.banReason ?? null,
    stats: {
      assignedRequests,
      activeRequests: stats?.activeRequests ?? 0,
      completedRequests: stats?.completedRequests ?? 0,
      totalCollectedWeight: roundAmount(stats?.totalCollectedWeight ?? 0),
    },
    canDelete: canDeleteWithUsage(assignedRequests),
    createdAt: toIso(operator.createdAt),
    updatedAt: toIso(operator.updatedAt),
  };
}

adminOperatorsRouter.get("/", async (req, res) => {
  const pagination = parsePagination(req.query.page, req.query.limit, {
    defaultLimit: 8,
    maxLimit: 100,
  });
  const status = parseOperatorStatus(req.query.status);
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const conditions: Record<string, unknown>[] = [];

  if (search) {
    const pattern = escapeRegex(search.slice(0, 80));
    conditions.push({
      $or: [
        { name: { $regex: pattern, $options: "i" } },
        { email: { $regex: pattern, $options: "i" } },
        { phone: { $regex: pattern, $options: "i" } },
      ],
    });
  }

  const now = new Date();
  if (status === "active") {
    conditions.push({
      $or: [
        { banned: { $ne: true } },
        {
          $and: [
            { banned: true },
            { banExpires: { $ne: null, $lte: now } },
          ],
        },
      ],
    });
  } else if (status === "inactive") {
    conditions.push({
      banned: true,
      $or: [{ banExpires: null }, { banExpires: { $gt: now } }],
    });
  }

  const filter: Record<string, unknown> = { role: "operator" };
  if (conditions.length > 0) {
    filter.$and = conditions;
  }

  const sort = buildSort(
    req.query.sortBy,
    req.query.sortOrder,
    { createdAt: "createdAt", name: "name", email: "email" },
    "createdAt",
    -1,
  );

  const [docs, total] = await Promise.all([
    User.find(filter).sort(sort).skip(pagination.skip).limit(pagination.limit).select(operatorFields).lean(),
    User.countDocuments(filter),
  ]);

  const stats = await getOperatorStats(
    docs.map((operator) => operator._id as Types.ObjectId),
  );
  const totalPages = total === 0 ? 0 : Math.ceil(total / pagination.limit);

  res.status(200).json({
    operators: docs.map((operator) =>
      serializeOperator(
        operator as unknown as OperatorLean,
        stats.get(String(operator._id)),
      ),
    ),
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

adminOperatorsRouter.get("/:id", async (req, res) => {
  const id = getOperatorId(req.params.id);
  const operator = await User.findOne({ _id: id, role: "operator" }).select(operatorFields).lean();
  if (!operator) {
    throw new HttpError(404, "Operator not found");
  }

  const [stats, requestDocs] = await Promise.all([
    getOperatorStats([operator._id as Types.ObjectId]),
    CollectionRequest.find({ assignedOperatorId: operator._id }).sort({ createdAt: -1 }).lean(),
  ]);
  const assignedRequests = await serializeRequests(requestDocs as unknown as RequestDocument[]);

  res.status(200).json({
    operator: serializeOperator(
      operator as unknown as OperatorLean,
      stats.get(String(operator._id)),
    ),
    assignedRequests,
  });
});
