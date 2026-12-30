/** `PASSWORD_RULE` of src/domain/passwords.ts in steps a person can follow. The server checks it again. */
export const PASSWORD_RULES: Array<{ text: string; isMet: (password: string) => boolean }> = [
  { text: "8 characters or more", isMet: (password) => password.length >= 8 },
  { text: "A small and a capital letter", isMet: (password) => /[a-z]/.test(password) && /[A-Z]/.test(password) },
  { text: "A number", isMet: (password) => /\d/.test(password) },
  { text: "A special character, for example !", isMet: (password) => /[^A-Za-z\d]/.test(password) },
];
