"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  authRequest,
  AuthError,
  WalletVerificationRequired,
  type Account,
} from "@/lib/auth-client";
import type { PublicSlot } from "@/lib/public-types";
import type { PendingTrade } from "@/lib/market-wallet";

import { AuthForm } from "./auth-form";
import styles from "./trade-view.module.css";
import {
  MarketOverview,
  WalletPosition,
  format,
  type Position,
} from "./trader-panels";

type Market = {
  teams: string[];
  opening?: { opensAt: string; message: string } | null;
  scheduleReview?: boolean;
  acceptingTrades: boolean;
  matchState?: string;
  lineups?: ({ name: string }[] | null)[];
  state: null | {
    phase: string;
    distributed?: boolean;
    outcome: "yes" | "no" | "void" | null;
    volume: string;
    feeBps: number;
    reserves: [string, string];
    cutoff: string;
  };
};
type Price = { tokens: string; cash: string; fee: string };
type Prepared = {
  price: Price;
  transaction: string;
  lastValidBlockHeight: number;
};
type Review = Omit<Prepared, "price"> & {
  price?: Price;
  claimAmount?: string;
  teamShare?: boolean;
  account: Account;
  wallet: Account["wallet"]["accounts"][number];
  limit: string;
  expires: number;
};
const unit = 1000000n;
async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok)
    throw new AuthError(
      typeof data.error?.message === "string"
        ? data.error.message
        : "Market unavailable",
      response.status,
    );
  return data;
}
export function FixtureMarket({
  id,
  slots,
  preMatch,
  desk = false,
}: {
  id: string;
  slots: PublicSlot[];
  preMatch: boolean;
  desk?: boolean;
}) {
  const base = "/api/matches/" + id + "/market",
    storage = "fixture-trade:" + id;
  const [market, setMarket] = useState<Market | null>(null),
    [side, setSide] = useState(0),
    [direction, setDirection] = useState<"buy" | "sell">("buy"),
    [amount, setAmount] = useState("");
  const [now, setNow] = useState(0);
  const [review, setReview] = useState<Review | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [verification, setVerification] = useState<{
      step: "needed" | "active";
      wasClaim: boolean;
      teamShare: boolean;
      wallet?: string;
      email?: string;
    } | null>(null);
  const [position, setPosition] = useState<Position>(null);
  const [loadStatus, setLoadStatus] = useState("loading");
  const [pending, setPending] = useState<PendingTrade | null>(null),
    [signature, setSignature] = useState(""),
    [refresh, setRefresh] = useState(0);
  const working = useRef(false);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const m = await request<Market>(base);
        if (active) {
          setNow(Date.now());
          setMarket(m);
          setLoadStatus("ready");
        }
      } catch (error) {
        if (active) {
          setMarket(null);
          setLoadStatus(
            error instanceof AuthError && error.status === 404
              ? "missing"
              : "error",
          );
        }
      }
    };
    void load();
    const timer = setInterval(load, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [base, refresh]);
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const saved = sessionStorage.getItem(storage);
        if (saved) {
          const tx = JSON.parse(saved) as PendingTrade;
          setPending(tx);
          setSignature(tx.signature);
        }
      } catch {}
    }, 0);
    return () => clearTimeout(timer);
  }, [storage]);
  useEffect(() => {
    if (!pending) return;
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const status = await (
          await import("@/lib/market-wallet")
        ).tradeStatus(pending!);
        if (!active) return;
        if (status !== "pending") {
          setMessage(
            status === "confirmed"
              ? pending?.claim
                ? "Claim confirmed."
                : "Trade confirmed."
              : status === "expired"
                ? "Transaction expired. Review a new quote."
                : "Transaction failed. Review a new quote.",
          );
          setPending(null);
          setRefresh((n) => n + 1);
          // A refresh can recheck the confirmed claim and restore its receipt.
          if (!(status === "confirmed" && pending?.claim))
            sessionStorage.removeItem(storage);
          return;
        }
      } catch {
        /* Keep the signature available during an RPC outage. */
      }
      if (active) timer = setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [pending, storage]);
  useEffect(() => {
    if (!review) return;
    const timeout = setTimeout(
      () => {
        setReview(null);
        setMessage("Quote expired. Review a new quote.");
      },
      Math.max(0, review.expires * 1000 - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [review]);
  const state = market?.state;
  const open =
    !!state &&
    preMatch &&
    market.acceptingTrades &&
    state.phase === "open" &&
    Number(state.cutoff) * 1000 > now;
  const hasMarket = !!state;
  useEffect(() => {
    if (!desk || !hasMarket) return;
    let active = true;
    let reading = false;
    async function load() {
      if (reading) return;
      reading = true;
      try {
        const account = await authRequest<Account>("me");
        const wallet = account.wallet.accounts.find(
          (w) => w.network === "devnet",
        );
        const value =
          wallet && account.wallet.state === "ready"
            ? await request<{ cash: string; yes: string; no: string }>(
                base + "/position",
                { walletAccountId: wallet.id },
              )
            : "error";
        if (active) setPosition(value);
      } catch (error) {
        if (active)
          setPosition(
            error instanceof AuthError && error.status === 401
              ? "guest"
              : "error",
          );
      } finally {
        reading = false;
      }
    }
    void load();
    const timer = setInterval(load, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [base, desk, hasMarket, refresh]);
  const claimable = state?.phase === "settled" && !!state.outcome;
  const voided = claimable && state.outcome === "void";
  const cancellationPending = market?.matchState === "cancelled" && !claimable;
  function reset() {
    setReview(null);
    setMessage("");
    setVerification(null);
    setSignature("");
  }
  async function act(
    teamShare = false,
    verified?: { wallet?: string; wasClaim: boolean },
  ) {
    if (working.current || pending) return;
    if (
      (!open && !claimable) ||
      !state ||
      (verified && verified.wasClaim !== claimable)
    ) {
      setVerification(null);
      setMessage("Market status changed. Check the fixture before continuing.");
      return;
    }
    working.current = true;
    setBusy(true);
    setMessage("");
    setVerification(null);
    let broadcast = false;
    try {
      if (
        !verified &&
        review &&
        !!review.teamShare === teamShare &&
        !!review.claimAmount === claimable
      ) {
        if (Date.now() >= review.expires * 1000)
          throw new Error("Quote expired. Review a new quote.");
        setReview(null);
        const { submitTrade } = await import("@/lib/market-wallet");
        await submitTrade(
          review.account,
          review.wallet,
          review.transaction,
          review.lastValidBlockHeight,
          (tx) => {
            tx.claim = !!review.claimAmount;
            sessionStorage.setItem(storage, JSON.stringify(tx));
            broadcast = true;
            setPending(tx);
            setSignature(tx.signature);
          },
        );
      } else {
        const account = await authRequest<Account>("me");
        const wallet = account.wallet.accounts.find(
          (w) => w.network === "devnet",
        );
        if (!wallet || account.wallet.state !== "ready")
          throw new Error(
            "A ready Devnet wallet is required. Check your account.",
          );
        if (verified?.wallet && wallet.address !== verified.wallet)
          throw new Error(
            "You verified a different wallet. Review the ticket again.",
          );
        if (claimable) {
          const claim = await request<
            Omit<Prepared, "price"> & { amount: string }
          >(base + (teamShare ? "/team-claim" : "/claim"), {
            walletAccountId: wallet.id,
          });
          setReview({
            ...claim,
            claimAmount: claim.amount,
            teamShare,
            account,
            wallet,
            expires: Math.floor(Date.now() / 1000) + 45,
            limit: claim.amount,
          });
          return;
        }
        if (!/^\d{1,14}(\.\d{1,6})?$/.test(amount))
          throw new Error("Enter an amount with up to six decimal places.");
        const [whole, fraction = ""] = amount.split(".");
        const gross = (
          BigInt(whole) * unit +
          BigInt(fraction.padEnd(6, "0"))
        ).toString();
        if (gross === "0")
          throw new Error("Enter an amount greater than zero.");
        const order = { side: side === 0 ? "yes" : "no", direction, gross };
        const quote = await request<Price>(
          base + "/quote?" + new URLSearchParams(order),
        );
        const expires = Math.min(
          Math.floor(Date.now() / 1000) + 45,
          Number(state.cutoff),
        );
        const prepared = await request<Prepared>(base + "/transaction", {
          ...order,
          walletAccountId: wallet.id,
          limit: quote.tokens,
          expiry: String(expires),
        });
        setReview({
          ...prepared,
          account,
          wallet,
          limit: quote.tokens,
          expires,
        });
      }
    } catch (e) {
      if (!broadcast) {
        setReview(null);
        setMessage(e instanceof Error ? e.message : "Trade unavailable.");
        if (
          e instanceof WalletVerificationRequired ||
          (e instanceof AuthError && e.status === 401)
        ) {
          setVerification({
            step: "needed",
            teamShare,
            wasClaim: claimable,
            wallet: review?.wallet.address ?? verified?.wallet,
            email: review?.account.user?.email,
          });
          setMessage("Verify your wallet to review a fresh quote.");
        }
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  if (
    !state &&
    !market?.opening &&
    !market?.lineups?.some(Boolean) &&
    !pending &&
    !message &&
    !signature
  )
    return desk ? (
      <p role="status">
        {loadStatus === "loading"
          ? "Loading market…"
          : loadStatus === "error"
            ? "Market data is temporarily unavailable. Retrying…"
            : "This fixture has no market yet."}
      </p>
    ) : null;
  const names = [0, 1].map(
    (i) =>
      slots.find((slot) => slot.teamId === market?.teams[i])?.name ??
      (i ? "NO" : "YES"),
  );
  const selected = names[side];
  const reserves = state?.reserves.map(BigInt) ?? [1n, 1n],
    total = reserves[0] + reserves[1];
  const yes =
    total > 0n ? Number((reserves[1] * 1000n + total / 2n) / total) / 10 : null;
  const odds =
    yes === null
      ? ["—", "—"]
      : [yes + "%", Number((100 - yes).toFixed(1)) + "%"];
  return (
    <section
      className="fixture-market public-detail-section"
      aria-label="Fixture market"
    >
      <div className="public-section-heading">
        <h2>{desk ? "Market overview" : "Fixture market"}</h2>
        <span>Devnet · Test USDC</span>
      </div>
      {!desk && state && (
        <Link className={styles.deskLink} href={`/matches/${id}/trade`}>
          Open trader view <span aria-hidden="true">↗</span>
        </Link>
      )}
      {market?.opening && (
        <p role="status">
          {market.opening.message}
          {market.opening.message === "Scheduled to open" && (
            <>
              {" "}
              ·{" "}
              <time dateTime={market.opening.opensAt}>
                {new Date(market.opening.opensAt).toLocaleString()}
              </time>
            </>
          )}
        </p>
      )}
      {market?.scheduleReview && state && (
        <p role="status">
          Fixture rescheduled. Market cutoff under review ·{" "}
          {new Date(Number(state.cutoff) * 1000).toLocaleString()}
        </p>
      )}
      {!voided && !cancellationPending && market?.lineups?.some(Boolean) && (
        <details>
          <summary>Team fee split</summary>
          <p>
            After the prize pool contribution, the winning lineup shares the
            team fee equally.
          </p>
          {market.lineups.map(
            (members, i) =>
              members && (
                <p key={market.teams[i]}>
                  <strong>
                    {slots.find((s) => s.teamId === market.teams[i])?.name}
                  </strong>{" "}
                  · {members.map((p) => p.name).join(", ")} ·{" "}
                  {members.length === 1
                    ? "Full team share"
                    : "1/" + members.length + " each"}
                </p>
              ),
          )}
        </details>
      )}
      {state && (
        <>
          {desk && (
            <MarketOverview
              names={names}
              odds={odds}
              status={claimable ? state.outcome : null}
              yes={yes}
              volume={format(state.volume)}
              feeBps={state.feeBps}
              cutoff={state.cutoff}
            />
          )}
          {!desk && (
            <p className="market-volume">
              Volume {format(state.volume)} Test USDC
            </p>
          )}
          <div className={desk ? styles.workspace : undefined}>
            <div className={desk ? styles.panel : undefined}>
              {desk && <h3>Trade ticket</h3>}
              {verification?.step === "active" ? (
                <AuthForm
                  walletVerification={{
                    email: verification.email,
                    onCancel: reset,
                    onVerified: () => {
                      setRefresh((n) => n + 1);
                      void act(verification.teamShare, verification);
                    },
                  }}
                />
              ) : (
                <fieldset
                  disabled={busy || !!pending || !!verification}
                  className="market-fields"
                >
                  <legend className="sr-only">Trade outcome tokens</legend>
                  {!claimable && !cancellationPending && (
                    <div className="market-options">
                      {[0, 1].map((i) => (
                        <button
                          type="button"
                          key={i}
                          aria-pressed={side === i}
                          onClick={() => {
                            reset();
                            setSide(i);
                          }}
                        >
                          {names[i]} <strong>{odds[i]}</strong>
                        </button>
                      ))}
                    </div>
                  )}
                  {open ? (
                    <>
                      <div className="market-options market-direction">
                        {(["buy", "sell"] as const).map((d) => (
                          <button
                            type="button"
                            key={d}
                            aria-pressed={direction === d}
                            onClick={() => {
                              reset();
                              setDirection(d);
                            }}
                          >
                            {d === "buy" ? "Buy" : "Sell"}
                          </button>
                        ))}
                      </div>
                      <label>
                        {direction === "buy"
                          ? "Spend before fees"
                          : "Sell for, before fees"}{" "}
                        (Test USDC)
                        <input
                          inputMode="decimal"
                          value={amount}
                          placeholder="0.00"
                          maxLength={21}
                          onChange={(e) => {
                            reset();
                            setAmount(e.target.value);
                          }}
                        />
                      </label>
                      {review?.price && (
                        <dl className="market-summary">
                          <div>
                            <dt>
                              {selected} tokens{" "}
                              {direction === "buy"
                                ? "received (minimum)"
                                : "sold (maximum)"}
                            </dt>
                            <dd>{format(review.limit)}</dd>
                          </div>
                          <div>
                            <dt>Trading fee</dt>
                            <dd>{format(review.price.fee)} Test USDC</dd>
                          </div>
                          <div>
                            <dt>
                              {direction === "buy"
                                ? "Total cost"
                                : "You receive"}
                            </dt>
                            <dd>{format(review.price.cash)} Test USDC</dd>
                          </div>
                        </dl>
                      )}
                      <button
                        className="button"
                        disabled={!amount || !!pending || busy}
                        type="button"
                        onClick={() => void act()}
                      >
                        {busy
                          ? "Processing…"
                          : review
                            ? "Confirm " + direction + " with Turnkey"
                            : "Review trade"}
                      </button>
                    </>
                  ) : claimable ? (
                    <>
                      <p>
                        {voided
                          ? "Match cancelled. Each YES or NO token redeems for 0.5 Test USDC. You can also reclaim your trading fees."
                          : `${slots.find((s) => s.teamId === market?.teams[state.outcome === "yes" ? 0 : 1])?.name ?? (state.outcome === "yes" ? "YES" : "NO")} won.`}
                      </p>
                      {review?.claimAmount && (
                        <p>
                          You receive {format(review.claimAmount)} Test USDC.
                        </p>
                      )}
                      <button
                        className="button"
                        type="button"
                        disabled={busy || !!pending}
                        onClick={() => void act()}
                      >
                        {busy
                          ? "Processing…"
                          : review?.claimAmount && !review.teamShare
                            ? "Confirm claim with Turnkey"
                            : voided
                              ? "Claim refund"
                              : "Claim"}
                      </button>
                      {!voided &&
                        state.distributed &&
                        market?.lineups?.[state.outcome === "yes" ? 0 : 1]
                          ?.length && (
                          <button
                            className="button secondary"
                            type="button"
                            disabled={busy || !!pending}
                            onClick={() => void act(true)}
                          >
                            {review?.teamShare
                              ? "Confirm team share with Turnkey"
                              : "Claim team share"}
                          </button>
                        )}
                    </>
                  ) : cancellationPending ? (
                    <p>
                      Match cancelled. Refunds open after settlement review.
                    </p>
                  ) : (
                    <p>
                      Trading{" "}
                      {state.phase === "open"
                        ? "closed"
                        : state.phase.replace("_", " ")}
                      .
                    </p>
                  )}
                </fieldset>
              )}
              {verification?.step === "needed" && (
                <button
                  type="button"
                  className="button"
                  onClick={() =>
                    setVerification({ ...verification, step: "active" })
                  }
                >
                  Verify to continue
                </button>
              )}
            </div>
            {desk && (
              <WalletPosition
                names={names}
                position={position}
                onVerified={() => setRefresh((n) => n + 1)}
                ticketBusy={!!verification || !!review || busy || !!pending}
              />
            )}
          </div>
        </>
      )}
      <div role="status">
        {pending ? "Checking Devnet confirmation…" : message}
      </div>
      {signature && (
        <a
          href={
            "https://explorer.solana.com/tx/" + signature + "?cluster=devnet"
          }
          target="_blank"
          rel="noreferrer"
        >
          View transaction
        </a>
      )}
    </section>
  );
}
