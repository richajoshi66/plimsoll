import type { NextRequest } from "next/server";

import { sendFile } from "../../../lib/api.ts";

/**
 * Passes the file on as it arrives, without keeping it. A server action would hold all of it in
 * memory first. Another site cannot call this: the session cookie is SameSite=Lax, and a request
 * with this content type needs a permission that is never given.
 */
export async function POST(request: NextRequest): Promise<Response> {
  if (request.headers.get("content-type") !== "text/csv" || !request.body) {
    return Response.json({ message: "Send the file as text/csv." }, { status: 415 });
  }
  const name = request.nextUrl.searchParams.get("file_name") ?? "";
  const sent = await sendFile(name, request.body);
  return sent.ok
    ? Response.json(sent.body, { status: 202 })
    : Response.json({ message: sent.message }, { status: 400 });
}
