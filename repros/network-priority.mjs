import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createSecureServer } from 'node:http2';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { withChrome } from './lib/browser.mjs';
import { median } from './lib/categories.mjs';

const host = 'priority-bench.test';
const streamCount = 4;
const payload = Buffer.alloc(128 * 1024, 97);
const rate = 512 * 1024;
const chunkSize = 4096;
const rounds = 5;

async function createTlsCredentials() {
  const directory = await mkdtemp(join(tmpdir(), 'devtools-repro-h2-'));
  try {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '1',
      '-subj', '/CN=' + host, '-addext', 'subjectAltName=DNS:' + host,
      '-keyout', 'key.pem', '-out', 'cert.pem',
    ], { cwd: directory, stdio: 'pipe' });
    const [key, cert] = await Promise.all([
      readFile(join(directory, 'key.pem')),
      readFile(join(directory, 'cert.pem')),
    ]);
    const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
    const pin = createHash('sha256').update(spki).digest('base64');
    return { key, cert, pin };
  } catch (error) {
    throw new Error('Could not generate the local TLS certificate. Install OpenSSL with support for req -addext.', { cause: error });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function sendPaced(batch) {
  while (batch.length) {
    await delay(1000 * chunkSize / rate);
    // Serve the highest urgency first and rotate among incremental streams of equal urgency.
    const index = batch.reduce((best, entry, i) => entry.urgency < batch[best].urgency ? i : best, 0);
    const [entry] = batch.splice(index, 1);
    if (entry.stream.destroyed || entry.stream.closed) continue;
    const chunk = payload.subarray(entry.offset, entry.offset + chunkSize);
    entry.offset += chunk.length;
    if (entry.offset === payload.length) {
      entry.stream.end(chunk);
    } else {
      entry.stream.write(chunk);
      batch.push(entry);
    }
  }
}

async function fetchBatch(id, high, size, count) {
  const start = performance.now();
  return Promise.all(Array.from({ length: count }, async (_, i) => {
    const url = new URL('/payload', location.href);
    url.search = new URLSearchParams({ id, i });
    const response = await fetch(url, { priority: i === 0 && high ? 'high' : 'low' });
    const data = await response.arrayBuffer();
    if (!response.ok || data.byteLength !== size) throw new Error('Unexpected response');
    const end = performance.now() - start;
    const protocol = performance.getEntriesByName(url.href).at(-1)?.nextHopProtocol;
    return { end, protocol };
  }));
}

const { key, cert, pin } = await createTlsCredentials();
const server = createSecureServer({ key, cert });
const sessions = new Set();
const pending = new Map();
const wire = new Map();
server.on('session', session => {
  sessions.add(session);
  session.once('close', () => sessions.delete(session));
});
server.on('stream', (stream, headers) => {
  // Closing Chrome can reset streams that are still open after a failed run.
  stream.on('error', () => {});
  const url = new URL(headers[':path'], 'https://' + host);
  if (url.pathname !== '/payload') {
    stream.respond({ ':status': url.pathname === '/' ? 200 : 404, 'content-type': 'text/html' });
    stream.end('<!doctype html><title>HTTP/2 priority repro</title>');
    return;
  }

  const id = url.searchParams.get('id');
  const batch = pending.get(id) ?? [];
  pending.set(id, batch);
  const priority = headers.priority ?? '';
  const urgency = Number(priority.match(/(?:^|,\s*)u=([0-7])(?:,|$)/)?.[1] ?? 3);
  batch.push({ stream, index: Number(url.searchParams.get('i')), priority, urgency, offset: 0 });
  // Wait for every request so the comparison isolates response scheduling.
  if (batch.length !== streamCount) return;
  pending.delete(id);
  wire.set(id, batch.toSorted((a, b) => a.index - b.index).map(({ priority, urgency }) => ({ priority, urgency })));
  const sharedConnection = batch.every(entry => entry.stream.session === batch[0].stream.session);
  for (const { stream: response } of batch) {
    if (response.destroyed || response.closed) continue;
    if (!sharedConnection) {
      response.respond({ ':status': 500 });
      response.end();
      continue;
    }
    response.respond({
      ':status': 200, 'content-type': 'application/octet-stream',
      'content-length': payload.length, 'cache-control': 'no-store',
    });
    if (id.startsWith('cdp-')) response.end(payload);
  }
  if (sharedConnection && id.startsWith('h2-')) {
    sendPaced(batch).catch(error => {
      for (const { stream: response } of batch) response.destroy(error);
    });
  }
});

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'https://' + host + ':' + server.address().port;
  await withChrome(async ({ pageSend, evaluate, events, sessionId }) => {
    await pageSend('Page.enable');
    const loaded = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        events.off('Page.loadEventFired', onLoad);
        reject(new Error('HTTP/2 page did not load'));
      }, 10_000);
      function onLoad(_params, receivedSession) {
        if (receivedSession !== sessionId) return;
        clearTimeout(timeout);
        events.off('Page.loadEventFired', onLoad);
        resolve();
      }
      events.on('Page.loadEventFired', onLoad);
    });
    const [navigation] = await Promise.all([pageSend('Page.navigate', { url: origin }), loaded]);
    if (navigation.errorText) throw new Error(navigation.errorText);
    if (await evaluate(() => location.origin) !== origin) throw new Error('HTTP/2 origin did not load');
    await pageSend('Network.enable');

    const modes = ['cdp-low', 'cdp-high', 'h2-low', 'h2-high'];
    const times = Object.fromEntries(modes.map(mode => [mode, []]));
    for (let round = 0; round <= rounds; round++) {
      const offset = round % modes.length;
      for (const mode of [...modes.slice(offset), ...modes.slice(0, offset)]) {
        const cdp = mode.startsWith('cdp-');
        const high = mode.endsWith('high');
        await pageSend('Network.emulateNetworkConditions', {
          offline: false, latency: 0, downloadThroughput: cdp ? rate : -1, uploadThroughput: -1,
        });
        await delay(75);
        const id = mode + '-' + round;
        const result = await evaluate(fetchBatch, id, high, payload.length, streamCount);
        const priorities = wire.get(id);
        const expected = high ? 'u=1, i' : 'i';
        if (!result.every(item => item.protocol === 'h2')) throw new Error('Expected HTTP/2 responses');
        if (priorities?.[0]?.priority !== expected || priorities.slice(1).some(item => item.priority !== 'i')) {
          throw new Error('Unexpected on-wire Priority headers: ' + JSON.stringify(priorities));
        }
        const minimumBatchTime = 0.75 * 1000 * streamCount * payload.length / rate;
        if (Math.max(...result.map(item => item.end)) < minimumBatchTime) {
          throw new Error('Download cap did not take effect for ' + mode);
        }
        if (round > 0) times[mode].push(result[0].end);
      }
    }

    console.log('Critical response median, five runs per setting. On-wire headers: i → u=1, i.');
    console.table(Object.fromEntries(['cdp', 'h2'].map(mode => {
      const equal = median(times[mode + '-low']);
      const high = median(times[mode + '-high']);
      return [mode === 'cdp' ? 'CDP request throttling' : 'Priority-aware HTTP/2 server', {
        'Equal priority (ms)': equal.toFixed(1), 'Higher priority (ms)': high.toFixed(1),
        'Speedup': (equal / high).toFixed(2) + '×',
      }];
    })));
  }, { chromeArgs: [
    // The blog benchmark measures Chrome's request-level throttling path.
    '--disable-features=SocketLayerNetworkThrottling',
    '--ignore-certificate-errors-spki-list=' + pin,
    '--no-proxy-server',
    '--host-resolver-rules=MAP ' + host + ' 127.0.0.1',
  ] });
} finally {
  for (const session of sessions) session.destroy();
  server.close();
}
