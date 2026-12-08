import { SetMetadata } from '@nestjs/common';

export const PUBLIC_ROUTE = 'publicRoute';
// Public routes treat an invalid or expired bearer token as an anonymous visit.
export const Public = () => SetMetadata(PUBLIC_ROUTE, true);
