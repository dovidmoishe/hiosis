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
  const response = await fetch(`/api/catalogue/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  const data = await response.json();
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
  return data as T;
}
export const message = (error: unknown) =>
  error instanceof Error ? error.message : "Connection interrupted. Try again.";
export const formatName = (name: string) =>
  name === "single_elimination" ? "Single elimination" : "Placement heats";
