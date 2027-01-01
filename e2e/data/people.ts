import type { Role } from "@api/usersApi";

/** Who signs in. `address` is a test-only network address: the shop limits sign-ins per address. */
export const people = {
  admin: { email: "qa-admin@example.com", displayName: "QA Admin", role: "ADMIN", address: "192.0.2.1" },
  manager: {
    email: "qa-manager@example.com",
    displayName: "QA Manager",
    role: "MANAGER",
    address: "192.0.2.2",
  },
  staff: { email: "qa-staff@example.com", displayName: "QA Staff", role: "STAFF", address: "192.0.2.3" },
  content: {
    email: "qa-content@example.com",
    displayName: "QA Content",
    role: "CONTENT_CREATOR",
    address: "192.0.2.4",
  },
} as const satisfies Record<string, { email: string; displayName: string; role: Role; address: string }>;

export type Person = keyof typeof people;
