export type AvailabilityInspectorSelection = {
  businessDate: string;
  availabilityId?: string;
};

type AvailabilityRowLike = {
  availability: {
    id: string;
    businessDate: string;
    capacityMl: number;
    reservedMl: number;
  };
};

export function resolveInspectedAvailabilityRow<TRow extends AvailabilityRowLike>(
  rows: readonly TRow[],
  selection: AvailabilityInspectorSelection | null,
): TRow | null {
  if (!selection) return null;

  const dateRows = rows.filter((row) => row.availability.businessDate === selection.businessDate);
  if (selection.availabilityId) {
    return dateRows.find((row) => row.availability.id === selection.availabilityId) ?? null;
  }

  return dateRows.find((row) => row.availability.capacityMl > 0 || row.availability.reservedMl > 0) ?? dateRows[0] ?? null;
}
