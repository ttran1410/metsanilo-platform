let email = "";

/**
 * The email of somebody who has just changed the password, so the sign-in page can fill it in. It stays in this tab's
 * memory: in the address it would end up in logs and in the browser's history.
 */
export const signInEmail = { get: () => email, set: (value: string) => { email = value; } };
