import { randomBytes } from "node:crypto";
import { Router, type Request } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import { PAYMENT_STATUSES, type PaymentStatus } from "../constants/domain.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errorHandler.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { Payment, type PaymentDoc } from "../models/Payment.js";
import { ServiceArea } from "../models/ServiceArea.js";
import { User } from "../models/User.js";
import { parseEnumFilter, parsePagination } from "../services/query.js";
import { getSslCommerzConfig, initiateSslCommerzSession } from "../services/sslcommerz.js";
import { isObjectIdString, parseInput } from "../services/validation.js";

export const paymentsRouter = Router();
paymentsRouter.use(requireAuth, requireRole("customer"));

type PaymentLean = PaymentDoc & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};

const initiatePaymentSchema = z
  .object({
    requestId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Select a valid collection request"),
  })
  .strict();

function generateTransactionId(): string {
  return `EC-${Date.now().toString(36).toUpperCase()}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

function getCustomerObjectId(req: Request): Types.ObjectId {
  const userId = req.user?.id;
  if (!isObjectIdString(userId)) {
    throw new HttpError(401, "Invalid authentication token");
  }
  return new Types.ObjectId(userId);
}

function toIso(value: Date | undefined | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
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

paymentsRouter.get("/my", async (req, res) => {
  const customerId = getCustomerObjectId(req);
  const pagination = parsePagination(req.query.page, req.query.limit, {
    defaultLimit: 8,
    maxLimit: 50,
  });
  const filter: Record<string, unknown> = { customerId };

  if (req.query.status !== undefined && req.query.status !== "") {
    const status = parseEnumFilter<PaymentStatus>(req.query.status, PAYMENT_STATUSES);
    if (!status) {
      throw new HttpError(400, "Invalid payment status filter");
    }
    filter.status = status;
  }

  const [docs, total] = await Promise.all([
    Payment.find(filter)
      .sort({ createdAt: -1 })
      .skip(pagination.skip)
      .limit(pagination.limit)
      .lean(),
    Payment.countDocuments(filter),
  ]);

  const requestIds = [...new Set(docs.map((payment) => payment.requestId.toString()))];
  const requests = await CollectionRequest.find({ _id: { $in: requestIds }, customerId })
    .select("requestNumber")
    .lean();
  const requestNumbers = new Map(requests.map((request) => [String(request._id), request.requestNumber]));

  const payments = docs.map((payment) =>
    serializePayment(
      payment as unknown as PaymentLean,
      requestNumbers.get(payment.requestId.toString()) ?? null,
    ),
  );
  const totalPages = total === 0 ? 0 : Math.ceil(total / pagination.limit);

  res.status(200).json({
    payments,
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

paymentsRouter.post("/initiate", async (req, res) => {
  const customerId = getCustomerObjectId(req);
  const parsed = parseInput(initiatePaymentSchema, req.body ?? {}, "Invalid payment request");

  const request = await CollectionRequest.findOne({
    _id: parsed.requestId,
    customerId,
  }).lean();
  if (!request) {
    throw new HttpError(404, "Collection request not found");
  }

  const existingPaidPayment = await Payment.exists({
    requestId: request._id,
    status: "PAID",
  });
  if (
    existingPaidPayment ||
    request.paymentStatus === "PAID" ||
    request.status === "PAID" ||
    request.status === "COMPLETED"
  ) {
    throw new HttpError(409, "This collection request has already been paid");
  }
  if (request.status !== "AWAITING_PAYMENT") {
    throw new HttpError(
      400,
      request.status === "COLLECTED"
        ? "The final fee must be confirmed before payment"
        : "This collection request is not awaiting payment",
    );
  }
  if (
    typeof request.finalFee !== "number" ||
    !Number.isFinite(request.finalFee) ||
    request.finalFee <= 0
  ) {
    throw new HttpError(400, "This collection request does not have a payable final fee");
  }

  const config = getSslCommerzConfig();
  const [customer, area] = await Promise.all([
    User.findById(customerId).select("name email phone").lean(),
    ServiceArea.findById(request.pickup.areaId).select("name city").lean(),
  ]);
  if (!customer) {
    throw new HttpError(404, "Customer profile not found");
  }

  const transactionId = generateTransactionId();
  const payment = await Payment.create({
    requestId: request._id,
    customerId,
    transactionId,
    amount: request.finalFee,
    status: "PENDING",
    gatewayPayload: { requestNumber: request.requestNumber },
  });

  const paymentState = await CollectionRequest.findOneAndUpdate(
    {
      _id: request._id,
      customerId,
      status: "AWAITING_PAYMENT",
      paymentStatus: { $ne: "PAID" },
    },
    { $set: { paymentStatus: "PENDING" } },
    { new: true },
  )
    .select("paymentStatus")
    .lean();
  if (!paymentState) {
    await Payment.deleteOne({ _id: payment._id });
    throw new HttpError(409, "This collection request is no longer awaiting payment");
  }

  await Payment.updateMany(
    { requestId: request._id, _id: { $ne: payment._id }, status: "PENDING" },
    { $set: { status: "FAILED" } },
  );

  const callbackBase = `${env.BACKEND_URL.replace(/\/$/, "")}/api/payments/sslcommerz`;

  try {
    const session = await initiateSslCommerzSession(config, {
      totalAmount: request.finalFee,
      currency: "BDT",
      transactionId,
      successUrl: `${callbackBase}/success`,
      failUrl: `${callbackBase}/fail`,
      cancelUrl: `${callbackBase}/cancel`,
      ipnUrl: `${callbackBase}/ipn`,
      customerName: customer.name,
      customerEmail: customer.email,
      customerPhone: customer.phone?.trim() || "01700000000",
      customerAddress: request.pickup.address,
      customerCity: area?.city ?? "Dhaka",
      customerPostcode: "1000",
      customerCountry: "Bangladesh",
      productName: `Waste collection ${request.requestNumber}`,
      productCategory: "Waste collection",
      productProfile: "general",
      valueA: payment._id.toString(),
      valueB: request.requestNumber,
    });

    const updateFields: Record<string, unknown> = {
      gatewayPayload: {
        requestNumber: request.requestNumber,
        initStatus: session.response.status ?? null,
        sessionKey: session.sessionKey,
      },
    };
    if (session.sessionKey) {
      updateFields.gatewaySessionRef = session.sessionKey;
    }
    await Payment.updateOne({ _id: payment._id }, { $set: updateFields });

    res.status(201).json({
      redirectUrl: session.gatewayPageUrl,
      paymentId: payment._id.toString(),
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unable to start a payment session. Please try again.";
    await Payment.updateOne(
      { _id: payment._id, status: { $ne: "PAID" } },
      {
        $set: {
          status: "FAILED",
          gatewayPayload: { requestNumber: request.requestNumber, error: message },
        },
      },
    );
    await CollectionRequest.updateOne(
      {
        _id: request._id,
        customerId,
        status: "AWAITING_PAYMENT",
        paymentStatus: "PENDING",
      },
      { $set: { paymentStatus: "FAILED" } },
    );
    throw new HttpError(502, message);
  }
});

paymentsRouter.get("/:id", async (req, res) => {
  const customerId = getCustomerObjectId(req);
  const { id } = req.params;
  if (!isObjectIdString(id)) {
    throw new HttpError(404, "Payment not found");
  }

  const payment = await Payment.findOne({ _id: id, customerId }).lean();
  if (!payment) {
    throw new HttpError(404, "Payment not found");
  }

  const [request, customer] = await Promise.all([
    CollectionRequest.findOne({
      _id: payment.requestId,
      customerId,
    })
      .select("requestNumber status paymentStatus estimatedFee finalFee")
      .lean(),
    User.findById(customerId).select("name email").lean(),
  ]);

  res.status(200).json({
    payment: serializePayment(payment as unknown as PaymentLean, request?.requestNumber ?? null),
    request: request
      ? {
          id: String(request._id),
          requestNumber: request.requestNumber,
          status: request.status,
          paymentStatus: request.paymentStatus,
          estimatedFee: request.estimatedFee,
          finalFee: request.finalFee ?? null,
        }
      : null,
    customer: customer ? { name: customer.name, email: customer.email } : null,
  });
});
