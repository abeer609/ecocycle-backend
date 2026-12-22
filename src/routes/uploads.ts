import multer from "multer";
import { Router, type NextFunction, type Request, type Response } from "express";
import {
  ACCEPTED_IMAGE_MIME_TYPES,
  MAX_IMAGE_SIZE_BYTES,
  MAX_IMAGE_SIZE_MB,
} from "../constants/uploads.js";
import { requireAuth } from "../middleware/auth.js";
import { HttpError } from "../middleware/errorHandler.js";
import {
  assertCanUploadPurpose,
  assertValidImageFile,
  parseImageUploadPurpose,
  uploadImageToCloudinary,
} from "../services/image-upload.js";

export const uploadsRouter = Router();

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_SIZE_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => {
    if ((ACCEPTED_IMAGE_MIME_TYPES as readonly string[]).includes(file.mimetype)) {
      callback(null, true);
      return;
    }
    callback(new HttpError(400, "Only JPEG, PNG, and WebP images are allowed"));
  },
});

const uploadSingleImage = imageUpload.single("image");

function handleSingleImageUpload(req: Request, res: Response, next: NextFunction): void {
  uploadSingleImage(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") {
        next(new HttpError(413, `Image must be ${MAX_IMAGE_SIZE_MB}MB or smaller`));
        return;
      }
      if (error.code === "LIMIT_UNEXPECTED_FILE") {
        next(new HttpError(400, "Upload the image using the image field"));
        return;
      }
      next(new HttpError(400, error.message));
      return;
    }

    next(error);
  });
}

uploadsRouter.post("/image", requireAuth, handleSingleImageUpload, async (req, res) => {
  if (!req.user) {
    throw new HttpError(401, "Authentication required");
  }

  const purpose = parseImageUploadPurpose(req.body?.purpose);
  assertCanUploadPurpose(req.user.role, purpose);
  assertValidImageFile(req.file);

  const uploaded = await uploadImageToCloudinary(req.file.buffer, purpose);
  res.status(201).json(uploaded);
});
