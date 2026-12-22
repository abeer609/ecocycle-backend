import { Router, type Request } from "express";
import { Types } from "mongoose";
import { REQUEST_STATUSES, type RequestStatus } from "../../constants/domain.js";
import { HttpError } from "../../middleware/errorHandler.js";
import { CollectionRequest } from "../../models/CollectionRequest.js";
import { roundAmount } from "../../services/admin-helpers.js";
import { isObjectIdString } from "../../services/validation.js";

export const operatorDashboardRouter = Router();

interface StatusCountRow {
  _id: RequestStatus;
  count: number;
}

interface CategoryWeightRow {
  _id: string;
  weight: number;
}

interface TotalRow {
  totalCollectedWeight?: number;
}

interface MonthlyWeightRow {
  _id: string;
  weight: number;
}

function getOperatorObjectId(req: Request): Types.ObjectId {
  const userId = req.user?.id;
  if (!isObjectIdString(userId)) {
    throw new HttpError(401, "Invalid authentication token");
  }
  return new Types.ObjectId(userId);
}

operatorDashboardRouter.get("/", async (req, res) => {
  const operatorId = getOperatorObjectId(req);

  const [statusRows, categoryRows, totalRows, monthlyRows] = await Promise.all([
    CollectionRequest.aggregate<StatusCountRow>([
      { $match: { assignedOperatorId: operatorId } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    CollectionRequest.aggregate<CategoryWeightRow>([
      { $match: { assignedOperatorId: operatorId } },
      { $unwind: "$categories" },
      {
        $group: {
          _id: "$categories.name",
          weight: {
            $sum: { $ifNull: ["$categories.actualWeight", "$categories.estimatedWeight"] },
          },
        },
      },
      { $sort: { weight: -1 } },
      { $limit: 8 },
    ]),
    CollectionRequest.aggregate<TotalRow>([
      { $match: { assignedOperatorId: operatorId } },
      { $unwind: "$categories" },
      { $match: { "categories.actualWeight": { $exists: true, $ne: null } } },
      { $group: { _id: null, totalCollectedWeight: { $sum: "$categories.actualWeight" } } },
    ]),
    CollectionRequest.aggregate<MonthlyWeightRow>([
      { $match: { assignedOperatorId: operatorId } },
      { $unwind: "$categories" },
      { $match: { "categories.actualWeight": { $exists: true, $ne: null } } },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m",
              date: { $ifNull: ["$collection.actualDate", "$updatedAt"] },
              timezone: "UTC",
            },
          },
          weight: { $sum: "$categories.actualWeight" },
        },
      },
      { $sort: { _id: 1 } },
    ]),
  ]);

  const statusCounts = Object.fromEntries(
    REQUEST_STATUSES.map((status) => [status, 0]),
  ) as Record<RequestStatus, number>;
  for (const row of statusRows) {
    if ((REQUEST_STATUSES as readonly string[]).includes(row._id)) {
      statusCounts[row._id] = row.count;
    }
  }

  const totalAssignedRequests = statusRows.reduce((sum, row) => sum + row.count, 0);
  const totalCollectedWeight = roundAmount(totalRows[0]?.totalCollectedWeight ?? 0);

  res.status(200).json({
    summary: {
      totalAssignedRequests,
      newAssignedRequests: statusCounts.APPROVED,
      scheduledPickups: statusCounts.SCHEDULED,
      collectedRequests:
        statusCounts.COLLECTED +
        statusCounts.AWAITING_PAYMENT +
        statusCounts.PAID +
        statusCounts.COMPLETED,
      completedRequests: statusCounts.COMPLETED,
    },
    charts: {
      statusDistribution: REQUEST_STATUSES.map((status) => ({
        status,
        count: statusCounts[status],
      })),
      categoryDistribution: categoryRows.map((row) => ({
        name: row._id,
        weight: roundAmount(row.weight),
      })),
      totalCollectedWeight,
      monthlyCollectedWeight: monthlyRows.map((row) => ({
        month: row._id,
        weight: roundAmount(row.weight),
      })),
    },
  });
});
