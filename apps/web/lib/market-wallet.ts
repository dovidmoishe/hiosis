import {
  Connection,
  SendTransactionError,
  Transaction,
  clusterApiUrl,
} from "@solana/web3.js";
import bs58 from "bs58";
import { signMarketTrade, type Account } from "./auth-client";

const rpc = new Connection(clusterApiUrl("devnet"), "confirmed");
export class TradeRejected extends Error {
  name = "TradeRejected";
}
const rejections: [RegExp, string][] = [
  [/insufficient funds/i, "Not enough Test USDC in your wallet for this trade."],
  [
    /insufficient lamports|no record of a prior credit/i,
    "Your wallet needs Devnet SOL to pay the network fee.",
  ],
  [/custom program error: 0x3\b/i, "The price moved past your limit. Review a new quote."],
  [/custom program error: 0x2\b|blockhash not found/i, "Quote expired. Review a new quote."],
  [/custom program error: 0x1\b/i, "Trading is closed for this market."],
  [/custom program error: 0x4\b/i, "Payouts open after the challenge period."],
];
function rejection(error: SendTransactionError) {
  const detail = [error.message, ...(error.logs ?? [])].join("\n");
  return new TradeRejected(
    rejections.find(([pattern]) => pattern.test(detail))?.[1] ??
      "Devnet rejected the transaction. Review a new quote.",
  );
}
export type PendingTrade = { signature: string; lastValidBlockHeight: number; claim?: boolean; amount?: string; teamShare?: boolean };
export async function submitTrade(
  account: Account,
  wallet: Account["wallet"]["accounts"][number],
  unsigned: string,
  lastValidBlockHeight: number,
  persist: (trade: PendingTrade) => void,
) {
  const bytes = Uint8Array.from(atob(unsigned), (c) => c.charCodeAt(0));
  const original = Transaction.from(bytes);
  if (
    original.feePayer?.toBase58() !== wallet.address ||
    original.signatures.length !== 1
  )
    throw new Error("Trade wallet mismatch.");
  if (
    (await rpc.getGenesisHash()) !==
    "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"
  )
    throw new Error("Devnet is unavailable.");
  const hex = await signMarketTrade(account, wallet.id, unsigned);
  if (!/^(?:[a-f0-9]{2})+$/i.test(hex))
    throw new Error("Invalid signed transaction.");
  const signedBytes = Uint8Array.from(hex.match(/../g)!, (s) =>
    parseInt(s, 16),
  );
  const signed = Transaction.from(signedBytes);
  if (
    !signed.signature ||
    !signed.serializeMessage().equals(original.serializeMessage()) ||
    !signed.verifySignatures()
  )
    throw new Error("Wallet signature could not be verified.");
  const pending = {
    signature: bs58.encode(signed.signature),
    lastValidBlockHeight,
  };
  // Persist before broadcast: a lost RPC response can still mean the trade landed.
  persist(pending);
  try {
    await rpc.sendRawTransaction(signedBytes, {
      preflightCommitment: "confirmed",
      maxRetries: 3,
    });
  } catch (error) {
    // Preflight rejected it, so it never reached the network.
    throw error instanceof SendTransactionError ? rejection(error) : error;
  }
}
export async function tradeStatus(trade: PendingTrade) {
  const status = (
    await rpc.getSignatureStatuses([trade.signature], {
      searchTransactionHistory: true,
    })
  ).value[0];
  if (status?.err) return "failed";
  if (
    status?.confirmationStatus === "confirmed" ||
    status?.confirmationStatus === "finalized"
  )
    return "confirmed";
  if (
    !status &&
    (await rpc.getBlockHeight("finalized")) > trade.lastValidBlockHeight
  )
    return "expired";
  return "pending";
}
