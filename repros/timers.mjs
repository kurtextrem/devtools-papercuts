import { setTimeout as delay } from 'node:timers/promises';
import { withChrome } from './lib/browser.mjs';
import { timeline, timerStacks, cpuSamples, median } from './lib/categories.mjs';

const configurations = [
  { name: 'no-trace', label: 'No trace' },
  { name: 'samples-and-stacks', label: 'Samples + stacks', categories: [...timeline, timerStacks, cpuSamples] },
  { name: 'samples-off', label: 'Samples off', categories: [...timeline, timerStacks] },
  { name: 'stacks-off', label: 'Stacks off', categories: [...timeline, cpuSamples] },
  { name: 'both-off', label: 'Samples + stacks off', categories: timeline },
];

await withChrome(async ({ evaluate, trace, warmProfiler }) => {
  function measureTimerCalls(label) {
    return (async () => {
      const size = 256;
      let fired = 0;
      const callback = () => { fired++; };
      const cases = [
        ['setTimeout', 'clearTimeout', () => setTimeout(callback, 60_000), clearTimeout],
        ['requestAnimationFrame', 'cancelAnimationFrame', () => requestAnimationFrame(callback), cancelAnimationFrame],
        ['requestIdleCallback', 'cancelIdleCallback', () => requestIdleCallback(callback), cancelIdleCallback],
      ];
      performance.mark(label + '-start');
      const times = {};
      for (const [scheduleName, cancelName, schedule, cancel] of cases) {
        const handles = new Array(size);
        let pending = false;
        function scheduleAll() {
          for (let i = 0; i < size; i++) handles[i] = schedule();
          pending = true;
        }
        function cancelAll() {
          if (!pending) return;
          for (const id of handles) cancel(id);
          pending = false;
        }
        try {
          times[scheduleName] = await measureBatch({ size, prepare: cancelAll, run: scheduleAll });
          cancelAll();
          times[cancelName] = await measureBatch({ size, prepare: scheduleAll, run: cancelAll });
        } finally {
          cancelAll();
        }
      }
      if (fired) throw new Error('A benchmark callback fired.');
      performance.mark(label + '-end');
      return times;
    })();
  }

  await evaluate(measureTimerCalls, 'timers-warmup');
  const results = new Map(configurations.map(({ label }) => [label, []]));
  for (let round = 0; round < configurations.length; round++) {
    for (let offset = 0; offset < configurations.length; offset++) {
      const { name, label, categories } = configurations[(round + offset) % configurations.length];
      const filename = `timers-${name}`;
      const run = () => evaluate(measureTimerCalls, `${filename}-round-${round + 1}`);
      const times = categories
        ? (await trace(categories, async () => {
            await warmProfiler();
            return run();
          }, { filename: round === 0 ? { name: filename } : undefined })).result
        : await run();
      results.get(label).push(times);
      await delay(90);
    }
    console.log(`Completed round ${round + 1} of ${configurations.length}`);
  }
  const apis = Object.keys(results.get('No trace')[0]);
  console.log('Median synchronous µs per call, 256 calls per batch');
  console.table(Object.fromEntries(apis.map(api => [api, Object.fromEntries(
    [...results].map(([label, runs]) => [label, median(runs.map(run => run[api])).toFixed(2)]),
  )])));
});
