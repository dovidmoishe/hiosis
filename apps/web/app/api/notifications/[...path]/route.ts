import { competitionGateway } from "@/lib/competition-gateway";
export const dynamic = "force-dynamic";
export const GET = competitionGateway("notifications");
export const POST = competitionGateway("notifications");
