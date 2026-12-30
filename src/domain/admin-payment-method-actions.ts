import type { Database } from "@/db/client";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { listPaymentMethods, setPaymentMethod, type PaymentMethod } from "./payment-methods";
import { withoutFields } from "./without-fields";

/** Kept with the method, but no screen shows or changes it (#963). */
const visibleMethod = <T extends { merchantDetailsJson: unknown }>(method: T) => withoutFields(method, ["merchantDetailsJson"]);

export async function listAdminPaymentMethods(database: Database, context: AdminActionContext) { assertAdminActionContext(context); return (await listPaymentMethods(database)).map(visibleMethod); }
export async function setAdminPaymentMethod(database: Database, context: AdminActionContext, method: PaymentMethod, enabled: boolean, details?: Parameters<typeof setPaymentMethod>[4], expectedUpdatedAt?: string) { assertAdminActionContext(context); return visibleMethod(await setPaymentMethod(database, method, enabled, context.actor.id, details, expectedUpdatedAt)); }
