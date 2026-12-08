"use client";
import Link from "next/link";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  authRequest,
  AuthError,
  WalletVerificationRequired,
  type Account,
} from "@/lib/auth-client";
import type { PublicSlot } from "@/lib/public-types";
import { fetchJson } from "@/lib/catalogue-client";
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
  replayRequired?: boolean;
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
const slippage = 1n;
async function request<T>(url: string, body?: unknown): Promise<T> {
  const { response, data } = await fetchJson<T>(url, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok)
    throw new AuthError(
      typeof data.error?.message === "string"
        ? data.error.message
        : "Market unavailable",
      response.status,
    );
  return data;
}
class SignedOut extends Error {}
function TransactionDialog({
  title,
  children,
  dismiss,
}: {
  title: string;
  children: ReactNode;
  dismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={heading}
      className={styles.dialog}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <h2 id={heading}>{title}</h2>
      {children}
    </dialog>
  );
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
    } | null>(null),
    [signedOut, setSignedOut] = useState(false);
  const [position, setPosition] = useState<Position>(null);
  const [loadStatus, setLoadStatus] = useState("loading"),
    [reconnecting, setReconnecting] = useState(false);
  const [pending, setPending] = useState<PendingTrade | null>(null),
    [receipt, setReceipt] = useState<PendingTrade | null>(null),
    [signature, setSignature] = useState(""),
    [refresh, setRefresh] = useState(0);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const receiptButton = useRef<HTMLButtonElement>(null);
  const working = useRef(false);
  useEffect(() => {
    let active = true,
      loading = false;
    const load = async () => {
      // Skip a tick while a request is in flight so an older response cannot land last.
      if (loading) return;
      loading = true;
      try {
        const m = await request<Market>(base);
        if (active) {
          setNow(Date.now());
          setMarket(m);
          setLoadStatus("ready");
          setReconnecting(false);
        }
      } catch (error) {
        if (!active) return;
        if (error instanceof AuthError && error.status === 404) {
          setMarket(null);
          setLoadStatus("missing");
        } else {
          setReconnecting(true);
          setLoadStatus((s) => (s === "ready" ? s : "error"));
        }
      } finally {
        loading = false;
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
          if (status === "confirmed" && pending) {
            setReceipt(pending);
            setReceiptOpen(
              sessionStorage.getItem(storage + ":dismissed") !==
                pending.signature,
            );
          }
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
    if ((!desk && state?.phase !== "settled") || !hasMarket) return;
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
            ? await request<Extract<Position, { cash: string }>>(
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
  }, [base, desk, hasMarket, refresh, state?.phase]);
  const claimable = state?.phase === "settled" && !!state.outcome;
  const voided = claimable && state.outcome === "void";
  const cancellationPending = market?.matchState === "cancelled" && !claimable;
  function reset() {
    setReview(null);
    setMessage("");
    setVerification(null);
    setSignedOut(false);
    setSignature("");
    setReceipt(null);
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
      setReview(null);
      setMessage("Market status changed. Check the fixture before continuing.");
      return;
    }
    setReceipt(null);
    setSignature("");
    working.current = true;
    setBusy(true);
    setMessage("");
    setVerification(null);
    setSignedOut(false);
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
            tx.amount = review.claimAmount;
            tx.teamShare = teamShare;
            sessionStorage.setItem(storage, JSON.stringify(tx));
            broadcast = true;
            setPending(tx);
            setSignature(tx.signature);
          },
        );
      } else {
        const account = await authRequest<Account>("me").catch((error) => {
          if (error instanceof AuthError && error.status === 401)
            throw new SignedOut();
          throw error;
        });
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
        const tokens = BigInt(quote.tokens);
        const limit = (
          direction === "buy"
            ? (tokens * (100n - slippage)) / 100n
            : (tokens * (100n + slippage) + 99n) / 100n
        ).toString();
        const prepared = await request<Prepared>(base + "/transaction", {
          ...order,
          walletAccountId: wallet.id,
          limit,
          expiry: String(expires),
        });
        const received = BigInt(prepared.price.tokens);
        if (
          direction === "buy"
            ? received < BigInt(limit)
            : received > BigInt(limit)
        )
          throw new Error("Price moved. Review a new quote.");
        setReview({ ...prepared, account, wallet, limit, expires });
      }
    } catch (e) {
      if (e instanceof Error && e.name === "TradeRejected") {
        broadcast = false;
        sessionStorage.removeItem(storage);
        setPending(null);
        setSignature("");
      }
      if (!broadcast) {
        setReview(null);
        setMessage(e instanceof Error ? e.message : "Trade unavailable.");
        if (e instanceof SignedOut) {
          setSignedOut(true);
          setMessage(
            "Sign in to trade. New here? Create an account to get a Devnet wallet.",
          );
        } else if (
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
  const holding = position && typeof position === "object" ? position : null;
  const redeemable =
    holding?.payout ??
    (holding && state?.outcome && state.outcome !== "void"
      ? holding[state.outcome]
      : undefined);
  const playerOnly =
    redeemable === "0" && !!holding?.playerShare && holding.playerShare !== "0";
  const paidAmount =
    receipt?.claim &&
    message === "Claim confirmed." &&
    !review &&
    !playerOnly &&
    redeemable === "0"
      ? receipt.amount
      : undefined;
  const payoutAmount =
    review?.claimAmount ??
    pending?.amount ??
    paidAmount ??
    (playerOnly ? holding?.playerShare : redeemable);
  const emptyPayout = payoutAmount === "0" && !paidAmount;
  const statusText = pending ? "Checking Devnet confirmation…" : message;
  const confirmed = receipt && !pending && message.endsWith(" confirmed.");
  const transactionLink = signature && (
    <a
      href={"https://explorer.solana.com/tx/" + signature + "?cluster=devnet"}
      target="_blank"
      rel="noreferrer"
    >
      View transaction
    </a>
  );
  function dismissReceipt() {
    setReceiptOpen(false);
    if (receipt)
      sessionStorage.setItem(storage + ":dismissed", receipt.signature);
    requestAnimationFrame(() => receiptButton.current?.focus());
  }
  const feedback = confirmed ? (
    <button
      type="button"
      className={styles.receiptButton}
      ref={receiptButton}
      onClick={() => setReceiptOpen(true)}
    >
      View receipt
    </button>
  ) : (
    (statusText || signature) && (
      <div className={styles.feedback} role="status">
        {statusText}
        {transactionLink}
      </div>
    )
  );
  const fees = !voided &&
    !cancellationPending &&
    market?.lineups?.some(Boolean) && (
      <details>
        <summary>Team fee split</summary>
        <p>
          After the prize pool contribution, the winning lineup shares the team
          fee equally.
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
    );
  return (
    <section
      className={
        desk
          ? "fixture-market public-detail-section"
          : "fixture-market watch-market"
      }
      aria-label="Fixture market"
    >
      <div className="public-section-heading">
        <h2>{desk ? "Market overview" : "Prediction market"}</h2>
        {desk || !state ? (
          <span>Devnet · Test USDC</span>
        ) : (
          <Link className={styles.deskLink} href={`/matches/${id}/trade`}>
            Open trader view <span aria-hidden="true">↗</span>
          </Link>
        )}
      </div>
      {reconnecting && market && (
        <p role="status" className="public-review-note">
          Reconnecting…
        </p>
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
      {desk && fees}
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
          <div className={desk ? styles.workspace : undefined}>
            <div className={desk ? styles.panel : undefined}>
              {desk && <h3>{claimable ? "Payout" : "Trade ticket"}</h3>}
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
                  className={
                    claimable && !desk
                      ? "market-fields watch-claim"
                      : "market-fields"
                  }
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
                      <button
                        className="button"
                        disabled={!amount || !!pending || busy}
                        type="button"
                        onClick={() => void act()}
                      >
                        {busy ? "Processing…" : "Review trade"}
                      </button>
                    </>
                  ) : claimable ? (
                    <>
                      <div className={styles.payout}>
                        <span>
                          {paidAmount
                            ? "Received in your wallet"
                            : review?.teamShare || playerOnly
                              ? "Player share"
                              : voided
                                ? "Refund"
                                : emptyPayout
                                  ? "Your position"
                                  : desk
                                    ? "Winning position"
                                    : "Test USDC · Devnet"}
                        </span>
                        {emptyPayout ? (
                          <strong>Nothing to claim</strong>
                        ) : payoutAmount !== undefined ? (
                          <strong>
                            {format(payoutAmount)} <small>Test USDC</small>
                          </strong>
                        ) : (
                          <strong>
                            {voided
                              ? "Refund available"
                              : desk
                                ? names[state.outcome === "yes" ? 0 : 1] +
                                  " won"
                                : "Payouts available"}
                          </strong>
                        )}
                        {voided && !review && !paidAmount && !emptyPayout && (
                          <small>
                            0.5 per token, plus refundable trading fees.
                          </small>
                        )}
                      </div>
                      {redeemable !== "0" && !review?.teamShare && (
                        <button
                          className="button"
                          type="button"
                          disabled={busy || !!pending}
                          onClick={() => void act()}
                        >
                          {busy
                            ? "Processing…"
                            : voided
                              ? "Claim refund"
                              : !desk && redeemable === undefined
                                ? "Check payout"
                                : "Claim"}
                        </button>
                      )}
                      {!voided &&
                        !!holding?.playerShare &&
                        holding.playerShare !== "0" &&
                        !(
                          receipt?.claim &&
                          receipt.teamShare &&
                          message === "Claim confirmed."
                        ) &&
                        (!review || review.teamShare) &&
                        state.distributed &&
                        market?.lineups?.[state.outcome === "yes" ? 0 : 1]
                          ?.length && (
                          <button
                            className={
                              playerOnly ? "button" : "button secondary"
                            }
                            type="button"
                            disabled={busy || !!pending}
                            onClick={() => void act(true)}
                          >
                            Claim team share
                          </button>
                        )}
                    </>
                  ) : cancellationPending ? (
                    <p>
                      Match cancelled. Refunds open after settlement review.
                    </p>
                  ) : (
                    <p>
                      {state.phase === "proposed"
                        ? "Result received. Payouts open after the challenge period."
                        : market?.replayRequired
                          ? "Draw. Your position carries into the replay. Trading stays closed."
                          : state.phase === "closed"
                            ? "Trading closed. Waiting for the final result."
                            : "Trading closed."}
                    </p>
                  )}
                </fieldset>
              )}
              {feedback}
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
              {signedOut && (
                <div className={styles.dialogActions}>
                  <Link
                    className="button"
                    href={{
                      pathname: "/sign-in",
                      query: { next: desk ? `/matches/${id}/trade` : `/matches/${id}` },
                    }}
                  >
                    Sign in
                  </Link>
                  <Link className="button secondary" href="/sign-up">
                    Create account
                  </Link>
                </div>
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
      {!desk && state && (
        <details className="watch-market-details">
          <summary>Market details</summary>
          <div>
            <p>Volume · {format(state.volume)} Test USDC</p>
            {fees}
          </div>
        </details>
      )}
      {!state && feedback}
      {review && (
        <TransactionDialog
          title={
            review.price
              ? direction === "buy"
                ? "Review buy"
                : "Review sell"
              : review.teamShare
                ? "Review player share"
                : voided
                  ? "Review refund"
                  : "Review claim"
          }
          dismiss={() => setReview(null)}
        >
          {review?.price && (
            <dl className="market-summary">
              <div>
                <dt>
                  {selected} tokens {direction === "buy" ? "received" : "sold"}
                </dt>
                <dd>{format(review.price.tokens)}</dd>
              </div>
              <div>
                <dt>
                  {direction === "buy" ? "Minimum received" : "Maximum sold"} ·{" "}
                  {String(slippage)}% slippage tolerance
                </dt>
                <dd>{format(review.limit)}</dd>
              </div>
              <div>
                <dt>Trading fee</dt>
                <dd>{format(review.price.fee)} Test USDC</dd>
              </div>
              <div>
                <dt>{direction === "buy" ? "Total cost" : "You receive"}</dt>
                <dd>{format(review.price.cash)} Test USDC</dd>
              </div>
            </dl>
          )}
          {review.claimAmount && <p>{format(review.claimAmount)} Test USDC</p>}
          <div className={styles.dialogActions}>
            <button
              className="button secondary"
              type="button"
              onClick={() => setReview(null)}
            >
              Cancel
            </button>
            <button
              className="button"
              type="button"
              disabled={busy || !!pending}
              onClick={() => void act(!!review.teamShare)}
            >
              Confirm{" "}
              {review.price
                ? direction
                : review.teamShare
                  ? "team share"
                  : "claim"}{" "}
              with Turnkey
            </button>
          </div>
        </TransactionDialog>
      )}
      {confirmed && receiptOpen && (
        <TransactionDialog title={message} dismiss={dismissReceipt}>
          {receipt.amount && <p>{format(receipt.amount)} Test USDC received</p>}
          <div className={styles.dialogActions}>
            {transactionLink}
            <button type="button" className="button" onClick={dismissReceipt}>
              Done
            </button>
          </div>
        </TransactionDialog>
      )}
    </section>
  );
}
