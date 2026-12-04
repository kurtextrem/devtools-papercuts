import { withChrome } from './lib/browser.mjs';
import { cpuSamples, timeline, timerStacks } from './lib/categories.mjs';

const configurations = [
  { label: 'Raw samples', filename: 'profiler-raw', samples: true },
  { label: 'Samples with warmup', filename: 'profiler-warmup', samples: true, warm: true },
  { label: 'Samples off', filename: 'profiler-no-samples', samples: false },
];
const results = {};

for (const { label, filename, samples, warm } of configurations) {
  await withChrome(async ({ evaluate, pageSend, trace, warmProfiler }) => {
    await evaluate(() => {
      const button = document.createElement('button');
      button.textContent = 'Click';
      button.style.cssText = 'position:fixed;left:20px;top:20px;width:80px;height:60px';
      document.body.append(button);
      const functions = Array.from({ length: 10_000 }, (_, i) => new Function('x', 'return x ^ ' + i));
      globalThis.profilerFunctions = functions;
      globalThis.profilerChecksum = functions.reduce((sum, fn) => sum + fn(sum), 0);
      button.addEventListener('click', event => {
        globalThis.clickToHandlerMs = performance.now() - event.timeStamp;
        performance.mark('profiler-click-handler');
      });
      button.getBoundingClientRect();
    });

    const mouse = { x: 60, y: 50, button: 'left', clickCount: 1 };
    await pageSend('Input.dispatchMouseEvent', { ...mouse, type: 'mousePressed', buttons: 1 });
    const categories = samples ? [...timeline, timerStacks, cpuSamples] : [...timeline, timerStacks];
    const { result } = await trace(categories, async () => {
      if (warm) await warmProfiler();
      // Keep the mouse press outside this trace so the click is the first page action.
      await pageSend('Input.dispatchMouseEvent', { ...mouse, type: 'mouseReleased', buttons: 0 });
      const timing = await evaluate(() => globalThis.clickToHandlerMs);
      if (!Number.isFinite(timing)) throw new Error('The benchmark click did not reach its handler.');
      return timing;
    }, { filename: { name: filename, alwaysSave: true } });
    results[label] = result.toFixed(2);
  });
}
console.log('Click event timestamp to handler, ms');
console.table(results);
