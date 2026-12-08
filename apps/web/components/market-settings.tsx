"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { competitionRequest, message } from "@/lib/competition-client";

type PrizePayment = {
  status: string;
  reason: string | null;
  signature: string | null;
  amounts: string[] | null;
  recipients: { position: number; team: string; wallet: string }[] | null;
};

type Settings = {
  enabled: boolean;
  leadHours: number;
  seed: number;
  budget: number;
  committed: string;
  issue?: string | null;
  reviews: { id: string; ordinal: number; cutoff: string }[];
};

export function MarketSettings({ id }: { id: string }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [prize, setPrize] = useState<PrizePayment | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    competitionRequest<{
      automation: Settings | null;
      prizePayment: PrizePayment | null;
    }>("competitions", "manage/" + id)
      .then(({ automation, prizePayment }) => {
        if (active) {
          setSettings(automation);
          setPrize(prizePayment);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (active) setNotice(message(e));
      });
    return () => {
      active = false;
    };
  }, [id]);
  return (
    <details className="catalogue-profile fixture-settings">
      <summary>Fixture markets</summary>
      {!loaded && !notice && <p role="status">Loading settings…</p>}
      {loaded && (
        <form
          className="fixture-settings-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            setBusy(true);
            try {
              const saved = await competitionRequest<Settings>(
                "competitions",
                "market-settings",
                {
                  id,
                  enabled: data.has("enabled"),
                  leadHours: Number(data.get("leadHours")),
                  seed: Number(data.get("seed")),
                  budget: Number(data.get("budget")),
                },
              );
              setSettings(saved);
              setNotice("Market settings saved.");
            } catch (error) {
              setNotice(message(error));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="fixture-switch">
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={settings?.enabled}
            />{" "}
            Open fixture markets automatically
          </label>
          <div className="fixture-funding">
            <label>
              Open before match
              <select name="leadHours" defaultValue={settings?.leadHours ?? 72}>
                <option value="72">3 days</option>
                <option value="48">2 days</option>
              </select>
            </label>
            <label>
              Seed per fixture · Test USDC
              <input
                type="number"
                name="seed"
                required
                min="1"
                max="2147483647"
                step="1"
                defaultValue={settings?.seed}
              />
            </label>
            <label>
              Tournament budget · Test USDC
              <input
                type="number"
                name="budget"
                required
                min="1"
                max="2147483647"
                step="1"
                defaultValue={settings?.budget}
              />
            </label>
          </div>
          <div className="fixture-save">
            {settings && (
              <p>
                {Number(settings.committed).toLocaleString()} Test USDC
                committed
                {settings.issue && " · " + settings.issue}
              </p>
            )}
            {settings?.reviews.map((review) => (
              <p key={review.id}>
                <Link href={`/matches/${review.id}`}>
                  Match {review.ordinal}
                </Link>{" "}
                · Rescheduled after funding. Original cutoff{" "}
                {new Date(review.cutoff).toLocaleString()}.
              </p>
            ))}
            <button className="button" disabled={busy}>
              {busy ? "Saving…" : "Save market settings"}
            </button>
          </div>
        </form>
      )}
      {prize && (
        <section className="fixture-purse" aria-label="Tournament prize payout">
          <h3>Tournament prize payout</h3>
          <p>
            {prize.status === "paid"
              ? `Paid to ${prize.recipients?.length} team owner${prize.recipients?.length === 1 ? "" : "s"}`
              : (prize.reason ?? "Confirming payment")}
          </p>
          {prize.status === "paid" && (
            <>
              <ol>
                {prize.recipients?.map((r, i) => (
                  <li key={r.team}>
                    <Link href={`/teams/${r.team}`}>
                      Team in place {r.position}
                    </Link>
                    <strong>
                      {formatPrize(prize.amounts![i])} <small>Test USDC</small>
                    </strong>
                  </li>
                ))}
              </ol>
              <a
                href={`https://explorer.solana.com/tx/${prize.signature}?cluster=devnet`}
              >
                View payout receipt
              </a>
            </>
          )}
        </section>
      )}
      {notice && <p role="status">{notice}</p>}
    </details>
  );
}

function formatPrize(units: string) {
  const amount = BigInt(units);
  return (
    (amount / 1000000n).toString() +
    "." +
    String(amount % 1000000n).padStart(6, "0")
  );
}
