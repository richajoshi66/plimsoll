"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { apiUrl, COOKIE } from "../../lib/api.ts";

export async function signIn(_previous: string | null, form: FormData): Promise<string | null> {
  const response = await fetch(apiUrl("/v1/session"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
    cache: "no-store",
  });
  if (response.status === 401 || response.status === 400) {
    return "That email address and password do not match an account.";
  }
  if (response.status === 429) {
    return "There were too many attempts for this address. Wait a minute, then try again.";
  }
  const token = response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0] ?? "")
    .find((pair) => pair.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!response.ok || !token) return "Signing in does not work at the moment. Try again shortly.";
  // The API's own attributes: scripts cannot read it, and other sites cannot send it.
  (await cookies()).set(COOKIE, token, {
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "lax",
  });
  redirect("/");
}

export async function signOut(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) {
    // The session must end on the server too, not only in this browser.
    const response = await fetch(apiUrl("/v1/session"), {
      method: "DELETE",
      headers: { cookie: `${COOKIE}=${token}` },
    });
    if (!response.ok && response.status !== 401) throw new Error("signing out failed");
  }
  jar.set(COOKIE, "", { path: "/", secure: true, httpOnly: true, sameSite: "lax", maxAge: 0 });
  redirect("/sign-in");
}
