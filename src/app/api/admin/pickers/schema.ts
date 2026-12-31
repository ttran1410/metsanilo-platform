import { z } from "zod";
import { fromZodError } from "@/domain/errors";
import { PICKER_EXPERIENCES, PICKER_STATUSES } from "@/domain/picker-values";

/** The details a person writes in New picker and Edit details. The domain reads the phone with the shop's country. */
const pickerDetailsSchema = z.object({
  name: z.string().trim().min(2).max(120),
  mobile: z.string().trim().min(1).max(40),
  town: z.string().trim().min(2).max(120),
  weekdays: z.boolean(),
  evenings: z.boolean(),
  weekends: z.boolean(),
  hasCar: z.boolean(),
  experience: z.enum(PICKER_EXPERIENCES),
});

/** The version the person read, and its `updatedAt`, so a conflict names who changed what. */
const expectedSchema = z.object({ expectedVersion: z.number().int().positive(), expectedUpdatedAt: z.string().optional() });


/** A picker can come at some time, or there is no reason to keep them. */
const atLeastOneTime = ({ weekdays, evenings, weekends }: { weekdays: boolean; evenings: boolean; weekends: boolean }) => weekdays || evenings || weekends;

export const changePickerSchema = z.discriminatedUnion("action", [
  pickerDetailsSchema.extend(expectedSchema.shape).extend({ action: z.literal("update") }).refine(atLeastOneTime, { path: ["weekdays"], message: "Choose at least one" }),
  expectedSchema.extend({ action: z.literal("note"), note: z.string().max(2000).nullable() }),
  expectedSchema.extend({ action: z.literal("status"), status: z.enum(PICKER_STATUSES) }),
  expectedSchema.extend({ action: z.literal("answers"), choice: z.enum(["use", "keep"]) }),
]);

export const createPickerCommand = pickerDetailsSchema.extend({ confirmedAdultInFinland: z.boolean() }).refine(atLeastOneTime, { path: ["weekdays"], message: "Choose at least one" });

/** The old pickers the person saw in the dialog, each with the version they read. */
export const deleteOldPickersCommand = z.object({
  pickers: z.array(z.object({ id: z.string().min(1).max(100), expectedVersion: z.number().int().positive() })).min(1).max(500),
});

export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw fromZodError(parsed.error, "Invalid picker inputs");
  return parsed.data;
}

/** Get the private link, or `renew` it, which stops the old one (#1190). */
export const pickerLinkCommand = z.object({ renew: z.boolean().optional() });
