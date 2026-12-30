import type { SessionSyncEvent } from "@/lib/session-sync";
import type {
  ClockPort, NavigationPort, OutboundSessionSyncEvent, SessionExpiryReason, SessionLifecycleState,
  SessionStatusSnapshot, SessionSyncBusPort, SessionTransportPort, SignOutFailure, TimerPort,
} from "./types";

const WARNING_SECONDS = 300;
const TOUCH_THROTTLE_MS = 60_000;

type Options = {
  clock: ClockPort;
  timer: TimerPort;
  transport: SessionTransportPort;
  syncBus: SessionSyncBusPort;
  navigation: NavigationPort;
};

export class SessionLifecycleController {
  private state: SessionLifecycleState = {
    status: "bootstrapping", currentSessionId: null, effectiveExpiresAt: null, remainingSeconds: null,
    clockOffsetMs: 0, lastTouchAttemptMs: null, isExtending: false, isWarningOpen: false,
    isSigningOut: false, signOutFailure: null, expiryReason: null, announcement: "", hasEnded: false,
  };
  private listeners = new Set<(state: SessionLifecycleState) => void>();
  private timerHandle: unknown = null;
  private unsubscribe: (() => void) | null = null;
  private started = false;
  private disposed = false;
  private requestSequence = 0;
  private latestStatusSequence = 0;
  private latestTouchSequence = 0;
  private pendingTouch: Promise<void> | null = null;
  private pendingStatus: Promise<void> | null = null;
  private bootstrapRefreshAttempted = false;
  private absoluteExpiresAtMs = Infinity;

  constructor(private readonly options: Options) {}

