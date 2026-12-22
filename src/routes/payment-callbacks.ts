import { Router, type Request } from "express";
import { env } from "../config/env.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { Payment, type PaymentDoc } from "../models/Payment.js";
import type { Types } from "mongoose";
import { isMongoDuplicateKeyError } from "../services/admin-helpers.js";
import { createNotifications } from "../services/notifications.js";
import {
  getSslCommerzConfig,
  isVerifiedSslCommerzPayment,
  validateSslCommerzPayment,
  type SslCommerzValidationResponse,
} from "../services/sslcommerz.js";
import { isObjectIdString } from "../services/validation.js";

export const paymentCallbacksRouter = Router();

type PaymentLean = PaymentDoc & { _id: Types.ObjectId };

type CallbackOutcome = "success" | "failed" | "cancelled";

interface CallbackResult {
  outcome: CallbackOutcome;
  paymentId?: string;
}

const CALLBACK_KEYS = [
  "status",
  "tran_id",
  "transaction_id",
  "val_id",
  "amount",
  "currency",
  "bank_tran_id",
  "card_type",
  "card_brand",
  "card_no",
  "error",
  "failedreason",
  "value_a",
  "value_b",
] as const;

function firstString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = firstString(item);
      if (found) return found;
    }
  }
  return undefined;
}

function getPayload(req: Request): Record<string, unknown> {
  const query =
    req.query && typeof req.query === "object" ? (req.query as Record<string, unknown>) : {};
  const body =
    req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
  return { ...query, ...body };
}

function summarizeCallback(payload: Record<string, unknown>): Record<string, unknown> {
  const summary: Record<string, unknown> = {};
  for (const key of CALLBACK_KEYS) {
    if (payload[key] !== undefined) summary[key] = payload[key];
  }
  return summary;
}

