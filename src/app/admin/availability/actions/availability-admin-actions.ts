import type { AvailabilityUpdateCommand } from "@/domain/availability";
import { invalidateAvailabilityQueries } from "../query/use-availability-query-controller";

export async function updateAvailability({ id, ...command }: AvailabilityUpdateCommand & { id: string }) {
  const response = await fetch(`/api/admin/availability/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(command),
  });
  const body = await response.json().catch(() => ({})) as { message?: string; data?: unknown };
  if (!response.ok) throw new Error(body.message ?? "Could not update availability.");
  invalidateAvailabilityQueries();
  return body.data;
}
