// Browser boundary test. Turnkey and Solana requests are intercepted on this page.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const requireWeb = createRequire(
  new URL("../apps/web/package.json", import.meta.url),
);
const { Keypair, Transaction, TransactionInstruction } =
  requireWeb("@solana/web3.js");
const bs58 = requireWeb("bs58").default;
export async function rehearseTicket(context, url, teams) {
  const page = await context.newPage();
  try {
    const signer = Keypair.generate(),
      wallet = {
        id: "test-wallet",
        network: "devnet",
        address: signer.publicKey.toBase58(),
      };
    const price = { tokens: "19000000", fee: "100000", cash: "10100000" };
    const makeTx = (tag) =>
      new Transaction({
        feePayer: signer.publicKey,
        recentBlockhash: Keypair.generate().publicKey.toBase58(),
      }).add(
        new TransactionInstruction({
          programId: Keypair.generate().publicKey,
          keys: [
            { pubkey: signer.publicKey, isSigner: true, isWritable: true },
          ],
          data: Buffer.from([tag]),
        }),
      );
    let needsVerification = true,
      preparedTrades = 0,
      preparedClaims = 0;
    let tx,
      unsigned,
      confirmed = true,
      replayRequired = false,
      settled = false,
      cancelled = false;
    let browserKey,
      signed,
      signature,
      broadcasts = 0;
    await page.route("**/api/matches/*/market", (r) =>
      r.fulfill({
        json: {
          teams,
          lineups: [[{ name: "Pilot", wallet: wallet.address }], null],
          replayRequired,
          acceptingTrades: !replayRequired && !settled && !cancelled,
          matchState: cancelled ? "cancelled" : "scheduled",
          state: {
            phase: settled ? "settled" : cancelled ? "proposed" : replayRequired ? "closed" : "open",
            distributed: settled,
            feeBps: 100,
            outcome: cancelled ? "void" : settled ? "yes" : null,
            cutoff: String(Math.floor(Date.now() / 1000) + 900),
            volume: "50000000",
            reserves: ["100000000", "100000000"],
          },
        },
      }),
    );
    await page.route("**/api/auth/me", (r) =>
      r.fulfill({
        json: {
          user: { email: "pilot@example.test" },
          identity: { organisationId: "local-rehearsal" },
          session: { publicKey: browserKey },
          wallet: { state: "ready", accounts: [wallet] },
        },
      }),
    );
    await page.route("**/market/quote?*", (r) => r.fulfill({ json: price }));
    await page.route("**/market/transaction", (r) => {
      preparedTrades++;
      const order = r.request().postDataJSON();
      // The ticket allows 1% slippage: buys accept fewer tokens, sells give up more.
      const tokens = BigInt(price.tokens);
      assert.equal(
        order.limit,
        String(
          order.direction === "buy"
            ? (tokens * 99n) / 100n
            : (tokens * 101n + 99n) / 100n,
        ),
      );
      tx = makeTx(order.direction === "buy" ? 4 : 5);
      unsigned = tx
        .serialize({ requireAllSignatures: false })
        .toString("base64");
      return r.fulfill({
        json: { price, transaction: unsigned, lastValidBlockHeight: 1000 },
      });
    });
    await page.route("**/market/claim", (r) => {
      preparedClaims++;
      assert.equal(r.request().postDataJSON().walletAccountId, wallet.id);
      tx = makeTx(9);
      unsigned = tx
        .serialize({ requireAllSignatures: false })
        .toString("base64");
      return r.fulfill({
        json: {
          amount: cancelled ? "964545" : "9975124",
          transaction: unsigned,
          lastValidBlockHeight: 1000,
        },
      });
    });
    await page.route("**/market/team-claim", (r) => {
      assert.equal(r.request().postDataJSON().walletAccountId, wallet.id);
      tx = makeTx(16);
      unsigned = tx
        .serialize({ requireAllSignatures: false })
        .toString("base64");
      return r.fulfill({
        json: {
          amount: "22500",
          transaction: unsigned,
          lastValidBlockHeight: 1000,
        },
      });
    });
    let rejectFirstPasskey = true;
    await page.route("https://api.turnkey.com/**", async (r) => {
      if (r.request().url().endsWith("/stamp_login")) {
        if (rejectFirstPasskey) {
          rejectFirstPasskey = false;
          return r.fulfill({ status: 401, json: {
            code: 16, message: "no user credentials found in organization with that public key",
            details: [{ turnkeyErrorCode: "PUBLIC_KEY_NOT_FOUND" }],
          } });
        }
        return r.fulfill({
          json: {
            activity: {
              status: "ACTIVITY_STATUS_COMPLETED",
              result: { stampLoginResult: { session: "test-session" } },
            },
          },
        });
      }
      const { parameters } = r.request().postDataJSON();
      assert.equal(parameters.type, "TRANSACTION_TYPE_SOLANA");
      assert.equal(parameters.signWith, wallet.address);
      assert.equal(
        parameters.unsignedTransaction,
        Buffer.from(unsigned, "base64").toString("hex"),
      );
      assert.ok(r.request().headers()["x-stamp"]);
      if (needsVerification)
        return r.fulfill({
          status: 401,
          json: {
            code: 16,
            message: cancelled ? "expired api key" : "no user credentials found in organization with that public key",
            details: [{ turnkeyErrorCode: cancelled ? "API_KEY_EXPIRED" : "PUBLIC_KEY_NOT_FOUND" }],
          },
        });
      tx.sign(signer);
      signed = tx.serialize();
      signature = bs58.encode(tx.signature);
      await r.fulfill({
        json: {
          activity: {
            status: "ACTIVITY_STATUS_COMPLETED",
            result: {
              signTransactionResult: {
                signedTransaction: signed.toString("hex"),
              },
            },
          },
        },
      });
    });
    await page.route("https://api.devnet.solana.com/**", async (r) => {
      const { id, method, params } = r.request().postDataJSON();
      let result;
      if (method === "getGenesisHash")
        result = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
      else if (method === "sendTransaction") {
        assert.equal(params[0], signed.toString("base64"));
        broadcasts++;
        result = signature;
      } else if (method === "getSignatureStatuses")
        result = {
          context: { slot: 5 },
          value: [
            {
              slot: 4,
              confirmations: 1,
              confirmationStatus: confirmed ? "confirmed" : "processed",
              err: null,
            },
          ],
        };
      else throw new Error(method);
      await r.fulfill({ json: { jsonrpc: "2.0", id, result } });
    });
    await page.route("**/market/position", (r) => {
      assert.equal(r.request().postDataJSON().walletAccountId, wallet.id);
      const payout = cancelled
        ? (broadcasts < 5 ? "964545" : "0")
        : (broadcasts < 3 ? "9975124" : "0");
      return r.fulfill({
        json: {
          cash: "45000000", yes: "2000000", no: "0",
          ...(settled && { payout, playerShare: !cancelled && broadcasts < 4 ? "22500" : "0" }),
        },
      });
    });
    await page.route("**/api/auth/config", (r) =>
      r.fulfill({
        json: {
          enabled: true,
          rpId: "localhost",
          sessionSeconds: 900,
          network: "devnet",
        },
      }),
    );
    await page.route("**/api/auth/passkey/resolve", (r) =>
      r.fulfill({ json: { organisationId: "local-rehearsal" } }),
    );
    await page.route("**/api/auth/challenge", (r) =>
      r.fulfill({
        json: {
          challengeId: "test-challenge",
          message: "renew the test session",
        },
      }),
    );
    await page.route("**/api/auth/session", (r) => {
      assert.ok(r.request().postDataJSON().signature);
      needsVerification = false;
      return r.fulfill({ json: {} });
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send(
      "WebAuthn.addVirtualAuthenticator",
      {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      },
    );
    await cdp.send("WebAuthn.addCredential", {
      authenticatorId,
      credential: {
        credentialId: randomBytes(24).toString("base64"),
        isResidentCredential: true,
        rpId: "localhost",
        privateKey: generateKeyPairSync("ec", { namedCurve: "prime256v1" })
          .privateKey.export({ type: "pkcs8", format: "der" })
          .toString("base64"),
        userHandle: randomBytes(16).toString("base64"),
        signCount: 0,
      },
    });
    await page.goto(url);
    browserKey = await page.evaluate(async () => {
      const keys = await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["sign", "verify"],
      );
      const raw = new Uint8Array(
        await crypto.subtle.exportKey("raw", keys.publicKey),
      );
      const pub = [2 + (raw[64] % 2), ...raw.slice(1, 33)]
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("");
      await new Promise((resolve, reject) => {
        const open = indexedDB.open("TurnkeyStamperDB", 1);
        open.onupgradeneeded = () => open.result.createObjectStore("KeyStore");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const transaction = db.transaction("KeyStore", "readwrite");
          transaction
            .objectStore("KeyStore")
            .put(keys.privateKey, "turnkeyKeyPair-priv");
          transaction.objectStore("KeyStore").put(pub, "turnkeyKeyPair-pub");
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      });
      return pub;
    });
    const ticket = page.getByRole("region", { name: "Fixture market" });
    const dialog = page.getByRole("dialog");
    await ticket.getByRole("link", { name: "Open trader view" }).click();
    await ticket.getByText("45 Test USDC", { exact: true }).waitFor();
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "Trader view overflows at " + width,
      );
    }
    await ticket.getByLabel("Spend before fees (Test USDC)").fill("10");
    await ticket.getByRole("button", { name: "Review trade" }).click();
    await dialog.getByText("10.1 Test USDC", { exact: true }).waitFor();
    assert.equal(broadcasts, 0);
    await dialog
      .getByRole("button", { name: "Confirm buy with Turnkey" })
      .click();
    await ticket.getByRole("button", { name: "Verify to continue" }).click();
    await ticket
      .getByRole("button", { name: "Sign in with a passkey" })
      .click();
    await ticket.getByText("Turnkey could not verify this browser credential. Continue with your account email to sign in again.").waitFor();
    assert.equal(await ticket.getByRole("button", { name: "Continue with email" }).isEnabled(), true);
    assert.equal(broadcasts, 0);
    await ticket
      .getByRole("button", { name: "Sign in with a passkey" })
      .click();
    await dialog
      .getByRole("button", { name: "Confirm buy with Turnkey" })
      .waitFor();
    assert.equal(
      await page.locator(".fixture-market input[inputmode=decimal]").inputValue(),
      "10",
    );
    assert.equal(preparedTrades, 2);
    assert.equal(broadcasts, 0);
    await dialog
      .getByRole("button", { name: "Confirm buy with Turnkey" })
      .click();
    await dialog
      .getByText("Trade confirmed.", { exact: true })
      .waitFor({ timeout: 20000 });
    assert.equal(broadcasts, 1);
    assert.ok(
      (
        await dialog
          .getByRole("link", { name: "View transaction" })
          .getAttribute("href")
      ).includes(signature),
    );
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    confirmed = false;
    await ticket.getByRole("button", { name: "Sell", exact: true }).click();
    await ticket.getByLabel("Sell for, before fees (Test USDC)").fill("5");
    await ticket.getByRole("button", { name: "Review trade" }).click();
    await dialog
      .getByRole("button", { name: "Confirm sell with Turnkey" })
      .click();
    await ticket.getByText("Checking Devnet confirmation…").waitFor();
    await page.waitForResponse(
      (response) =>
        response.url().includes("api.devnet.solana.com") &&
        response.request().postData()?.includes("getSignatureStatuses"),
    );
    assert.equal(broadcasts, 2);
    await page.reload();
    confirmed = true;
    await dialog.getByText("Trade confirmed.", { exact: true }).waitFor();
    assert.equal(broadcasts, 2);
    replayRequired = true;
    await page.reload();
    await ticket.getByText("Draw. Your position carries into the replay. Trading stays closed.").waitFor();
    assert.equal(await ticket.getByRole("button", { name: "Claim refund" }).count(), 0);
    replayRequired = false;
    settled = true;
    await page.reload();
    await ticket.getByRole("button", { name: "Claim", exact: true }).click();
    await dialog.getByText("9.975124 Test USDC", { exact: true }).waitFor();
    await dialog
      .getByRole("button", { name: "Confirm claim with Turnkey" })
      .click();
    await dialog.getByText("Claim confirmed.", { exact: true }).waitFor();
    await dialog.getByRole("button", {name:"Done"}).click();
    assert.equal(broadcasts, 3);
    await ticket.getByRole("button", { name: "Claim team share" }).click();
    await dialog.getByText("0.0225 Test USDC", { exact: true }).waitFor();
    await dialog
      .getByRole("button", { name: "Confirm team share with Turnkey" })
      .click();
    await dialog.getByText("Claim confirmed.", { exact: true }).waitFor();
    assert.equal(broadcasts, 4);
    await dialog.getByRole("button", {name:"Done"}).click();
    cancelled = true;
    settled = false;
    await page.reload();
    await ticket
      .getByText("Match cancelled. Refunds open after settlement review.")
      .waitFor();
    assert.equal(
      await ticket.getByRole("button", { name: "Claim refund" }).count(),
      0,
    );
    settled = true;
    await page.reload();
    await ticket.getByRole("button", { name: "Claim refund" }).click();
    assert.equal(
      await ticket.getByRole("button", { name: "Claim team share" }).count(),
      0,
    );
    await dialog.getByText("0.964545 Test USDC", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Confirm claim with Turnkey" }).waitFor();
    needsVerification = true;
    const beforeRenewal = preparedClaims;
    await dialog
      .getByRole("button", { name: "Confirm claim with Turnkey" })
      .click();
    await ticket.getByRole("button", { name: "Verify to continue" }).click();
    await ticket
      .getByRole("button", { name: "Sign in with a passkey" })
      .click();
    await dialog.getByText("0.964545 Test USDC", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Confirm claim with Turnkey" }).waitFor();
    assert.equal(preparedClaims, beforeRenewal + 1);
    assert.equal(broadcasts, 4);
    await dialog
      .getByRole("button", { name: "Confirm claim with Turnkey" })
      .click();
    await dialog.getByText("Claim confirmed.", { exact: true }).waitFor();
    const receipt = dialog.getByRole("link", { name: "View transaction" });
    const confirmedReceipt = await receipt.getAttribute("href");
    await dialog.getByRole("button", {name:"Done"}).click();
    await page.reload();
    await ticket.getByRole("button", {name:"View receipt"}).click();
    await dialog.getByText("Claim confirmed.", { exact: true }).waitFor();
    assert.equal(await receipt.getAttribute("href"), confirmedReceipt);
    assert.ok(confirmedReceipt.includes(signature));
    await dialog.getByRole("button", {name:"Done"}).click();
    assert.equal(broadcasts, 5);
    await ticket.getByText("Received in your wallet", { exact: true }).waitFor();
    assert.equal(await ticket.getByRole("button", { name: "Claim refund" }).count(), 0);
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await ticket.getByText("Nothing to claim", { exact: true }).waitFor();
  } catch (error) {
    console.error(
      (await page.locator(".fixture-market").allTextContents()).join(" "),
    );
    throw error;
  } finally {
    await page.close();
  }
}