  start() {
    if (this.started || this.disposed) return;
    this.started = true;
    this.unsubscribe = this.options.syncBus.subscribe((event) => this.handleSyncEvent(event));
    void this.refreshStatus();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timerHandle !== null) this.options.timer.clearInterval(this.timerHandle);
    this.timerHandle = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.options.syncBus.close();
    this.listeners.clear();
  }

  getState() { return this.state; }
  subscribe(listener: (state: SessionLifecycleState) => void) {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  async refreshStatus() {
    if (this.disposed || this.pendingTouch || this.pendingStatus) return this.pendingStatus ?? Promise.resolve();
    const sequence = ++this.requestSequence;
    this.latestStatusSequence = sequence;
    this.pendingStatus = (async () => {
      try {
      const snapshot = await this.options.transport.fetchStatus();
      if (this.disposed || sequence !== this.latestStatusSequence || this.pendingTouch) return;
      this.commitSnapshot(snapshot);
      } catch (error) {
        this.handleTransportError(error);
      } finally {
        this.pendingStatus = null;
      }
    })();
    return this.pendingStatus;
  }

  /** While the warning asks, only its buttons answer: pressing the mouse on Sign out would renew the session and take the button away. */
  handleActivity() {
    if (this.disposed || this.state.status !== "active") return;
    const now = this.options.clock.now();
    if (this.state.lastTouchAttemptMs !== null && now - this.state.lastTouchAttemptMs < TOUCH_THROTTLE_MS) return;
    void this.touch(false);
  }

  extendSession() { return this.touch(true); }

  private touch(explicit: boolean) {
    if (this.disposed || this.state.isSigningOut || (this.state.status !== "active" && this.state.status !== "warning")) return Promise.resolve();
    if (this.pendingTouch) return this.pendingTouch;
    if (!explicit && this.state.lastTouchAttemptMs !== null && this.options.clock.now() - this.state.lastTouchAttemptMs < TOUCH_THROTTLE_MS) return Promise.resolve();
    const sequence = ++this.requestSequence;
    this.latestTouchSequence = sequence;
    this.latestStatusSequence = sequence;
    this.state = { ...this.state, isExtending: true, lastTouchAttemptMs: this.options.clock.now() };
    this.emit();
    this.pendingTouch = this.options.transport.touch().then((snapshot) => {
      if (!this.disposed && sequence === this.latestTouchSequence) {
        this.commitSnapshot(snapshot);
        if (this.state.status !== "expired" && this.state.status !== "revoked" && snapshot.currentSessionId) this.options.syncBus.publish({
          type: "session-touched", eventId: createEventId(), sessionId: snapshot.currentSessionId,
          effectiveExpiresAt: snapshot.effectiveExpiresAt, sentAt: new Date().toISOString(),
        });
      }
    }).catch((error) => this.handleTransportError(error)).finally(() => {
      this.pendingTouch = null;
      if (!this.disposed) { this.state = { ...this.state, isExtending: false }; this.emit(); }
    });
    return this.pendingTouch;
  }

  /** Only the server knows that the session is gone, so nobody is told before it says so. */
  async signOut() {
    if (this.disposed || this.state.hasEnded || this.state.isSigningOut) return;
    this.state = { ...this.state, isSigningOut: true };
    this.emit();
    let signOutFailure: SignOutFailure | null = null;
    try {
      await this.options.transport.signOut();
    } catch (error) {
      const status = statusOf(error);
      // 401: the session had already ended.
      if (status !== 401) signOutFailure = status ? "refused" : "no_answer";
    }
    // The time can run out meanwhile. Then the page has already said so.
    if (this.disposed || this.state.hasEnded) return;
    if (signOutFailure === null) { this.transitionTerminal("revoked", "signed_out", true); return; }
    this.state = { ...this.state, isSigningOut: false, signOutFailure };
    this.emit();
  }

  dismissSignOutFailure() {
    if (this.disposed || this.state.isSigningOut) return;
    this.state = { ...this.state, signOutFailure: null };
    this.emit();
  }

  private commitSnapshot(snapshot: SessionStatusSnapshot) {
    if (this.state.hasEnded) return;
    const serverNow = Date.parse(snapshot.serverNow);
    const expiresAt = Date.parse(snapshot.effectiveExpiresAt);
    if (!Number.isFinite(serverNow) || !Number.isFinite(expiresAt)) return;
    if (this.state.currentSessionId !== null && snapshot.currentSessionId !== this.state.currentSessionId) return;
    if (snapshot.currentSessionId === null) {
      this.state = { ...this.state, status: "bootstrapping", effectiveExpiresAt: null, remainingSeconds: null, isWarningOpen: false };
      this.emit();
      if (!this.bootstrapRefreshAttempted) {
        this.bootstrapRefreshAttempted = true;
        queueMicrotask(() => { if (!this.disposed) void this.refreshStatus(); });
      }
      return;
    }
    const remaining = Math.max(0, Math.floor((expiresAt - (this.options.clock.now() + serverNow - this.options.clock.now())) / 1000));
    this.absoluteExpiresAtMs = Date.parse(snapshot.absoluteExpiresAt);
    const expiryReason = snapshot.expiryReason ?? this.reasonFor(expiresAt);
    this.state = { ...this.state, currentSessionId: snapshot.currentSessionId, clockOffsetMs: serverNow - this.options.clock.now(), effectiveExpiresAt: snapshot.effectiveExpiresAt, remainingSeconds: remaining, expiryReason, status: remaining <= 0 ? "expired" : remaining <= WARNING_SECONDS ? "warning" : "active", isWarningOpen: remaining > 0 && remaining <= WARNING_SECONDS };
    if (remaining <= 0) this.transitionTerminal("expired", expiryReason, true);
    else this.ensureTimer();
    this.emit();
  }

  private ensureTimer() {
    if (this.timerHandle !== null) return;
    this.timerHandle = this.options.timer.setInterval(() => this.tick(), 1000);
  }

  /** The server names the reason only once the time is over. */
  private reasonFor(expiresAtMs: number) { return expiresAtMs >= this.absoluteExpiresAtMs ? "absolute_timeout" as const : "idle_timeout" as const; }

  private secondsLeft(effectiveExpiresAt: string) {
    return Math.max(0, Math.floor((Date.parse(effectiveExpiresAt) - (this.options.clock.now() + this.state.clockOffsetMs)) / 1000));
  }

  private tick() {
    if (this.disposed || !this.state.effectiveExpiresAt) return;
    const remaining = this.secondsLeft(this.state.effectiveExpiresAt);
    if (remaining <= 0) { this.transitionTerminal("expired", this.state.expiryReason ?? "idle_timeout", true); return; }
    const warning = remaining <= WARNING_SECONDS;
    const minute = Math.ceil(remaining / 60);
    const announcement = warning && (remaining % 15 === 0 || remaining > 60 && remaining % 60 === 0)
      ? `Your session will expire in ${remaining > 60 ? minute + " minutes" : remaining + " seconds"}.` : this.state.announcement;
    this.state = { ...this.state, remainingSeconds: remaining, status: warning ? "warning" : "active", isWarningOpen: warning, announcement };
    this.emit();
  }

  private handleSyncEvent(event: SessionSyncEvent) {
    if (this.disposed || this.state.hasEnded) return;
    if (this.state.currentSessionId === null || event.sessionId !== this.state.currentSessionId) return;
    if (event.type === "session-revoked") this.transitionTerminal("revoked", event.reason, false);
    else if (Date.parse(event.effectiveExpiresAt) > Date.parse(this.state.effectiveExpiresAt ?? "")) {
      const remaining = this.secondsLeft(event.effectiveExpiresAt);
      const expiryReason = this.reasonFor(Date.parse(event.effectiveExpiresAt));
      if (remaining <= 0) {
        this.transitionTerminal("expired", expiryReason, true);
        return;
      }
      this.state = { ...this.state, effectiveExpiresAt: event.effectiveExpiresAt, remainingSeconds: remaining, expiryReason, status: remaining <= WARNING_SECONDS ? "warning" : "active", isWarningOpen: remaining > 0 && remaining <= WARNING_SECONDS };
      this.ensureTimer();
      this.emit();
    }
  }

  /** The page says why the session ended and offers to sign in again. Only somebody who chose to sign out leaves at once. */
  private transitionTerminal(status: "expired" | "revoked", reason: SessionExpiryReason, publish: boolean) {
    if (this.state.hasEnded || this.disposed) return;
    if (this.timerHandle !== null) this.options.timer.clearInterval(this.timerHandle);
    this.timerHandle = null;
    this.state = { ...this.state, status, expiryReason: reason, isWarningOpen: false, isExtending: false, isSigningOut: false, signOutFailure: null, hasEnded: true };
    if (publish && this.state.currentSessionId) {
      const event: OutboundSessionSyncEvent = { type: "session-revoked", eventId: createEventId(), sessionId: this.state.currentSessionId, reason, sentAt: new Date().toISOString() };
      this.options.syncBus.publish(event);
    }
    if (reason === "signed_out") this.options.navigation.toLogin();
    this.emit();
  }

  private handleTransportError(error: unknown) {
    const status = statusOf(error);
    if (status !== 401 && status !== 403) return;
    // The person asked for this end, and the sign-out's own answer says whether it came.
    if (this.state.isSigningOut) return;
    // A computer that slept through the end hears it from the server before its own clock says so.
    const { effectiveExpiresAt, expiryReason } = this.state;
    if (effectiveExpiresAt && this.secondsLeft(effectiveExpiresAt) === 0) this.transitionTerminal("expired", expiryReason ?? "idle_timeout", true);
    else this.transitionTerminal("revoked", "revoked", true);
  }

  private emit() { if (!this.disposed) for (const listener of this.listeners) listener(this.state); }
}

/** 0 when nothing came back from the server. */
function statusOf(error: unknown) {
  return typeof error === "object" && error !== null && "status" in error ? Number((error as { status?: unknown }).status) : 0;
}

function createEventId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
