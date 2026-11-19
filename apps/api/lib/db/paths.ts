import { join } from 'node:path';

// Resolve beside this module for both source scripts and compiled deployments.
export const migrationsFolder = join(__dirname, 'migrations');
