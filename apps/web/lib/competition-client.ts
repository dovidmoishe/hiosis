"use client";
import { fetchJson } from "./catalogue-client";
export { message } from "./catalogue-client";
export async function competitionRequest<T>(
  domain:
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
  path: string,
  body?: unknown,
): Promise<T> {
  const { response, data } = await fetchJson<T>(`/api/${domain}/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 401)
    window.dispatchEvent(new Event("hiosis:session-expired"));
  if (!response.ok)
    throw new Error(
      typeof data.error?.message === "string"
        ? data.error.message
        : "Check the fields and try again.",
    );
  return data;
}
export type Check = {
  key: string;
  label: string;
  met: boolean;
  current: string | number;
  target: string | number;
  source: string;
};
export type Readiness = {
  sessionExpiresAt?: string | null;
  allowed: boolean;
  evaluationId?: string | null;
  evaluation: {
    eligible: boolean;
    policyId: string;
    policyRevision: number;
    mode: string;
    checks: Check[];
    members: {
      userId: string;
      name: string;
      eligible: boolean;
      active: boolean;
      checks: Check[];
    }[];
    evaluatedAt: string;
  };
  holds: {
    id: string;
    reason: string;
    checkpoint?: string;
    tournamentName?: string;
  }[];
};
