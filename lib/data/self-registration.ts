/* ============================================================
   A factory registering itself - the pure checks.

   Three details only: the factory's name, its Gmail ID (the login) and a password. The register
   page and the server route (app/api/register) both run `validateSelfRegistration`, so the page's
   messages and what the server accepts can never disagree. Everything else about the unit is
   completed later, by the factory, on its My Registration page.
   ============================================================ */

import { MAX_PASSWORD_LENGTH, PASSWORD_RULES } from "@/lib/password-rules";

export interface SelfRegistrationInput {
  name: string;
  email: string;
  password: string;
}

export type SelfRegistrationField = keyof SelfRegistrationInput;

export interface SelfRegistrationCheck {
  ok: boolean;
  errors: Partial<Record<SelfRegistrationField, string>>;
  /** The values as they are stored: name trimmed, email trimmed and in lower case. */
  value: SelfRegistrationInput;
}

/** The limits of the registration form's "Name of unit" and email fields. */
export const FACTORY_NAME_MIN = 2;
export const FACTORY_NAME_MAX = 200;
export const EMAIL_MAX = 200;

/** A Gmail address, already trimmed and in lower case. */
const GMAIL = /^[a-z0-9][a-z0-9.+_-]{0,63}@gmail\.com$/;

export function isGmailAddress(email: string): boolean {
  return GMAIL.test(email.trim().toLowerCase());
}

/** Messages in the order of PASSWORD_RULES. */
const PASSWORD_MESSAGES = ["Use at least 8 characters", "Add a letter", "Add a number", "Add a special character"];

export function validateSelfRegistration(input: Partial<Record<SelfRegistrationField, unknown>>): SelfRegistrationCheck {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const name = str(input.name).trim().replace(/\s+/g, " ");
  const email = str(input.email).trim().toLowerCase();
  const password = str(input.password);
  const errors: SelfRegistrationCheck["errors"] = {};

  if (!name) errors.name = "Enter the factory's name";
  else if (name.length < FACTORY_NAME_MIN) errors.name = `Enter at least ${FACTORY_NAME_MIN} characters`;
  else if (name.length > FACTORY_NAME_MAX) errors.name = `At most ${FACTORY_NAME_MAX} characters`;

  if (!email) errors.email = "Enter your Gmail ID";
  else if (email.length > EMAIL_MAX || !GMAIL.test(email)) errors.email = "Use a Gmail address, ending in @gmail.com";

  if (!password) errors.password = "Choose a password";
  else if (password.length > MAX_PASSWORD_LENGTH) errors.password = `At most ${MAX_PASSWORD_LENGTH} characters`;
  else {
    const failed = PASSWORD_RULES.findIndex((r) => !r.ok(password));
    if (failed !== -1) errors.password = PASSWORD_MESSAGES[failed] ?? PASSWORD_RULES[failed].label;
  }

  return { ok: Object.keys(errors).length === 0, errors, value: { name, email, password } };
}
