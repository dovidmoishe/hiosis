import { Connection, Transaction, clusterApiUrl } from "@solana/web3.js";
import bs58 from "bs58";
import { signMarketTrade, type Account } from "./auth-client";

const rpc = new Connection(clusterApiUrl("devnet"), "confirmed");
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
  await rpc.sendRawTransaction(signedBytes, {
    preflightCommitment: "confirmed",
    maxRetries: 3,
  });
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
