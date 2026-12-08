import { AxeBuilder } from "@axe-core/playwright";
import { createServer } from "node:net";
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
const databaseName = `hiosis_mvp_${randomUUID().replaceAll("-", "")}`;
assert.match(databaseName, /^hiosis_mvp_[a-f0-9]{32}$/);
const adminPool = new Pool({ connectionString: address.toString() });
address.pathname = `/${databaseName}`;
const pool = new Pool({ connectionString: address.toString(), max: 4 });
const db = drizzle(pool, { schema });
const origin = "http://localhost:4200";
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
  await freePort(4200);
  await freePort(4201);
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
    PORT: "4201",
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
  await ready("http://127.0.0.1:4201/api/v1/health/ready");
  run(
    [
      webRequire.resolve("next/dist/bin/next"),
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      "4200",
    ],
    webDir,
    {
      NODE_ENV: "production",
      WEB_ORIGIN: origin,
      API_BASE_URL: "http://127.0.0.1:4201/api/v1",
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
  const season = await post(context, "competitions/season", {
    gameId: game.id,
    name: "Browser official season",
    startsAt: new Date(Date.now() + 60000).toISOString(),
    endsAt: new Date(Date.now() + 604800000).toISOString(),
    reason: "Create an official MVP season",
  });
  const event = await post(context, "competitions/save", {
    gameId: game.id,
    category: "official",
    seasonId: season.id,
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
  for (const [c, teamId, userId] of [[captain, team.id, player.user.id]]) {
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
  await page.goto(`${origin}/competitions`);
  await page.getByRole("button", { name: /^Browser championship/ }).click();
  await page.getByText("Authorise a late application", { exact: true }).click();
  await page
    .getByLabel("Find an active team", { exact: true })
    .fill("Browser challengers");
  await page.getByRole("button", { name: "Find team", exact: true }).click();
  await page
    .getByLabel("Late application team", { exact: true })
    .selectOption(team2.id);
  await page
    .getByRole("button", { name: "Record late application", exact: true })
    .waitFor();
  await page
    .getByLabel("Override reason", { exact: true })
    .fill(
      "Platform approves a measured late application before the participant lock",
    );
  await page
    .getByRole("button", { name: "Record late application", exact: true })
    .click();
  await page
    .getByText("Late application recorded for organiser review.", {
      exact: true,
    })
    .waitFor();
  const queueResponse = await context.request.get(
    `${origin}/api/competitions/queue/${event.id}`,
  );
  assert.equal(queueResponse.status(), 200);
  const queue = await queueResponse.json();
  const lateApplication = queue.items.find(
    (row) => row.application.teamId === team2.id,
  );
  assert.equal(lateApplication.application.state, "submitted");
  await post(context, "competitions/admission", {
    id: event.id,
    applicationId: lateApplication.application.id,
    action: "accept",
    reason: "Independently admit the reviewed eligible late application",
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

  const verifier = await account("Independent verifier", false);
  await db
    .update(schema.authSessions)
    .set({ staffVerifiedUntil: new Date(Date.now() + 300000) })
    .where(eq(schema.authSessions.id, verifier.session.id));
  // Assigned roles and trusted initial identity sessions are fixtures for the deferred Turnkey boundary.
  await db.insert(schema.matchStaff).values([
    {
      matchId: match.id,
      userId: staff.user.id,
      capability: "host",
      assignedBy: staff.user.id,
    },
    {
      matchId: match.id,
      userId: staff.user.id,
      capability: "audit",
      assignedBy: staff.user.id,
    },
    {
      matchId: match.id,
      userId: verifier.user.id,
      capability: "verify",
      assignedBy: staff.user.id,
    },
  ]);
  await db.insert(schema.permissionGrants).values({
    userId: verifier.user.id,
    tournamentId: event.id,
    capability: "achievements:issue",
    grantedBy: staff.user.id,
  });
  const verifyContext = await browser.newContext();
  await verifyContext.addCookies([
    {
      name: "immortalz_session",
      value: verifier.token,
      url: origin,
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
  const verifyPage = await verifyContext.newPage();
  verifyPage.on("pageerror", (e) => errors.push(e.message));
  const people = await db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.matchId, match.id));
  // Move the simulated application clock forward by changing only scheduled dates, never result data.
  await db
    .update(schema.tournaments)
    .set({
      registrationOpensAt: new Date(Date.now() - 14400000),
      registrationClosesAt: new Date(Date.now() - 10800000),
      participantLockAt: new Date(Date.now() - 7200000),
      startsAt: new Date(Date.now() - 3600000),
    })
    .where(eq(schema.tournaments.id, event.id));
  await post(context, "operations/schedule", {
    matchId: match.id,
    version: 1,
    startsAt: new Date(Date.now() - 600000).toISOString(),
    durationMinutes: 5,
    preparationMinutes: 0,
    resource: "MVP desk",
    reason: "Schedule the actual observed match",
  });
  let version = 2;
  for (const participant of people)
    await post(context, "operations/command", {
      matchId: match.id,
      version: version++,
      action: "attendance",
      participantId: participant.id,
      attendance: "present",
      reason: "Host confirms the participating team",
    });
  await post(context, "operations/command", {
    matchId: match.id,
    version: version++,
    action: "start",
    reason: "Begin observed match play",
  });
  await post(context, "operations/command", {
    matchId: match.id,
    version: version++,
    action: "end",
    reason: "Actual observed match has finished",
  });
  const anonymous = await browser.newContext();
  const audience = await anonymous.newPage();
  audience.on("pageerror", (e) => errors.push(e.message));
  async function selectMatch(p) {
    await p.goto(`${origin}/results`);
    await p.getByLabel("Tournament", { exact: true }).selectOption(event.id);
    await p.getByLabel("Match", { exact: true }).selectOption(match.id);
    await p
      .getByRole("heading", { name: `Match ${match.ordinal}`, exact: true })
      .waitFor();
  }
  await selectMatch(page);
  await page
    .getByLabel("Decision reason", { exact: true })
    .fill("Record the directly observed championship final");
  await page.getByLabel("Observed score", { exact: true }).nth(0).fill("3");
  await page.getByLabel("Observed score", { exact: true }).nth(1).fill("1");
  await page
    .getByLabel("Private observation", { exact: true })
    .fill(
      "Assigned staff observed every round of this match. Private audit details stay inside the desk.",
    );
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page
    .getByRole("heading", { name: "Revision 1 / draft", exact: true })
    .waitFor();
  await audience.goto(`${origin}/matches/${match.id}`);
  // The match page's level-one heading is its scoreboard.
  await audience.getByRole("heading", { level: 1 }).waitFor();
  assert.equal(
    await audience.getByText("Verified revision 1", { exact: true }).count(),
    0,
  );
  assert.ok(
    !(await audience.locator("body").innerText()).includes(
      "Private audit details",
    ),
  );
  await page
    .getByRole("button", { name: "Submit for verification", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Revision 1 / submitted", exact: true })
    .waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Verify result", exact: true })
      .count(),
    0,
  );
  await selectMatch(verifyPage);
  await verifyPage
    .getByLabel("Decision reason", { exact: true })
    .fill("Independent verifier confirms the full observed final");
  await verifyPage
    .getByRole("button", { name: "Verify result", exact: true })
    .click();
  await verifyPage
    .getByRole("heading", { name: "Revision 1 / verified", exact: true })
    .waitFor();
  assert.match(await verifyPage.getByLabel("Match", {exact: true}).locator("option:checked").innerText(), /completed/);
  await audience.goto(`${origin}/tournaments/${event.id}`);
  await audience
    .getByRole("heading", { name: "Final standings", exact: true })
    .waitFor();
  const publicFinal = await anonymous.request.get(
    `${origin}/api/public/tournaments/${event.id}`,
  );
  assert.equal(publicFinal.status(), 200);
  const final = await publicFinal.json();
  assert.equal(final.standings.final, true);
  assert.equal(final.standings.rows.length, 2);
  const championId = final.standings.rows[0].teamId;
  await audience
    .getByRole("link", { name: "Official season table", exact: true })
    .click();
  await audience
    .getByRole("heading", { name: "Browser official season", exact: true })
    .waitFor();
  await audience
    .getByText("Final standings / revision 1", { exact: true })
    .waitFor();

  await page.goto(`${origin}/records`);
  await page.getByLabel("Tournament", { exact: true }).selectOption(event.id);
  await page
    .getByRole("heading", { name: "Approved issuers", exact: true })
    .waitFor();
  await page
    .getByLabel("Approval reason", { exact: true })
    .fill("Approve the frozen official competitive achievement issuer");
  await page
    .getByRole("button", { name: "Approve tournament issuer", exact: true })
    .click();
  await page
    .getByText("Immortalz Gaming / official", { exact: true })
    .waitFor();
  await verifyPage.goto(`${origin}/records`);
  await verifyPage
    .getByLabel("Tournament", { exact: true })
    .selectOption(event.id);
  await verifyPage.getByText("Issue a verified award", { exact: true }).click();
  await verifyPage.getByLabel("Team", { exact: true }).selectOption(championId);
  await verifyPage
    .getByLabel("Award", { exact: true })
    .selectOption("placement");
  await verifyPage
    .getByLabel("Reason", { exact: true })
    .fill("Issue the verified champion placement from final standings");
  await verifyPage
    .getByRole("button", { name: "Issue verified award", exact: true })
    .click();
  await verifyPage
    .getByText("On-chain publication: deferred", { exact: true })
    .waitFor();
  await captainPage.goto(`${origin}/notifications`);
  await captainPage
    .getByRole("heading", { name: "Competition updates", exact: true })
    .waitFor();
  await captainPage
    .getByRole("heading", { name: "result verified", exact: true })
    .waitFor();
  const unread = captainPage.getByRole("button", {
    name: "Mark read",
    exact: true,
  });
  if (await unread.count()) {
    await unread.first().click();
  }
  await audience.goto(`${origin}/teams/${championId}`);
  await audience
    .getByRole("heading", { name: "Competitive history", exact: true })
    .waitFor();
  await audience
    .getByText("placement / Immortalz Gaming", { exact: true })
    .waitFor();
  async function accessibility(p, label) {
    const report = await new AxeBuilder({ page: p })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    assert.deepEqual(
      report.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes
          .slice(0, 6)
          .map((n) => ({ target: n.target, summary: n.failureSummary })),
      })),
      [],
      `Automated accessibility: ${label}`,
    );
  }
  await accessibility(captainPage, "notification inbox");
  await accessibility(verifyPage, "achievement desk");
  await mkdir(`${root}.local/mvp-captures`, { recursive: true });
  for (const [route, label, heading] of [
    [`/tournaments/${event.id}`, "final", "Final standings"],
    [`/matches/${match.id}`, "match", null],
    [`/teams/${championId}`, "history", "Competitive history"],
  ]) {
    await audience.goto(`${origin}${route}`);
    await audience
      .getByRole(
        "heading",
        heading ? { name: heading, exact: true } : { level: 1 },
      )
      .waitFor();
    await audience.evaluate(() => document.fonts.ready);
    for (const width of [320, 390, 768, 1440]) {
      await audience.setViewportSize({ width, height: 1000 });
      assert.ok(
        await audience.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `${label} overflows at ${width}`,
      );
    }
    await accessibility(audience, `${label} desktop`);
    await audience.screenshot({
      path: `${root}.local/mvp-captures/${label}-desktop.png`,
      fullPage: true,
    });
    await audience.setViewportSize({ width: 390, height: 1000 });
    await accessibility(audience, `${label} mobile`);
    await audience.screenshot({
      path: `${root}.local/mvp-captures/${label}-mobile.png`,
      fullPage: true,
    });
  }
  await selectMatch(verifyPage);
  for (const width of [320, 390, 768, 1440]) {
    await verifyPage.setViewportSize({ width, height: 1000 });
    assert.ok(
      await verifyPage.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      `Result desk overflows at ${width}`,
    );
  }
  await accessibility(verifyPage, "result desk");
  await verifyPage.screenshot({
    path: `${root}.local/mvp-captures/result-desk-desktop.png`,
    fullPage: true,
  });
  assert.deepEqual(errors, []);
  console.log(
    "PASS: actual official season/team applications/admissions/draw/play, custom auditor draft/submission and independent verifier UI, public finals, issuer-approved attributable award, inbox/read state and retained team history; loaded 320/390/768/1440px layouts. Initial identity/role and clock fixtures are explicit; no Turnkey, LiveKit, email receipt or Solana transaction acceptance claimed.",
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
