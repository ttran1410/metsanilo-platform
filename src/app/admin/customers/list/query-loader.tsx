"use client";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useSearchParams } from "next/navigation";
import { AdminLoadingState, AdminNotice } from "../../presentation";
import { CustomersWorkspace, type CustomerProfileLinks } from "../customers-workspace";
import { customerListPath, loadCustomerList, type CustomerListData } from "./customer-list-query";

type CustomerLoaderState = {
  status: "loading" | "ready" | "error";
  data: CustomerListData | null;
  /** The request path `data` answers. It lags behind the URL while a new page loads. */
  loadedPath: string | null;
  error?: string;
};

function loadPage(path: string, setState: Dispatch<SetStateAction<CustomerLoaderState>>, signal?: AbortSignal) {
  return loadCustomerList({
    path,
    signal,
    isCurrentRequest: () => !signal?.aborted,
    onSuccess: (data) => setState({ status: "ready", data, loadedPath: path }),
    onError: (message) => setState((current) => ({ ...current, status: "error", error: message })),
  });
}

/**
 * Fetches the customer page the URL describes and refetches whenever that
 * query changes. The workspace renders the page as-is; a failed refetch keeps
 * the last loaded page on screen with a warning.
 */
export function CustomerQueryLoader({ canEdit, canWriteConsent, canResolveIdentity, canAnonymize, canRetention, links }: { canEdit: boolean; canWriteConsent?: boolean; canResolveIdentity: boolean; canAnonymize: boolean; canRetention: boolean; links?: CustomerProfileLinks }) {
  const searchParams = useSearchParams();
  const [state, setState] = useState<CustomerLoaderState>({ status: "loading", data: null, loadedPath: null });
  const [attempt, setAttempt] = useState(0);
  const path = customerListPath(searchParams);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setState((current) => ({ ...current, status: "loading" }));
      void loadPage(path, setState, controller.signal);
    });
    return () => controller.abort();
  }, [path, attempt]);

  function retry() {
    setAttempt((version) => version + 1);
  }

  // Refetches the current page after a mutation. Resolves once the result is
  // in state, so callers can act on the refreshed list.
  async function reloadList() {
    await loadPage(path, setState);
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
      <CustomersWorkspace
        initialCustomers={state.data}
        listQueryPath={state.loadedPath ?? undefined}
        onReloadList={reloadList}
        canEdit={canEdit}
        canWriteConsent={canWriteConsent}
        canResolveIdentity={canResolveIdentity}
        canAnonymize={canAnonymize}
        canRetention={canRetention}
        links={links}
      />
    </>
  );
}
