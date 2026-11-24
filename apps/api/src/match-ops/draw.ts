import { createHash } from 'node:crypto';
export type Slot = {
  entryId?: string;
  source?: number;
  placement?: number;
  bye?: boolean;
};
export type PlannedMatch = {
  ordinal: number;
  round: number;
  heat: number;
  slots: Slot[];
  series?: number;
  game?: number;
};
export function planDraw(
  ids: string[],
  format: string,
  method: string,
  seed: string,
  order: string[],
  heatSize = 4,
  advance = 2,
  byes = true,
  matchesPerStage = 1,
): PlannedMatch[] {
  if (ids.length < 2 || new Set(ids).size !== ids.length || ids.length > 4096)
    throw new Error('Choose 2 to 4096 unique accepted entries');
  if (!['random', 'seeded', 'manual'].includes(method))
    throw new Error('Unsupported draw method');
  let entries = [...ids].sort();
  if (method === 'random')
    entries.sort((a, b) =>
      createHash('sha256')
        .update(`${seed}:${a}`)
        .digest('hex')
        .localeCompare(
          createHash('sha256').update(`${seed}:${b}`).digest('hex'),
        ),
    );
  else {
    if (
      order.length !== ids.length ||
      new Set(order).size !== ids.length ||
      order.some((id) => !ids.includes(id))
    )
      throw new Error('Order must contain every accepted entry exactly once');
    entries = order;
  }
  const output: PlannedMatch[] = [];
  if (format === 'single_elimination') {
    let size = 2;
    while (size < ids.length) size *= 2;
    if (!byes && size !== ids.length)
      throw new Error('Published rules do not allow byes');
    let ranks = [1, 2];
    while (ranks.length < size) {
      const next = ranks.length * 2 + 1;
      ranks = ranks.flatMap((x) => [x, next - x]);
    }
    let previous: number[] = [];
    for (let i = 0; i < size; i += 2) {
      const slots = ranks
        .slice(i, i + 2)
        .map((rank) =>
          entries[rank - 1] ? { entryId: entries[rank - 1] } : { bye: true },
        );
      const ordinal = output.length + 1;
      output.push({ ordinal, round: 1, heat: i / 2 + 1, slots });
      previous.push(ordinal);
    }
    let round = 2;
    while (previous.length > 1) {
      const next: number[] = [];
      for (let i = 0; i < previous.length; i += 2) {
        const ordinal = output.length + 1;
        output.push({
          ordinal,
          round,
          heat: i / 2 + 1,
          slots: previous
            .slice(i, i + 2)
            .map((source) => ({ source, placement: 1 })),
        });
        next.push(ordinal);
      }
      previous = next;
      round++;
    }
  } else if (format === 'placement_heats') {
    if (
      !Number.isInteger(heatSize) ||
      heatSize < 2 ||
      heatSize > 100 ||
      !Number.isInteger(advance) ||
      advance < 1 ||
      advance >= heatSize
    )
      throw new Error('Invalid heat or advancement sizes');
    let sources: Slot[] = entries.map((entryId) => ({ entryId }));
    let round = 1;
    while (true) {
      const groups = Math.ceil(sources.length / heatSize);
      const base = Math.floor(sources.length / groups);
      if (groups > 1 && base <= advance && !byes)
        throw new Error('Uneven groups require permitted byes');
      let cursor = 0;
      const next: Slot[] = [];
      for (let group = 0; group < groups; group++) {
        const count = base + (group < sources.length % groups ? 1 : 0);
        const slots = sources.slice(cursor, cursor + count);
        cursor += count;
        const ordinal = output.length + 1;
        output.push({ ordinal, round, heat: group + 1, slots });
        if (groups > 1)
          for (let place = 1; place <= Math.min(advance, count); place++)
            next.push({ source: ordinal, placement: place });
      }
      if (groups === 1) break;
      if (next.length >= sources.length)
        throw new Error('Qualification must reduce the field');
      sources = next;
      round++;
    }
  } else throw new Error('Unsupported format');
  if (
    !Number.isInteger(matchesPerStage) ||
    matchesPerStage < 1 ||
    matchesPerStage > 100 ||
    output.length * matchesPerStage > 16384
  )
    throw new Error('Invalid or excessive match count');
  if (matchesPerStage === 1) return output;
  return output.flatMap((p) =>
    Array.from({ length: matchesPerStage }, (_, index) => ({
      ...p,
      series: p.ordinal,
      game: index + 1,
      ordinal: (p.ordinal - 1) * matchesPerStage + index + 1,
      slots: p.slots.map((slot) =>
        slot.source ? { ...slot, source: slot.source * matchesPerStage } : slot,
      ),
    })),
  );
}
