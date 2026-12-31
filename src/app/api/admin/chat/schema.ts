import { z } from "zod";
import { fromZodError } from "@/domain/errors";

/** The rules of each answer are in the domain. These only stop what no form sends. */
const text = z.string().trim().max(2_000);
const words = z.array(z.string().max(100, "Use at most 100 letters in a word. Put a comma between words.")).max(100, "Use at most 100 words.");
const question = z.string().trim().max(80, "Use at most 80 letters.");
const fields = { questionFi: question.optional(), questionEn: question.optional(), answerFi: text.optional(), answerEn: text.optional(), words: words.optional(), enabled: z.boolean().optional() };

/** `unknownQuestionId`: the missed question that the new answer is for. It is deleted with the same save. */
export const addCommand = z.object({ ...fields, idempotencyKey: z.uuid().toLowerCase(), unknownQuestionId: z.string().min(1).max(100).optional() }).strict();
/** 0: nobody has changed this answer yet. */
export const changeCommand = z.object({ ...fields, expectedVersion: z.number().int().min(0), original: z.literal(true).optional() }).strict();
export const deleteCommand = z.object({ expectedVersion: z.number().int().positive() }).strict();
export const tryCommand = z.object({ question: z.string().trim().min(1, "Write a question.").max(500), locale: z.enum(["fi", "en"]) }).strict();
export const unknownCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("IGNORE") }).strict(),
  z.object({ action: z.literal("TEACH"), key: z.string().min(1).max(100), words }).strict(),
]);

export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw fromZodError(parsed.error, "Check the fields.");
  return parsed.data;
}

/** An own answer's key has a colon, which a browser may send encoded. */
export function readKey(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}
