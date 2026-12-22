import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { HttpError } from "../middleware/errorHandler.js";
import { WasteCategory } from "../models/WasteCategory.js";
import { generateWasteAssistantReply } from "../services/waste-assistant.js";
import { parseInput } from "../services/validation.js";

export const aiRouter = Router();

const chatSchema = z
  .object({
    messages: z
      .array(
        z
          .object({
            role: z.enum(["user", "assistant"]),
            content: z
              .string()
              .trim()
              .min(1, "Messages cannot be empty")
              .max(2000, "Each message must be 2,000 characters or fewer"),
          })
          .strict(),
      )
      .min(1, "Send a message to start the conversation")
      .max(20, "Conversation is too long. Start a new chat."),
  })
  .strict();

const MAX_TOTAL_CHARS = 16_000;

aiRouter.use(requireAuth, requireRole("customer"));

aiRouter.post("/chat", async (req, res) => {
  const parsed = parseInput(chatSchema, req.body ?? {}, "Invalid chat request");
  const latest = parsed.messages[parsed.messages.length - 1];
  if (!latest || latest.role !== "user") {
    throw new HttpError(400, "The latest chat message must be from the customer.");
  }

  const totalChars = parsed.messages.reduce((sum, message) => sum + message.content.length, 0);
  if (totalChars > MAX_TOTAL_CHARS) {
    throw new HttpError(400, "Conversation is too long. Start a new chat.");
  }

  const categoryDocs = await WasteCategory.find({ active: true })
    .select("name")
    .sort({ name: 1 })
    .lean();
  const reply = await generateWasteAssistantReply(parsed.messages, {
    context: { categories: categoryDocs.map((category) => category.name) },
  });
  res.status(200).json({ reply });
});
