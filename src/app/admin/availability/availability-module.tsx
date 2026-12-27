"use client";

import { AvailabilityWorkspace } from "./availability-workspace";
import type { AvailabilityWorkspace as AvailabilityData } from "@/domain/availability";
import type { AdminModuleAccess } from "../shared/admin-links";

export function AvailabilityModule({
  initialWorkspace,
  loadInitialFromApi = false,
  canManage,
  canSoldOut,
  canCutoffOverride,
  moduleAccess,
}: {
  initialWorkspace: AvailabilityData;
  loadInitialFromApi?: boolean;
  canManage: boolean;
  canSoldOut: boolean;
  canCutoffOverride: boolean;
  moduleAccess: AdminModuleAccess;
}) {
  return <AvailabilityWorkspace initialWorkspace={initialWorkspace} loadInitialFromApi={loadInitialFromApi} canManage={canManage} canSoldOut={canSoldOut} canCutoffOverride={canCutoffOverride} moduleAccess={moduleAccess} />;
}
