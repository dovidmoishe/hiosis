import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { apiBase } from "./environment.mjs";
export function competitionGateway(
  domain:
    | "matches"
    | "teams"
    | "eligibility"
    | "competitions"
    | "operations"
    | "reviews"
    | "broadcast"
    | "results"
    | "notifications"
    | "lifecycle"
    | "records",
) {
  const reads = new Set(
    domain === "records"
      ? []
      : domain === "notifications"
        ? ["inbox"]
        : domain === "lifecycle"
          ? []
          : domain === "results"
            ? []
            : domain === "broadcast"
              ? []
              : domain === "reviews"
                ? []
                : domain === "operations"
                  ? ["mine"]
                  : domain === "competitions"
                    ? ["list", "workspace"]
                    : domain === "teams"
                      ? ["discover", "workspace"]
                      : ["policies", "qualifiers", "workspace"],
  );
  const writes = new Set(
    domain === "records"
      ? ["command"]
      : domain === "notifications"
        ? ["command"]
        : domain === "lifecycle"
          ? ["command", "policy"]
          : domain === "results"
            ? ["draft", "command"]
            : domain === "broadcast"
              ? ["begin", "credentials", "command", "playback"]
              : domain === "reviews"
                ? ["appeal", "claim", "rule", "draft", "discard", "apply"]
                : domain === "operations"
                  ? ["draft", "rebalance", "publish", "schedule", "command"]
                  : domain === "competitions"
                    ? ["save", "market-settings", "season", "transition", "apply", "admission", ...(process.env.LOCAL_TOURNAMENT_SETUP === "1" ? ["local-setup", "local-fixture"] : [])]
                    : domain === "teams"
                      ? ["create", "command", "staff-rosters", "substitute", "chat/history", "chat/unread", "chat/send", "chat/action"]
                      : [
                          "history",
                          "policies",
                          "preview",
                          "evaluate",
                          "checkpoint",
                          "cases",
                          "resolve",
                        ],
  );
  const uuid =
    "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
  const fail = (status: number, message: string) =>
    NextResponse.json(
      { error: { message } },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  return async function forward(
    request: NextRequest,
    context: { params: Promise<{ path: string[] }> },
  ) {
    const path = (await context.params).path.join("/");
    const write = request.method === "POST";
    const marketRead = new RegExp(`^${uuid}/market(?:/quote)?$`, "i").test(path);
    const publicRead = domain === "matches" ? !write && marketRead :
      (domain === "broadcast" && write && path === "playback") ||
      (!write &&
        domain === "lifecycle" &&
        new RegExp(`^history/${uuid}$`, "i").test(path)) ||
      (!write &&
        (domain === "broadcast"
          ? new RegExp(`^status/${uuid}$`, "i").test(path)
          : domain === "reviews"
            ? false
            : domain === "operations"
              ? new RegExp(`^public/${uuid}$`, "i").test(path)
              : domain === "competitions"
                ? path === "list" ||
                  new RegExp(`^public/${uuid}$`, "i").test(path)
                : domain === "teams"
                  ? path === "discover" ||
                    new RegExp(`^public/${uuid}$`, "i").test(path)
                  : ["policies", "qualifiers"].includes(path)));
    if (domain === "matches") {
      if (write ? !new RegExp(`^${uuid}/market/(?:transaction|claim|team-claim|position)$`, "i").test(path) : !marketRead) return fail(404,"Not found");
    } else if (
      write
        ? !writes.has(path)
        : !reads.has(path) &&
          !(
            (domain === "records" &&
              new RegExp(`^work/${uuid}$`, "i").test(path)) ||
            (domain === "lifecycle" &&
              new RegExp(`^(team|history)/${uuid}$`, "i").test(path)) ||
            (domain === "results" &&
              new RegExp(`^work/${uuid}$`, "i").test(path)) ||
            (domain === "broadcast" &&
              new RegExp(`^status/${uuid}$`, "i").test(path)) ||
            (domain === "reviews" &&
              new RegExp(`^(match|impact|work)/${uuid}$`, "i").test(path)) ||
            (domain === "operations" &&
              new RegExp(`^(public|draws|match)/${uuid}$`, "i").test(path)) ||
            (domain === "teams" &&
              new RegExp(`^(public|detail)/${uuid}$`, "i").test(path)) ||
            (domain === "competitions" &&
              new RegExp(`^(public|queue|mine|manage)/${uuid}$`, "i").test(
                path,
              ))
          )
    )
      return fail(404, "Not found");
    const keys = new Set<string>();
    for (const [key, value] of request.nextUrl.searchParams) {
      if (
        write ||
        keys.has(key) ||
        (domain === "matches" ? !path.endsWith("/quote") || !["side","direction","gross"].includes(key) || value.length>20 : !["offset", "gameId", "query"].includes(key)) ||
        (key === "offset" &&
          (!/^\d+$/.test(value) || Number(value) > 1000000)) ||
        (key === "gameId" && !new RegExp(`^${uuid}$`, "i").test(value)) ||
        (key === "query" && value.length > 80)
      )
        return fail(400, "Invalid query");
      keys.add(key);
    }
    const session = request.cookies.get("immortalz_session")?.value;
    if (!publicRead && !session) return fail(401, "Sign in to continue");
    let body: string | undefined;
    if (write) {
      const origin =
        process.env.WEB_ORIGIN ??
        (process.env.NODE_ENV === "production" ? null : request.nextUrl.origin);
      if (!origin) return fail(503, "Services are not configured");
      if (
        request.headers.get("origin") !== origin ||
        !request.headers.get("content-type")?.startsWith("application/json")
      )
        return fail(403, "Request rejected");
      const reader = request.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (reader)
        while (true) {
          const c = await reader.read();
          if (c.done) break;
          size += c.value.byteLength;
          if (size > 24000) {
            await reader.cancel();
            return fail(413, "Request is too large");
          }
          chunks.push(c.value);
        }
      body = Buffer.concat(chunks).toString("utf8");
    }
    try {
      const response = await fetch(
        `${apiBase(process.env)}/${domain}/${path}${request.nextUrl.search}`,
        {
          method: request.method,
          body,
          headers: {
            "Content-Type": "application/json",
            ...(!publicRead ? { Authorization: `Bearer ${session}` } : {}),
          },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(25000),
        },
      );
      return NextResponse.json(await response.json(), {
        status: response.status,
        headers: {
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      return fail(503, "Services are temporarily unavailable. Try again.");
    }
  };
}
