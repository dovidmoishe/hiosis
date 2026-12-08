import { publicId } from "@/lib/public-server";
import { AuthForm } from "@/components/auth-form";

const destinations = new Set([
  "/dashboard",
  "/teams",
  "/competitions",
  "/operations",
  "/games",
  "/organiser",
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
  const match =
    typeof next === "string" &&
    /^\/(teams|matches)\/([^/]+)(\/trade)?$/.exec(next);
  const destination =
    typeof next === "string" &&
    (destinations.has(next) ||
      (match &&
        publicId.test(match[2]) &&
        (match[1] === "matches" || !match[3])))
      ? next
      : "/dashboard";
  return <AuthForm destination={destination} />;
}
