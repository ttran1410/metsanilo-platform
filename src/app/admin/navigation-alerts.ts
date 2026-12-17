export type TeamAlert = {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  orderId: string | null;
  relatedOrderState: "AVAILABLE" | "UNAVAILABLE" | "UNKNOWN" | null;
  deepLink: string | null;
};

type ErrorEnvelope = { code?: unknown; message?: unknown };

function apiErrorMessage(body: unknown, fallback: string) {
  if (body && typeof body === "object") {
    const envelope = body as ErrorEnvelope;
    if (typeof envelope.message === "string" && envelope.message.trim()) return envelope.message;
    if (typeof envelope.code === "string" && envelope.code.trim()) return envelope.code;
  }
  return fallback;
}

async function requestJson(input: string, init?: RequestInit) {
  let response: Response;
  try {
    response = await fetch(input, init);
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  const body = await response.json().catch(() => null);
  return { response, body };
}

export async function loadNavigationAlerts(): Promise<TeamAlert[]> {
  const { response, body } = await requestJson("/api/admin/notifications?view=recent&state=UNREAD", {
    cache: "no-store",
    headers: { "x-admin-request-scope": "navigation-alerts" },
  });
  if (!response.ok) throw new Error(apiErrorMessage(body, "Could not load alerts. Please try again."));
  const data = body && typeof body === "object" ? (body as { data?: unknown }).data : undefined;
  if (!Array.isArray(data)) throw new Error("Could not load alerts. Please try again.");
  return data as TeamAlert[];
}

export type NavigationAlertsStatus = "idle" | "loading" | "ready" | "error";
export type NavigationAlertsError =
  | { action: "load"; message: string }
  | { action: "read"; id: string; message: string }
  | { action: "mark-all"; message: string };

export function clearNavigationReadErrorQuery(search: string, notificationId?: string) {
  const params = new URLSearchParams(search);
  const failedNotificationId = params.get("notificationReadError");
  if (!failedNotificationId || (notificationId && failedNotificationId !== notificationId)) return null;
  params.delete("notificationReadError");
  return params.toString();
}

export type NavigationAlertsState = {
  alerts: TeamAlert[];
  status: NavigationAlertsStatus;
  error: NavigationAlertsError | null;
  pendingIds: ReadonlySet<string>;
  markingAll: boolean;
};

export async function markNavigationAlertsRead(id?: string): Promise<void> {
  const { response, body } = await requestJson(id ? `/api/admin/notifications/${id}/read` : "/api/admin/notifications", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(id
      ? { action: "read", id }
      : { action: "mark-filtered-read", filters: { state: "UNREAD" } }),
  });
  if (!response.ok) {
    throw new Error(apiErrorMessage(
      body,
      id ? "Could not mark the notification as read. Please try again." : "Could not mark all unread notifications as read. Please try again.",
    ));
  }
}

export function createNavigationAlertsController() {
  let state: NavigationAlertsState = {
    alerts: [],
    status: "idle",
    error: null,
    pendingIds: new Set(),
    markingAll: false,
  };
  let revision = 0;
  let mutationInFlight = false;
  const listeners = new Set<() => void>();

  function setState(update: Partial<NavigationAlertsState>) {
    state = { ...state, ...update };
    for (const listener of listeners) listener();
  }

  function invalidatePendingLoads() {
    revision += 1;
  }

  function clearPending(id?: string) {
    if (id) {
      const pendingIds = new Set(state.pendingIds);
      pendingIds.delete(id);
      setState({ pendingIds });
    } else {
      setState({ markingAll: false });
    }
  }

  async function load() {
    const requestRevision = ++revision;
    setState({ status: "loading", error: null });
    try {
      const alerts = await loadNavigationAlerts();
      if (requestRevision !== revision) return;
      setState({ alerts, status: "ready" });
    } catch (error) {
      if (requestRevision !== revision) return;
      setState({
        status: "error",
        error: { action: "load", message: error instanceof Error ? error.message : "Could not load alerts. Please try again." },
      });
    }
  }

  async function markRead(id?: string, refreshSummary?: () => Promise<void>): Promise<boolean> {
    if (mutationInFlight) return false;
    mutationInFlight = true;
    invalidatePendingLoads();
    setState({
      status: "ready",
      error: null,
      ...(id ? { pendingIds: new Set(state.pendingIds).add(id) } : { markingAll: true }),
    });
    try {
      await markNavigationAlertsRead(id);
    } catch (error) {
      setState({
        error: id
          ? { action: "read", id, message: error instanceof Error ? error.message : "Could not mark the notification as read. Please try again." }
          : { action: "mark-all", message: error instanceof Error ? error.message : "Could not mark all unread notifications as read. Please try again." },
      });
      mutationInFlight = false;
      clearPending(id);
      return false;
    }
    invalidatePendingLoads();
    setState({ alerts: id ? state.alerts.filter((alert) => alert.id !== id) : [] });
    try {
      await Promise.all([load(), refreshSummary?.()]);
    } finally {
      mutationInFlight = false;
      clearPending(id);
    }
    return true;
  }

  async function openOrder(id: string, href: string, navigate: (href: string) => void, refreshSummary?: () => Promise<void>) {
    let read = false;
    try {
      read = await markRead(id, refreshSummary);
    } catch {
      read = false;
    }
    if (!read) clearReadError(id);
    const destination = read
      ? href
      : `${href}${href.includes("?") ? "&" : "?"}notificationReadError=${encodeURIComponent(id)}`;
    navigate(destination);
  }

  function clearReadError(id: string) {
    if (state.error?.action === "read" && state.error.id === id) setState({ error: null });
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot() {
      return state;
    },
    load,
    markRead,
    openOrder,
    clearReadError,
  };
}
