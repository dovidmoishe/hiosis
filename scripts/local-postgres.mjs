import EmbeddedPostgres from 'embedded-postgres';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = resolve(root, '.local/postgres');
const port = Number(process.env.LOCAL_POSTGRES_PORT ?? 55432);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('LOCAL_POSTGRES_PORT must be an integer from 1024 to 65535');
await mkdir(directory, {recursive:true});
const server = new EmbeddedPostgres({
  databaseDir: directory, port, user: 'immortalz', password: 'immortalz_local',
  persistent: true, createPostgresUser: false, authMethod: 'scram-sha-256',
  initdbFlags: ['--encoding=UTF8','--locale=C'], postgresFlags:['-h','127.0.0.1'],
  onLog: message => { if(process.env.PG_DEBUG) console.log(String(message).replaceAll('immortalz_local','[redacted]')); },
  onError: message => { if(process.env.PG_DEBUG) console.error(String(message).replaceAll('immortalz_local','[redacted]')); },
});
let stopping = false;
let started=false;
async function stop() { if(stopping || !started) return; stopping=true; await server.stop(); }
try {
  if(!existsSync(join(directory,'PG_VERSION'))) await server.initialise();
  await server.start();
  started=true;
  const client=server.getPgClient();await client.connect();
  const result=await client.query("select 1 from pg_database where datname='immortalz'");
  if(!result.rows.length) await client.query('create database immortalz');
  await client.end();
  console.log(`Local PostgreSQL ready on 127.0.0.1:${port}; database immortalz (development credentials in .env.example). Ctrl+C stops it.`);
  await new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);});
} finally { await stop(); }
