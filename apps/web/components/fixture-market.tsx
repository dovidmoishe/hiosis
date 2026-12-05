"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { authRequest, AuthError, type Account } from "@/lib/auth-client";
import type { PublicSlot } from "@/lib/public-types";
import type { PendingTrade } from "@/lib/market-wallet";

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
function format(raw: string) {
  const n = BigInt(raw),
    fraction = (n % unit).toString().padStart(6, "0").replace(/0+$/, "");
  return (n / unit).toLocaleString("en-US") + (fraction ? "." + fraction : "");
}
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
}: {
  id: string;
  slots: PublicSlot[];
  preMatch: boolean;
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
    [login, setLogin] = useState(false);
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
        }
      } catch {
        if (active) setMarket(null);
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
  const claimable = state?.phase === "settled" && !!state.outcome;
  const voided = claimable && state.outcome === "void";
  const cancellationPending = market?.matchState === "cancelled" && !claimable;
  function reset() {
    setReview(null);
    setMessage("");
    setLogin(false);
    setSignature("");
  }
  async function act(teamShare = false) {
    if (working.current || pending || (!open && !claimable) || !state) return;
    working.current = true;
    setBusy(true);
    setMessage("");
    setLogin(false);
    let broadcast = false;
    try {
      if (review && !!review.teamShare === teamShare) {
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
        setLogin(e instanceof AuthError && e.status === 401);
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
    return null;
  const selected =
    slots.find((s) => s.teamId === market?.teams[side])?.name ??
    (side ? "NO" : "YES");
  const reserves = state?.reserves.map(BigInt) ?? [1n, 1n],
    total = reserves[0] + reserves[1];
  const yes = Number((reserves[1] * 1000n + total / 2n) / total) / 10;
  return (
    <section
      className="fixture-market public-detail-section"
      aria-label="Fixture market"
    >
      <div className="public-section-heading">
        <h2>Fixture market</h2>
        <span>Devnet · Test USDC</span>
      </div>
      {market?.opening && <p role="status">{market.opening.message}{market.opening.message === "Scheduled to open" && <> · <time dateTime={market.opening.opensAt}>{new Date(market.opening.opensAt).toLocaleString()}</time></>}</p>}
      {market?.scheduleReview && state && <p role="status">Fixture rescheduled. Market cutoff under review · {new Date(Number(state.cutoff) * 1000).toLocaleString()}</p>}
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
          <p className="market-volume">
            Volume {format(state.volume)} Test USDC
          </p>
          <fieldset disabled={busy || !!pending} className="market-fields">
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
                    {slots.find((s) => s.teamId === market?.teams[i])?.name ??
                      (i ? "NO" : "YES")}{" "}
                    <strong>{Number((i ? 100 - yes : yes).toFixed(1))}%</strong>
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
                        {direction === "buy" ? "Total cost" : "You receive"}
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
                  <p>You receive {format(review.claimAmount)} Test USDC.</p>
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
              <p>Match cancelled. Refunds open after settlement review.</p>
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
      {login && (
        <Link href="/sign-in">
          {claimable ? "Sign in to claim" : "Sign in to trade"}
        </Link>
      )}
    </section>
  );
}
