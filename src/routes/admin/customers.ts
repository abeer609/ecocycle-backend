import { Router } from "express";
import { Types } from "mongoose";
import { HttpError } from "../../middleware/errorHandler.js";
import { CollectionRequest } from "../../models/CollectionRequest.js";
import { Payment, type PaymentDoc } from "../../models/Payment.js";
import { User, type UserDoc } from "../../models/User.js";
import { isAccountActive, roundAmount } from "../../services/admin-helpers.js";
import { buildSort, escapeRegex, parsePagination } from "../../services/query.js";
import {
  serializeRequests,
  type RequestDocument,
} from "../../services/request-serialization.js";
import { isObjectIdString } from "../../services/validation.js";

export const adminCustomersRouter = Router();

type CustomerLean = UserDoc & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};

type PaymentLean = PaymentDoc & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};

interface CustomerStatsRow {
  _id: Types.ObjectId;
  totalRequests: number;
  activeRequests: number;
  completedRequests: number;
  totalPaid?: number;
}

const ACTIVE_REQUEST_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "SCHEDULED",
  "COLLECTED",
  "AWAITING_PAYMENT",
  "PAID",
] as const;

const customerFields = "name email phone image banned banReason banExpires createdAt updatedAt role";

function toIso(value: Date | undefined | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function getCustomerId(id: string): string {
  if (!isObjectIdString(id)) {
    throw new HttpError(404, "Customer not found");
  }
  return id;
}

function parseCustomerStatus(value: unknown): "active" | "inactive" | undefined {
  if (value === undefined || value === "") return undefined;
  if (value === "active" || value === "inactive") return value;
  throw new HttpError(400, "Invalid customer status filter");
}

async function getCustomerStats(ids: Types.ObjectId[]): Promise<Map<string, CustomerStatsRow>> {
  if (ids.length === 0) return new Map();

  const [requestRows, paymentRows] = await Promise.all([
    CollectionRequest.aggregate<CustomerStatsRow>([
      { $match: { customerId: { $in: ids } } },
      {
        $group: {
          _id: "$customerId",
          totalRequests: { $sum: 1 },
          activeRequests: {
            $sum: { $cond: [{ $in: ["$status", ACTIVE_REQUEST_STATUSES] }, 1, 0] },
          },
          completedRequests: {
            $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
          },
        },
      },
    ]),
    Payment.aggregate<CustomerStatsRow>([
      { $match: { customerId: { $in: ids }, status: "PAID" } },
      {
        $group: {
          _id: "$customerId",
          totalRequests: { $sum: 0 },
          activeRequests: { $sum: 0 },
          completedRequests: { $sum: 0 },
          totalPaid: { $sum: "$amount" },
        },
      },
    ]),
  ]);

  const stats = new Map<string, CustomerStatsRow>();
  for (const row of requestRows) {
    stats.set(String(row._id), { ...row, totalPaid: 0 });
  }
  for (const row of paymentRows) {
    const key = String(row._id);
    const existing = stats.get(key);
    if (existing) {
      existing.totalPaid = row.totalPaid ?? 0;
    } else {
      stats.set(key, {
        _id: row._id,
        totalRequests: 0,
        activeRequests: 0,
        completedRequests: 0,
        totalPaid: row.totalPaid ?? 0,
      });
    }
  }
  return stats;
}

function serializeCustomer(customer: CustomerLean, stats: CustomerStatsRow | undefined) {
  return {
    id: customer._id.toString(),
    name: customer.name,
    email: customer.email,
    phone: customer.phone ?? null,
    image: customer.image ?? null,
    active: isAccountActive({ banned: customer.banned, banExpires: customer.banExpires }),
    banReason: customer.banReason ?? null,
    stats: {
      totalRequests: stats?.totalRequests ?? 0,
      activeRequests: stats?.activeRequests ?? 0,
      completedRequests: stats?.completedRequests ?? 0,
      totalPaid: roundAmount(stats?.totalPaid ?? 0),
    },
    createdAt: toIso(customer.createdAt),
    updatedAt: toIso(customer.updatedAt),
  };
}

function serializePayment(payment: PaymentLean, requestNumber: string | null) {
  return {
    id: payment._id.toString(),
    requestId: payment.requestId.toString(),
    requestNumber,
    transactionId: payment.transactionId,
    amount: payment.amount,
    method: payment.method ?? null,
    status: payment.status,
    paidAt: toIso(payment.paidAt),
    createdAt: toIso(payment.createdAt),
    updatedAt: toIso(payment.updatedAt),
  };
}

adminCustomersRouter.get("/", async (req, res) => {
  const pagination = parsePagination(req.query.page, req.query.limit, {
    defaultLimit: 8,
    maxLimit: 100,
  });
  const status = parseCustomerStatus(req.query.status);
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

  const filter: Record<string, unknown> = { role: "customer" };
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
    User.find(filter)
      .sort(sort)
      .skip(pagination.skip)
      .limit(pagination.limit)
      .select(customerFields)
      .lean(),
    User.countDocuments(filter),
  ]);

  const stats = await getCustomerStats(docs.map((customer) => customer._id as Types.ObjectId));
  const totalPages = total === 0 ? 0 : Math.ceil(total / pagination.limit);

  res.status(200).json({
    customers: docs.map((customer) =>
      serializeCustomer(
        customer as unknown as CustomerLean,
        stats.get(String(customer._id)),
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

adminCustomersRouter.get("/:id", async (req, res) => {
  const id = getCustomerId(req.params.id);
  const customer = await User.findOne({ _id: id, role: "customer" })
    .select(customerFields)
    .lean();
  if (!customer) {
    throw new HttpError(404, "Customer not found");
  }

  const customerId = customer._id as Types.ObjectId;
  const [stats, requestDocs, paymentDocs] = await Promise.all([
    getCustomerStats([customerId]),
    CollectionRequest.find({ customerId }).sort({ createdAt: -1 }).lean(),
    Payment.find({ customerId }).sort({ createdAt: -1 }).lean(),
  ]);

  const requests = await serializeRequests(requestDocs as unknown as RequestDocument[]);
  const requestNumbers = new Map(
    requestDocs.map((request) => [String(request._id), request.requestNumber]),
  );

  res.status(200).json({
    customer: serializeCustomer(
      customer as unknown as CustomerLean,
      stats.get(String(customer._id)),
    ),
    requests,
    payments: paymentDocs.map((payment) =>
      serializePayment(
        payment as unknown as PaymentLean,
        requestNumbers.get(payment.requestId.toString()) ?? null,
      ),
    ),
  });
});
