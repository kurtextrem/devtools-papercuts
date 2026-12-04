import { setTimeout as delay } from 'node:timers/promises';
import { withChrome } from './lib/browser.mjs';

async function measureClick({ pageSend, evaluate }, mode) {
  await evaluate(() => {
    window.handlers = [];
    window.defaultThresholdEvents = [];
    window.events16 = [];
    const copy = e => ({
      name: e.name, interactionId: e.interactionId, duration: e.duration,
      inputDelay: e.processingStart - e.startTime,
      handlerMs: e.processingEnd - e.processingStart,
    });
    window.observerA = new PerformanceObserver(list => defaultThresholdEvents.push(...list.getEntries().map(copy)));
    window.observerB = new PerformanceObserver(list => events16.push(...list.getEntries().map(copy)));
    observerA.observe({ type: 'event' });
    observerB.observe({ type: 'event', durationThreshold: 16 });
    const button = document.createElement('button');
    button.textContent = 'Click me';
    button.style.cssText = 'position:fixed; left:20px; top:20px; width:160px; height:80px;';
    document.body.replaceChildren(button);
    button.addEventListener('click', event => {
      const start = performance.now();
      while (performance.now() - start < 60) {}
      handlers.push({ trusted: event.isTrusted, duration: performance.now() - start });
      button.textContent = 'Clicked';
    });
  });
  await evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  if (mode === 'script') {
    await evaluate(() => document.querySelector('button').click());
  } else {
    const pos = { x: 65, y: 55, button: 'left', clickCount: 1 };
    const ts = mode === 'backdated' ? { timestamp: Date.now() / 1000 - 0.25 } : {};
    await pageSend('Input.dispatchMouseEvent', { ...pos, ...ts, type: 'mousePressed', buttons: 1 });
    await pageSend('Input.dispatchMouseEvent', { ...pos, ...ts, type: 'mouseReleased', buttons: 0 });
  }
  await delay(260);
  return evaluate(() => {
    observerA.disconnect();
    observerB.disconnect();
    return {
      handlers: window.handlers,
      defaultEvents: defaultThresholdEvents.filter(event => event.name === 'click'),
      events16: events16.filter(event => event.name === 'click'),
    };
  });
}

await withChrome(async browser => {
  const cases = [
    ['Scripted element.click()', 'script'],
    ['CDP press and release', 'input'],
    ['CDP timestamp 250 ms in the past', 'backdated'],
  ];
  const rows = {};
  for (const [label, mode] of cases) {
    const { handlers, defaultEvents, events16 } = await measureClick(browser, mode);
    if (handlers.length !== 1) throw new Error('Expected one click handler invocation for ' + label);
    const [handler] = handlers;
    const [click] = events16;
    rows[label] = {
      Trusted: handler.trusted,
      'Handler (ms)': handler.duration.toFixed(2),
      'Entries at default threshold': defaultEvents.length,
      'Entries at 16 ms threshold': events16.length,
      'Interaction ID': click?.interactionId ?? '—',
      'Input delay (ms)': click?.inputDelay.toFixed(2) ?? '—',
      'Event Timing duration (ms)': click?.duration ?? '—',
    };
  }
  console.table(rows);
});
