import { planDraw } from './draw';
describe('recorded match series', () => {
  it('records repeated games and qualification references without assigning future participants', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const plan = planDraw(
      ids,
      'single_elimination',
      'manual',
      '',
      ids,
      4,
      2,
      true,
      3,
    );
    expect(plan).toHaveLength(9);
    expect(plan.slice(0, 3).every((p) => p.series === 1)).toBe(true);
    expect(plan.slice(0, 3).map((p) => p.game)).toEqual([1, 2, 3]);
    expect(plan[6].slots).toEqual([
      { source: 3, placement: 1 },
      { source: 6, placement: 1 },
    ]);
    expect(plan.slice(6).every((p) => p.slots.every((s) => !s.entryId))).toBe(
      true,
    );
  });
  it('bounds match volume and rejects unsupported repeated-game counts', () => {
    expect(() =>
      planDraw(
        ['a', 'b'],
        'single_elimination',
        'manual',
        '',
        ['a', 'b'],
        4,
        2,
        true,
        0,
      ),
    ).toThrow();
  });
});
