import { withChrome } from './lib/browser.mjs';

await withChrome(async ({ evaluate, pageSend, events, sessionId }) => {
  function measureLogs() {
    const size = 64;
    const payload = { count: 42, nested: { ok: true } };
    return measureBatch({
      size,
      run() {
        for (let i = 0; i < size; i++) console.log('repro', payload);
      },
    });
  }

  await evaluate(measureLogs);
  const off = await evaluate(measureLogs);
  await pageSend('Runtime.discardConsoleEntries');
  await pageSend('Runtime.enable');
  let eventsReceived = 0;
  events.on('Runtime.consoleAPICalled', (_event, session) => {
    if (session === sessionId) eventsReceived++;
  });
  const on = await evaluate(measureLogs);
  if (!eventsReceived) throw new Error('The CDP runtime client did not receive any console events.');
  console.log('Median synchronous µs per console.log call');
  console.table({ 'Runtime events off': off.toFixed(2), 'Runtime events on': on.toFixed(2) });
  console.log(`Received ${eventsReceived} Runtime.consoleAPICalled events.`);
});