function buildResultUrl(result: CallbackResult): string {
  const frontend = env.FRONTEND_URL.replace(/\/$/, "");
  const params = new URLSearchParams({ outcome: result.outcome });
  if (result.paymentId) params.set("paymentId", result.paymentId);
  return `${frontend}/dashboard/payments/result?${params.toString()}`;
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

async function findPayment(payload: Record<string, unknown>): Promise<PaymentLean | null> {
  const transactionId = firstString(payload.tran_id) ?? firstString(payload.transaction_id);
  if (transactionId) {
    const byTransaction = await Payment.findOne({ transactionId }).lean();
    if (byTransaction) return byTransaction as unknown as PaymentLean;
  }

  const paymentId = firstString(payload.value_a);
  if (paymentId && isObjectIdString(paymentId)) {
    const byId = await Payment.findById(paymentId).lean();
    if (byId) return byId as unknown as PaymentLean;
  }

  return null;
}

async function notifySafely(
  inputs: Parameters<typeof createNotifications>[0],
): Promise<void> {
  try {
    await createNotifications(inputs);
  } catch (error) {
    console.error(
      "[notifications] Failed to create payment notification:",
      error instanceof Error ? error.message : error,
    );
  }
}

async function markPaymentFailed(
  payment: PaymentLean,
  gatewayData: Record<string, unknown>,
  reason: string,
): Promise<void> {
  await Payment.updateOne(
    { _id: payment._id, status: { $ne: "PAID" } },
    {
      $set: {
        status: "FAILED",
        gatewayPayload: {
          callback: gatewayData,
          failureReason: reason,
          updatedAt: new Date().toISOString(),
        },
      },
    },
  );

  const otherPending = await Payment.exists({
    requestId: payment.requestId,
    _id: { $ne: payment._id },
    status: "PENDING",
  });
  if (!otherPending) {
    await CollectionRequest.updateOne(
      {
        _id: payment.requestId,
        customerId: payment.customerId,
        status: "AWAITING_PAYMENT",
        paymentStatus: { $ne: "PAID" },
      },
      { $set: { paymentStatus: "FAILED" } },
    );
  }
}

async function processUnsuccessfulPayment(
  payload: Record<string, unknown>,
  outcome: "failed" | "cancelled",
): Promise<CallbackResult> {
  const payment = await findPayment(payload);
  if (!payment) {
    return { outcome };
  }
  if (payment.status === "PAID") {
    return { outcome: "success", paymentId: payment._id.toString() };
  }

  await markPaymentFailed(
    payment,
    summarizeCallback(payload),
    outcome === "cancelled"
      ? "Payment was cancelled at the gateway"
      : "Payment failed at the gateway",
  );
  return { outcome, paymentId: payment._id.toString() };
}

async function processSuccessfulPayment(
  payload: Record<string, unknown>,
): Promise<CallbackResult> {
  const payment = await findPayment(payload);
  if (!payment) {
    return { outcome: "failed" };
  }

  const paymentId = payment._id.toString();
  if (payment.status === "PAID") {
    return { outcome: "success", paymentId };
  }

  const callbackSummary = summarizeCallback(payload);
  const validationId = firstString(payload.val_id);
  if (!validationId) {
    await markPaymentFailed(payment, callbackSummary, "Missing gateway validation id");
    return { outcome: "failed", paymentId };
  }

  let config;
  try {
    config = getSslCommerzConfig();
  } catch (error) {
    console.error(
      "[payments] SSLCommerz configuration missing during verification:",
      error instanceof Error ? error.message : error,
    );
    return { outcome: "failed", paymentId };
  }

  let validation: SslCommerzValidationResponse;
  try {
    validation = await validateSslCommerzPayment(config, validationId);
  } catch (error) {
    console.error(
      "[payments] SSLCommerz verification request failed:",
      error instanceof Error ? error.message : error,
    );
    return { outcome: "failed", paymentId };
  }

  const verification = isVerifiedSslCommerzPayment(validation, {
    transactionId: payment.transactionId,
    amount: payment.amount,
    currency: "BDT",
  });
  if (!verification.valid) {
    await markPaymentFailed(
      payment,
      { ...callbackSummary, validation },
      verification.reason ?? "Payment verification failed",
    );
    return { outcome: "failed", paymentId };
  }

  const existingPaid = await Payment.findOne({
    requestId: payment.requestId,
    status: "PAID",
    _id: { $ne: payment._id },
  }).lean();
  if (existingPaid) {
    await Payment.updateOne(
      { _id: payment._id, status: { $ne: "PAID" } },
      {
        $set: {
          status: "FAILED",
          gatewayPayload: {
            duplicateOf: String(existingPaid._id),
            validation,
            callback: callbackSummary,
            failureReason: "Another payment for this request was already verified",
          },
        },
      },
    );
    return { outcome: "success", paymentId: String(existingPaid._id) };
  }

  const request = await CollectionRequest.findOne({
    _id: payment.requestId,
    customerId: payment.customerId,
  })
    .select("requestNumber status paymentStatus finalFee")
    .lean();
  if (!request) {
    await markPaymentFailed(payment, callbackSummary, "Collection request not found");
    return { outcome: "failed", paymentId };
  }
  if (request.paymentStatus === "PAID" || request.status === "PAID" || request.status === "COMPLETED") {
    await markPaymentFailed(
      payment,
      { ...callbackSummary, validation },
      "Collection request was already paid",
    );
    const paidPayment = await Payment.findOne({
      requestId: payment.requestId,
      status: "PAID",
    }).lean();
    return paidPayment
      ? { outcome: "success", paymentId: String(paidPayment._id) }
      : { outcome: "failed", paymentId };
  }
  if (request.status !== "AWAITING_PAYMENT") {
    await markPaymentFailed(
      payment,
      { ...callbackSummary, validation },
      `Collection request is ${request.status} and cannot be marked paid`,
    );
    return { outcome: "failed", paymentId };
  }

  const now = new Date();
  const method =
    (typeof validation.card_type === "string" && validation.card_type.trim()) ||
    (typeof validation.card_brand === "string" && validation.card_brand.trim()) ||
    "SSLCommerz";

  let claimed: PaymentLean | null;
  try {
    claimed = (await Payment.findOneAndUpdate(
      { _id: payment._id, status: { $ne: "PAID" } },
      {
        $set: {
          status: "PAID",
          paidAt: now,
          method,
          gatewayPayload: {
            validation,
            valId: validationId,
            callback: callbackSummary,
            verifiedAt: now.toISOString(),
          },
        },
      },
      { new: true },
    ).lean()) as unknown as PaymentLean | null;
  } catch (error) {
    if (isMongoDuplicateKeyError(error)) {
      const paidPayment = await Payment.findOne({
        requestId: payment.requestId,
        status: "PAID",
      }).lean();
      await Payment.updateOne(
        { _id: payment._id, status: { $ne: "PAID" } },
        {
          $set: {
            status: "FAILED",
            gatewayPayload: {
              duplicateOf: paidPayment ? String(paidPayment._id) : null,
              validation,
              callback: callbackSummary,
              failureReason: "Another payment for this request was already verified",
            },
          },
        },
      );
      return paidPayment
        ? { outcome: "success", paymentId: String(paidPayment._id) }
        : { outcome: "failed", paymentId };
    }
    throw error;
  }

  if (!claimed) {
    const latest = (await Payment.findById(payment._id).lean()) as unknown as PaymentLean | null;
    if (latest?.status === "PAID") {
      return { outcome: "success", paymentId };
    }
    await markPaymentFailed(payment, callbackSummary, "Unable to record the verified payment");
    return { outcome: "failed", paymentId };
  }

  const updatedRequest = await CollectionRequest.findOneAndUpdate(
    {
      _id: payment.requestId,
      customerId: payment.customerId,
      status: "AWAITING_PAYMENT",
      paymentStatus: { $ne: "PAID" },
    },
    {
      $set: { status: "PAID", paymentStatus: "PAID" },
      $push: {
        statusHistory: {
          status: "PAID",
          at: now,
          by: payment.customerId,
          byRole: "customer",
          note: "Payment verified via SSLCommerz",
        },
      },
    },
    { new: true },
  ).lean();

  if (!updatedRequest) {
    const latestRequest = await CollectionRequest.findById(payment.requestId)
      .select("status paymentStatus")
      .lean();
    if (
      latestRequest &&
      (latestRequest.paymentStatus === "PAID" ||
        latestRequest.status === "PAID" ||
        latestRequest.status === "COMPLETED")
    ) {
      return { outcome: "success", paymentId };
    }
    await Payment.updateOne(
      { _id: payment._id },
      {
        $set: {
          status: "FAILED",
          gatewayPayload: {
            validation,
            callback: callbackSummary,
            failureReason: "Collection request was no longer awaiting payment",
          },
        },
      },
    );
    return { outcome: "failed", paymentId };
  }

  await Payment.updateMany(
    { requestId: payment.requestId, _id: { $ne: payment._id }, status: "PENDING" },
    { $set: { status: "FAILED" } },
  );

  await notifySafely([
    {
      userId: payment.customerId,
      type: "PAYMENT_COMPLETED",
      title: "Payment successful",
      message: `Your payment of ৳${formatAmount(payment.amount)} for request ${request.requestNumber} was verified successfully.`,
      link: `/dashboard/requests/${payment.requestId.toString()}`,
    },
  ]);

  return { outcome: "success", paymentId };
}

paymentCallbacksRouter.all("/success", async (req, res) => {
  let result: CallbackResult;
  try {
    result = await processSuccessfulPayment(getPayload(req));
  } catch (error) {
    console.error(
      "[payments] Unexpected SSLCommerz success callback error:",
      error instanceof Error ? error.message : error,
    );
    result = { outcome: "failed" };
  }
  res.redirect(303, buildResultUrl(result));
});

paymentCallbacksRouter.all("/fail", async (req, res) => {
  let result: CallbackResult;
  try {
    result = await processUnsuccessfulPayment(getPayload(req), "failed");
  } catch (error) {
    console.error(
      "[payments] Unexpected SSLCommerz fail callback error:",
      error instanceof Error ? error.message : error,
    );
    result = { outcome: "failed" };
  }
  res.redirect(303, buildResultUrl(result));
});

paymentCallbacksRouter.all("/cancel", async (req, res) => {
  let result: CallbackResult;
  try {
    result = await processUnsuccessfulPayment(getPayload(req), "cancelled");
  } catch (error) {
    console.error(
      "[payments] Unexpected SSLCommerz cancel callback error:",
      error instanceof Error ? error.message : error,
    );
    result = { outcome: "cancelled" };
  }
  res.redirect(303, buildResultUrl(result));
});

paymentCallbacksRouter.post("/ipn", async (req, res) => {
  const payload = getPayload(req);
  try {
    if (firstString(payload.val_id)) {
      const result = await processSuccessfulPayment(payload);
      res.status(200).json({ received: true, outcome: result.outcome });
      return;
    }
    const status = (firstString(payload.status) ?? "").toUpperCase();
    if (status === "FAILED" || status === "CANCELLED") {
      await processUnsuccessfulPayment(payload, status === "CANCELLED" ? "cancelled" : "failed");
    }
    res.status(200).json({ received: true });
  } catch (error) {
    console.error(
      "[payments] SSLCommerz IPN processing error:",
      error instanceof Error ? error.message : error,
    );
    res.status(500).json({ received: false });
  }
});
