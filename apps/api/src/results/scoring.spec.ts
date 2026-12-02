import { decimal, units, validateScores } from './scoring';
describe('audited result scoring', () => {
  it('keeps exact six-place decimal scores without floating point loss', () => {
    expect(decimal(units('99999999999999.999999'))).toBe(
      '99999999999999.999999',
    );
    expect(decimal(units('0.100001') + units('0.200002'))).toBe('0.300003');
    expect(() => units('1.0000001')).toThrow();
    expect(() => units('-1')).toThrow();
  });
  it('rejects fabricated, missing and duplicate participant placements', () => {
    expect(() =>
      validateScores(
        ['a', 'b'],
        [{ participantId: 'a', placement: 1, outcome: 'win' }],
        'single_elimination',
        [],
      ),
    ).toThrow();
    expect(() =>
      validateScores(
        ['a', 'b'],
        [
          { participantId: 'a', placement: 1, outcome: 'win' },
          { participantId: 'b', placement: 1, outcome: 'loss' },
        ],
        'single_elimination',
        [],
      ),
    ).toThrow();
    expect(() =>
      validateScores(
        ['a', 'b'],
        [
          { participantId: 'a', placement: 1, outcome: 'disqualified' },
          { participantId: 'b', placement: 2, outcome: 'loss' },
        ],
        'single_elimination',
        [],
      ),
    ).toThrow();
  });
  it('derives heat points from frozen placements and awards no points for disqualification', () => {
    const scored = validateScores(
      ['a', 'b'],
      [
        { participantId: 'a', placement: 1, outcome: 'placed' },
        { participantId: 'b', placement: 2, outcome: 'disqualified' },
      ],
      'placement_heats',
      [10, 6],
    );
    expect(scored.map((s) => s.points)).toEqual(['10.000000', '0.000000']);
    expect(() =>
      validateScores(
        ['a'],
        [{ participantId: 'a', placement: 1, outcome: 'win' }],
        'placement_heats',
        [10],
      ),
    ).toThrow();
  });
});
