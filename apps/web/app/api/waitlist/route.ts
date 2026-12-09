import { NextRequest, NextResponse } from "next/server";
import { apiBase } from "@/lib/environment.mjs";

export const dynamic = "force-dynamic";

const headers = { "cache-control": "no-store" };
const fail = (message: string, status: number) =>
  NextResponse.json({ error: { message } }, { status, headers });

// Rate limits are per visitor; see the auth proxy for WEB_CLIENT_IP_HEADER.
function clientAddress(request: NextRequest): Record<string, string> {
  const header = process.env.WEB_CLIENT_IP_HEADER?.trim().toLowerCase();
  const value = header && request.headers.get(header)?.split(",").at(-1)?.trim();
  return value && /^[0-9a-f:.]{2,45}$/i.test(value) ? { "X-Forwarded-For": value } : {};
}

export async function POST(request: NextRequest) {
  const expectedOrigin =
    process.env.WEB_ORIGIN ??
    (process.env.NODE_ENV === "production"
      ? null
      : `${request.nextUrl.protocol}//${request.headers.get("host")}`);
  if (!expectedOrigin) return fail("The waitlist is not configured", 503);
  if (
    request.headers.get("origin") !== expectedOrigin ||
    !request.headers.get("content-type")?.startsWith("application/json")
  )
    return fail("Request rejected", 403);
  const body = await request.text();
  if (body.length > 2_000) return fail("Request is too large", 413);
  try {
    const response = await fetch(`${apiBase(process.env)}/public/waitlist`, {
      method: "POST",
      headers: { "content-type": "application/json", ...clientAddress(request) },
      body,
      cache: "no-store",
    });
    if (response.ok) return NextResponse.json({ status: "joined" }, { status: 202, headers });
    if (response.status === 429) return fail("Too many tries. Give it a few minutes.", 429);
    if (response.status === 400) return fail("That email doesn't look right.", 400);
    return fail("Something went wrong. Try again.", 502);
  } catch {
    return fail("The waitlist is unreachable right now. Try again shortly.", 503);
  }
}
