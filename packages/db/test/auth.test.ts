import { describe, expect, it } from "vitest";

import {
  createUser,
  hashPassword,
  readSession,
  signIn,
  signOut,
  verifyPassword,
} from "../src/index.ts";
import { newTenant, pools } from "./support/db.ts";

const { app, owner } = pools();
const PASSWORD = "correct horse battery";
let people = 0;
async function newUser(): Promise<{ email: string; id: string; tenantId: string }> {
  const { tenant: tenantId } = await newTenant(owner);
  people += 1;
  const email = `person-${people}@example.invalid`;
  const id = await createUser(owner, { email, password: PASSWORD, tenantId, role: "analyst" });
  return { email, id, tenantId };
}

describe("passwords", () => {
  it("are salted, verified, and refused when the scheme is unknown", async () => {
    const [a, b] = await Promise.all([hashPassword("x"), hashPassword("x")]);
    expect(a).not.toBe(b);
    expect(await verifyPassword("x", a)).toBe(true);
    expect(await verifyPassword("y", a)).toBe(false);
    await expect(verifyPassword("x", "plain$x")).rejects.toThrow("unknown password scheme");
  });
});

describe("sessions", () => {
  it("open with the right password, in any letter case of the address, and close", async () => {
    const { email, id, tenantId } = await newUser();
    const token = await signIn(app, email.toUpperCase(), PASSWORD);
    expect(await readSession(app, token!)).toEqual({
      userId: id,
      email,
      tenantId,
      role: "analyst",
    });
    await signOut(app, token!);
    expect(await readSession(app, token!)).toBeNull();
  });

  it("do not open for a wrong password, an unknown address or a user without a tenant", async () => {
    const { email, id } = await newUser();
    expect(await signIn(app, email, "wrong")).toBeNull();
    expect(await signIn(app, "nobody@example.invalid", PASSWORD)).toBeNull();
    await owner.query("DELETE FROM memberships WHERE user_id = $1", [id]);
    expect(await signIn(app, email, PASSWORD)).toBeNull();
  });

  it("end when they expire or the membership is removed, and follow a changed role", async () => {
    const { email, id } = await newUser();
    const token = (await signIn(app, email, PASSWORD))!;
    await owner.query("UPDATE memberships SET role = 'auditor' WHERE user_id = $1", [id]);
    expect((await readSession(app, token))?.role).toBe("auditor");
    await owner.query("UPDATE sessions SET expires_at = now() WHERE user_id = $1", [id]);
    expect(await readSession(app, token)).toBeNull();
    const again = (await signIn(app, email, PASSWORD))!;
    await owner.query("DELETE FROM memberships WHERE user_id = $1", [id]);
    expect(await readSession(app, again)).toBeNull();
  });

  it.each(["users", "memberships", "sessions"])(
    "the application cannot read or change the %s table",
    async (table) => {
      for (const sql of [`SELECT * FROM ${table}`, `DELETE FROM ${table}`]) {
        await expect(app.query(sql)).rejects.toThrow("permission denied");
      }
    },
  );
});
