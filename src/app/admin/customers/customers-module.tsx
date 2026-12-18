"use client";

import { CustomerQueryLoader } from "./list/query-loader";

export function CustomersModule({
  canEdit,
  canWriteConsent,
  canResolveIdentity,
  canAnonymize,
  canRetention,
}: {
  canEdit: boolean; canWriteConsent?: boolean;
  canResolveIdentity: boolean;
  canAnonymize: boolean;
  canRetention: boolean;
}) {
  return <CustomerQueryLoader canEdit={canEdit} canWriteConsent={canWriteConsent} canResolveIdentity={canResolveIdentity} canAnonymize={canAnonymize} canRetention={canRetention} />;
}
