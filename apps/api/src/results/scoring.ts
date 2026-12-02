export type ScoreInput = {
  participantId: string;
  placement: number;
  score?: string;
  outcome: string;
};
export function units(value: string): bigint {
  if (!/^\d{1,14}(\.\d{1,6})?$/.test(value))
    throw new Error('Use a nonnegative score with at most six decimal places');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0'));
}
export function decimal(value: bigint) {
  return `${value / 1000000n}.${(value % 1000000n).toString().padStart(6, '0')}`;
}
export function validateScores(
  ids: string[],
  input: ScoreInput[],
  format: string,
  points: number[],
) {
  if (
    !ids.length ||
    ids.length !== input.length ||
    new Set(input.map((s) => s.participantId)).size !== ids.length ||
    input.some((s) => !ids.includes(s.participantId))
  )
    throw new Error('Record every participant exactly once');
  if (
    new Set(input.map((s) => s.placement)).size !== ids.length ||
    input.some(
      (s) =>
        !Number.isInteger(s.placement) ||
        s.placement < 1 ||
        s.placement > ids.length,
    )
  )
    throw new Error(
      'Placements must cover 1 through the participant count without ties',
    );
  const winner = input.find((s) => s.placement === 1)!;
  if (['forfeit', 'disqualified', 'cancelled'].includes(winner.outcome))
    throw new Error('A forfeited or disqualified team cannot win');
  if (
    format === 'single_elimination' &&
    (ids.length > 2 ||
      winner.outcome !== 'win' ||
      input.some(
        (s) =>
          s.placement > 1 &&
          !['loss', 'forfeit', 'disqualified'].includes(s.outcome),
      ))
  )
    throw new Error(
      'Head-to-head requires one winner and a loss, forfeit or disqualification for the opponent',
    );
  if (
    format === 'placement_heats' &&
    input.some(
      (s) => !['placed', 'forfeit', 'disqualified'].includes(s.outcome),
    )
  )
    throw new Error('Heat outcomes must be placed, forfeit or disqualified');
  return input.map((s) => ({
    ...s,
    score: decimal(units(s.score ?? '0')),
    points: decimal(
      units(
        String(
          format === 'single_elimination'
            ? s.outcome === 'win'
              ? 1
              : 0
            : ['forfeit', 'disqualified'].includes(s.outcome)
              ? 0
              : (points[s.placement - 1] ?? 0),
        ),
      ),
    ),
  }));
}
