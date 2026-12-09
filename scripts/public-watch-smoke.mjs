import { rehearseTicket } from "./fixture-ticket-rehearsal.mjs";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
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

const { Pool } = apiRequire("pg");
const { drizzle } = apiRequire("drizzle-orm/node-postgres");
const { migrate } = apiRequire("drizzle-orm/node-postgres/migrator");
const { eq } = apiRequire("drizzle-orm");
const schema = apiRequire(`${apiDir}dist/lib/db/schema.js`);
const address = new URL(process.env.DATABASE_URL ?? apiRequire("dotenv").parse(readFileSync(`${apiDir}.env`)).DATABASE_URL);
assert.notEqual(process.env.NODE_ENV, "production");
assert.ok(
  ["localhost", "127.0.0.1", "[::1]"].includes(address.hostname),
  "Only a local test database is permitted",
);
const databaseName = `hiosis_public_watch_${randomUUID().replaceAll("-", "")}`;
assert.match(databaseName, /^hiosis_public_watch_[a-f0-9]{32}$/);
const adminPool = new Pool({ connectionString: address.toString() });
address.pathname = `/${databaseName}`;
const pool = new Pool({ connectionString: address.toString(), max: 4 });
const db = drizzle(pool, { schema });
const origin = "http://localhost:4100";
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
async function freePort(port) {
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen({ host: "127.0.0.1", port, exclusive: true }, () =>
      probe.close(resolve),
    );
  });
}
try {
  await freePort(4100);
  await freePort(4101);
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
    PORT: "4101",
    LIVEKIT_URL: "ws://127.0.0.1:7889",
    LIVEKIT_API_KEY: "public-test-key",
    LIVEKIT_API_SECRET: "public-test-secret-000000000000000000000000",
    WEB_ORIGIN: origin,
    DATABASE_URL: address.toString(),
    STORAGE_DRIVER: "local",
    TURNKEY_ORGANIZATION_ID: "",
    TURNKEY_API_PUBLIC_KEY: "",
    TURNKEY_API_PRIVATE_KEY: "",
    MATCH_ROOM_KEY: "b".repeat(64),
  });
  await ready("http://127.0.0.1:4101/api/v1/health/ready");
  run(
    [
      webRequire.resolve("next/dist/bin/next"),
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      "4100",
    ],
    webDir,
    {
      NODE_ENV: "production",
      WEB_ORIGIN: origin,
      API_BASE_URL: "http://127.0.0.1:4101/api/v1",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  );
  await ready(`${origin}/competitions`);
  const chrome = process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "C:/Program Files/Google/Chrome/Application/chrome.exe";
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ??
      (existsSync(chrome) ? chrome : undefined),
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
  const captainPage = await captain.newPage();
  captainPage.on("pageerror", (e) => errors.push(e.message));
  async function post(c, path, data) {
    const r = await c.request.post(`${origin}/api/${path}`, {
      headers: { Origin: origin },
      data,
    });
    const body = await r.json();
    assert.equal(r.status(), 200, `${path}: ${JSON.stringify(body)}`);
    return body;
  }
  const event = await post(context, "competitions/save", {
    gameId: game.id,
    category: "community",
    name: "Browser championship",
    description: "Independent reviewed tournament",
    capacity: 2,
    registrationOpensAt: new Date(Date.now() - 60000).toISOString(),
    registrationClosesAt: new Date(Date.now() + 3600000).toISOString(),
    participantLockAt: new Date(Date.now() + 7200000).toISOString(),
    startsAt: new Date(Date.now() + 10800000).toISOString(),
    policyId: policy.id,
    format: "single_elimination",
    rosterMin: 1,
    rosterMax: 2,
    lineupSize: 1,
    rules: {},
    reason: "Configure the review consumer rehearsal",
  });
  await post(context, "competitions/transition", {
    id: event.id,
    version: 1,
    action: "publish",
    reason: "Publish moderated review rehearsal rules",
  });
  await post(context, "competitions/transition", {
    id: event.id,
    version: 2,
    action: "open",
    reason: "Open review rehearsal applications",
  });
  const team = await post(captain, "teams/create", {
    gameId: game.id,
    name: "Browser contenders",
  });
  const create = { json: () => Promise.resolve(team) };
  const opponent = await account("Opponent", false);
  await db
    .insert(schema.playerGameProfiles)
    .values({ userId: opponent.user.id, gameId: game.id });
  const second = await browser.newContext();
  await second.addCookies([
    {
      name: "immortalz_session",
      value: opponent.token,
      url: origin,
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
  const team2 = await post(second, "teams/create", {
    gameId: game.id,
    name: "Browser challengers",
  });
  for (const [c, teamId, userId] of [
    [captain, team.id, player.user.id],
    [second, team2.id, opponent.user.id],
  ]) {
    const a = await post(c, "competitions/apply", {
      id: event.id,
      teamId,
      rosterUserIds: [userId],
    });
    await post(context, "competitions/admission", {
      id: event.id,
      applicationId: a.id,
      action: "accept",
      reason: "Admit eligible teams for the review rehearsal",
    });
  }
  await post(context, "competitions/transition", {
    id: event.id,
    version: 3,
    action: "close",
    reason: "Close applications before draw publication",
  });
  await post(context, "competitions/transition", {
    id: event.id,
    version: 4,
    action: "lock",
    reason: "Lock accepted participants for review rehearsal",
  });
  const draw = await post(context, "operations/draft", {
    tournamentId: event.id,
    method: "random",
    order: [],
    revision: 0,
    reason: "Preview the stable review fixture match",
  });
  await post(context, "operations/publish", {
    tournamentId: event.id,
    drawId: draw.id,
    revision: draw.revision,
    reason: "Publish the stable review fixture match",
  });
  const [match] = await db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.tournamentId, event.id));
  // Initial accounts and the historical result/media states below are explicit
  // fixtures. Competition/admission/draw setup above uses real application APIs.
  await db.insert(schema.matchOperations).values({
    matchId: match.id,
    revision: 1,
    encryptedRoomDetails: "PRIVATE17-ROOM",
    privateInstructions: "PRIVATE17-STAFF",
    createdBy: staff.user.id,
    reason: "Historical private operation fixture",
  });
  const [rule] = await db
    .select()
    .from(schema.ruleVersions)
    .where(eq(schema.ruleVersions.tournamentId, event.id));
  await db
    .update(schema.ruleVersions)
    .set({
      changeReason: "PRIVATE17-RULE",
      rules: { ...rule.rules, adminNotes: "PRIVATE17-NOTES" },
    })
    .where(eq(schema.ruleVersions.id, rule.id));
  const [draftScore] = await db
    .insert(schema.resultRevisions)
    .values({
      matchId: match.id,
      tournamentId: event.id,
      ruleVersionId: rule.id,
      revision: 1,
      enteredBy: staff.user.id,
      observationBasis: "PRIVATE17-OBSERVATION",
      reason: "PRIVATE17-DRAFT",
    })
    .returning();
  const participants = await db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.matchId, match.id));
  await db.insert(schema.resultScores).values(
    participants.map((p, i) => ({
      resultRevisionId: draftScore.id,
      matchId: match.id,
      participantId: p.id,
      placement: i + 1,
      score: "999",
      points: "999",
      outcome: i ? "loss" : "win",
      metrics: { secret: "PRIVATE17-METRICS" },
    })),
  );
  const observer = await account("Historical verifier", true);
  // Three independently attributed tournament categories are published through APIs.
  const template = {
    gameId: game.id,
    description: "A public competitive event",
    capacity: 2,
    registrationOpensAt: new Date(Date.now() - 60000).toISOString(),
    registrationClosesAt: new Date(Date.now() + 3600000).toISOString(),
    participantLockAt: new Date(Date.now() + 7200000).toISOString(),
    startsAt: new Date(Date.now() + 10800000).toISOString(),
    policyId: policy.id,
    format: "single_elimination",
    rosterMin: 1,
    rosterMax: 2,
    lineupSize: 1,
    rules: {},
    reason: "Configure a public discovery event",
  };
  const season = await post(context, "competitions/season", {
    gameId: game.id,
    name: "Public season",
    startsAt: new Date(Date.now() + 60000).toISOString(),
    endsAt: new Date(Date.now() + 604800000).toISOString(),
    reason: "Prepare official public discovery context",
  });
  const official = await post(context, "competitions/save", {
    ...template,
    category: "official",
    seasonId: season.id,
    name: "Official Public Cup",
  });
  await post(context, "competitions/transition", {
    id: official.id,
    version: 1,
    action: "publish",
    reason: "Publish the official public event",
  });
  const [org] = await db
    .insert(schema.organisations)
    .values({
      name: "Public Game Studio",
      slug: `studio-${randomUUID()}`,
      ownerId: staff.user.id,
      approvedBy: staff.user.id,
      approvedAt: new Date(),
    })
    .returning();
  await db.insert(schema.organisationGames).values({
    organisationId: org.id,
    gameId: game.id,
    approvedBy: staff.user.id,
  });
  const publisher = await post(context, "competitions/save", {
    ...template,
    category: "publisher",
    organisationId: org.id,
    name: "Publisher Public Cup",
  });
  await post(context, "competitions/transition", {
    id: publisher.id,
    version: 1,
    action: "publish",
    reason: "Publish approved publisher public event",
  });
  const hidden = await post(context, "competitions/save", {
    ...template,
    category: "community",
    name: "PRIVATE17-UNPUBLISHED",
  });
  const anonymous = await browser.newContext({ timezoneId: "Africa/Lagos" });
  const audience = await anonymous.newPage();
  audience.on("pageerror", (e) => errors.push(e.message));
  await audience.goto(`${origin}/tournaments`);
  await audience
    .getByRole("heading", { name: "The tournament circuit", exact: true })
    .waitFor();
  assert.equal(
    await audience.getByText("PRIVATE17-UNPUBLISHED", { exact: true }).count(),
    0,
  );
  await audience.setViewportSize({width:390,height:844});
  assert.equal(await audience.getByLabel("Organiser category").isVisible(), false);
  await audience.getByRole("button",{name:"Filters",exact:true}).click();
  assert.equal(await audience.getByLabel("Organiser category").isVisible(), true);
  await audience.setViewportSize({width:1440,height:1000});
  await audience.goto(`${origin}/arena`);
  await audience
    .getByRole("heading", { name: "Browser championship", exact: true })
    .waitFor();
  assert.equal(
    await audience.getByText("No tournaments yet.", { exact: true }).count(),
    0,
  );
  await audience
    .getByRole("link", { name: "Find tournaments", exact: true })
    .click();
  await audience
    .getByLabel("Organiser category", { exact: true })
    .selectOption("official");
  await audience
    .getByRole("button", { name: "Find events", exact: true })
    .click();
  await audience
    .getByRole("heading", { name: "Official Public Cup", exact: true })
    .waitFor();
  assert.equal(
    await audience
      .getByRole("heading", { name: "Browser championship", exact: true })
      .count(),
    0,
  );
  await audience
    .getByLabel("Organiser category", { exact: true })
    .selectOption("publisher");
  await audience
    .getByRole("button", { name: "Find events", exact: true })
    .click();
  await audience.getByText("By Public Game Studio", { exact: true }).waitFor();
  await db
    .update(schema.organisations)
    .set({ suspendedAt: new Date() })
    .where(eq(schema.organisations.id, org.id));
  assert.equal(
    (
      await anonymous.request.get(
        `${origin}/api/public/tournaments/${publisher.id}`,
      )
    ).status(),
    404,
  );
  await db
    .update(schema.organisations)
    .set({ suspendedAt: null })
    .where(eq(schema.organisations.id, org.id));
  await audience.goto(`${origin}/tournaments`);
  await audience
    .getByLabel("Search", { exact: true })
    .fill("Browser championship");
  await audience
    .getByRole("button", { name: "Find events", exact: true })
    .click();
  await audience
    .getByRole("heading", { name: "Browser championship", exact: true })
    .waitFor();
  await audience
    .getByRole("link", { name: "View tournament", exact: true })
    .click();
  await audience
    .getByRole("heading", { name: "Match schedule", exact: true })
    .waitFor();
  await audience
    .getByRole("link", { name: "Match details", exact: true })
    .click();
  await audience
    .getByRole("heading", { level: 1, name: /Browser contenders/ })
    .waitFor();
  await audience.getByText("scheduled", { exact: true }).waitFor();
  await rehearseTicket(anonymous, audience.url(), [team.id,team2.id]);
  assert.ok(!(await audience.content()).includes("PRIVATE17"));
  assert.equal(
    await audience.getByRole("cell", { name: "999", exact: true }).count(),
    0,
  );
  await audience.evaluate(() => {
    window.__copied = "";
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (value) => {
        window.__copied = value;
      },
    });
  });
  const share = audience.getByRole("button", {
    name: "Share match",
    exact: true,
  });
  await share.focus();
  await audience.keyboard.press("Enter");
  await audience.getByText("Match link copied.", { exact: true }).waitFor();
  assert.equal(
    await audience.evaluate(() => window.__copied),
    `${origin}/matches/${match.id}`,
  );
  const staleCookie = await anonymous.request.get(
    `${origin}/api/public/matches/${match.id}`,
    {
      headers: {
        Cookie: "immortalz_session=invalid",
        Authorization: "Bearer forged",
      },
    },
  );
  assert.equal(staleCookie.status(), 200);
  assert.ok(!(await staleCookie.text()).includes("PRIVATE17"));
  assert.equal(
    (
      await anonymous.request.get(
        `${origin}/api/public/tournaments/${hidden.id}`,
      )
    ).status(),
    404,
  );
  assert.equal(
    (
      await anonymous.request.get(
        `${origin}/api/public/matches/${match.id}?private=true`,
      )
    ).status(),
    400,
  );
  await audience.goto(`${origin}/broadcast/watch/${match.id}`);
  await audience
    .getByRole("heading", { level: 1, name: /Browser contenders/ })
    .waitFor();
  assert.ok(!(await audience.content()).includes("PRIVATE17"));
  // Present provider states without claiming an actual WebRTC broadcast. No real
  // provider endpoint is used; tokens are genuine, room controls are not called.
  await db
    .update(schema.authSessions)
    .set({ staffVerifiedUntil: new Date(Date.now() + 300000) })
    .where(eq(schema.authSessions.id, staff.session.id));
  await db.insert(schema.matchStaff).values({
    matchId: match.id,
    userId: staff.user.id,
    capability: "broadcast",
    assignedBy: staff.user.id,
  });
  const [feed] = await db
    .insert(schema.streamSessions)
    .values({
      matchId: match.id,
      broadcasterId: staff.user.id,
      provider: "livekit",
      providerSessionId: `private-${randomUUID()}`,
      publishingSecretRef: "PRIVATE17-PUBLISH",
      state: "ready",
      lastHeartbeatAt: new Date(),
    })
    .returning();
  await db.insert(schema.auditEvents).values({
    actorId: staff.user.id,
    actorKind: "user",
    action: "broadcast.created",
    resourceType: "stream",
    resourceId: feed.id,
    requestId: randomUUID(),
    reason: "Explicit transport-state presentation fixture",
    after: { authSessionId: staff.session.id },
  });
  await audience
    .getByRole("heading", { name: "Getting ready.", exact: true })
    .waitFor();
  for (const [state, title] of [
    ["live", "Live now."],
    ["interrupted", "Broadcast interrupted."],
    ["ended", "Broadcast finished."],
  ]) {
    await db
      .update(schema.streamSessions)
      .set({
        state,
        startedAt: new Date(Date.now() - 1000),
        lastHeartbeatAt: new Date(),
        ...(state === "ended"
          ? {
              endedAt: new Date(),
              recordingRef: "PRIVATE17-RECORDING",
              recordingExpiresAt: new Date(Date.now() + 60000),
            }
          : {}),
      })
      .where(eq(schema.streamSessions.id, feed.id));
    await audience.getByRole("heading", { name: title, exact: true }).waitFor();
    if (state === "live") {
      assert.equal(
        await audience
          .getByRole("button", { name: "Watch live", exact: true })
          .isVisible(),
        true,
      );
      await audience.goto(`${origin}/tournaments?status=live`);
      await audience
        .getByRole("heading", { name: "Browser championship", exact: true })
        .waitFor();
      await audience
        .getByRole("link", { name: "View tournament", exact: true })
        .click();
      await audience
        .getByRole("link", { name: "Watch live", exact: true })
        .click();
      await audience.waitForURL(`${origin}/matches/${match.id}`);
      assert.equal(audience.url(), `${origin}/matches/${match.id}`);
    }
  }
  const [replacement] = await db
    .insert(schema.streamSessions)
    .values({
      matchId: match.id,
      broadcasterId: staff.user.id,
      provider: "livekit",
      providerSessionId: `replacement-${randomUUID()}`,
      state: "ready",
      lastHeartbeatAt: new Date(),
    })
    .returning();
  await db.insert(schema.auditEvents).values({
    actorId: staff.user.id,
    actorKind: "user",
    action: "broadcast.created",
    resourceType: "stream",
    resourceId: replacement.id,
    requestId: randomUUID(),
    reason: "Explicit replacement state fixture",
    after: { authSessionId: staff.session.id },
  });
  await audience
    .getByRole("heading", { name: "Getting ready.", exact: true })
    .waitFor();
  assert.equal(audience.url(), `${origin}/matches/${match.id}`);
  await db
    .update(schema.streamSessions)
    .set({
      state: "ended",
      startedAt: new Date(Date.now() - 1000),
      endedAt: new Date(),
    })
    .where(eq(schema.streamSessions.id, replacement.id));
  await db
    .update(schema.resultRevisions)
    .set({ state: "rejected" })
    .where(eq(schema.resultRevisions.id, draftScore.id));
  const [verified] = await db
    .insert(schema.resultRevisions)
    .values({
      matchId: match.id,
      tournamentId: event.id,
      ruleVersionId: rule.id,
      revision: 2,
      state: "verified",
      enteredBy: staff.user.id,
      verifiedBy: observer.user.id,
      verifiedAt: new Date(),
      observationBasis: "historical_staff_observation",
      reason: "Explicit P14 consumer fixture",
    })
    .returning();
  await db.insert(schema.resultScores).values(
    participants.map((p, i) => ({
      resultRevisionId: verified.id,
      matchId: match.id,
      participantId: p.id,
      placement: i + 1,
      score: i ? "1" : "3",
      points: i ? "0" : "10",
      outcome: i ? "loss" : "win",
      metrics: { secret: "PRIVATE17-VERIFIED-METRICS" },
    })),
  );
  await db.insert(schema.progressionEvents).values(
    participants.map((p, i) => ({
      sourceResultId: verified.id,
      tournamentId: event.id,
      entryId: p.entryId,
      state: i ? "eliminated" : "qualified",
      effectKey: `public-${randomUUID()}`,
      reason: "Historical verified progression fixture",
    })),
  );
  await db
    .update(schema.matches)
    .set({ state: "completed" })
    .where(eq(schema.matches.id, match.id));
  await audience.bringToFront();
  const breakdown = audience.locator("details").filter({ has: audience.locator("summary", { hasText: "Score breakdown" }) });
  await breakdown.locator("summary").click();
  await audience.getByText("Verified revision 2", { exact: true }).waitFor();
  await audience
    .getByRole("cell", { name: "qualified", exact: true })
    .waitFor();
  await audience.locator("summary").filter({ hasText: /^Match details$/ }).click();
  await audience
    .getByText("No replay retained for this match.", { exact: true })
    .waitFor();
  assert.ok(!(await audience.content()).includes("PRIVATE17"));
  assert.equal(
    await audience.getByRole("button", { name: /replay/i }).count(),
    0,
  );
  const [snapshot] = await db
    .insert(schema.standingSnapshots)
    .values({
      tournamentId: event.id,
      ruleVersionId: rule.id,
      revision: 1,
      final: true,
      createdBy: staff.user.id,
      publishedAt: new Date(),
    })
    .returning();
  await db.insert(schema.standingSources).values({
    snapshotId: snapshot.id,
    tournamentId: event.id,
    resultRevisionId: verified.id,
  });
  await db.insert(schema.standingRows).values(
    participants.map((p, i) => ({
      snapshotId: snapshot.id,
      tournamentId: event.id,
      entryId: p.entryId,
      position: i + 1,
      played: 1,
      wins: i ? 0 : 1,
      losses: i ? 1 : 0,
      points: i ? "0" : "10",
      progression: i ? "eliminated" : "qualified",
      tiebreakValues: { private: "PRIVATE17-TIEBREAK" },
    })),
  );
  await db
    .update(schema.tournaments)
    .set({ state: "completed" })
    .where(eq(schema.tournaments.id, event.id));
  await audience
    .getByRole("link", { name: "Tournament standings", exact: true })
    .click();
  await audience
    .getByRole("heading", { name: "Final standings", exact: true })
    .waitFor();
  assert.ok(!(await audience.content()).includes("PRIVATE17"));
  await db
    .update(schema.matches)
    .set({ state: "cancelled", cancellationReason: "PRIVATE17-CANCEL" })
    .where(eq(schema.matches.id, match.id));
  await audience.goto(`${origin}/matches/${match.id}`);
  await audience
    .getByRole("heading", { name: "Broadcast cancelled.", exact: true })
    .waitFor();
  assert.equal(
    (
      await anonymous.request.get(`${origin}/api/public/matches/${match.id}`)
    ).status(),
    200,
  );
  const missingId = randomUUID();
  const missing = await audience.goto(`${origin}/matches/${missingId}`);
  assert.ok([200, 404].includes(missing.status()));
  await audience
    .getByRole("heading", { name: "Page not found.", exact: true })
    .waitFor();
  assert.equal(await audience.locator(".app-shell").count(), 1);
  assert.ok(
    (await audience
      .locator('meta[name="robots"][content*="noindex"]')
      .count()) > 0,
  );
  assert.equal(
    (
      await anonymous.request.get(`${origin}/api/public/matches/${missingId}`)
    ).status(),
    404,
  );
  await audience.goto(
    `${origin}/tournaments?query=NothingMatchesThisTournament`,
  );
  await audience
    .getByRole("heading", { name: "No tournaments found.", exact: true })
    .waitFor();
  await audience.goto(`${origin}/tournaments?status=invalid`);
  await audience
    .getByRole("heading", { name: "Check your filters.", exact: true })
    .waitFor();
  // Stress valid public labels and a middle page with both pagination controls.
  await db
    .update(schema.authSessions)
    .set({ staffVerifiedUntil: new Date(Date.now() + 300000) })
    .where(eq(schema.authSessions.id, staff.session.id));
  for (let n = 0; n < 25; n++) {
    const extra = await post(context, "competitions/save", {
      ...template,
      category: "community",
      name: `Layout17 Cup ${String(n + 1).padStart(2, "0")}`,
    });
    await post(context, "competitions/transition", {
      id: extra.id,
      version: 1,
      action: "publish",
      reason: "Publish pagination and layout rehearsal event",
    });
  }
  const [normalGame] = await db
    .select()
    .from(schema.games)
    .where(eq(schema.games.id, game.id));
  const normalTeams = await db
    .select()
    .from(schema.teams)
    .where(eq(schema.teams.gameId, game.id));
  await db
    .update(schema.games)
    .set({ name: "G".repeat(64) })
    .where(eq(schema.games.id, game.id));
  await db
    .update(schema.tournaments)
    .set({ name: "R".repeat(80) })
    .where(eq(schema.tournaments.id, event.id));
  for (let n = 0; n < normalTeams.length; n++)
    await db
      .update(schema.teams)
      .set({
        name: (n ? "C" : "B").repeat(32),
        normalisedName: (n ? "c" : "b").repeat(32),
      })
      .where(eq(schema.teams.id, normalTeams[n].id));
  async function loaded(route) {
    await audience.goto(`${origin}${route}`);
    if (route.startsWith("/matches/"))
      await audience
        .locator(".watch-scoreboard h1")
        .waitFor();
    else if (route.startsWith(`/tournaments/${event.id}`)) {
      await audience.getByRole("navigation", { name: "Tournament sections" })
        .getByRole("link", { name: "Event info" }).click();
      await audience.getByRole("heading", { name: "The rulebook", exact: true }).waitFor();
    }
    else
      await audience
        .getByRole("heading", { name: "The tournament circuit", exact: true })
        .waitFor();
    await audience.evaluate(() => document.fonts.ready);
  }
  for (const route of [
    "/tournaments?query=Layout17&offset=12",
    `/tournaments/${event.id}`,
    `/matches/${match.id}`,
  ]) {
    await loaded(route);
    if (route.includes("offset=12")) {
      assert.equal(
        await audience
          .getByRole("link", { name: "Previous events", exact: true })
          .count(),
        1,
      );
      assert.equal(
        await audience
          .getByRole("link", { name: "More events", exact: true })
          .count(),
        1,
      );
    }
    for (const width of [320, 390, 768, 1440]) {
      await audience.setViewportSize({ width, height: 1000 });
      assert.ok(
        await audience.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `Loaded long-label layout overflow: ${route} at ${width}`,
      );
    }
  }
  await db
    .update(schema.games)
    .set({ name: normalGame.name })
    .where(eq(schema.games.id, game.id));
  await db
    .update(schema.tournaments)
    .set({ name: "Browser championship" })
    .where(eq(schema.tournaments.id, event.id));
  for (const normal of normalTeams)
    await db
      .update(schema.teams)
      .set({ name: normal.name, normalisedName: normal.normalisedName })
      .where(eq(schema.teams.id, normal.id));
  await mkdir(`${root}.local/public-captures`, { recursive: true });
  for (const route of [
    "/tournaments",
    `/tournaments/${event.id}`,
    `/matches/${match.id}`,
  ]) {
    await loaded(route);
    for (const width of [320, 390, 768, 1440]) {
      await audience.setViewportSize({ width, height: 1000 });
      assert.ok(
        await audience.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `${route} overflow at ${width}`,
      );
    }
    await audience.screenshot({
      path: `${root}.local/public-captures/${route === "/tournaments" ? "discovery" : route.startsWith("/matches") ? "match" : "event"}-desktop.png`,
      fullPage: true,
    });
    await audience.setViewportSize({ width: 390, height: 1000 });
    await audience.screenshot({
      path: `${root}.local/public-captures/${route === "/tournaments" ? "discovery" : route.startsWith("/matches") ? "match" : "event"}-mobile.png`,
      fullPage: true,
    });
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS: anonymous discovery/search/category filters, tournament/schedule/team links, canonical and retained watch URLs, keyboard sharing, verified result/progression/finals fixtures, provider-state presentation, cancellation/404/empty states, privacy, forged-cookie isolation and 320/390/768/1440px layouts. No live transport or P14 producer acceptance claimed.",
  );
} catch (error) {
  console.error(logs.join("").slice(-4000));
  if (browser)
    for (const c of browser.contexts())
      for (const p of c.pages())
        console.error(
          "TEST PAGE:",
          p.url(),
          (
            await p
              .locator("body")
              .innerText()
              .catch(() => "Unavailable")
          ).slice(-10000),
        );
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
