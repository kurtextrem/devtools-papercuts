import { withChrome } from './lib/browser.mjs';
import { invalidation, timeline } from './lib/categories.mjs';

await withChrome(async ({ evaluate, trace }) => {
  await evaluate(() => {
    const style = document.createElement('style');
    style.textContent = 'body > span { display: block } body > span:nth-last-child(even) { color: red }';
    document.head.append(style);
  });

  async function measureEdits(label) {
    const size = 160;
    const nodes = Array.from({ length: size }, () => document.createElement('span'));
    const anchor = document.createElement('div');
    document.body.replaceChildren(anchor);
    const parent = document.body;
    const detach = () => {
      for (const node of nodes) node.remove();
    };
    const append = () => {
      for (const node of nodes) parent.appendChild(node);
    };
    const insert = () => {
      for (const node of nodes) parent.insertBefore(node, anchor);
    };
    const remove = () => {
      for (const node of nodes) parent.removeChild(node);
    };

    performance.mark(label + '-start');
    const results = {
      appendChild: await measureBatch({ size, prepare: detach, run: append }),
      insertBefore: await measureBatch({ size, prepare: detach, run: insert }),
    };
    detach();
    results.removeChild = await measureBatch({
      size,
      prepare() {
        append();
        // Give the nodes layout objects before timing removal.
        void parent.offsetHeight;
      },
      run: remove,
    });
    performance.mark(label + '-end');
    return results;
  }

  await evaluate(measureEdits, 'invalidation-warmup');
  const { result: off } = await trace(timeline, () => evaluate(measureEdits, 'invalidation-off'), {
    filename: { name: 'invalidation-off' },
  });
  const { result: on } = await trace([...timeline, invalidation], () => evaluate(measureEdits, 'invalidation-on'), {
    filename: { name: 'invalidation-on' },
  });
  console.log('Median synchronous µs per DOM call, 160 calls per batch');
  console.table(Object.fromEntries(Object.keys(off).map(api => [
    api, { 'Tracking off': off[api].toFixed(2), 'Tracking on': on[api].toFixed(2) },
  ])));
});
