"use client";

import { CustomerQueryLoader } from "./list/query-loader";

export function CustomersModule({
  canEdit,
  canResolveIdentity,
  canAnonymize,
  canRetention,
}: {
  canEdit: boolean;
  canResolveIdentity: boolean;
  canAnonymize: boolean;
  canRetention: boolean;
}) {
  return <CustomerQueryLoader canEdit={canEdit} canResolveIdentity={canResolveIdentity} canAnonymize={canAnonymize} canRetention={canRetention} />;
}
