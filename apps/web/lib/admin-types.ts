export type StaffAccess = { user: { displayName: string }; capabilities: string[]; verified: boolean; verifiedUntil: string | null; sessionExpiresAt: string | null };
export type StaffGrant = { id: string; userId: string; displayName: string; capability: string; platformScope: boolean; teamId: string | null; tournamentId: string | null; organisationId: string | null; createdAt: string };
export type StaffActivity = { actorName?: string | null; reason?: string | null; id: string; action: string; resourceType: string; resourceId: string; createdAt: string };
export type AdminOverview = { counts: { teams: number; tournaments: number; matches: number; organisations: number }; generatedAt: string };
export type AdminPage<T> = { items: T[]; limit: number; offset: number };
