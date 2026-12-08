"use client";
export type Title = {
  id: string;
  name: string;
  slug: string;
  version: number;
  description: string;
  state: string;
  rosterMin: number;
  rosterMax: number;
  lineupSize: number;
  requiredActiveMembers: number;
  substitutes: number;
  formats: string[];
  activeTeamCapacity: number | null;
  inactiveDays?: number;
  warningDays?: number;
  inviteHours?: number;
  transferHours?: number;
};
export class CatalogueError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function catalogueRequest<T>(
  path: string,
  body?: unknown,
): Promise<T> {
  const { response, data } = await fetchJson<T>(`/api/catalogue/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 401)
    window.dispatchEvent(new Event("hiosis:session-expired"));
  if (!response.ok)
    throw new CatalogueError(
      response.status === 401
        ? "Sign in to continue."
        : typeof data.error?.message === "string"
          ? data.error.message
          : "Check the fields and try again.",
      response.status,
    );
  return data;
}
export const interrupted = "Connection interrupted. Try again.";
const dropped = (error: unknown) =>
  error instanceof TypeError ||
  error instanceof SyntaxError ||
  (error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError"));
export async function fetchJson<T>(url: string, init: RequestInit) {
  try {
    const response = await fetch(url, init);
    return {
      response,
      data: (await response.json()) as T & { error?: { message?: unknown } },
    };
  } catch (error) {
    throw dropped(error) ? new Error(interrupted) : error;
  }
}
export const message = (error: unknown) =>
  error instanceof Error && !dropped(error) ? error.message : interrupted;
export const formatName = (name: string) =>
  name === "single_elimination" ? "Single elimination" : "Placement heats";
