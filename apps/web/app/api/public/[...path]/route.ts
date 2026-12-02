import { NextRequest, NextResponse } from "next/server";
import { apiBase } from "@/lib/environment.mjs";
export const dynamic = "force-dynamic";
const uuid =
  "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const path = (await params).path.join("/");
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  const fail = (status: number, message: string) =>
    NextResponse.json({ error: { message } }, { status, headers });
  if (
    path !== "tournaments" &&
    !new RegExp(`^(tournaments|matches|seasons)/${uuid}$`, "i").test(path)
  )
    return fail(404, "Not found");
  const seen = new Set<string>();
  for (const [key, value] of request.nextUrl.searchParams) {
    if (
      path !== "tournaments" ||
      seen.has(key) ||
      !["query", "gameId", "category", "status", "offset"].includes(key) ||
      (key === "query" && value.length > 80) ||
      (key === "gameId" && !new RegExp(`^${uuid}$`, "i").test(value)) ||
      (key === "category" &&
        !["official", "community", "publisher"].includes(value)) ||
      (key === "status" &&
        !["all", "live", "upcoming", "completed", "cancelled"].includes(
          value,
        )) ||
      (key === "offset" && (!/^\d+$/.test(value) || Number(value) > 1000000))
    )
      return fail(400, "Invalid filters");
    seen.add(key);
  }
  try {
    const response = await fetch(
      `${apiBase(process.env)}/public/${path}${request.nextUrl.search}`,
      {
        headers: { Accept: "application/json" },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      },
    );
    return NextResponse.json(await response.json(), {
      status: response.status,
      headers,
    });
  } catch {
    return fail(503, "Public competition data is temporarily unavailable.");
  }
}
