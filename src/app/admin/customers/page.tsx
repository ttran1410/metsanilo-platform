import { CustomersModule } from "./customers-module";
import { AdminRouteFrame } from "../route-frame";
import { adminContext, hasAdminPermission } from "../portal-auth";
export const dynamic = "force-dynamic";
export default async function CustomersPage() { const { request } = await adminContext(); const canWriteConsent = await hasAdminPermission(request, "customers.consent.write"); const canEdit = await hasAdminPermission(request, "customers.write"); const canResolveIdentity = await hasAdminPermission(request, "customers.identity.resolve"); const canAnonymize = await hasAdminPermission(request, "customers.anonymize"); const canRetention = await hasAdminPermission(request, "customers.retention.manage"); return <AdminRouteFrame permission="customers.read"><CustomersModule canEdit={canEdit} canWriteConsent={canWriteConsent} canResolveIdentity={canResolveIdentity} canAnonymize={canAnonymize} canRetention={canRetention} /></AdminRouteFrame>; }
