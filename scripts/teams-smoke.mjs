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
const databaseName = `hiosis_teams_${randomUUID().replaceAll("-", "")}`;
assert.match(databaseName, /^hiosis_teams_[a-f0-9]{32}$/);
const adminPool = new Pool({ connectionString: address.toString() });
address.pathname = `/${databaseName}`;
const pool = new Pool({ connectionString: address.toString(), max: 4 });
const db = drizzle(pool, { schema });
const origin = "http://localhost:3500";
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
  const staff = await account("Readiness reviewer", true);
  const owner = await account("Team captain", false);
  const member = await account("New captain", false);
  const newcomer = await account("Joining player", false);
  const [game] = await db
    .insert(schema.games)
    .values({
      slug: "browser-arena",
      name: "Browser Arena",
      rosterMin: 1,
      rosterMax: 2,
      lineupSize: 1,
      requiredActiveMembers: 1,
      activeTeamCapacity: 2,
      publishedAt: new Date(),
      policy: {
        catalogueVersion: 1,
        formats: ["single_elimination", "placement_heats"],
        substitutes: 1,
        inviteHours: 168,
        transferHours: 24,
      },
    })
    .returning();
  await db
    .insert(schema.playerGameProfiles)
    .values(
      [member, newcomer].map((p) => ({
        userId: p.user.id,
        gameId: game.id,
      })),
    );
  run([`${apiDir}dist/src/main.js`], apiDir, {
    NODE_ENV: "test",
    PORT: "3501",
    WEB_ORIGIN: origin,
    DATABASE_URL: address.toString(),
    STORAGE_DRIVER: "local",
    TURNKEY_ORGANIZATION_ID: "",
    TURNKEY_API_PUBLIC_KEY: "",
    TURNKEY_API_PRIVATE_KEY: "",
  });
  await ready("http://127.0.0.1:3501/api/v1/health/ready");
  run(
    [
      webRequire.resolve("next/dist/bin/next"),
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3500",
    ],
    webDir,
    {
      NODE_ENV: "production",
      WEB_ORIGIN: origin,
      API_BASE_URL: "http://127.0.0.1:3501/api/v1",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  );
  await ready(`${origin}/teams`);
  const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ??
      (process.platform === "win32" && existsSync(chrome) ? chrome : undefined),
  });
  const contexts = await Promise.all(
    [staff, owner, member, newcomer].map(async (a) => {
      const c = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
      });
      await c.addCookies([
        {
          name: "immortalz_session",
          value: a.token,
          url: origin,
          httpOnly: true,
          secure: true,
          sameSite: "Strict",
        },
      ]);
      return c;
    }),
  );
  const publicContext = await browser.newContext();
  const [staffPage, ownerPage, memberPage, newPage] = await Promise.all(
    contexts.map((c) => c.newPage()),
  );
  const publicPage = await publicContext.newPage();
  const errors = [];
  for (const p of [staffPage, ownerPage, memberPage, newPage, publicPage])
    p.on("pageerror", (e) => errors.push(e.message));
  await staffPage.goto(`${origin}/admin/eligibility`);
  await staffPage
    .getByLabel("Title policy", { exact: true })
    .selectOption(game.id);
  await staffPage
    .getByLabel("Publication reason", { exact: true })
    .fill("Open newcomer preparation to verified players");
  await staffPage
    .getByRole("button", { name: "Publish requirements", exact: true })
    .click();
  await staffPage
    .getByText("Requirements published as revision 1.", { exact: true })
    .waitFor();
  const policies = await (
    await publicContext.request.get(
      `${origin}/api/eligibility/policies?gameId=${game.id}`,
    )
  ).json();
  const prep = policies.items[0];
  assert.equal(prep.revision, 1);
  await ownerPage.goto(`${origin}/teams`);
  const createTeam = ownerPage.getByRole("button", { name: "Create a team", exact: true });
  const dialog = ownerPage.getByRole("dialog", { name: "Create a team", exact: true });
  await createTeam.click();
  await dialog.waitFor();
  await ownerPage.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await createTeam.evaluate((button) => document.activeElement === button));
  await createTeam.click();
  await ownerPage
    .getByLabel("Game", { exact: true })
    .selectOption(game.id);
  await ownerPage
    .getByLabel("Team name", { exact: true })
    .fill("Browser squad");
  await ownerPage
    .getByRole("button", { name: "Create team", exact: true })
    .click();
  await ownerPage
    .getByText("Team created. Invite your players.", { exact: true })
    .waitFor();
  await ownerPage
    .getByLabel("Player email", { exact: true })
    .fill(member.user.email);
  await ownerPage
    .getByRole("button", { name: "Invite player", exact: true })
    .click();
  await memberPage.goto(`${origin}/teams`);
  await memberPage
    .locator("summary")
    .filter({ hasText: "Invitations & requests" })
    .click();
  await memberPage
    .getByRole("button", { name: "Accept invitation", exact: true })
    .click();
  await memberPage
    .getByRole("button", { name: /Browser squad.*Browser Arena/ })
    .waitFor();
  await ownerPage.reload();
  await ownerPage
    .getByRole("button", { name: /Browser squad.*Browser Arena/ })
    .click();
  await ownerPage
    .locator("summary")
    .filter({ hasText: "Transfer ownership" })
    .click();
  await ownerPage
    .getByLabel("New owner", { exact: true })
    .selectOption(member.user.id);
  const transfer = ownerPage
    .locator("details")
    .filter({
      has: ownerPage
        .locator("summary")
        .filter({ hasText: "Transfer ownership" }),
    });
  await transfer
    .getByLabel("Reason", { exact: true })
    .fill("Transfer ownership with recipient consent");
  await ownerPage
    .getByRole("button", { name: "Offer ownership", exact: true })
    .click();
  await ownerPage.getByRole("button", {name:"Cancel ownership offer", exact:true}).waitFor();
  await memberPage.reload();
  await memberPage
    .locator("summary")
    .filter({ hasText: "Invitations & requests" })
    .click();
  await memberPage
    .getByRole("button", { name: "Accept ownership", exact: true })
    .click();
  await memberPage
    .getByRole("button", { name: /Browser squad.*Browser Arena/ })
    .click();
  await memberPage.getByLabel("Player email", { exact: true }).waitFor();
  await ownerPage.reload();
  await ownerPage
    .getByRole("button", { name: /Browser squad.*Browser Arena/ })
    .click();
  await ownerPage
    .getByRole("button", { name: "Leave team", exact: true })
    .click();
  const [team] = await db
    .select()
    .from(schema.teams)
    .where(eq(schema.teams.name, "Browser squad"));
  await newPage.goto(`${origin}/teams/${team.id}`);
  await newPage
    .getByRole("button", { name: "Request membership", exact: true })
    .click();
  await memberPage.reload();
  await memberPage
    .getByRole("button", { name: /Browser squad.*Browser Arena/ })
    .click();
  await memberPage
    .getByRole("button", { name: "Approve join request", exact: true })
    .click();
  await memberPage
    .getByRole("region", { name: "Selected team" })
    .locator(".team-roster")
    .getByText("Joining player", { exact: true })
    .waitFor();
  await memberPage
    .locator("summary")
    .filter({ hasText: "Readiness & requirements" })
    .click();
  await memberPage
    .getByRole("heading", { name: "Ready for this policy.", exact: true })
    .waitFor();
  await memberPage
    .getByRole("button", { name: "Record readiness check", exact: true })
    .click();
  await publicPage.goto(`${origin}/teams/${team.id}`);
  await publicPage.getByText("Team captain /", { exact: false }).waitFor();
  const membershipLink = publicPage.getByRole("link", {name: "Sign in to request membership"});
  const destination = new URL(await membershipLink.getAttribute("href"), origin);
  assert.equal(destination.pathname, "/sign-in");
  assert.equal(destination.searchParams.get("next"), `/teams/${team.id}`);

  assert.ok(
    !(await publicPage.locator("main").innerText()).includes(owner.user.email),
  );
  await staffPage
    .getByLabel("Policy mode", { exact: true })
    .selectOption("championship");
  await staffPage
    .getByLabel("Verified matches required", { exact: true })
    .fill("2");
  await staffPage
    .getByLabel("Publication reason", { exact: true })
    .fill("Require earned activity in championship events");
  await staffPage
    .getByRole("button", { name: "Publish requirements", exact: true })
    .click();
  await staffPage
    .getByText("Current revision 2. Publishing creates a new version.", {
      exact: false,
    })
    .waitFor();
  await newPage.goto(`${origin}/readiness`);
  await newPage
    .getByLabel("Readiness title", { exact: true })
    .selectOption(game.id);
  await newPage
    .getByRole("button", { name: "Check my readiness", exact: true })
    .click();
  await newPage
    .getByRole("heading", { name: "More to complete.", exact: true })
    .waitFor();
  await newPage
    .getByLabel("Readiness policy", { exact: true })
    .selectOption(prep.id);
  await newPage
    .getByRole("button", { name: "Check my readiness", exact: true })
    .click();
  await newPage
    .getByRole("heading", { name: "Ready for this policy.", exact: true })
    .waitFor();
  assert.equal(
    (await publicContext.request.get(`${origin}/api/teams/workspace`)).status(),
    401,
  );
  assert.equal(
    (
      await contexts[1].request.post(`${origin}/api/eligibility/policies`, {
        headers: { Origin: origin },
        data: {
          gameId: game.id,
          expectedRevision: 2,
          requirements: prep.requirements,
          reason: "Player cannot publish platform requirements",
        },
      })
    ).status(),
    403,
  );
  assert.equal(
    (
      await contexts[1].request.post(`${origin}/api/teams/create`, {
        headers: { Origin: "https://untrusted.example" },
        data: {},
      })
    ).status(),
    403,
  );
  assert.equal(
    (
      await contexts[1].request.post(`${origin}/api/teams/unknown`, {
        headers: { Origin: origin },
        data: {},
      })
    ).status(),
    404,
  );
  assert.equal(
    (
      await contexts[1].request.post(`${origin}/api/teams/create`, {
        headers: { Origin: origin },
        data: { padding: "x".repeat(25000) },
      })
    ).status(),
    413,
  );
  await mkdir(`${root}.local/verification`, { recursive: true });
  await memberPage.screenshot({
    path: `${root}.local/verification/teams-desktop.png`,
    fullPage: true,
  });
  for (const width of [320, 390, 768, 1440])
    for (const [page, route] of [
      [memberPage, "/teams"],
      [newPage, "/readiness"],
      [publicPage, `/teams/${team.id}`],
      [staffPage, "/admin/eligibility"],
    ]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`${origin}${route}`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      if (page === memberPage)
        await page
          .getByRole("button", { name: /Browser squad.*Browser Arena/ })
          .click();
      if (page === staffPage) {
        await page
          .getByLabel("Title policy", { exact: true })
          .selectOption(game.id);
        await page.getByLabel("Publication reason", { exact: true }).waitFor();
      }
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `${route} overflow at ${width}`,
      );
    }
  await memberPage.setViewportSize({ width: 390, height: 844 });
  await memberPage.screenshot({
    path: `${root}.local/verification/teams-mobile.png`,
    fullPage: true,
  });
  await db
    .update(schema.authSessions)
    .set({ revokedAt: new Date() })
    .where(eq(schema.authSessions.id, member.session.id));
  await memberPage.reload();
  await memberPage
    .getByRole("heading", { name: "Your teams", exact: true })
    .waitFor({ state: "hidden" });
  assert.equal(
    (await contexts[2].request.get(`${origin}/api/teams/workspace`)).status(),
    401,
  );
  await newPage.goto(`${origin}/readiness`);
  await newPage.getByLabel('Readiness title', { exact: true }).selectOption(game.id);
  await newPage.getByLabel('Readiness policy', { exact: true }).selectOption(prep.id);
  await db.update(schema.authSessions).set({ expiresAt: new Date(Date.now() + 4000) }).where(eq(schema.authSessions.id, newcomer.session.id));
  await newPage.getByRole('button', { name: 'Check my readiness', exact: true }).click();
  await newPage.getByRole('heading', { name: 'Ready for this policy.', exact: true }).waitFor();
  await newPage.getByRole('heading', { name: 'Ready for this policy.', exact: true }).waitFor({ state: 'hidden' });
  await newPage.getByRole('alert').filter({ hasText: 'Sign in again to check readiness.' }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS: real Next/Nest/PostgreSQL team creation, invitations, ownership consent, leave/join approvals, public history/privacy, preparation/championship readiness, immutable staff policy publishing, role/origin/body/session denials and loaded responsive layouts. Synthetic initial sessions; no live Turnkey acceptance.",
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
