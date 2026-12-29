import type { Database } from "@/db/client";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { listPaymentMethods, setPaymentMethod, type PaymentMethod } from "./payment-methods";

export async function listAdminPaymentMethods(database: Database, context: AdminActionContext) { assertAdminActionContext(context); return listPaymentMethods(database); }
export async function setAdminPaymentMethod(database: Database, context: AdminActionContext, method: PaymentMethod, enabled: boolean, details?: Parameters<typeof setPaymentMethod>[4], expectedUpdatedAt?: string) { assertAdminActionContext(context); return setPaymentMethod(database, method, enabled, context.actor.email ?? context.actor.id, details, expectedUpdatedAt); }
