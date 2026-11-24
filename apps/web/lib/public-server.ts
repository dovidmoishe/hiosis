import "server-only";
import { apiBase, apiPath } from "./environment.mjs";
export const publicId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function publicData<T>(
  path: string,
  params?: URLSearchParams,
): Promise<T | null> {
  const response = await fetch(
    `${apiBase(process.env)}/public${apiPath("/" + path)}${params?.size ? "?" + params.toString() : ""}`,
    {
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    },
  );
  if (response.status === 404) return null;
  if (!response.ok)
    throw new Error("Public competition data is temporarily unavailable.");
  return (await response.json()) as T;
}

export function publicCanonical(path: string) {
  try {
    if (!process.env.WEB_ORIGIN) return undefined;
    const url = new URL(process.env.WEB_ORIGIN);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    )
      return undefined;
    return new URL(path, url).toString();
  } catch {
    return undefined;
  }
}
