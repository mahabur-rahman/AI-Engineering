/** Map inputs with a fixed maximum number of active async workers. */
export async function mapSettledWithConcurrency<Input, Output>(
  inputs: Input[],
  concurrency: number,
  map: (input: Input, index: number) => Promise<Output>,
): Promise<PromiseSettledResult<Output>[]> {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
    throw new Error('concurrency must be an integer between 1 and 8');
  }
  const results = new Array<PromiseSettledResult<Output>>(inputs.length);
  let nextIndex = 0;
  const worker = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= inputs.length) return;
      try {
        results[index] = {
          status: 'fulfilled',
          value: await map(inputs[index], index),
        };
      } catch (reason: unknown) {
        results[index] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, inputs.length) }, worker),
  );
  return results;
}
