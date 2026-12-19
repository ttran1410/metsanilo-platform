"use client";

import type { CustomerProfileLinks } from "./customers-workspace";
import { CustomerQueryLoader } from "./list/query-loader";

export function CustomersModule({
  canEdit,
  canWriteConsent,
  canResolveIdentity,
  canAnonymize,
  canRetention,
  links,
}: {
  canEdit: boolean; canWriteConsent?: boolean;
  canResolveIdentity: boolean;
  canAnonymize: boolean;
  canRetention: boolean;
  links?: CustomerProfileLinks;
}) {
  return <CustomerQueryLoader canEdit={canEdit} canWriteConsent={canWriteConsent} canResolveIdentity={canResolveIdentity} canAnonymize={canAnonymize} canRetention={canRetention} links={links} />;
}
