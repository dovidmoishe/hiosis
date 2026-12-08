import { createHash } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';

const hash = (...parts: Buffer[]) =>
  createHash('sha256').update(Buffer.concat(parts)).digest();
export function lineupCommitment(
  program: PublicKey,
  market: PublicKey,
  team: string,
  wallets: string[],
  index = 0,
) {
  const n = wallets.length;
  if (
    n < 1 ||
    n > 100 ||
    index < 0 ||
    index >= n ||
    new Set(wallets).size !== n
  )
    throw new Error('Invalid payout lineup');
  let nodes: Buffer[] = wallets.map((key, i) =>
    hash(Buffer.from([0, i]), new PublicKey(key).toBuffer()),
  );
  let cursor = index;
  const proof: Buffer[] = [];
  while (nodes.length > 1) {
    if (nodes.length % 2) nodes.push(nodes[nodes.length - 1]);
    proof.push(nodes[cursor ^ 1]);
    const parents: Buffer[] = [];
    for (let j = 0; j < nodes.length; j += 2)
      parents.push(hash(Buffer.from([1]), nodes[j], nodes[j + 1]));
    nodes = parents;
    cursor = Math.floor(cursor / 2);
  }
  const [authority] = PublicKey.findProgramAddressSync(
    [
      Buffer.from('lineup'),
      market.toBuffer(),
      Buffer.from(team.replaceAll('-', ''), 'hex'),
      Buffer.from([n]),
      nodes[0],
    ],
    program,
  );
  return { authority, proof };
}
