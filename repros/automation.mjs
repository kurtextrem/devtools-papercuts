import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { withChrome } from './lib/browser.mjs';
import { median } from './lib/categories.mjs';

function mix() {
  let n = 123456;
  for (let i = 0; i < 10_000_000; i++) {
    n = Math.imul(n ^ (n >>> 15), 0x85ebca6b);
  }
  return n;
}

const counts = { '/a': 0, '/b': 0, '/cached': 0 };
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url, 'http://127.0.0.1');
  if (pathname === '/a' || pathname === '/b') {
    counts[pathname]++;
    response.setHeader('content-type', 'text/html');
    response.end('<!doctype html><title>History fixture</title><script>window.shown = null; window.docId = crypto.randomUUID(); addEventListener("pageshow", e => window.shown = e.persisted);</script>');
    return;
  }
  if (pathname === '/cached') {
    counts[pathname]++;
    response.setHeader('cache-control', 'public, max-age=3600');
    response.end('cached');
    return;
  }
  response.setHeader('cache-control', 'no-store');
  response.end('ok');
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;

async function navigate(pageSend, evaluate, path) {
  const url = origin + path;
  const { errorText } = await pageSend('Page.navigate', { url });
  if (errorText) throw new Error(errorText);
  await waitForPage(evaluate, url);
}

async function waitForPage(evaluate, url) {
  for (let i = 0; i < 300; i++) {
    const seen = await evaluate(url => location.href === url && typeof window.shown === 'boolean', url).catch(() => false);
    if (seen) return;
    await delay(10);
  }
  throw new Error('Missing pageshow at ' + url);
}

async function measureBack(pageSend, evaluate) {
  await navigate(pageSend, evaluate, '/a');
  const { entries, currentIndex } = await pageSend('Page.getNavigationHistory');
  const initial = counts['/a'];
  const initialDoc = await evaluate(() => window.docId);
  // Wait for a new pageshow even when Chrome restores the previous document.
  await evaluate(() => { window.shown = null; });
  await navigate(pageSend, evaluate, '/b');
  await pageSend('Page.navigateToHistoryEntry', { entryId: entries[currentIndex].id });
  await waitForPage(evaluate, origin + '/a');
  return {
    persisted: await evaluate(() => window.shown),
    sameDocument: (await evaluate(() => window.docId)) === initialDoc,
    additionalDocumentRequests: counts['/a'] - initial,
  };
}

async function measureCpu({ pageSend, evaluate }) {
  await evaluate(source => {
    const imports = 'import { measureBatch } from ' + JSON.stringify(location.origin + '/measure.mjs') + ';\n';
    const code = imports + 'const mix = ' + source + '; onmessage = async () => postMessage(await measureBatch({ run: mix, samples: 12 }));';
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    window.cpuWorker = new Worker(url, { type: 'module' });
    window.cpuWork = (0, eval)('(' + source + ')');
  }, mix.toString());
  const cpu = { 1: [], 6: [] };
  for (const rate of [1, 6, 6, 1]) {
    await pageSend('Emulation.setCPUThrottlingRate', { rate });
    const main = await evaluate(() => measureBatch({ run: window.cpuWork, samples: 12 }));
    const worker = await evaluate(() => new Promise((resolve, reject) => {
      cpuWorker.onmessage = event => resolve(event.data);
      cpuWorker.onerror = event => reject(new Error(event.message));
      cpuWorker.postMessage(null);
    }));
    cpu[rate].push({ mainMs: main / 1000, workerMs: worker / 1000 });
  }
  await pageSend('Emulation.setCPUThrottlingRate', { rate: 1 });
  await evaluate(() => cpuWorker.terminate());
  console.log('Same integer loop on the main thread and inside a dedicated worker');
  console.table(Object.fromEntries(Object.entries(cpu).map(([rate, runs]) => [
    rate + '× setting', {
      'Main thread (ms)': median(runs.map(run => run.mainMs)).toFixed(2),
      'Dedicated worker (ms)': median(runs.map(run => run.workerMs)).toFixed(2),
    },
  ])));
}

