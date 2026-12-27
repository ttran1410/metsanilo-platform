import type { AvailabilityUpdateCommand } from "@/domain/availability";
import { invalidateAvailabilityQueries } from "../query/use-availability-query-controller";

/** `stale`: someone changed the row since it was loaded, so staff must review the new state. */
export class AvailabilityActionError extends Error {
  constructor(message: string, readonly stale: boolean) { super(message); }
}

export type AvailabilityActionErrorHandler = (message: string, stale?: boolean) => void;

export function reportActionError(error: unknown, onError: AvailabilityActionErrorHandler) {
  onError(error instanceof Error ? error.message : "An unexpected network error occurred.", error instanceof AvailabilityActionError && error.stale);
}

export async function updateAvailability({ id, ...command }: AvailabilityUpdateCommand & { id: string }) {
  const response = await fetch(`/api/admin/availability/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(command),
  });
  const body = await response.json().catch(() => ({})) as { code?: string; message?: string; data?: unknown };
  if (!response.ok) throw new AvailabilityActionError(body.message ?? "Could not update availability.", body.code === "STALE_VERSION");
  invalidateAvailabilityQueries();
  return body.data;
}
