---
status: current
area: decisions
code:
  - src/lib/better-auth.ts
  - src/lib/session-timing.ts
  - src/lib/permissions.ts
last_verified: 2026-12-19
---

# ADR-0003: Do not require MFA for the current release stage

## Status

Accepted on 2026-08-30 by the repository owner as a temporary risk decision.

## Context

At the time this decision was recorded, the application used Better Auth and a
legacy signed session path, but no MFA enrollment, challenge, recovery, or
enforcement flow existed. The legacy path was subsequently removed as part of
the Better Auth cutover. Internal requirements previously treated MFA as a
possible production gate.

The repository owner confirmed that MFA is not mandatory at the current project stage.

## Decision

Do not block the then-current production deployment solely because MFA was
absent.

This decision does not claim that password-only authentication satisfies a future security/compliance baseline. Continue to require:

- strong unique admin passwords;
- secure Better Auth secrets;
- HTTPS and secure cookies in production;
- server-side permission enforcement;
- session revocation/version behavior;
- auditability for privileged operations;
- manual owner approval for production changes.

Keep MFA as deferred security hardening. Revisit this ADR before unattended deployment, adding more operators, handling higher transaction volume, responding to an account incident, or adopting a compliance requirement.

## Consequences

### Positive

- Current releases are not blocked by an unimplemented authentication feature.
- Maintainers have an explicit decision instead of conflicting requirement prose.

### Negative

- Compromised credentials have greater impact than with MFA.
- The legacy signed-session path ended with migration `0042_stormy_squadron_supreme`; Better Auth is now the only authentication path (ADR-0004).

### Risks and mitigations

- Risk: admin account takeover. Mitigation: strong passwords, secret rotation, short sessions, revocation, least privilege, and audit review.
- Risk: the temporary exception becomes permanent by inertia. Mitigation: use the revisit triggers above and supersede this ADR when MFA is implemented or required.

## Evidence

- `src/lib/better-auth.ts`
- `src/lib/session-timing.ts`
- `src/domain/access.ts`
- `src/proxy.ts`
- `src/lib/permissions.ts`
