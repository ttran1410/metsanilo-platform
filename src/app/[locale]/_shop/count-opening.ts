import { headers } from "next/headers";
import { after } from "next/server";
import { db } from "@/db/client";
import { countVisit, visitSource, type VisitPage } from "@/domain/page-visits";

export type Opening = { page: VisitPage; /** `?from=` of a shared link. */ from: unknown; /** The berry in the link to the reservation. */ productId?: string };

/** Counts an opened page after it is sent, so nobody waits for it (#1252). When counting fails, only the count is missing. */
export async function countOpening({ page, from, productId }: Opening) {
  const source = visitSource(await headers(), from);
  if (!source) return;
  const openedAt = new Date();
  after(async () => {
    try {
      await countVisit(db(), { page, source, productId }, openedAt);
    } catch (error) {
      console.error("Visit not counted", { page, errorType: error instanceof Error ? error.name : typeof error });
    }
  });
}
