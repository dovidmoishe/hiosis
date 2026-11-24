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
const databaseName = `hiosis_reviews_${randomUUID().replaceAll("-", "")}`;
assert.match(databaseName, /^hiosis_reviews_[a-f0-9]{32}$/);
const adminPool = new Pool({ connectionString: address.toString() });
address.pathname = `/${databaseName}`;
const pool = new Pool({ connectionString: address.toString(), max: 4 });
const db = drizzle(pool, { schema });
const origin = "http://localhost:3900";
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
    PORT: "3901",
    LIVEKIT_URL: "",
    LIVEKIT_API_KEY: "",
    LIVEKIT_API_SECRET: "",
    WEB_ORIGIN: origin,
    DATABASE_URL: address.toString(),
    STORAGE_DRIVER: "local",
    TURNKEY_ORGANIZATION_ID: "",
    TURNKEY_API_PUBLIC_KEY: "",
    TURNKEY_API_PRIVATE_KEY: "",
    MATCH_ROOM_KEY: "b".repeat(64),
  });
  await ready("http://127.0.0.1:3901/api/v1/health/ready");
  run(
    [
      webRequire.resolve("next/dist/bin/next"),
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3900",
    ],
    webDir,
    {
      NODE_ENV: "production",
      WEB_ORIGIN: origin,
      API_BASE_URL: "http://127.0.0.1:3901/api/v1",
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
  // Explicit historical verified fixture: the P13 result producer is not shipped.
  const [stage] = await db
    .select()
    .from(schema.stages)
    .where(eq(schema.stages.id, match.stageId));
  const observer = await account("Historical observer", true);
  const [verified] = await db
    .insert(schema.resultRevisions)
    .values({
      matchId: match.id,
      tournamentId: event.id,
      ruleVersionId: stage.ruleVersionId,
      revision: 1,
      state: "verified",
      enteredBy: observer.user.id,
      verifiedBy: staff.user.id,
      verifiedAt: new Date(),
      observationBasis: "historical_staff_observation",
      reason: "Explicit historical fixture for review browser consumer",
    })
    .returning();
  const participants = await db
    .select()
    .from(schema.matchParticipants)
    .where(eq(schema.matchParticipants.matchId, match.id));
  await db.insert(schema.resultScores).values(
    participants.map((p, i) => ({
      resultRevisionId: verified.id,
      matchId: match.id,
      participantId: p.id,
      placement: i + 1,
      outcome: i ? "loss" : "win",
      metrics: {},
    })),
  );
  await db
    .update(schema.matches)
    .set({ state: "completed" })
    .where(eq(schema.matches.id, match.id));
  await db.insert(schema.matchStaff).values(
    ["audit", "resolve_dispute", "broadcast"].map((capability) => ({
      matchId: match.id,
      userId: staff.user.id,
      capability,
      assignedBy: staff.user.id,
    })),
  );
  await captainPage.goto(`${origin}/reviews`);
  await captainPage
    .getByLabel("Tournament", { exact: true })
    .selectOption(event.id);
  await captainPage.getByLabel("Match", { exact: true }).selectOption(match.id);
  await captainPage
    .getByLabel("Appeal for", { exact: true })
    .selectOption((await create.json()).id);
  await captainPage
    .getByLabel("What needs review?", { exact: true })
    .fill("Please review the observed final placement");
  await captainPage
    .getByRole("button", { name: "Open review", exact: true })
    .click();
  await captainPage
    .getByRole("button", { name: /open.*Please review/ })
    .waitFor();
  await page.goto(`${origin}/reviews`);
  await page.getByLabel("Tournament", { exact: true }).selectOption(event.id);
  await page.getByLabel("Match", { exact: true }).selectOption(match.id);
  await page.getByRole("button", { name: /open.*Please review/ }).click();
  await page
    .getByLabel("Decision reason", { exact: true })
    .fill("Independent staff accepts the appeal for review");
  await page
    .getByRole("button", { name: "Claim and hold", exact: true })
    .click();
  await page
    .getByRole("button", { name: /under review.*Please review/ })
    .click();
  await page.getByLabel("Decision", { exact: true }).selectOption("uphold");
  await page
    .getByLabel("Decision reason", { exact: true })
    .fill("Observation confirms the original result and placement");
  await page
    .getByRole("button", { name: "Record ruling", exact: true })
    .click();
  await page.getByRole("button", { name: /resolved.*Please review/ }).waitFor();
  await page.getByRole("button", { name: /resolved.*Please review/ }).click();
  await page
    .getByText("Observation confirms the original result and placement", {
      exact: true,
    })
    .waitFor();
  const [source] = await db
    .select()
    .from(schema.resultRevisions)
    .where(eq(schema.resultRevisions.id, verified.id));
  assert.equal(source.state, "verified");
  // Exercise local capture UI with a deterministic browser-only MediaStream.
  // This is not game observation, native picker/audio acceptance or LiveKit delivery.
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", {
      configurable: true,
      value: async () => {
        const c = document.createElement("canvas");
        c.width = 640;
        c.height = 360;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#b91c1c";
        ctx.fillRect(0, 0, 640, 360);
        const feed = c.captureStream(10);
        window.__testCapture = feed;
        return feed;
      },
    });
  });
  await page.goto(`${origin}/broadcast`);
  await page.getByLabel("Tournament", { exact: true }).selectOption(event.id);
  await page.getByLabel("Match", { exact: true }).selectOption(match.id);
  await page
    .getByText("Broadcast service is awaiting configuration.", { exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "Choose screen", exact: true })
    .click();
  await page
    .getByLabel("This preview is approved for public viewing.", { exact: true })
    .check();
  await page
    .getByText("Video only. This source did not provide shared audio.", {
      exact: true,
    })
    .waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Go live", exact: true })
      .isDisabled(),
    true,
  );
  assert.equal(
    await page.locator("video").evaluate((v) => !!v.srcObject),
    true,
  );
  await page.getByRole("button", { name: "Stop sharing", exact: true }).click();
  assert.equal(
    await page.evaluate(() =>
      window.__testCapture.getTracks().every((t) => t.readyState === "ended"),
    ),
    true,
  );
  const anonymous = await browser.newContext();
  const watch = await anonymous.newPage();
  watch.on("pageerror", (e) => errors.push(e.message));
  await watch.goto(`${origin}/broadcast/watch/${match.id}`);
  await watch
    .getByText("No live feed is available. Check the verified result below.", {
      exact: true,
    })
    .waitFor();
  const denied = await anonymous.request.post(`${origin}/api/broadcast/begin`, {
    headers: { Origin: origin },
    data: { matchId: match.id, reason: "Anonymous cannot publish a feed" },
  });
  assert.equal(denied.status(), 401);
  const badOrigin = await context.request.post(`${origin}/api/reviews/appeal`, {
    headers: { Origin: "https://untrusted.example" },
    data: { matchId: match.id, reason: "Reject cross-origin review writes" },
  });
  assert.equal(badOrigin.status(), 403);
  for (const route of [
    "/reviews",
    "/broadcast",
    `/broadcast/watch/${match.id}`,
  ]) {
    await page.goto(`${origin}${route}`);
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `${route} overflow at ${width}`,
      );
    }
  }
  console.log(
    "PASS: real Next/Nest/PostgreSQL appeal, scoped claim/hold, reasoned uphold preserving verified fixture, local preview/stop cleanup, missing-provider gate, anonymous offline playback, origin/authority and responsive desks. Capture is a browser fixture; no LiveKit delivery or live identity acceptance claimed.",
  );
  await mkdir(`${root}.local/review-captures`, { recursive: true });
  await page.goto(`${origin}/reviews`);
  await page.getByLabel("Tournament", { exact: true }).selectOption(event.id);
  await page.getByLabel("Match", { exact: true }).selectOption(match.id);
  await page.getByRole("button", { name: /resolved.*Please review/ }).click();
  await page
    .getByText("Observation confirms the original result and placement", {
      exact: true,
    })
    .waitFor();
  await page.screenshot({
    path: `${root}.local/review-captures/review-desktop.png`,
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.screenshot({
    path: `${root}.local/review-captures/review-mobile.png`,
    fullPage: true,
  });
  assert.deepEqual(errors, []);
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
