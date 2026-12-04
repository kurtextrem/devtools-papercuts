import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { withChrome } from './lib/browser.mjs';
import { median } from './lib/categories.mjs';

const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const body = url.pathname === '/delay' ? 'ok' : '<!doctype html><title>Network fixture</title>';
  const serverDelay = Number(url.searchParams.get('ms') ?? 0);
  const send = () => {
    response.setHeader('content-type', url.pathname === '/delay' ? 'text/plain' : 'text/html');
    response.setHeader('cache-control', 'no-store');
    response.end(body);
  };
  if (serverDelay) setTimeout(send, serverDelay);
  else send();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;

async function measureNetwork({ pageSend, evaluate }) {
  const navigation = await pageSend('Page.navigate', { url: origin });
  if (navigation.errorText) throw new Error(navigation.errorText);
  for (let i = 0; i < 80; i++) {
    if (await evaluate(url => location.origin === url && document.readyState === 'complete', origin).catch(() => false)) break;
    await delay(50);
  }
  if (await evaluate(() => location.origin) !== origin) throw new Error('Fixture did not load');
  await pageSend('Network.enable');
  async function setConditions(latency, packetLoss = 0) {
    await pageSend('Network.emulateNetworkConditions', {
      offline: false, latency, packetLoss, downloadThroughput: -1, uploadThroughput: -1,
    });
    await delay(80);
  }
  async function ttfb(serverDelay, id) {
    return evaluate(async (ms, requestId) => {
      const start = performance.now();
      const response = await fetch('/delay?ms=' + ms + '&id=' + requestId, {
        cache: 'no-store', signal: AbortSignal.timeout(2500),
      });
      const timeToHeaders = performance.now() - start;
      if (!response.ok || await response.text() !== 'ok') throw new Error('Unexpected response');
      return timeToHeaders;
    }, serverDelay, id);
  }

  const delays = [0, 55, 170];
  const comparisons = delays.map(() => ({ off: [], on: [] }));
  await ttfb(0, 'warm');
  for (let round = 0; round < 5; round++) {
    for (const latency of (round % 2 ? [100, 0] : [0, 100])) {
      await setConditions(latency);
      for (const [index, ms] of delays.entries()) {
        const sample = await ttfb(ms, latency + '-' + round);
        comparisons[index][latency ? 'on' : 'off'].push(sample);
      }
    }
  }
  // Keep the 100 ms rule active so the zero-throughput predicate cannot discard the rule.
  await setConditions(100, 100);
  const packetLoss = [];
  for (let i = 0; i < 5; i++) {
    try {
      packetLoss.push({ headersMs: await ttfb(0, 'packet-loss-' + i) });
    } catch (error) {
      packetLoss.push({ error: error.message });
    }
  }
  const latencies = delays.map((ms, index) => ({
    'Server delay (ms)': ms,
    'CDP latency off (ms)': median(comparisons[index].off).toFixed(1),
    'CDP latency 100 ms (ms)': median(comparisons[index].on).toFixed(1),
  }));
  return { latencies, packetLoss };
}

try {
  // Exercise the same request-level throttling path as the article.
  await withChrome(async browser => {
    const { latencies, packetLoss } = await measureNetwork(browser);
    console.log('Median fetch-to-headers time, five requests per setting');
    console.table(latencies);
    const completed = packetLoss.filter(result => result.headersMs !== undefined).length;
    console.log('HTTP requests completed at 100% packet loss: ' + completed + '/' + packetLoss.length);
    console.table(packetLoss);
  }, { chromeArgs: ['--disable-features=SocketLayerNetworkThrottling'] });
} finally {
  server.close();
}
