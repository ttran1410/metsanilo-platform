import { describe, expect, it } from "vitest";
import { SessionLifecycleController } from "@/lib/session-lifecycle/controller";
import type { SessionSyncEvent } from "@/lib/session-sync";
import type { SessionStatusSnapshot } from "@/lib/session-lifecycle/types";

const snapshot = (id: string | null = "s1", expires = "2026-09-14T12:10:00.000Z"): SessionStatusSnapshot => ({
  mechanism: "better_auth", currentSessionId: id, serverNow: "2026-09-14T12:00:00.000Z",
  idleExpiresAt: expires, absoluteExpiresAt: "2026-09-14T20:00:00.000Z", effectiveExpiresAt: expires,
  expiryReason: null, remainingSeconds: 600, warning: false,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

class FakeTransport {
  status: Promise<SessionStatusSnapshot> = Promise.resolve(snapshot());
  statusSequence: Promise<SessionStatusSnapshot>[] = [];
  statusCalls = 0;
  touches = 0;
  async fetchStatus() { this.statusCalls += 1; return this.statusSequence.shift() ?? this.status; }
  async touch() { this.touches += 1; return snapshot(); }
  signOuts = 0;
  signOutAnswer: () => Promise<void> = async () => undefined;
  async signOut() { this.signOuts += 1; return this.signOutAnswer(); }
}

function make() {
  let now = Date.parse("2026-09-14T12:00:00.000Z");
  const transport = new FakeTransport();
  const handlers = new Set<(event: SessionSyncEvent) => void>();
  let toLogin = 0;
  const published: unknown[] = [];
  let timerStarts = 0;
  let tick: () => void = () => undefined;
  let closeCalls = 0;
  const syncBus = { publish: (event: unknown) => published.push(event), subscribe: (handler: (event: SessionSyncEvent) => void) => { handlers.add(handler); return () => handlers.delete(handler); }, close: () => { closeCalls += 1; } };
  const controller = new SessionLifecycleController({
    clock: { now: () => now },
    timer: { setInterval: (callback) => { timerStarts += 1; tick = callback; return 1; }, clearInterval: () => undefined },
    transport,
    syncBus,
    navigation: { toLogin: () => { toLogin += 1; } },
  });
  return { controller, transport, handlers, published, tick: () => tick(), getToLogin: () => toLogin, getTimerStarts: () => timerStarts, getCloseCalls: () => closeCalls, advance: (ms: number) => { now += ms; } };
}

describe("SessionLifecycleController", () => {
  it("establishes identity from the initial status response", async () => {
    const { controller } = make();
    controller.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(controller.getState().currentSessionId).toBe("s1");
    expect(controller.getState().status).toBe("active");
  });

  it("keeps the controller in bootstrap idle state without a session identity", async () => {
    const { controller, transport, getTimerStarts } = make();
    transport.statusSequence = [Promise.resolve(snapshot(null)), Promise.resolve(snapshot(null))];
    controller.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(transport.statusCalls).toBe(2);
    expect(controller.getState().currentSessionId).toBeNull();
    expect(controller.getState().status).toBe("bootstrapping");
    expect(controller.getState().remainingSeconds).toBeNull();
    expect(getTimerStarts()).toBe(0);
  });

  it("starts the lifecycle only after bootstrap refresh establishes identity", async () => {
    const { controller, transport, getTimerStarts } = make();
    transport.statusSequence = [Promise.resolve(snapshot(null)), Promise.resolve(snapshot("s1"))];
    controller.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(transport.statusCalls).toBe(2);
    expect(controller.getState().currentSessionId).toBe("s1");
    expect(controller.getState().status).toBe("active");
    expect(getTimerStarts()).toBe(1);
  });

  it("runs the mandatory bootstrap refresh deterministically", async () => {
    const { controller, transport, getTimerStarts } = make();
    const first = deferred<SessionStatusSnapshot>();
    const second = deferred<SessionStatusSnapshot>();
    transport.statusSequence = [first.promise, second.promise];
    controller.start();
    expect(transport.statusCalls).toBe(1);
    first.resolve(snapshot(null));
    await flush();
    expect(transport.statusCalls).toBe(2);
    expect(getTimerStarts()).toBe(0);
    second.resolve(snapshot("s1"));
    await flush();
    expect(getTimerStarts()).toBe(1);
    expect(controller.getState().currentSessionId).toBe("s1");
  });

  it("does not commit a stale status response after a newer touch", async () => {
    const { controller, transport } = make();
    controller.start(); await flush();
    const staleStatus = deferred<SessionStatusSnapshot>();
    transport.statusSequence = [staleStatus.promise];
    const statusRequest = controller.refreshStatus();
    transport.touch = async () => snapshot("s1", "2026-09-14T12:30:00.000Z");
    await controller.extendSession();
    staleStatus.resolve(snapshot("s1", "2026-09-14T12:11:00.000Z"));
    await statusRequest;
    expect(controller.getState().effectiveExpiresAt).toBe("2026-09-14T12:30:00.000Z");
  });

  it("does not overwrite an active session with a null revalidation response", async () => {
    const { controller, transport } = make();
    controller.start(); await flush();
    transport.status = Promise.resolve(snapshot(null));
    await controller.refreshStatus();
    expect(controller.getState().currentSessionId).toBe("s1");
    expect(controller.getState().status).toBe("active");
  });

  it("does not touch while bootstrap is unresolved", () => {
    const { controller, transport } = make();
    transport.statusSequence = [new Promise<SessionStatusSnapshot>(() => undefined)];
    controller.start();
    controller.handleActivity();
    expect(transport.touches).toBe(0);
    expect(controller.getState().status).toBe("bootstrapping");
  });

  it("does not explicitly extend while bootstrapping", async () => {
    const { controller, transport } = make();
    transport.statusSequence = [new Promise<SessionStatusSnapshot>(() => undefined)];
    controller.start();
    await controller.extendSession();
    expect(transport.touches).toBe(0);
    expect(controller.getState().status).toBe("bootstrapping");
  });

  it("does not replace a known session identity with null", async () => {
    const { controller, transport } = make();
    controller.start(); await new Promise((resolve) => setTimeout(resolve, 0));
    transport.status = Promise.resolve(snapshot(null));
    await controller.refreshStatus();
    expect(controller.getState().currentSessionId).toBe("s1");
  });

  it("throttles activity touches", async () => {
    const { controller, transport, advance } = make();
    controller.start(); await new Promise((resolve) => setTimeout(resolve, 0));
    controller.handleActivity(); controller.handleActivity(); await Promise.resolve();
    expect(transport.touches).toBe(1);
    advance(59_999); controller.handleActivity();
    expect(transport.touches).toBe(1);
  });

  it("ignores a status response from a different session", async () => {
    const { controller, transport } = make();
    controller.start(); await new Promise((resolve) => setTimeout(resolve, 0));
    transport.status = Promise.resolve(snapshot("other"));
    await controller.refreshStatus();
    expect(controller.getState().currentSessionId).toBe("s1");
  });

  it("stays on the page when the session ends elsewhere, and nothing revives it (#962)", async () => {
    const { controller, transport, handlers, getToLogin } = make();
    controller.start(); await flush();
    const late = deferred<SessionStatusSnapshot>();
    transport.statusSequence = [late.promise];
    const request = controller.refreshStatus();
    for (const handler of handlers) handler({ type: "session-revoked", eventId: "e1", sessionId: "s1", reason: "revoked", sentAt: "2026-09-14T12:01:00.000Z" });
    late.resolve(snapshot());
    await request;
    for (const handler of handlers) handler({ type: "session-touched", eventId: "e2", sessionId: "s1", effectiveExpiresAt: "2026-09-14T13:00:00.000Z", sentAt: "2026-09-14T12:02:00.000Z" });
    controller.handleActivity();
    expect(controller.getState()).toMatchObject({ hasEnded: true, status: "revoked", expiryReason: "revoked", isWarningOpen: false });
    expect(transport.touches).toBe(0);
    expect(getToLogin()).toBe(0);
  });

  it("goes to the sign-in page only when somebody signs out, here or in another window (#962)", async () => {
    const here = make();
    here.controller.start(); await flush();
    await here.controller.signOut(); await here.controller.signOut();
    expect(here.getToLogin()).toBe(1);
    expect(here.published).toEqual([expect.objectContaining({ type: "session-revoked", sessionId: "s1", reason: "signed_out" })]);

    const other = make();
    other.controller.start(); await flush();
    for (const handler of other.handlers) handler({ type: "session-revoked", eventId: "e1", sessionId: "s1", reason: "signed_out", sentAt: "2026-09-14T12:01:00.000Z" });
    expect(other.getToLogin()).toBe(1);
    expect(other.published).toEqual([]);
  });

  it("tells nobody and stays until the shop has confirmed the sign-out, and sends it once (#1121)", async () => {
    const { controller, transport, published, getToLogin } = make();
    controller.start(); await flush();
    const answer = deferred<void>();
    transport.signOutAnswer = () => answer.promise;
    const first = controller.signOut();
    await controller.signOut();
    expect(transport.signOuts).toBe(1);
    expect(controller.getState()).toMatchObject({ isSigningOut: true, hasEnded: false });
    expect(published).toEqual([]);
    expect(getToLogin()).toBe(0);
    answer.resolve();
    await first;
    expect(controller.getState()).toMatchObject({ isSigningOut: false, hasEnded: true, expiryReason: "signed_out" });
    expect(published).toEqual([expect.objectContaining({ type: "session-revoked", reason: "signed_out" })]);
    expect(getToLogin()).toBe(1);
  });

  it.each([
    ["no connection", new TypeError("Failed to fetch"), "no_answer"],
    ["a server error", Object.assign(new Error("Failed"), { status: 500 }), "refused"],
    ["a refusal", Object.assign(new Error("Failed"), { status: 403 }), "refused"],
  ])("stays after %s, and trying again signs out (#1121)", async (_name, error, signOutFailure) => {
    const { controller, transport, published, getToLogin } = make();
    controller.start(); await flush();
    transport.signOutAnswer = async () => { throw error; };
    await controller.signOut();
    expect(controller.getState()).toMatchObject({ isSigningOut: false, signOutFailure, hasEnded: false });
    expect(published).toEqual([]);
    expect(getToLogin()).toBe(0);
    controller.dismissSignOutFailure();
    expect(controller.getState().signOutFailure).toBeNull();
    transport.signOutAnswer = async () => undefined;
    await controller.signOut();
    expect(controller.getState()).toMatchObject({ signOutFailure: null, hasEnded: true });
    expect(getToLogin()).toBe(1);
  });

  it("signs out when the session had already ended (#1121)", async () => {
    const { controller, transport, getToLogin } = make();
    controller.start(); await flush();
    transport.signOutAnswer = async () => { throw Object.assign(new Error("Authentication required"), { status: 401 }); };
    await controller.signOut();
    expect(controller.getState()).toMatchObject({ hasEnded: true, expiryReason: "signed_out" });
    expect(getToLogin()).toBe(1);
  });

  it("leaves the result to the sign-out when another request hears first that the session is gone (#1121)", async () => {
    const { controller, transport, getToLogin } = make();
    controller.start(); await flush();
    const answer = deferred<void>();
    transport.signOutAnswer = () => answer.promise;
    const signingOut = controller.signOut();
    transport.fetchStatus = async () => { throw Object.assign(new Error("Authentication required"), { status: 401 }); };
    await controller.refreshStatus();
    expect(controller.getState().hasEnded).toBe(false);
    answer.resolve();
    await signingOut;
    expect(controller.getState()).toMatchObject({ hasEnded: true, expiryReason: "signed_out" });
    expect(getToLogin()).toBe(1);
  });

  it.each([
    ["confirms", undefined],
    ["fails", new TypeError("Failed to fetch")],
  ])("ends by time while signing out runs, also when the answer then %s (#1121)", async (_name, error) => {
    const { controller, transport, published, advance, tick, getToLogin } = make();
    controller.start(); await flush();
    const answer = deferred<void>();
    transport.signOutAnswer = async () => { await answer.promise; if (error) throw error; };
    const signingOut = controller.signOut();
    advance(10 * 60_000); tick();
    const ended = { status: "expired", expiryReason: "idle_timeout", hasEnded: true, isSigningOut: false, signOutFailure: null };
    expect(controller.getState()).toMatchObject(ended);
    answer.resolve();
    await signingOut;
    expect(controller.getState()).toMatchObject(ended);
    expect(published).toHaveLength(1);
    expect(getToLogin()).toBe(0);
  });

  it.each([
    ["an hour without activity", "2026-09-14T12:04:00.000Z", "idle_timeout"],
    ["the 8-hour limit", "2026-09-14T20:00:00.000Z", "absolute_timeout"],
  ])("knows before the end that the reason is %s (#962)", async (_name, expires, reason) => {
    const { controller, transport, advance, tick, getToLogin } = make();
    transport.status = Promise.resolve(snapshot("s1", expires));
    controller.start(); await flush();
    advance(Date.parse(expires) - Date.parse("2026-09-14T12:00:00.000Z") - 60_000); tick();
    expect(controller.getState()).toMatchObject({ isWarningOpen: true, remainingSeconds: 60, expiryReason: reason, hasEnded: false });
    advance(60_000); tick();
    expect(controller.getState()).toMatchObject({ isWarningOpen: false, status: "expired", expiryReason: reason, hasEnded: true });
    expect(getToLogin()).toBe(0);
  });

  it.each([
    ["the time ran out while the computer slept", 11 * 60_000, "expired", "idle_timeout"],
    ["there was time left", 60_000, "revoked", "revoked"],
  ])("tells a refused session apart when %s (#962)", async (_name, later, status, expiryReason) => {
    const { controller, transport, advance } = make();
    controller.start(); await flush();
    advance(later);
    transport.fetchStatus = async () => { throw Object.assign(new Error("Session expired"), { status: 401 }); };
    await controller.refreshStatus();
    expect(controller.getState()).toMatchObject({ hasEnded: true, status, expiryReason });
  });

  it("does not end the session because the shop did not answer", async () => {
    const { controller, transport } = make();
    controller.start(); await flush();
    transport.fetchStatus = async () => { throw new TypeError("Failed to fetch"); };
    await controller.refreshStatus();
    expect(controller.getState()).toMatchObject({ hasEnded: false, status: "active" });
  });

  it("does not publish a touch event after an expired touch response", async () => {
    const { controller, transport, published } = make();
    controller.start(); await new Promise((resolve) => setTimeout(resolve, 0));
    transport.touch = async () => snapshot("s1", "2026-09-14T11:59:00.000Z");
    await controller.extendSession();
    expect(published.some((event) => (event as { type?: string }).type === "session-touched")).toBe(false);
  });

  it("closes the sync bus when disposed", async () => {
    const { controller, getCloseCalls } = make();
    controller.start(); await flush();
    controller.dispose(); controller.dispose();
    expect(getCloseCalls()).toBe(1);
  });
});
