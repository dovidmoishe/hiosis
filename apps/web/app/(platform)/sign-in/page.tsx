import { publicId } from "@/lib/public-server";
import { AuthForm } from "@/components/auth-form";

const destinations = new Set([
  "/teams",
  "/readiness",
  "/results",
  "/reviews",
  "/records",
  "/broadcast",
  "/notifications",
  "/organiser/profiles",
  "/organiser/eligibility",
]);

export default async function SignIn({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  const destination =
    typeof next === "string" && (destinations.has(next) || (next.startsWith("/teams/") && publicId.test(next.slice(7)))) ? next : "/dashboard";
  return <AuthForm destination={destination} />;
}
