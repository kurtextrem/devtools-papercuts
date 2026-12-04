import { withChrome } from './lib/browser.mjs';

await withChrome(async ({ evaluate, pageSend }) => {
  function measureAbort() {
    const size = 128;
    function descend(depth, controllers) {
      if (depth !== 0) return descend(depth - 1, controllers);
      for (const controller of controllers) controller.abort();
    }
    return measureBatch({
      size,
      prepare: () => Array.from({ length: size }, () => new AbortController()),
      run: controllers => descend(100, controllers),
    });
  }

  await evaluate(measureAbort);
  const off = await evaluate(measureAbort);
  await pageSend('Runtime.enable');
  const on = await evaluate(measureAbort);
  const rows = { 'Runtime events off': off.toFixed(2), 'Runtime events on': on.toFixed(2) };
  try {
    await pageSend('Runtime.setMaxCallStackSizeToCapture', { size: 0 });
    rows['Runtime on, stack limit zero'] = (await evaluate(measureAbort)).toFixed(2);
  } catch (error) {
    if (error.code !== -32601) throw error;
    console.log('This Chrome build does not expose Runtime.setMaxCallStackSizeToCapture.');
  }
  console.log('Median synchronous µs per bare abort() at depth 100');
  console.table(rows);
});
