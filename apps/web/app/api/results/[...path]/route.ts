import { competitionGateway } from "@/lib/competition-gateway";
export const dynamic = "force-dynamic";
export const GET = competitionGateway("results");
export const POST = competitionGateway("results");
