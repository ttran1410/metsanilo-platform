import type { APIRequestContext } from "@playwright/test";

export type Role = "ADMIN" | "MANAGER" | "STAFF" | "CONTENT_CREATOR";

export class UsersApi {
  constructor(private readonly request: APIRequestContext) {}

  create(user: { email: string; displayName: string; role: Role }) {
    return this.request.post("/api/admin/users", { data: user });
  }

  signIn(email: string, password: string) {
    return this.request.post("/api/auth/better/sign-in/email", { data: { email, password } });
  }

  changePassword(currentPassword: string, newPassword: string) {
    return this.request.post("/api/auth/change-password", { data: { currentPassword, newPassword } });
  }
}
