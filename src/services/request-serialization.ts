import type { Types } from "mongoose";
import type { CollectionRequestDoc } from "../models/CollectionRequest.js";
import { RecyclingCenter } from "../models/RecyclingCenter.js";
import { ServiceArea } from "../models/ServiceArea.js";
import { User } from "../models/User.js";

export type RequestDocument = CollectionRequestDoc & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};

interface SerializerContext {
  areas: Map<string, { name: string; city: string }>;
  customers: Map<string, { name: string; email: string; phone?: string }>;
  operators: Map<string, { name: string; email: string; phone?: string; image?: string | null }>;
  centers: Map<string, string>;
}

function uniqueIds(values: string[]): string[] {
  return [...new Set(values)];
}

function toIso(value: Date | undefined | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function loadSerializerContext(requests: RequestDocument[]): Promise<SerializerContext> {
  const areaIds = uniqueIds(requests.map((request) => request.pickup.areaId.toString()));
  const customerIds = uniqueIds(requests.map((request) => request.customerId.toString()));
  const operatorIds = uniqueIds(
    requests
      .map((request) => request.assignedOperatorId?.toString())
      .filter((id): id is string => Boolean(id)),
  );
  const centerIds = uniqueIds(
    requests.flatMap((request) =>
      request.categories
        .map((category) => category.recyclingCenter?.toString())
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const [areas, customers, operators, centers] = await Promise.all([
    ServiceArea.find({ _id: { $in: areaIds } }).select("name city").lean(),
    User.find({ _id: { $in: customerIds } }).select("name email phone").lean(),
    User.find({ _id: { $in: operatorIds } }).select("name email phone image").lean(),
    RecyclingCenter.find({ _id: { $in: centerIds } }).select("name").lean(),
  ]);

  return {
    areas: new Map(areas.map((area) => [String(area._id), { name: area.name, city: area.city }])),
    customers: new Map(
      customers.map((customer) => [
        String(customer._id),
        { name: customer.name, email: customer.email, phone: customer.phone },
      ]),
    ),
    operators: new Map(
      operators.map((operator) => [
        String(operator._id),
        {
          name: operator.name,
          email: operator.email,
          phone: operator.phone,
          image: operator.image ?? null,
        },
      ]),
    ),
    centers: new Map(centers.map((center) => [String(center._id), center.name])),
  };
}

function serializeRequest(request: RequestDocument, context: SerializerContext) {
  const area = context.areas.get(request.pickup.areaId.toString());
  const customer = context.customers.get(request.customerId.toString());
  const operator = request.assignedOperatorId
    ? context.operators.get(request.assignedOperatorId.toString())
    : undefined;

  return {
    id: request._id.toString(),
    requestNumber: request.requestNumber,
    customerId: request.customerId.toString(),
    customer: {
      id: request.customerId.toString(),
      name: customer?.name ?? "Customer",
      email: customer?.email ?? "",
      phone: customer?.phone ?? null,
    },
    categories: request.categories.map((category) => {
      const centerName = category.recyclingCenter
        ? context.centers.get(category.recyclingCenter.toString())
        : undefined;
      return {
        categoryId: category.categoryId.toString(),
        name: category.name,
        image: category.image,
        unitPrice: category.unitPrice,
        estimatedWeight: category.estimatedWeight,
        description: category.description ?? null,
        wasteImage: category.wasteImage ?? null,
        actualWeight: category.actualWeight ?? null,
        recyclableWeight: category.recyclableWeight ?? null,
        nonRecyclableWeight: category.nonRecyclableWeight ?? null,
        processingStatus: category.processingStatus,
        recyclingCenter: category.recyclingCenter
          ? { id: category.recyclingCenter.toString(), name: centerName ?? "Recycling center" }
          : null,
        processingNotes: category.processingNotes ?? null,
      };
    }),
    estimatedFee: request.estimatedFee,
    finalFee: request.finalFee ?? null,
    status: request.status,
    paymentStatus: request.paymentStatus,
    pickup: {
      address: request.pickup.address,
      area: area
        ? { id: request.pickup.areaId.toString(), name: area.name, city: area.city }
        : { id: request.pickup.areaId.toString(), name: "Unknown area", city: "" },
      preferredDate: toIso(request.pickup.preferredDate),
      timeSlot: request.pickup.timeSlot,
      instructions: request.pickup.instructions ?? null,
    },
    assignedOperator: request.assignedOperatorId
      ? operator
        ? {
            id: request.assignedOperatorId.toString(),
            name: operator.name,
            email: operator.email,
            phone: operator.phone ?? null,
            image: operator.image ?? null,
          }
        : {
            id: request.assignedOperatorId.toString(),
            name: "Assigned operator",
            email: "",
            phone: null,
            image: null,
          }
      : null,
    schedule: request.schedule
      ? { date: toIso(request.schedule.date), timeSlot: request.schedule.timeSlot }
      : null,
    collection: request.collection
      ? {
          actualDate: toIso(request.collection.actualDate),
          proofImage: request.collection.proofImage ?? null,
          notes: request.collection.notes ?? null,
        }
      : null,
    rejectionReason: request.rejectionReason ?? null,
    cancellation: request.cancellation
      ? {
          cancelledAt: toIso(request.cancellation.cancelledAt),
          cancelledByRole: request.cancellation.cancelledByRole ?? null,
          reason: request.cancellation.reason ?? null,
        }
      : null,
    statusHistory: [...request.statusHistory]
      .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
      .map((entry) => ({
        status: entry.status,
        at: toIso(entry.at),
        byRole: entry.byRole ?? null,
        note: entry.note ?? null,
      })),
    createdAt: toIso(request.createdAt),
    updatedAt: toIso(request.updatedAt),
  };
}

export async function serializeRequests(requests: RequestDocument[]) {
  if (requests.length === 0) return [];
  const context = await loadSerializerContext(requests);
  return requests.map((request) => serializeRequest(request, context));
}

export async function serializeRequestWithContext(request: RequestDocument) {
  const [serialized] = await serializeRequests([request]);
  return serialized;
}
