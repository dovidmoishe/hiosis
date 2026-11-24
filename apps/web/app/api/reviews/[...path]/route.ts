import { competitionGateway } from '@/lib/competition-gateway';
export const dynamic = 'force-dynamic';
export const GET = competitionGateway('reviews');
export const POST = competitionGateway('reviews');
