import { Router } from "express";
import { REQUEST_STATUSES, type RequestStatus } from "../../constants/domain.js";
import { CollectionRequest } from "../../models/CollectionRequest.js";
import { Payment } from "../../models/Payment.js";
import { User } from "../../models/User.js";
import { roundAmount } from "../../services/admin-helpers.js";

export const adminDashboardRouter = Router();

interface StatusCountRow {
  _id: RequestStatus;
  count: number;
}

interface WasteTotalsRow {
  totalWeight?: number;
  recycledWeight?: number;
}

interface MonthlyCountRow {
  _id: string;
  count: number;
}

interface MonthlyRevenueRow {
  _id: string;
  revenue: number;
}

interface CategoryDistributionRow {
  _id: string;
  weight: number;
}

adminDashboardRouter.get("/", async (_req, res) => {
  const now = new Date();
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1, 0, 0, 0, 0));

  const [
    totalCustomers,
    totalOperators,
    statusRows,
    wasteRows,
    paidRows,
    monthlyRequestRows,
    monthlyRevenueRows,
    categoryRows,
  ] = await Promise.all([
    User.countDocuments({ role: "customer" }),
    User.countDocuments({ role: "operator" }),
    CollectionRequest.aggregate<StatusCountRow>([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    CollectionRequest.aggregate<WasteTotalsRow>([
      { $unwind: "$categories" },
      { $match: { "categories.actualWeight": { $exists: true, $ne: null } } },
      {
        $group: {
          _id: null,
          totalWeight: { $sum: "$categories.actualWeight" },
          recycledWeight: { $sum: { $ifNull: ["$categories.recyclableWeight", 0] } },
        },
      },
    ]),
    Payment.aggregate<{ total?: number }>([
      { $match: { status: "PAID" } },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]),
    CollectionRequest.aggregate<MonthlyCountRow>([
      { $match: { createdAt: { $gte: since } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: "UTC" } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Payment.aggregate<MonthlyRevenueRow>([
      { $match: { status: "PAID" } },
      { $addFields: { revenueDate: { $ifNull: ["$paidAt", "$createdAt"] } } },
      { $match: { revenueDate: { $gte: since } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$revenueDate", timezone: "UTC" } },
          revenue: { $sum: "$amount" },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    CollectionRequest.aggregate<CategoryDistributionRow>([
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
  ]);

  const statusCounts = Object.fromEntries(
    REQUEST_STATUSES.map((status) => [status, 0]),
  ) as Record<RequestStatus, number>;
  for (const row of statusRows) {
    if ((REQUEST_STATUSES as readonly string[]).includes(row._id)) {
      statusCounts[row._id] = row.count;
    }
  }

  const totalCollectionRequests = statusRows.reduce((sum, row) => sum + row.count, 0);
  const totalWasteCollected = roundAmount(wasteRows[0]?.totalWeight ?? 0);
  const totalRecycledWaste = roundAmount(wasteRows[0]?.recycledWeight ?? 0);

  res.status(200).json({
    summary: {
      totalCustomers,
      totalOperators,
      totalCollectionRequests,
      pendingRequests: statusCounts.REQUESTED + statusCounts.APPROVED,
      scheduledPickups: statusCounts.SCHEDULED,
      completedRequests: statusCounts.COMPLETED,
      totalWasteCollected,
      totalRecycledWaste,
      totalRevenue: roundAmount(paidRows[0]?.total ?? 0),
    },
    charts: {
      monthlyRequests: monthlyRequestRows.map((row) => ({ month: row._id, count: row.count })),
      monthlyRevenue: monthlyRevenueRows.map((row) => ({ month: row._id, revenue: roundAmount(row.revenue) })),
      categoryDistribution: categoryRows.map((row) => ({
        name: row._id,
        weight: roundAmount(row.weight),
      })),
      recycledVsNonRecycled: {
        recycledWeight: totalRecycledWaste,
        nonRecycledWeight: roundAmount(Math.max(0, totalWasteCollected - totalRecycledWaste)),
      },
      statusDistribution: REQUEST_STATUSES.map((status) => ({
        status,
        count: statusCounts[status],
      })),
    },
  });
});
