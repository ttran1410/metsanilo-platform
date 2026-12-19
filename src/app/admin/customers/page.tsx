import { CustomersModule } from "./customers-module";
import { AdminRouteFrame } from "../route-frame";
import { adminContext, hasAdminPermission } from "../portal-auth";
export const dynamic = "force-dynamic";
export default async function CustomersPage() { await adminContext(); const canWriteConsent = await hasAdminPermission("customers.consent.write"); const canEdit = await hasAdminPermission("customers.write"); const canResolveIdentity = await hasAdminPermission("customers.identity.resolve"); const canAnonymize = await hasAdminPermission("customers.anonymize"); const canRetention = await hasAdminPermission("customers.retention.manage"); return <AdminRouteFrame permission="customers.read"><CustomersModule canEdit={canEdit} canWriteConsent={canWriteConsent} canResolveIdentity={canResolveIdentity} canAnonymize={canAnonymize} canRetention={canRetention} /></AdminRouteFrame>; }
