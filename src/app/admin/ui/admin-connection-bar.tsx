"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { TriangleAlert } from "lucide-react";
import { localTimeInTimezone } from "@/lib/format";
import { shopTimezone } from "../shared/shop-location";
import { AdminButton } from "./admin-controls";

const RETRY_MS = 15_000;
let lostAt: number | null = null;
let lastCheck = 0;
const listeners = new Set<() => void>();
function setLost(lost: boolean) {
  const next = lost ? lostAt ?? Date.now() : null;
  if (next === lostAt) return;
  lostAt = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Asks the server whether it can be reached; any answer counts. Call it when a request failed without an answer. */
export async function checkAdminConnection() {
  const check = ++lastCheck;
  const lost = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(10_000) }).then(() => false, () => true);
  // A slow older check must not undo a newer answer.
  if (check === lastCheck) setLost(lost);
}

/** Since when the server cannot be reached, or null. A page that asks by itself waits meanwhile. */
export function useLostConnection() {
  return useSyncExternalStore(subscribe, () => lostAt, () => null);
}

/** The bar under the header while the server cannot be reached. It leaves by itself when the connection is back. */
export function AdminConnectionBar() {
  const since = useLostConnection();
  const [trying, setTrying] = useState(false);
  useEffect(() => {
    const onOffline = () => setLost(true);
    const onOnline = () => void checkAdminConnection();
    if (!navigator.onLine) onOffline();
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => { window.removeEventListener("offline", onOffline); window.removeEventListener("online", onOnline); };
  }, []);
  const lost = since !== null;
  useEffect(() => {
    if (!lost) return;
    const timer = setInterval(() => void checkAdminConnection(), RETRY_MS);
    return () => clearInterval(timer);
  }, [lost]);
  async function tryNow() {
    setTrying(true);
    await checkAdminConnection();
    setTrying(false);
  }
  return (
    <div className="ui-connection" role="status">
      {lost && <div className="ui-connection-bar">
        <TriangleAlert aria-hidden="true" />
        <p><strong>No connection since {localTimeInTimezone(shopTimezone(), new Date(since)).replace(":", ".")}.</strong> What you see may be out of date. You can save changes again when you are back online.</p>
        <AdminButton size="small" onClick={() => { if (!trying) void tryNow(); }}>{trying ? "Trying…" : "Try now"}</AdminButton>
      </div>}
    </div>
  );
}
