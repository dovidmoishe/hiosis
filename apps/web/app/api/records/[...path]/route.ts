import { competitionGateway } from "@/lib/competition-gateway";
export const dynamic = "force-dynamic";
export const GET = competitionGateway("records");
export const POST = competitionGateway("records");
