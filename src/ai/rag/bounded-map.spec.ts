import { mapSettledWithConcurrency } from './bounded-map';

describe('mapSettledWithConcurrency', () => {
  it('keeps at most the requested number of tasks active and preserves order', async () => {
    let active = 0;
    let maximumActive = 0;
    const results = await mapSettledWithConcurrency(
      [1, 2, 3, 4, 5],
      2,
      async (value) => {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        await new Promise((resolve) => setTimeout(resolve, 2));
        active -= 1;
        return value * 2;
      },
    );
    expect(maximumActive).toBe(2);
    expect(
      results.map((result) =>
        result.status === 'fulfilled' ? result.value : null,
      ),
    ).toEqual([2, 4, 6, 8, 10]);
  });

  it('retains rejections and rejects invalid concurrency values', async () => {
    const results = await mapSettledWithConcurrency([1, 2], 1, (value) => {
      if (value === 1) throw new Error('failed');
      return Promise.resolve(value);
    });
    expect(results[0]?.status).toBe('rejected');
    expect(results[1]).toEqual({ status: 'fulfilled', value: 2 });
    await expect(
      mapSettledWithConcurrency([1], 0, (value) => Promise.resolve(value)),
    ).rejects.toThrow('concurrency must be');
  });
});
