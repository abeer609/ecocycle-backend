import mongoose, { Schema, type Model, type Types } from "mongoose";
import {
  PAYMENT_STATUSES,
  PROCESSING_STATUSES,
  REQUEST_STATUSES,
  TIME_SLOT_VALUES,
  USER_ROLES,
  type PaymentStatus,
  type ProcessingStatus,
  type RequestStatus,
  type TimeSlot,
  type UserRole,
} from "../constants/domain.js";

export interface RequestCategoryItem {
  categoryId: Types.ObjectId;
  name: string;
  image: string;
  unitPrice: number;
  estimatedWeight: number;
  description?: string;
  wasteImage?: string;
  actualWeight?: number;
  recyclableWeight?: number;
  nonRecyclableWeight?: number;
  processingStatus: ProcessingStatus;
  recyclingCenter?: Types.ObjectId;
  processingNotes?: string;
}

export interface PickupInfo {
  address: string;
  areaId: Types.ObjectId;
  preferredDate: Date;
  timeSlot: TimeSlot;
  instructions?: string;
}

export interface PickupSchedule {
  date: Date;
  timeSlot: TimeSlot;
}

export interface CollectionRecord {
  actualDate: Date;
  proofImage?: string;
  notes?: string;
}

export interface StatusHistoryEntry {
  status: RequestStatus;
  at: Date;
  by?: Types.ObjectId;
  byRole?: UserRole;
  note?: string;
}

export interface CancellationInfo {
  cancelledAt: Date;
  cancelledBy?: Types.ObjectId;
  cancelledByRole?: UserRole;
  reason?: string;
}

export interface CollectionRequestDoc {
  requestNumber: string;
  customerId: Types.ObjectId;
  categories: RequestCategoryItem[];
  estimatedFee: number;
  finalFee?: number;
  status: RequestStatus;
  paymentStatus: PaymentStatus;
  pickup: PickupInfo;
  assignedOperatorId?: Types.ObjectId;
  schedule?: PickupSchedule;
  collection?: CollectionRecord;
  rejectionReason?: string;
  cancellation?: CancellationInfo;
  statusHistory: StatusHistoryEntry[];
  createdAt?: Date;
  updatedAt?: Date;
}

const requestCategorySchema = new Schema<RequestCategoryItem>(
  {
    categoryId: { type: Schema.Types.ObjectId, ref: "WasteCategory", required: true },
    name: { type: String, required: true, trim: true },
    image: { type: String, required: true, trim: true },
    unitPrice: { type: Number, required: true, min: 0 },
    estimatedWeight: { type: Number, required: true, min: 0 },
    description: { type: String, trim: true },
    wasteImage: { type: String, trim: true },
    actualWeight: { type: Number, min: 0 },
    recyclableWeight: { type: Number, min: 0 },
    nonRecyclableWeight: { type: Number, min: 0 },
    processingStatus: { type: String, enum: PROCESSING_STATUSES, default: "PENDING" },
    recyclingCenter: { type: Schema.Types.ObjectId, ref: "RecyclingCenter" },
    processingNotes: { type: String, trim: true },
  },
  { _id: false },
);

const pickupSchema = new Schema<PickupInfo>(
  {
    address: { type: String, required: true, trim: true },
    areaId: { type: Schema.Types.ObjectId, ref: "ServiceArea", required: true },
    preferredDate: { type: Date, required: true },
    timeSlot: { type: String, enum: TIME_SLOT_VALUES, required: true },
    instructions: { type: String, trim: true },
  },
  { _id: false },
);

const scheduleSchema = new Schema<PickupSchedule>(
  {
    date: { type: Date, required: true },
    timeSlot: { type: String, enum: TIME_SLOT_VALUES, required: true },
  },
  { _id: false },
);

const collectionSchema = new Schema<CollectionRecord>(
  {
    actualDate: { type: Date, required: true },
    proofImage: { type: String, trim: true },
    notes: { type: String, trim: true },
  },
  { _id: false },
);

const statusHistorySchema = new Schema<StatusHistoryEntry>(
  {
    status: { type: String, enum: REQUEST_STATUSES, required: true },
    at: { type: Date, default: Date.now },
    by: { type: Schema.Types.ObjectId, ref: "User" },
    byRole: { type: String, enum: USER_ROLES },
    note: { type: String, trim: true },
  },
  { _id: false },
);

const cancellationSchema = new Schema<CancellationInfo>(
  {
    cancelledAt: { type: Date, required: true },
    cancelledBy: { type: Schema.Types.ObjectId, ref: "User" },
    cancelledByRole: { type: String, enum: USER_ROLES },
    reason: { type: String, trim: true },
  },
  { _id: false },
);

const collectionRequestSchema = new Schema<CollectionRequestDoc>(
  {
    requestNumber: { type: String, required: true, trim: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    categories: {
      type: [requestCategorySchema],
      required: true,
      validate: {
        validator: (value: RequestCategoryItem[]) => value.length > 0,
        message: "At least one waste category is required",
      },
    },
    estimatedFee: { type: Number, required: true, min: 0 },
    finalFee: { type: Number, min: 0 },
    status: { type: String, enum: REQUEST_STATUSES, default: "REQUESTED", required: true },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: "UNPAID", required: true },
    pickup: { type: pickupSchema, required: true },
    assignedOperatorId: { type: Schema.Types.ObjectId, ref: "User" },
    schedule: { type: scheduleSchema },
    collection: { type: collectionSchema },
    rejectionReason: { type: String, trim: true },
    cancellation: { type: cancellationSchema },
    statusHistory: { type: [statusHistorySchema], default: [] },
  },
  { timestamps: true, versionKey: false, suppressReservedKeysWarning: true },
);

collectionRequestSchema.index({ requestNumber: 1 }, { unique: true, name: "request_number_unique" });
collectionRequestSchema.index({ createdAt: -1 }, { name: "request_created_at" });
collectionRequestSchema.index({ customerId: 1, createdAt: -1 }, { name: "request_customer_created_at" });
collectionRequestSchema.index(
  { customerId: 1, status: 1, createdAt: -1 },
  { name: "request_customer_status_created_at" },
);
collectionRequestSchema.index({ status: 1, createdAt: -1 }, { name: "request_status_created_at" });
collectionRequestSchema.index({ paymentStatus: 1, createdAt: -1 }, { name: "request_payment_status_created_at" });
collectionRequestSchema.index(
  { status: 1, paymentStatus: 1, createdAt: -1 },
  { name: "request_status_payment_status_created_at" },
);
collectionRequestSchema.index(
  { assignedOperatorId: 1, status: 1, createdAt: -1 },
  { name: "request_operator_status_created_at" },
);
collectionRequestSchema.index({ "pickup.areaId": 1, createdAt: -1 }, { name: "request_area_created_at" });
collectionRequestSchema.index({ "categories.categoryId": 1 }, { name: "request_category" });
collectionRequestSchema.index(
  { requestNumber: "text", "categories.name": "text" },
  { name: "request_text_search" },
);

export const CollectionRequest: Model<CollectionRequestDoc> =
  (mongoose.models.CollectionRequest as Model<CollectionRequestDoc> | undefined) ??
  mongoose.model<CollectionRequestDoc>("CollectionRequest", collectionRequestSchema);
