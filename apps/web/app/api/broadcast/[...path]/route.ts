import { competitionGateway } from '@/lib/competition-gateway';
export const dynamic = 'force-dynamic';
export const GET = competitionGateway('broadcast');
export const POST = competitionGateway('broadcast');
