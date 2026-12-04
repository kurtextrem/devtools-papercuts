import { withChrome } from './lib/browser.mjs';

await withChrome(async ({ evaluate, pageSend, events, sessionId }) => {
  await evaluate(() => {
    document.body.innerHTML = '<div id="parent"><div id="anchor"></div></div>';
  });

  async function measureInsertions() {
    const size = 160;
    const nodes = Array.from({ length: size }, () => document.createElement('span'));
    const parent = document.querySelector('#parent');
    const anchor = document.querySelector('#anchor');
    const removeAll = () => {
      for (const node of nodes) node.remove();
    };
    try {
      return await measureBatch({
        size,
        prepare: removeAll,
        run() {
          for (const node of nodes) parent.insertBefore(node, anchor);
        },
      });
    } finally {
      removeAll();
    }
  }

  await evaluate(measureInsertions);
  const baseline = await evaluate(measureInsertions);
  await pageSend('DOM.enable');
  const before = await evaluate(measureInsertions);
  await pageSend('DOM.getDocument', { depth: -1 });
  let inserts = 0;
  let removals = 0;
  events.on('DOM.childNodeInserted', (_event, session) => { if (session === sessionId) inserts++; });
  events.on('DOM.childNodeRemoved', (_event, session) => { if (session === sessionId) removals++; });
  const after = await evaluate(measureInsertions);
  if (!inserts || inserts !== removals) {
    throw new Error(`The CDP client received ${inserts} inserts and ${removals} removals.`);
  }
  console.log('Median synchronous µs per sibling insertion');
  console.table({ 'DOM off': baseline.toFixed(2), 'DOM.enable only': before.toFixed(2), 'Full DOM requested': after.toFixed(2) });
  console.log(`Received ${inserts} insertion and ${removals} removal events after the full request.`);
});
