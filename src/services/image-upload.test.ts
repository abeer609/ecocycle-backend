import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpError } from "../middleware/errorHandler.js";
import {
  assertCanUploadPurpose,
  assertValidImageFile,
  parseImageUploadPurpose,
  uploadImageBuffer,
  type UploadStreamer,
} from "./image-upload.js";

describe("parseImageUploadPurpose", () => {
  it("accepts all supported purposes", () => {
    for (const purpose of ["category", "profile", "waste", "proof"] as const) {
      assert.equal(parseImageUploadPurpose(purpose), purpose);
    }
  });

  it("rejects missing or unknown purposes", () => {
    assert.throws(() => parseImageUploadPurpose(undefined), (error: unknown) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.statusCode, 400);
      return true;
    });
    assert.throws(() => parseImageUploadPurpose("banner"), HttpError);
  });
});

describe("assertCanUploadPurpose", () => {
  it("restricts category uploads to admins", () => {
    assert.doesNotThrow(() => assertCanUploadPurpose("admin", "category"));
    assert.throws(() => assertCanUploadPurpose("operator", "category"), (error: unknown) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.statusCode, 403);
      return true;
    });
    assert.throws(() => assertCanUploadPurpose("customer", "category"), HttpError);
  });

  it("allows non-category uploads for every authenticated role", () => {
    for (const role of ["customer", "operator", "admin"] as const) {
      for (const purpose of ["profile", "waste", "proof"] as const) {
        assert.doesNotThrow(() => assertCanUploadPurpose(role, purpose));
      }
    }
  });
});

describe("assertValidImageFile", () => {
  const validFile = { mimetype: "image/png", size: 1024, buffer: Buffer.from("image") };

  it("accepts JPEG, PNG, and WebP files within the size limit", () => {
    for (const mimetype of ["image/jpeg", "image/png", "image/webp"]) {
      assert.doesNotThrow(() => assertValidImageFile({ ...validFile, mimetype }));
    }
    assert.doesNotThrow(() => assertValidImageFile(validFile));
  });

  it("rejects a missing file", () => {
    assert.throws(() => assertValidImageFile(undefined), (error: unknown) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.statusCode, 400);
      return true;
    });
  });

  it("rejects unsupported MIME types", () => {
    for (const mimetype of ["image/gif", "application/pdf", "text/plain", "image/svg+xml"]) {
      assert.throws(() => assertValidImageFile({ ...validFile, mimetype }), (error: unknown) => {
        assert.ok(error instanceof HttpError);
        assert.equal(error.statusCode, 400);
        return true;
      });
    }
  });

  it("rejects empty or oversized files", () => {
    assert.throws(() => assertValidImageFile({ ...validFile, size: 0 }), HttpError);
    assert.throws(
      () => assertValidImageFile({ ...validFile, size: 5 * 1024 * 1024 + 1 }),
      (error: unknown) => {
        assert.ok(error instanceof HttpError);
        assert.equal(error.statusCode, 413);
        return true;
      },
    );
    assert.doesNotThrow(() => assertValidImageFile({ ...validFile, size: 5 * 1024 * 1024 }));
  });
});

describe("uploadImageBuffer", () => {
  it("streams the buffer to the purpose folder and returns the Cloudinary URL", async () => {
    const received: { options?: unknown; buffer?: Buffer } = {};
    const streamer: UploadStreamer = (options, callback) => {
      received.options = options;
      return {
        end(buffer) {
          received.buffer = buffer;
          callback(undefined, {
            secure_url: "https://res.cloudinary.com/demo/image/upload/v1/sample.jpg",
            public_id: "ecocycle/categories/sample",
            width: 800,
            height: 600,
            format: "jpg",
          });
        },
      };
    };

    const input = Buffer.from("image-bytes");
    const result = await uploadImageBuffer(input, "category", streamer);

    assert.deepEqual(received.options, { folder: "ecocycle/categories", resource_type: "image" });
    assert.equal(received.buffer, input);
    assert.deepEqual(result, {
      url: "https://res.cloudinary.com/demo/image/upload/v1/sample.jpg",
      publicId: "ecocycle/categories/sample",
      width: 800,
      height: 600,
      format: "jpg",
    });
  });

  it("maps Cloudinary failures to a 502 error", async () => {
    const streamer: UploadStreamer = (_options, callback) => ({
      end() {
        callback(new Error("upstream failure"));
      },
    });

    await assert.rejects(uploadImageBuffer(Buffer.from("image-bytes"), "profile", streamer), (error: unknown) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.statusCode, 502);
      return true;
    });
  });

  it("rejects malformed Cloudinary responses", async () => {
    const streamer: UploadStreamer = (_options, callback) => ({
      end() {
        callback(undefined, {});
      },
    });

    await assert.rejects(uploadImageBuffer(Buffer.from("image-bytes"), "waste", streamer), HttpError);
  });
});
