import { CircleAlert, FileQuestion } from "lucide-react";
import { AdminRequestError, adminLoadErrorMessage } from "@/app/admin/shared/admin-response";
import { AdminButton, AdminButtonLink } from "../../ui/admin-controls";
import { AdminHeading } from "../../ui/admin-header-actions";
import { AdminListState } from "../../ui/admin-list";
import "./order-page.css";

export const ORDER_LOAD_FAILED = "Could not load order.";
export type OrderLoadFailure = { message: string; /** Trying again cannot help. */ missing: boolean };

export const describeLoadFailure = (reason: unknown): OrderLoadFailure => ({
  message: adminLoadErrorMessage(reason, "Order not found.", ORDER_LOAD_FAILED),
  missing: reason instanceof AdminRequestError && reason.status === 404,
});

/** The order page or Edit order could not load its order. */
export function OrderLoadFailed({ page, failure: { message, missing }, onRetry }: { /** The heading, while the number is not known. */ page: string; failure: OrderLoadFailure; onRetry: () => void }) {
  return (
    <main><AdminHeading>{page}</AdminHeading><AdminListState tone="blocked" icon={missing ? <FileQuestion aria-hidden="true" /> : <CircleAlert aria-hidden="true" />} title={message} text={missing ? "It may have been deleted." : "Nothing was lost or changed."}>
      {!missing && <AdminButton kind="main" onClick={onRetry}>Try again</AdminButton>}
      <AdminButtonLink href="/admin/orders">Back to orders</AdminButtonLink>
    </AdminListState></main>
  );
}

const shapes = (heights: number[]) => <div>{heights.map((height, index) => <i key={index} style={{ height }} />)}</div>;

/** Grey shapes where the parts of the order page will be. */
export function OrderPageLoading() {
  return (
    <main className="ui-order-page ui-order-detail">
      <AdminHeading>Order</AdminHeading>
      <div className="ui-order-loading" role="status"><span className="sr-only">Loading the order</span><i style={{ height: 68 }} /><div className="ui-order-columns">{shapes([190, 130])}{shapes([210, 130])}</div></div>
    </main>
  );
}

/** Grey shapes where the form and its summary will be. */
export function OrderEditLoading() {
  return (
    <main className="ui-entry">
      <AdminHeading>Edit order</AdminHeading>
      <div className="ui-order-loading" role="status"><span className="sr-only">Loading the order</span><div className="ui-entry-columns">{shapes([170, 150, 190])}{shapes([260])}</div></div>
    </main>
  );
}
