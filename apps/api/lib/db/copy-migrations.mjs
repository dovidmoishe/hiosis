import { cpSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Nest's source tree remains src/; package the adjacent library's SQL separately.
const source = fileURLToPath(new URL('./migrations/', import.meta.url));
const destination = fileURLToPath(
  new URL('../../dist/lib/db/migrations/', import.meta.url),
);
mkdirSync(dirname(destination), { recursive: true });
cpSync(source, destination, { recursive: true });
