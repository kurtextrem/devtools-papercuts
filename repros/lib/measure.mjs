import { measure } from '/mitata.mjs';

export async function measureBatch({ size = 1, prepare = () => {}, run, samples = 48 }) {
  const stats = await measure(function* () {
    yield { 0: prepare, bench: value => run(value) };
  }, {
    min_samples: samples,
    max_samples: samples,
    min_cpu_time: 0,
    gc: false,
    // Preserve one setup per sample even when two clock reads return the same timestamp.
    batch_threshold: -1,
  });
  return stats.p50 / size / 1000;
}
