import { CollectionRequest } from "./CollectionRequest.js";
import { Notification } from "./Notification.js";
import { Payment } from "./Payment.js";
import { RecyclingCenter } from "./RecyclingCenter.js";
import { ServiceArea } from "./ServiceArea.js";
import { User } from "./User.js";
import { WasteCategory } from "./WasteCategory.js";

export { CollectionRequest } from "./CollectionRequest.js";
export { Notification } from "./Notification.js";
export { Payment } from "./Payment.js";
export { RecyclingCenter } from "./RecyclingCenter.js";
export { ServiceArea } from "./ServiceArea.js";
export { User } from "./User.js";
export { WasteCategory } from "./WasteCategory.js";

const indexedModels: ReadonlyArray<{ modelName: string; createIndexes: () => Promise<unknown> }> = [
  { modelName: WasteCategory.modelName, createIndexes: () => WasteCategory.createIndexes() },
  { modelName: ServiceArea.modelName, createIndexes: () => ServiceArea.createIndexes() },
  { modelName: RecyclingCenter.modelName, createIndexes: () => RecyclingCenter.createIndexes() },
  { modelName: CollectionRequest.modelName, createIndexes: () => CollectionRequest.createIndexes() },
  { modelName: Payment.modelName, createIndexes: () => Payment.createIndexes() },
  { modelName: Notification.modelName, createIndexes: () => Notification.createIndexes() },
];

export async function ensureIndexes(): Promise<void> {
  for (const { createIndexes } of indexedModels) {
    await createIndexes();
  }
}
