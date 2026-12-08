import { useState } from "react";
import { AuthForm } from "./auth-form";
import styles from "./trade-view.module.css";

export type Position =
  | {
      cash: string;
      yes: string;
      no: string;
      payout?: string;
      playerShare?: string;
    }
  | "guest"
  | "error"
  | null;
export function format(raw: string) {
  const unit = 1000000n;
  const n = BigInt(raw),
    fraction = (n % unit).toString().padStart(6, "0").replace(/0+$/, "");
  return (n / unit).toLocaleString("en-US") + (fraction ? "." + fraction : "");
}

export function MarketOverview({
  names,
  odds,
  status,
  yes,
  volume,
  feeBps,
  cutoff,
}: {
  names: string[];
  odds: string[];
  status: "yes" | "no" | "void" | null;
  yes: number | null;
  volume: string;
  feeBps: number;
  cutoff: string;
}) {
  const closes = new Date(Number(cutoff) * 1000);
  return (
    <div className={styles.overview}>
      <div className={styles.odds}>
        <div className={styles.outcomes}>
          {(["yes", "no"] as const).map((side, i) => (
            <div key={side}>
              <small>
                {side.toUpperCase()} · {names[i]}
              </small>
              <strong>
                {status === null
                  ? odds[i]
                  : status === "void"
                    ? "Void"
                    : status === side
                      ? "Won"
                      : "Lost"}
              </strong>
            </div>
          ))}
        </div>
        {!status && yes !== null && (
          <div className={styles.track} aria-hidden="true">
            <i style={{ width: yes + "%" }} />
          </div>
        )}
      </div>
      <dl className={styles.stats}>
        <div>
          <dt>Volume</dt>
          <dd>{volume} Test USDC</dd>
        </div>
        <div>
          <dt>Trading fee</dt>
          <dd>{feeBps / 100}%</dd>
        </div>
        <div>
          <dt>Trading cutoff</dt>
          <dd>
            <time dateTime={closes.toISOString()}>
              {closes.toLocaleString(undefined, {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
                timeZoneName: "short",
              })}
            </time>
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function WalletPosition({
  names,
  position,
  onVerified,
  ticketBusy,
}: {
  names: string[];
  position: Position;
  onVerified: () => void;
  ticketBusy: boolean;
}) {
  const [signingIn, setSigningIn] = useState(false);
  return (
    <aside className={styles.panel} aria-label="Your position">
      <h3>Your position</h3>
      {position === "guest" ? (
        signingIn && !ticketBusy ? (
          <AuthForm
            walletVerification={{
              onVerified: () => {
                setSigningIn(false);
                onVerified();
              },
              onCancel: () => setSigningIn(false),
            }}
          />
        ) : (
          <button
            type="button"
            className="button secondary"
            disabled={ticketBusy}
            onClick={() => setSigningIn(true)}
          >
            Sign in to see balances
          </button>
        )
      ) : position && typeof position === "object" ? (
        <dl className={styles.holdings}>
          <div>
            <dt>Available balance</dt>
            <dd>{format(position.cash)} Test USDC</dd>
          </div>
          {(["yes", "no"] as const).map((side, i) => (
            <div key={side}>
              <dt>
                {side.toUpperCase()} · {names[i]}
              </dt>
              <dd>{format(position[side])} tokens</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p>
          {position === "error"
            ? "Wallet balances unavailable."
            : "Loading balances…"}
        </p>
      )}
    </aside>
  );
}