async function measureRouting({ pageSend, evaluate, events, sessionId }) {
  await navigate(pageSend, evaluate, '/b');
  const net = { off: [], immediate: [], delay5ms: [] };
  let interceptionDelay = 0;
  let paused = 0;
  const pending = [];
  function onPause({ requestId }, id) {
    if (id !== sessionId) return;
    paused++;
    const resume = () => pageSend('Fetch.continueRequest', { requestId });
    const continued = interceptionDelay ? delay(interceptionDelay).then(resume) : resume();
    pending.push(continued);
    continued.catch(() => {});
  }
  events.on('Fetch.requestPaused', onPause);
  for (let round = 0; round < 6; round++) {
    const modes = ['off', 'immediate', 'delay5ms'];
    for (const mode of [...modes.slice(round % 3), ...modes.slice(0, round % 3)]) {
      paused = 0;
      interceptionDelay = mode === 'delay5ms' ? 5 : 0;
      if (mode === 'off') await pageSend('Fetch.disable');
      else await pageSend('Fetch.enable', { patterns: [{ urlPattern: origin + '/probe*' }] });
      const elapsed = await evaluate(async round => {
        const start = performance.now();
        for (let i = 0; i < 30; i++) {
          const response = await fetch('/probe?' + round + '-' + i, { cache: 'no-store' });
          if (await response.text() !== 'ok') throw new Error('Unexpected response');
        }
        return performance.now() - start;
      }, round);
      await Promise.all(pending.splice(0));
      if (paused !== (mode === 'off' ? 0 : 30)) throw new Error('Unexpected pause count');
      if (round > 0) net[mode].push(elapsed);
    }
  }
  await pageSend('Fetch.disable');
  await pageSend('Network.enable');
  await evaluate(async () => (await fetch('/cached')).text());
  let before = counts['/cached'];
  await evaluate(async () => (await fetch('/cached')).text());
  const cached = counts['/cached'] - before;
  await Promise.all([
    pageSend('Network.setCacheDisabled', { cacheDisabled: true }),
    pageSend('Fetch.enable', { patterns: [{ urlPattern: '*' }], handleAuthRequests: true }),
  ]);
  before = counts['/cached'];
  await evaluate(async () => (await fetch('/cached')).text());
  await Promise.all(pending.splice(0));
  const routed = counts['/cached'] - before;
  console.log('Additional server requests for a previously cached response');
  console.table({
    'Cache enabled': { 'Server requests': cached },
    'Routing with cache disabled': { 'Server requests': routed },
  });
  await Promise.all([
    pageSend('Fetch.disable'),
    pageSend('Network.setCacheDisabled', { cacheDisabled: false }),
  ]);
  await pageSend('Network.disable');
  events.off('Fetch.requestPaused', onPause);
  console.log('Median time for 30 sequential uncached requests');
  console.table({
    'Interception off': { 'Batch (ms)': median(net.off).toFixed(1) },
    'Continue immediately': { 'Batch (ms)': median(net.immediate).toFixed(1) },
    'Wait 5 ms, then continue': { 'Batch (ms)': median(net.delay5ms).toFixed(1) },
  });
}

try {
  let defaultBack;
  let cacheDisabledBack;
  await withChrome(async browser => {
    await measureCpu(browser);
    await measureRouting(browser);
    defaultBack = await measureBack(browser.pageSend, browser.evaluate);
  });
  await withChrome(async ({ pageSend, evaluate }) => {
    cacheDisabledBack = await measureBack(pageSend, evaluate);
  }, { chromeArgs: ['--disable-back-forward-cache'] });
  console.log('Back navigation with and without the Chromium flag Playwright sets');
  console.table({
    'Default Chrome': defaultBack,
    'Back/forward cache disabled': cacheDisabledBack,
  });
} finally {
  server.close();
}
