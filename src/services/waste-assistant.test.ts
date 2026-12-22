import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpError } from "../middleware/errorHandler.js";
import {
  buildGeminiContents,
  buildWasteAssistantSystemInstruction,
  generateWasteAssistantReply,
  type AssistantChatMessage,
  type WasteAssistantGenerationRequest,
} from "./waste-assistant.js";

const user = (content: string): AssistantChatMessage => ({ role: "user", content });
const assistant = (content: string): AssistantChatMessage => ({
  role: "assistant",
  content,
});

describe("buildGeminiContents", () => {
  it("maps chat roles to Gemini user/model roles", () => {
    assert.deepEqual(buildGeminiContents([user("What can I recycle?"), assistant("Many materials."), user("And glass?")]), [
      { role: "user", parts: [{ text: "What can I recycle?" }] },
      { role: "model", parts: [{ text: "Many materials." }] },
      { role: "user", parts: [{ text: "And glass?" }] },
    ]);
  });

  it("drops a leading assistant welcome message and merges consecutive turns", () => {
    const contents = buildGeminiContents([
      assistant("Welcome to EcoCycle."),
      user("First question"),
      user("Second part of the question"),
      assistant("Answer one"),
      assistant("Answer continued"),
      user("Follow up"),
    ]);
    assert.deepEqual(contents, [
      {
        role: "user",
        parts: [{ text: "First question\n\nSecond part of the question" }],
      },
      { role: "model", parts: [{ text: "Answer one\n\nAnswer continued" }] },
      { role: "user", parts: [{ text: "Follow up" }] },
    ]);
  });

  it("rejects histories that do not end with a customer message", () => {
    assert.throws(
      () => buildGeminiContents([user("Hello"), assistant("Hi there")]),
      (error: unknown) => error instanceof HttpError && error.statusCode === 400,
    );
    assert.throws(
      () => buildGeminiContents([assistant("Only a welcome message")]),
      (error: unknown) => error instanceof HttpError && error.statusCode === 400,
    );
  });
});

describe("generateWasteAssistantReply", () => {
  it("passes the configured model, contents, and system instruction then trims the reply", async () => {
    let seen: WasteAssistantGenerationRequest | undefined;
    const reply = await generateWasteAssistantReply([user("How is paper recycled?")], {
      generate: async (request) => {
        seen = request;
        return { text: "  Paper is sorted, pulped, and pressed into new sheets.  " };
      },
    });

    assert.equal(reply, "Paper is sorted, pulped, and pressed into new sheets.");
    assert.equal(seen?.model, "gemini-3.5-flash-lite");
    assert.ok(seen?.systemInstruction.includes("Never invent"));
    assert.ok(seen?.systemInstruction.includes("My Requests and Payments"));
    assert.equal(seen?.maxOutputTokens, 700);
    assert.deepEqual(seen?.contents, [
      { role: "user", parts: [{ text: "How is paper recycled?" }] },
    ]);
  });

  it("adds the active platform categories to the system instruction", () => {
    const instruction = buildWasteAssistantSystemInstruction({
      categories: ["Glass Waste", "Paper & Cardboard"],
    });
    assert.ok(instruction.includes("Glass Waste, Paper & Cardboard"));
    assert.ok(instruction.includes("use these exact names"));
  });

  it("throws a friendly error when the model returns an empty reply", async () => {
    await assert.rejects(
      generateWasteAssistantReply([user("Hello")], { generate: async () => ({ text: "   " }) }),
      (error: unknown) =>
        error instanceof HttpError &&
        error.statusCode === 502 &&
        /couldn't generate a response/i.test(error.message),
    );
  });

  it("maps rate limits and timeouts to friendly HTTP errors", async () => {
    await assert.rejects(
      generateWasteAssistantReply([user("Hello")], {
        generate: async () => {
          const error = new Error("RESOURCE_EXHAUSTED");
          (error as Error & { status?: number }).status = 429;
          throw error;
        },
      }),
      (error: unknown) =>
        error instanceof HttpError && error.statusCode === 429 && /too many requests/i.test(error.message),
    );

    await assert.rejects(
      generateWasteAssistantReply([user("Hello")], {
        generate: async () => {
          const error = new Error("Timed out");
          error.name = "TimeoutError";
          throw error;
        },
      }),
      (error: unknown) =>
        error instanceof HttpError && error.statusCode === 504 && /took too long/i.test(error.message),
    );
  });

  it("preserves configuration errors from the client", async () => {
    await assert.rejects(
      generateWasteAssistantReply([user("Hello")], {
        generate: async () => {
          throw new HttpError(503, "The AI assistant is not configured yet.");
        },
      }),
      (error: unknown) =>
        error instanceof HttpError &&
        error.statusCode === 503 &&
        /not configured yet/i.test(error.message),
    );
  });
});
