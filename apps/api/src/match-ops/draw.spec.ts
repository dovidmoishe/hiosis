import { planDraw } from './draw';
describe('platform draw planning', () => {
  const ids = Array.from({ length: 17 }, (_, i) => `entry-${i}`);
  it('repeats a recorded random draw with full unique first-round coverage', () => {
    const a = planDraw(ids, 'single_elimination', 'random', 'seed', []);
    expect(a).toEqual(
      planDraw(ids, 'single_elimination', 'random', 'seed', []),
    );
    const first = a.filter((x) => x.round === 1);
    expect(
      first
        .flatMap((x) => x.slots.flatMap((s) => (s.entryId ? [s.entryId] : [])))
        .sort(),
    ).toEqual([...ids].sort());
    expect(first.every((x) => !x.slots.every((s) => s.bye))).toBe(true);
    expect(a.at(-1)?.slots.every((s) => s.source)).toBe(true);
  });
  it('requires explicit complete seeding/manual orders and published bye permission', () => {
    expect(() =>
      planDraw(ids, 'single_elimination', 'manual', '', ids.slice(1)),
    ).toThrow();
    expect(() =>
      planDraw(ids, 'single_elimination', 'seeded', '', ids, 4, 2, false),
    ).toThrow();
    const a = planDraw(
      ids.slice(0, 4),
      'single_elimination',
      'seeded',
      '',
      ids.slice(0, 4),
    );
    expect(a[0].slots.map((s) => s.entryId)).toEqual([ids[0], ids[3]]);
  });
  it('balances uneven heats and reduces the field to a final with explicit source placements', () => {
    const a = planDraw(ids, 'placement_heats', 'manual', '', ids, 4, 2, true);
    const first = a.filter((m) => m.round === 1);
    expect(first.flatMap((m) => m.slots).length).toBe(17);
    expect(
      Math.max(...first.map((m) => m.slots.length)) -
        Math.min(...first.map((m) => m.slots.length)),
    ).toBeLessThanOrEqual(1);
    expect(
      a.filter((m) => m.round === Math.max(...a.map((x) => x.round))),
    ).toHaveLength(1);
    expect(
      a
        .filter((m) => m.round > 1)
        .every((m) => m.slots.every((s) => s.source && s.placement)),
    ).toBe(true);
  });
  it('rejects duplicate entries and non-reducing qualification policies', () => {
    expect(() =>
      planDraw(['a', 'a'], 'single_elimination', 'random', 's', []),
    ).toThrow();
    expect(() =>
      planDraw(ids, 'placement_heats', 'random', 's', [], 4, 4),
    ).toThrow();
  });
});
