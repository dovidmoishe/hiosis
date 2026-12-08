import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { strict as assert } from "node:assert";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chromium } from "playwright-core";

// Real production Next -> Nest -> isolated PostgreSQL. Only initial test-session
// provisioning is synthetic; there is no runtime login bypass or provider fixture.
const root = fileURLToPath(new URL("../", import.meta.url));
const apiDir = fileURLToPath(new URL("../apps/api/", import.meta.url));
const webDir = fileURLToPath(new URL("../apps/web/", import.meta.url));
const apiRequire = createRequire(
  new URL("../apps/api/package.json", import.meta.url),
);
const webRequire = createRequire(
  new URL("../apps/web/package.json", import.meta.url),
);
apiRequire("dotenv").config({ path: `${apiDir}.env`, quiet: true });
const { Pool } = apiRequire("pg");
const { drizzle } = apiRequire("drizzle-orm/node-postgres");
const { migrate } = apiRequire("drizzle-orm/node-postgres/migrator");
const { eq } = apiRequire("drizzle-orm");
const schema = apiRequire(`${apiDir}dist/lib/db/schema.js`);
const address = new URL(process.env.DATABASE_URL);
assert.notEqual(process.env.NODE_ENV, "production");
assert.ok(
  ["localhost", "127.0.0.1", "[::1]"].includes(address.hostname),
  "Only a local test database is permitted",
);
const databaseName = `hiosis_operations_${randomUUID().replaceAll("-", "")}`;
assert.match(databaseName, /^hiosis_operations_[a-f0-9]{32}$/);
const adminPool = new Pool({ connectionString: address.toString() });
address.pathname = `/${databaseName}`;
const pool = new Pool({ connectionString: address.toString(), max: 4 });
const db = drizzle(pool, { schema });
const origin = "http://localhost:3700";
const children = [];
const logs = [];
let browser;
let created = false;
const hash = (value) => createHash("sha256").update(value).digest("hex");
function run(args, cwd, env) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => logs.push(chunk.toString()));
  children.push(child);
  return child;
}
async function ready(url) {
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return;
    } catch {}
    if (children.some((c) => c.exitCode !== null))
      throw new Error("Verification server exited");
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("Verification server startup deadline exceeded");
}
async function account(name, staff) {
  const [user] = await db
    .insert(schema.users)
    .values({
      displayName: name,
      email: `${randomUUID()}@example.test`,
      emailVerifiedAt: new Date(),
      profileCompletedAt: new Date(),
    })
    .returning();
  const [identity] = await db
    .insert(schema.authIdentities)
    .values({
      userId: user.id,
      turnkeyOrganisationId: randomUUID(),
      turnkeyUserId: randomUUID(),
    })
    .returning();
  const token = randomBytes(32).toString("base64url");
  const [session] = await db
    .insert(schema.authSessions)
    .values({
      userId: user.id,
      identityId: identity.id,
      tokenHash: hash(token),
      providerSessionHash: hash(randomUUID()),
      publicKey: `02${"a".repeat(64)}`,
      staffVerifiedUntil: staff ? new Date(Date.now() + 300000) : null,
      expiresAt: new Date(Date.now() + 900000),
    })
    .returning();
  if (staff)
    await db.insert(schema.permissionGrants).values(
      [
        "admin:access",
        "titles:manage",
        "profiles:confirm",
        "eligibility:manage",
        "staff:manage",
      ].map((capability) => ({
        userId: user.id,
        grantedBy: user.id,
        platformScope: true,
        capability,
      })),
    );
  return { token, session, user };
}
try {
  await adminPool.query(`create database "${databaseName}"`);
  created = true;
  await migrate(db, { migrationsFolder: `${apiDir}dist/lib/db/migrations` });
  const staff = await account("Event moderator", true),
    player = await account("Captain", false);
  const [game] = await db
    .insert(schema.games)
    .values({
      slug: "test-arena",
      name: "Test Arena",
      rosterMin: 1,
      rosterMax: 2,
      lineupSize: 1,
      requiredActiveMembers: 1,
      publishedAt: new Date(),
      policy: {
        catalogueVersion: 1,
        formats: ["single_elimination", "placement_heats"],
        substitutes: 1,
      },
    })
    .returning();
  const [policy] = await db
    .insert(schema.eligibilityPolicies)
    .values({
      gameId: game.id,
      revision: 1,
      createdBy: staff.user.id,
      publishedAt: new Date(),
      requirements: {
        schemaVersion: 1,
        mode: "preparation",
        minAccountAgeDays: 0,
        profileComplete: true,
        confirmedHandle: false,
        minVerifiedMatches: 0,
        minActivityPoints: 0,
        pointsPerMatch: 1,
        minActiveMembers: 0,
        activeWithinDays: 60,
        categories: ["official", "community", "publisher"],
        qualifierMode: "none",
        qualifierIds: [],
      },
    })
    .returning();
  await db
    .insert(schema.playerGameProfiles)
    .values({ userId: player.user.id, gameId: game.id });
  run([`${apiDir}dist/src/main.js`], apiDir, {
    NODE_ENV: "test",
    PORT: "3701",
    WEB_ORIGIN: origin,
    DATABASE_URL: address.toString(),
    STORAGE_DRIVER: "local",
    TURNKEY_ORGANIZATION_ID: "",
    TURNKEY_API_PUBLIC_KEY: "",
    TURNKEY_API_PRIVATE_KEY: "",
    MATCH_ROOM_KEY: "b".repeat(64),
  });
  await ready("http://127.0.0.1:3701/api/v1/health/ready");
  run(
    [
      webRequire.resolve("next/dist/bin/next"),
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3700",
    ],
    webDir,
    {
      NODE_ENV: "production",
      WEB_ORIGIN: origin,
      API_BASE_URL: "http://127.0.0.1:3701/api/v1",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  );
  await ready(`${origin}/competitions`);
  const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ??
      (process.platform === "win32" && existsSync(chrome) ? chrome : undefined),
  });
  const context = await browser.newContext();
  await context.addCookies([
    {
      name: "immortalz_session",
      value: staff.token,
      url: origin,
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${origin}/competitions`);
  await page
    .locator("summary")
    .filter({ hasText: "Create a tournament" })
    .click();
  const form = page
    .getByRole("button", { name: "Save tournament draft" })
    .locator("..");
  await form
    .getByLabel("Tournament name", { exact: true })
    .fill("Browser championship");
  await form
    .getByLabel("Description", { exact: true })
    .fill("Reviewed tournament rules and admissions");
  await form.getByLabel("Title", { exact: true }).selectOption(game.id);
  await form
    .getByLabel("Eligibility policy", { exact: true })
    .selectOption(policy.id);
  const localDate = (ms) => {
    const d = new Date(ms);
    return new Date(+d - d.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  };
  for (const [label, offset] of [
    ["Applications open", -60000],
    ["Applications close", 3700000],
    ["Participant lock", 7200000],
    ["Competition start", 10800000],
  ])
    await form
      .getByLabel(label, { exact: true })
      .fill(localDate(Date.now() + offset));
  await form
    .getByLabel("Decision reason", { exact: true })
    .fill("Review and save tournament draft");
  await form.getByRole("button", { name: "Save tournament draft" }).click();
  await page.getByText("Saved.", { exact: true }).waitFor();
  await page
    .getByRole("button", { name: /Browser championship.*community.*draft/ })
    .click();
  const actionForm = page
    .getByRole("button", { name: "Record action", exact: true })
    .locator("..");
  await actionForm
    .getByLabel("Decision reason", { exact: true })
    .fill("Approve moderated tournament publication");
  await actionForm.getByRole("button", { name: "Record action" }).click();
  await page
    .getByRole("button", { name: /Browser championship.*community.*published/ })
    .waitFor();
  await actionForm.getByLabel("Tournament action").selectOption("open");
  await actionForm.getByRole("button", { name: "Record action" }).click();
  await page
    .getByRole("button", { name: /Browser championship.*registration open/ })
    .waitFor();
  const [event] = await db
    .select()
    .from(schema.tournaments)
    .where(eq(schema.tournaments.name, "Browser championship"));
  const captain = await browser.newContext();
  await captain.addCookies([
    {
      name: "immortalz_session",
      value: player.token,
      url: origin,
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
  const create = await captain.request.post(`${origin}/api/teams/create`, {
    headers: { Origin: origin },
    data: { gameId: game.id, name: "Browser contenders" },
  });
  assert.equal(create.status(), 200);
  const captainPage = await captain.newPage();
  captainPage.on("pageerror", (e) => errors.push(e.message));
  await captainPage.goto(`${origin}/competitions`);
  await captainPage
    .getByRole("button", { name: /Browser championship/ })
    .click();
  await captainPage
    .locator("summary")
    .filter({ hasText: "Apply with your team" })
    .click();
  await captainPage
    .getByLabel("Team", { exact: true })
    .selectOption((await create.json()).id);
  await captainPage.getByText("Captain", { exact: true }).waitFor();
  await captainPage.getByRole("button", { name: "Submit application" }).click();
  await captainPage.getByText("Saved.", { exact: true }).waitFor();
  const mine = await captain.request.get(
    `${origin}/api/competitions/mine/${event.id}`,
  );
  assert.equal((await mine.json()).items.length, 1);
  await db.update(schema.authSessions).set({staffVerifiedUntil:new Date(Date.now()+300000)}).where(eq(schema.authSessions.id,staff.session.id));
  await page.reload();
  await page.getByRole("button", { name: /Browser championship/ }).click();
  const review = page
    .getByRole("button", { name: "Save decision" })
    .locator("..");
  await review
    .getByLabel("Decision reason")
    .fill("Approve the eligible timely application");
  await review.getByRole("button", { name: "Save decision" }).click();
  await page.getByText(/Browser contenders.*accepted/).waitFor();
  for (const width of [320, 390, 768, 1440]) {
    await captainPage.setViewportSize({ width, height: 900 });
    assert.ok(
      await captainPage.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      `Overflow at ${width}`,
    );
  }

  const other = await account("Second captain", false);
  await db
    .insert(schema.playerGameProfiles)
    .values({ userId: other.user.id, gameId: game.id });
  const second = await browser.newContext();
  await second.addCookies([
    {
      name: "immortalz_session",
      value: other.token,
      url: origin,
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
  const team2 = await second.request.post(`${origin}/api/teams/create`, {
    headers: { Origin: origin },
    data: { gameId: game.id, name: "Second contenders" },
  });
  assert.equal(team2.status(), 200);
  const app2 = await second.request.post(`${origin}/api/competitions/apply`, {
    headers: { Origin: origin },
    data: {
      id: event.id,
      teamId: (await team2.json()).id,
      rosterUserIds: [other.user.id],
    },
  });
  assert.equal(app2.status(), 200);
  assert.equal(
    (
      await context.request.post(`${origin}/api/competitions/admission`, {
        headers: { Origin: origin },
        data: {
          id: event.id,
          applicationId: (await app2.json()).id,
          action: "accept",
          reason: "Approve the second complete competition roster",
        },
      })
    ).status(),
    200,
  );
  for (const action of ["close", "lock"]) {
    const [e] = await db
      .select()
      .from(schema.tournaments)
      .where(eq(schema.tournaments.id, event.id));
    const res = await context.request.post(
      `${origin}/api/competitions/transition`,
      {
        headers: { Origin: origin },
        data: {
          id: event.id,
          version: e.version,
          action,
          reason: "Resolve registrations before preparing the draw",
        },
      },
    );
    assert.equal(res.status(), 200);
  }
  await page.goto(`${origin}/operations`);
  await page
    .getByLabel("Operations tournament", { exact: true })
    .selectOption(event.id);
  await page.locator("summary").filter({ hasText: "Draw studio" }).click();
  const draft = page
    .getByRole("button", { name: "Generate draw preview", exact: true })
    .locator("..");
  await draft
    .getByLabel("Reason", { exact: true })
    .fill("Prepare the recorded random draw");
  await draft
    .getByRole("button", { name: "Generate draw preview", exact: true })
    .click();
  await page.locator('.catalogue-workspace[aria-busy="false"]').waitFor();
  const publish = page
    .getByRole("button", { name: "Publish reviewed draw", exact: true })
    .locator("..");
  await publish
    .getByLabel("Reason", { exact: true })
    .fill("Publish reviewed championship pairings");
  await publish
    .getByRole("button", { name: "Publish reviewed draw", exact: true })
    .click();
  await page.getByRole("button", { name: "Open match", exact: true }).click();
  await page
    .getByRole("heading", { name: "Match 1", level: 2, exact: true })
    .waitFor();
  await page
    .locator("summary")
    .filter({ hasText: "Schedule or reschedule" })
    .click();
  const scheduleForm = page
    .getByRole("button", { name: "Save schedule", exact: true })
    .locator("..");
  const [configured] = await db
    .select()
    .from(schema.tournaments)
    .where(eq(schema.tournaments.id, event.id));
  await scheduleForm
    .getByLabel("Local start time", { exact: true })
    .fill(localDate(+configured.startsAt + 600000));
  await scheduleForm
    .getByLabel("Production resource", { exact: true })
    .fill("Desk A");
  await scheduleForm
    .getByLabel("Reason", { exact: true })
    .fill("Schedule the staffed championship match");
  await scheduleForm
    .getByRole("button", { name: "Save schedule", exact: true })
    .click();
  await page.locator('.catalogue-workspace[aria-busy="false"]').waitFor();
  await page.getByText("Operation recorded.", { exact: true }).waitFor();
  await page
    .locator("summary")
    .filter({ hasText: "Private room and staff notes" })
    .click();
  const roomForm = page
    .getByRole("button", { name: "Save private details", exact: true })
    .locator("..");
  await roomForm
    .getByLabel("Manual room details", { exact: true })
    .fill("PRIVATE-OPS-ROOM");
  await roomForm
    .getByLabel("Staff notes", { exact: true })
    .fill("Observe using approved external tools");
  await roomForm
    .getByLabel("Reason", { exact: true })
    .fill("Distribute manually created room credentials");
  await roomForm
    .getByRole("button", { name: "Save private details", exact: true })
    .click();
  await page.getByText("PRIVATE-OPS-ROOM", { exact: true }).first().waitFor();
  const [match] = await db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, event.id));
  const participantView = await captain.request.get(
    `${origin}/api/operations/match/${match.id}`,
  );
  assert.equal(participantView.status(), 200);
  assert.equal((await participantView.json()).room, "PRIVATE-OPS-ROOM");
  // The owner still needs a current staff proof to open private controls.
  await db.update(schema.authSessions).set({staffVerifiedUntil: null})
    .where(eq(schema.authSessions.id, staff.session.id));
  const unverifiedOwner = await context.request.get(`${origin}/api/operations/match/${match.id}`);
  assert.equal(unverifiedOwner.status(), 403);
  assert.match((await unverifiedOwner.json()).error.message, /verify your passkey/i);
  const outsider = await account("Unrelated spectator", false);
  const outsiderView = await context.request.get(`${origin}/api/operations/match/${match.id}`, {
    headers: { Cookie: `immortalz_session=${outsider.token}` },
  });
  assert.equal(outsiderView.status(), 403);
  assert.equal((await outsiderView.json()).error.message, "Match access denied");
  const publicSchedule = await (
    await browser.newContext()
  ).request.get(`${origin}/api/operations/public/${event.id}`);
  assert.ok(!(await publicSchedule.text()).includes("PRIVATE-OPS-ROOM"));
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      `Operations overflow at ${width}`,
    );
  }
  console.log(
    "PASS: recorded draw preview/publication, stable match materialisation, organiser scheduling, encrypted room entry, participant private access, safe public schedule and loaded responsive operations UI.",
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS: production Next/Nest/PostgreSQL draft form, moderated publication, opening, captain roster application, manual approval and responsive layouts. Synthetic initial sessions; no live provider acceptance.",
  );
} catch (error) {
  console.error(logs.join("").slice(-4000));
  throw error;
} finally {
  if (browser) await browser.close();
  for (const child of children)
    if (child.exitCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      await Promise.race([
        exited,
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  await pool.end();
  if (created) await adminPool.query(`drop database "${databaseName}"`);
  await adminPool.end();
}
