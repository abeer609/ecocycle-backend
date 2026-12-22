export const IMAGE_UPLOAD_PURPOSES = ["category", "profile", "waste", "proof"] as const;
export type ImageUploadPurpose = (typeof IMAGE_UPLOAD_PURPOSES)[number];

export const ACCEPTED_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export const MAX_IMAGE_SIZE_MB = 5;
export const MAX_IMAGE_SIZE_BYTES = MAX_IMAGE_SIZE_MB * 1024 * 1024;

export const UPLOAD_FOLDERS: Record<ImageUploadPurpose, string> = {
  category: "ecocycle/categories",
  profile: "ecocycle/profiles",
  waste: "ecocycle/waste-items",
  proof: "ecocycle/collection-proofs",
};
