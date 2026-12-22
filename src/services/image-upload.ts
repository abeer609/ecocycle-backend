import { v2 as cloudinary } from "cloudinary";
import { env } from "../config/env.js";
import type { UserRole } from "../constants/domain.js";
import {
  ACCEPTED_IMAGE_MIME_TYPES,
  IMAGE_UPLOAD_PURPOSES,
  MAX_IMAGE_SIZE_BYTES,
  MAX_IMAGE_SIZE_MB,
  UPLOAD_FOLDERS,
  type ImageUploadPurpose,
} from "../constants/uploads.js";
import { HttpError } from "../middleware/errorHandler.js";

export interface UploadableImage {
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface UploadedImage {
  url: string;
  publicId: string;
  width: number;
  height: number;
  format: string;
}

export interface CloudinaryUploadResult {
  secure_url?: string;
  public_id?: string;
  width?: number;
  height?: number;
  format?: string;
}

export type UploadStreamCallback = (error?: Error, result?: CloudinaryUploadResult) => void;

export type UploadStreamer = (
  options: { folder: string; resource_type: "image" },
  callback: UploadStreamCallback,
) => { end: (buffer: Buffer) => void };

export function parseImageUploadPurpose(value: unknown): ImageUploadPurpose {
  if (typeof value === "string" && (IMAGE_UPLOAD_PURPOSES as readonly string[]).includes(value)) {
    return value as ImageUploadPurpose;
  }
  throw new HttpError(400, "Upload purpose must be one of: category, profile, waste, proof");
}

export function assertCanUploadPurpose(role: UserRole, purpose: ImageUploadPurpose): void {
  if (purpose === "category" && role !== "admin") {
    throw new HttpError(403, "Only administrators can upload category images");
  }
}

export function assertValidImageFile(file: UploadableImage | undefined): asserts file is UploadableImage {
  if (!file) {
    throw new HttpError(400, "Image file is required");
  }

  if (!(ACCEPTED_IMAGE_MIME_TYPES as readonly string[]).includes(file.mimetype)) {
    throw new HttpError(400, "Only JPEG, PNG, and WebP images are allowed");
  }

  if (file.size <= 0) {
    throw new HttpError(400, "Image file is empty");
  }

  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    throw new HttpError(413, `Image must be ${MAX_IMAGE_SIZE_MB}MB or smaller`);
  }
}

function createCloudinaryStreamer(): UploadStreamer {
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    throw new HttpError(503, "Image upload service is not configured");
  }

  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });

  return (options, callback) => {
    return cloudinary.uploader.upload_stream(options, (error, result) => {
      if (error || !result) {
        callback(new Error(error?.message ?? "Cloudinary upload failed"));
        return;
      }
      callback(undefined, {
        secure_url: result.secure_url,
        public_id: result.public_id,
        width: result.width,
        height: result.height,
        format: result.format,
      });
    });
  };
}

export async function uploadImageBuffer(
  buffer: Buffer,
  purpose: ImageUploadPurpose,
  streamer: UploadStreamer,
): Promise<UploadedImage> {
  return new Promise<UploadedImage>((resolve, reject) => {
    try {
      const stream = streamer(
        { folder: UPLOAD_FOLDERS[purpose], resource_type: "image" },
        (error, result) => {
          if (error || !result || !result.secure_url || !result.public_id) {
            console.warn(
              "[upload] Cloudinary upload failed:",
              error instanceof Error ? error.message : "Empty upload response",
            );
            reject(new HttpError(502, "Image upload failed. Please try again."));
            return;
          }

          resolve({
            url: result.secure_url,
            publicId: result.public_id,
            width: result.width ?? 0,
            height: result.height ?? 0,
            format: result.format ?? "",
          });
        },
      );
      stream.end(buffer);
    } catch (error) {
      reject(error);
    }
  });
}

export async function uploadImageToCloudinary(
  buffer: Buffer,
  purpose: ImageUploadPurpose,
): Promise<UploadedImage> {
  return uploadImageBuffer(buffer, purpose, createCloudinaryStreamer());
}
