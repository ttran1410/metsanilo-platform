import { z } from "zod";
import { ANSWER_TOPICS, MATCH_KEYS } from "@/domain/chat";

/** A question in the body is at most this long; the whole body at most `MAX_BODY_BYTES`. */
export const MAX_QUESTION_LENGTH = 500;
export const MAX_BODY_BYTES = 4_096;
/** One visitor: 30 questions a minute (#1199). */
export const QUESTION_LIMIT = { kind: "chat_question", max: 30, windowMinutes: 1 };
export const FEEDBACK_LIMIT = { kind: "chat_feedback", max: 30, windowMinutes: 1 };

const locale = z.enum(["fi", "en"]);

export const questionInput = z.union([
  z.object({ locale, question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH) }).strict(),
  z.object({ locale, topic: z.enum(MATCH_KEYS as [string, ...string[]]), productId: z.string().min(1).max(100).optional() }).strict(),
]);

export const feedbackInput = z.object({ locale, topic: z.enum(ANSWER_TOPICS as [string, ...string[]]), helped: z.boolean() }).strict();
