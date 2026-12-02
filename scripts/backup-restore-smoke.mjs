import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import {
  randomUUID,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { strict as assert } from "node:assert";
const root = fileURLToPath(new URL("../", import.meta.url));
const apiRequire = createRequire(
  new URL("../apps/api/package.json", import.meta.url),
);
apiRequire("dotenv").config({ path: join(root, "apps/api/.env"), quiet: true });
const { Pool } = apiRequire("pg");
const { drizzle } = apiRequire("drizzle-orm/node-postgres");
const { migrate } = apiRequire("drizzle-orm/node-postgres/migrator");
const address = new URL(
  process.env.BACKUP_TEST_DATABASE_URL ?? process.env.DATABASE_URL,
);
assert.notEqual(process.env.NODE_ENV, "production");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(address.hostname));
const suffix = randomUUID().replaceAll("-", ""),
  source = `hiosis_backup_${suffix}`,
  target = `hiosis_restore_${suffix}`;
assert.match(source, /^hiosis_backup_[a-f0-9]{32}$/);
assert.match(target, /^hiosis_restore_[a-f0-9]{32}$/);
const embedded = createRequire(import.meta.resolve("embedded-postgres"));
const platform = process.platform === "win32" ? "windows" : process.platform;
const binaries = await import(
  pathToFileURL(
    embedded.resolve(`@embedded-postgres/${platform}-${process.arch}`),
  ).toString()
);
const exe = process.platform === "win32" ? ".exe" : "";
const bundledDump = join(dirname(binaries.postgres), `pg_dump${exe}`),
  bundledRestore = join(dirname(binaries.postgres), `pg_restore${exe}`);
const dump =
  process.env.PG_DUMP_PATH ??
  (existsSync(bundledDump) ? bundledDump : "pg_dump");
const restore =
  process.env.PG_RESTORE_PATH ??
  (existsSync(bundledRestore) ? bundledRestore : "pg_restore");

const control = new Pool({ connectionString: address.toString(), max: 1 });
const connection = (name) => {
  const u = new URL(address);
  u.pathname = `/${name}`;
  return new Pool({ connectionString: u.toString(), max: 1 });
};
const a = connection(source),
  b = connection(target);
let createdSource = false,
  createdTarget = false;
const dir = join(root, ".local/backups");
await mkdir(dir, { recursive: true });
const plain = join(dir, `${source}.dump`),
  encrypted = plain + ".enc",
  decoded = plain + ".restore";
function tool(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: {
        ...process.env,
        PGPASSWORD: decodeURIComponent(address.password),
        PGSSLMODE: "disable",
      },
      windowsHide: true,
      stdio: "ignore",
    });
    child.once("error", () =>
      reject(new Error("Backup utility could not start")),
    );
    child.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`Backup utility failed (${code})`)),
    );
  });
}
const base = [
  "--host",
  address.hostname,
  "--port",
  address.port || "5432",
  "--username",
  decodeURIComponent(address.username),
  "--no-password",
];
try {
  await control.query(`create database "${source}"`);
  createdSource = true;
  await migrate(drizzle(a), {
    migrationsFolder: join(root, "apps/api/dist/lib/db/migrations"),
  });
  const user = randomUUID(),
    audit = randomUUID(),
    dedupe = `backup:${suffix}`;
  await a.query("begin");
  await a.query(
    "insert into users(id,display_name,email,email_verified_at) values($1,'Restore rehearsal','restore@example.test',now())",
    [user],
  );
  await a.query(
    "insert into audit_events(id,actor_id,actor_kind,action,resource_type,resource_id,request_id,reason) values($1,$2,'user','backup.rehearsal','user',$2,$3,'Preserve the original audit identity through restore')",
    [audit, user, suffix],
  );
  await a.query(
    "insert into notifications(user_id,type,payload,dedupe_key,essential) values($1,'backup.rehearsal','{}',$2,true)",
    [user, dedupe],
  );
  await a.query(
    "insert into background_jobs(type,dedupe_key,payload) values('system.noop',$1,'{}')",
    [dedupe],
  );
  await a.query("commit");
  await tool(dump, [
    ...base,
    "--format=custom",
    "--no-owner",
    "--no-acl",
    "--file",
    plain,
    source,
  ]);
  const bytes = await readFile(plain),
    key = randomBytes(32),
    iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]),
    tag = cipher.getAuthTag();
  await writeFile(
    encrypted,
    Buffer.concat([Buffer.from("HIOSIS01"), iv, tag, ciphertext]),
    { mode: 0o600, flag: "wx" },
  );
  await unlink(plain);
  const archived = await readFile(encrypted);
  function decrypt(data) {
    assert.equal(data.subarray(0, 8).toString(), "HIOSIS01");
    const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(8, 20));
    decipher.setAuthTag(data.subarray(20, 36));
    return Buffer.concat([
      decipher.update(data.subarray(36)),
      decipher.final(),
    ]);
  }
  const tampered = Buffer.from(archived);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => decrypt(tampered));
  await writeFile(decoded, decrypt(archived), { mode: 0o600, flag: "wx" });
  await control.query(`create database "${target}"`);
  createdTarget = true;
  await tool(restore, [
    ...base,
    "--no-owner",
    "--no-acl",
    "--exit-on-error",
    "--dbname",
    target,
    decoded,
  ]);
  assert.equal(
    (await b.query("select display_name from users where id=$1", [user]))
      .rows[0].display_name,
    "Restore rehearsal",
  );
  assert.equal(
    (await b.query("select id from audit_events where id=$1", [audit])).rows[0]
      .id,
    audit,
  );
  await b.query(
    "insert into notifications(user_id,type,payload,dedupe_key,essential) values($1,'backup.rehearsal','{}',$2,true) on conflict do nothing",
    [user, dedupe],
  );
  assert.equal(
    (
      await b.query(
        "select count(*)::int as n from notifications where user_id=$1 and dedupe_key=$2",
        [user, dedupe],
      )
    ).rows[0].n,
    1,
  );
  assert.equal(
    (
      await b.query("select state from background_jobs where dedupe_key=$1", [
        dedupe,
      ])
    ).rows[0].state,
    "pending",
  );
  const count =
    "select count(*)::int as n from pg_constraint where connamespace='public'::regnamespace";
  assert.equal(
    (await a.query(count)).rows[0].n,
    (await b.query(count)).rows[0].n,
  );
  console.log(
    "PASS: actual PostgreSQL dump, authenticated encryption/tamper rejection and fresh-database restore preserve migrations, stable identities, audit, constraints, notification deduplication and pending jobs. Fixture-only backup key stays in memory; production backup storage, key management, schedule and recovery targets remain operator acceptance.",
  );
} finally {
  await a.end();
  await b.end();
  if (createdTarget) await control.query(`drop database "${target}"`);
  if (createdSource) await control.query(`drop database "${source}"`);
  await control.end();
  for (const path of [plain, decoded])
    try {
      await unlink(path);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
}
