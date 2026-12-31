import { Ban, CircleCheck, CircleDot, Info, Phone } from "lucide-react";
import type { Picker } from "@/domain/pickers";
import type { PickerExperience, PickerStatus } from "@/domain/picker-values";
import { dateKeyInTimezone } from "@/lib/format";
import { orderDay } from "../orders/list/order-presentation";
import { shopTimezone } from "../shared/shop-location";
import { AdminBadge } from "../ui/admin-controls";
import { sentence } from "../customers/customer-presentation";

/** How the pickers list and its preview say what they know about somebody. */

/** What the person may do in the area. The server checks each one again. */
export type PickerPermissions = { canManage: boolean; /** Opens Settings, where the page in the shop is turned on. */ canOpenSettings: boolean };

const STATUS = {
  NEW: { label: "New", tone: "new", Icon: CircleDot },
  CALLED: { label: "Called", tone: "needs", Icon: Phone },
  TEAM: { label: "In the team", tone: "good", Icon: CircleCheck },
  DECLINED: { label: "Not now", tone: "neutral", Icon: Ban },
} as const;

export function PickerStatusBadge({ status }: { status: PickerStatus }) {
  const { label, tone, Icon } = STATUS[status];
  return <AdminBadge tone={tone} icon={<Icon aria-hidden="true" />}>{label}</AdminBadge>;
}

/** In the list, a later sign-up waiting for a choice comes before the status. */
export function PickerRowBadge({ picker }: { picker: Pick<Picker, "status" | "pendingAnswers"> }) {
  return picker.pendingAnswers ? <AdminBadge tone="new" icon={<Info aria-hidden="true" />}>New answers</AdminBadge> : <PickerStatusBadge status={picker.status} />;
}

export const LANGUAGE: Record<"fi" | "en", string> = { fi: "Finnish", en: "English" };

/** "Evenings, weekends", or "Any time" for all three. */
export function canComeText({ weekdays, evenings, weekends }: Pick<Picker, "weekdays" | "evenings" | "weekends">) {
  if (weekdays && evenings && weekends) return "Any time";
  return sentence([weekdays && "weekdays", evenings && "evenings", weekends && "weekends"].filter(Boolean).join(", "));
}

export const EXPERIENCE: Record<PickerExperience, string> = { OFTEN: "A lot", SOMETIMES: "Sometimes", NEVER: "Never" };
export const yesNo = (value: boolean) => value ? "Yes" : "No";
export const appliedDay = ({ createdAt }: Pick<Picker, "createdAt">) => sentence(orderDay(dateKeyInTimezone(shopTimezone(), createdAt)));
