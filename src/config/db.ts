import mongoose from "mongoose";
import { ensureIndexes } from "../models/index.js";
import { env } from "./env.js";

let connectPromise: Promise<void> | null = null;
let listenersRegistered = false;

export async function connectDB(): Promise<void> {
  if (!env.MONGODB_URI) {
    console.log("[db] MONGODB_URI is not set; skipping MongoDB connection");
    return;
  }

  if (mongoose.connection.readyState === 1) {
    return;
  }

  if (connectPromise) {
    return connectPromise;
  }

  if (!listenersRegistered) {
    listenersRegistered = true;
    mongoose.connection.on("error", (error) => {
      connectPromise = null;
      console.error("[db] connection error:", error.message);
    });
    mongoose.connection.on("disconnected", () => {
      connectPromise = null;
      console.warn("[db] disconnected");
    });
  }

  const mongoUri = env.MONGODB_URI;
  connectPromise = (async () => {
    await mongoose.connect(mongoUri, {
      serverSelectionTimeoutMS: 10_000,
      dbName: env.MONGODB_DB_NAME,
    });
    await ensureIndexes();
    console.log(`[db] connected to database "${mongoose.connection.name}"`);
  })();

  try {
    await connectPromise;
  } catch (error) {
    connectPromise = null;
    throw error;
  }
}

export async function disconnectDB(): Promise<void> {
  connectPromise = null;
  await mongoose.disconnect();
}

export function isDBConnected(): boolean {
  return mongoose.connection.readyState === 1;
}
