"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AdminLoadingState, AdminNotice } from "../../presentation";
import { CustomersWorkspace } from "../customers-workspace";
import { customerListPath, loadCustomerList, type CustomerListData } from "./customer-list-query";

type CustomerLoaderState = {
  status: "loading" | "ready" | "error";
  data: CustomerListData | null;
  error?: string;
};

export function CustomerQueryLoader({ canEdit, canWriteConsent, canResolveIdentity, canAnonymize, canRetention }: { canEdit: boolean; canWriteConsent?: boolean; canResolveIdentity: boolean; canAnonymize: boolean; canRetention: boolean }) {
  const searchParams = useSearchParams();
  const [state, setState] = useState<CustomerLoaderState>({ status: "loading", data: null });
  const [attempt, setAttempt] = useState(0);
  const path = customerListPath(searchParams);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setState((current) => ({ status: "loading", data: current.data }));
      void loadCustomerList({
        path,
        signal: controller.signal,
        isCurrentRequest: () => !controller.signal.aborted,
        onSuccess: (data) => setState({ status: "ready", data }),
        onError: (message) => setState((current) => ({ status: "error", data: current.data, error: message })),
      });
    });
    return () => controller.abort();
  }, [path, attempt]);

  function retry() {
    setAttempt((version) => version + 1);
  }

  if (!state.data) {
    if (state.status === "error") {
      return (
        <section className="shell py-8">
          <AdminNotice tone="error" live>
            <span>{state.error}</span>
            <button type="button" className="btn btn-secondary text-xs ml-2" onClick={retry}>Retry</button>
          </AdminNotice>
        </section>
      );
    }
    return <section className="shell py-8"><AdminLoadingState label="Loading Customer 360 Workspace…" /></section>;
  }

  return (
    <>
      {state.status === "error" && (
        <section className="shell pt-4">
          <AdminNotice tone="warning" live>
            <span>{state.error} Showing the last loaded customers.</span>
            <button type="button" className="btn btn-secondary text-xs ml-2" onClick={retry}>Retry</button>
          </AdminNotice>
        </section>
      )}
      <CustomersWorkspace initialCustomers={state.data} canEdit={canEdit} canWriteConsent={canWriteConsent} canResolveIdentity={canResolveIdentity} canAnonymize={canAnonymize} canRetention={canRetention} />
    </>
  );
}
