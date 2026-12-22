import mongoose, { Schema, type Model, type Types } from "mongoose";
import { PAYMENT_STATUSES, type PaymentStatus } from "../constants/domain.js";

export interface PaymentDoc {
  requestId: Types.ObjectId;
  customerId: Types.ObjectId;
  transactionId: string;
  gatewaySessionRef?: string;
  amount: number;
  method?: string;
  status: PaymentStatus;
  gatewayPayload?: Record<string, unknown>;
  paidAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

const paymentSchema = new Schema<PaymentDoc>(
  {
    requestId: { type: Schema.Types.ObjectId, ref: "CollectionRequest", required: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    transactionId: { type: String, required: true, trim: true },
    gatewaySessionRef: { type: String, trim: true },
    amount: { type: Number, required: true, min: 0 },
    method: { type: String, trim: true },
    status: { type: String, enum: PAYMENT_STATUSES, default: "PENDING", required: true },
    gatewayPayload: { type: Schema.Types.Mixed, default: {} },
    paidAt: { type: Date },
  },
  { timestamps: true, versionKey: false },
);

paymentSchema.index({ transactionId: 1 }, { unique: true, name: "payment_transaction_id_unique" });
paymentSchema.index(
  { requestId: 1 },
  { unique: true, partialFilterExpression: { status: "PAID" }, name: "payment_request_paid_unique" },
);
paymentSchema.index({ requestId: 1, createdAt: -1 }, { name: "payment_request_created_at" });
paymentSchema.index({ customerId: 1, createdAt: -1 }, { name: "payment_customer_created_at" });
paymentSchema.index({ status: 1, createdAt: -1 }, { name: "payment_status_created_at" });

export const Payment: Model<PaymentDoc> =
  (mongoose.models.Payment as Model<PaymentDoc> | undefined) ??
  mongoose.model<PaymentDoc>("Payment", paymentSchema);
