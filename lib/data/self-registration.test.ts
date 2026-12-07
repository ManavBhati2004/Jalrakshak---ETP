import { describe, it, expect } from "vitest";
import { isGmailAddress, validateSelfRegistration } from "@/lib/data/self-registration";

describe("a factory registering itself", () => {
  const ok = { name: "  Shree   Ganesh Textiles  ", email: "  Shree.Textiles@Gmail.com ", password: "Sample#Pass1" };

  it("needs only a name, a Gmail ID and a password; stores the name tidied and the email in lower case", () => {
    expect(validateSelfRegistration(ok)).toEqual({
      ok: true,
      errors: {},
      value: { name: "Shree Ganesh Textiles", email: "shree.textiles@gmail.com", password: "Sample#Pass1" },
    });
  });

  it("accepts Gmail addresses only", () => {
    for (const e of ["owner@yahoo.com", "owner@gmail.co", "owner@googlemail.com", "gmail.com", "@gmail.com", "a b@gmail.com", "owner@gmail.com.example.in", ".owner@gmail.com"]) {
      expect([e, validateSelfRegistration({ ...ok, email: e }).errors.email]).toEqual([e, "Use a Gmail address, ending in @gmail.com"]);
    }
    expect(isGmailAddress("first.last+etp@gmail.com")).toBe(true);
    expect(isGmailAddress(" Owner@GMAIL.com ")).toBe(true);
    expect(validateSelfRegistration({ ...ok, email: "" }).errors.email).toBe("Enter your Gmail ID");
  });

  it("applies the same password rules as every other login", () => {
    const pw = (p: string) => validateSelfRegistration({ ...ok, password: p }).errors.password;
    expect(pw("")).toBe("Choose a password");
    expect(pw("Ab#1")).toBe("Use at least 8 characters");
    expect(pw("12345678#")).toBe("Add a letter");
    expect(pw("Abcdefgh#")).toBe("Add a number");
    expect(pw("Abcdefgh1")).toBe("Add a special character");
    expect(pw("A1#" + "x".repeat(200))).toBe("At most 128 characters");
    expect(pw("Sample#Pass1")).toBeUndefined();
  });

  it("checks the factory name's length", () => {
    expect(validateSelfRegistration({ ...ok, name: " " }).errors.name).toBe("Enter the factory's name");
    expect(validateSelfRegistration({ ...ok, name: "A" }).errors.name).toBe("Enter at least 2 characters");
    expect(validateSelfRegistration({ ...ok, name: "A".repeat(201) }).errors.name).toBe("At most 200 characters");
  });

  it("treats anything that is not text as missing", () => {
    const c = validateSelfRegistration({ name: 5, email: null, password: ["Sample#Pass1"] });
    expect(c.ok).toBe(false);
    expect(Object.keys(c.errors).sort()).toEqual(["email", "name", "password"]);
  });
});
