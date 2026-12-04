import { withChrome } from './lib/browser.mjs';
import { median } from './lib/categories.mjs';

await withChrome(async ({ pageSend, evaluate }) => {
  await pageSend('Profiler.enable');

  async function measureLoop() {
    return evaluate(async () => {
      for (let i = 0; i < 8; i++) window.loopChecksum = mixedLoopFresh();
      const p50 = await measureBatch({ run: mixedLoopFresh, samples: 18 });
      return { ms: p50 / 1000, checksum: loopChecksum };
    });
  }

  const runs = [];
  for (let round = 0; round < 3; round++) {
    await pageSend('Profiler.startPreciseCoverage', { callCount: false, detailed: true });
    const source = `(() => {
      function mixStep(n, index) {
        if (index & 1) return Math.imul(n ^ (n >>> 12), 0x85ebca6b);
        return Math.imul(n ^ (n >>> 15), 0xc2b2ae35);
      }
      window.mixedLoopFresh = function mixedLoopFresh() {
        /* compiled with block coverage: run ${round} */
        let n = 123456;
        for (let i = 0; i < 1_000_000; i++) n = mixStep(n, i);
        return n;
      };
    })();`;
    await pageSend('Runtime.evaluate', { expression: source });
    const active = await measureLoop();
    const { result } = await pageSend('Profiler.takePreciseCoverage');
    const target = result.flatMap(script => script.functions).find(fn => fn.functionName === 'mixedLoopFresh');
    if (!target?.isBlockCoverage || !target.ranges.some(range => range.count > 0)) {
      throw new Error('Hot loop is missing block coverage');
    }
    await measureLoop();
    await pageSend('Profiler.stopPreciseCoverage');
    const stopped = await measureLoop();
    // Distinct source makes V8 compile a fresh function with coverage off.
    await pageSend('Runtime.evaluate', { expression: source.replace('compiled with block coverage', 'compiled after coverage stopped') });
    const recompiled = await measureLoop();
    runs.push({ active, stopped, recompiled });
  }

  const checksums = new Set(runs.flatMap(run => Object.values(run).map(sample => sample.checksum)));
  if (checksums.size !== 1) throw new Error('Mismatched workload');
  console.log('Median work-loop time in milliseconds');
  console.table({
    'Coverage active': { 'Loop (ms)': median(runs.map(run => run.active.ms)).toFixed(3) },
    'Same function after stop and warmup': { 'Loop (ms)': median(runs.map(run => run.stopped.ms)).toFixed(3) },
    'Freshly compiled with coverage off': { 'Loop (ms)': median(runs.map(run => run.recompiled.ms)).toFixed(3) },
  });
});
