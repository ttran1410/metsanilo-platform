"use client";

import { fetchAdminQuery, type AdminQueryResult } from "./admin-query-result";

type CachedQuery = { expiresAt: number; promise: Promise<AdminQueryResult<unknown>> };

const cache = new Map<string, CachedQuery>();
const CACHE_TTL_MS = 5_000;

export function getAdminQuery<T>(path: string, scope: string, fallbackMessage: string): Promise<AdminQueryResult<T>> {
  const key = `${scope}:${path}`;
  const now = Date.now();
  const existing = cache.get(key);
  if (existing && existing.expiresAt > now) return existing.promise as Promise<AdminQueryResult<T>>;

  const promise = fetchAdminQuery<T>({ path, scope, fallbackMessage, readData: (data) => (data ?? null) as T | null })
    .catch((): AdminQueryResult<T> => ({ ok: false, status: 0, message: `${fallbackMessage}. Check your connection and try again.` }));
  cache.set(key, { expiresAt: now + CACHE_TTL_MS, promise });
  // Share an in-flight failure with concurrent callers, but never serve it to the next read.
  void promise.then((result) => {
    if (!result.ok && cache.get(key)?.promise === promise) cache.delete(key);
  });
  return promise;
}

export function invalidateAdminQuery(scope: string) {
  for (const key of cache.keys()) {
    if (key.startsWith(`${scope}:`)) cache.delete(key);
  }
}
