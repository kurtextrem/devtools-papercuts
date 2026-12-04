import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { access, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { finished } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';

const commandTimeout = 30_000;

async function findChrome() {
  const paths = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
  ];
  for (const path of paths.filter(Boolean)) {
    if (await access(path).then(() => true, () => false)) return path;
  }
  throw new Error('Set CHROME_PATH to your Chrome or Chromium executable.');
}

function connect(child) {
  const events = new EventEmitter();
  const pending = new Map();
  let nextId = 0;
  let buffer = '';
  let stderr = '';
  let failure;

  child.stderr.setEncoding('utf8').on('data', chunk => {
    stderr = (stderr + chunk).slice(-2000);
  });
  const fail = error => {
    failure = error;
    for (const { reject } of pending.values()) reject(error);
  };

  child.once('error', fail);
  child.once('exit', (code, signal) => fail(new Error(`Chrome exited (${code ?? signal}). ${stderr}`)));
  child.stdio[3].on('error', fail);
  child.stdio[4].on('error', fail);
  child.stdio[4].setEncoding('utf8').on('data', chunk => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\0')) !== -1) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      const message = JSON.parse(frame);
      if (message.method) events.emit(message.method, message.params, message.sessionId);
      else pending.get(message.id)?.resolve(message);
    }
  });

  async function send(method, params = {}, sessionId) {
    if (failure) throw failure;
    const id = ++nextId;
    let timeout;
    try {
      const response = await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        timeout = setTimeout(() => reject(new Error(`${method} timed out. ${stderr}`)), commandTimeout);
        child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
      });
      if (response.error) {
        const error = new Error(`${method}: ${response.error.message}`);
        error.code = response.error.code;
        throw error;
      }
      return response.result;
    } finally {
      clearTimeout(timeout);
      pending.delete(id);
    }
  }

  return { send, events };
}

async function saveTrace(send, handle, path) {
  const output = createWriteStream(path);
  const completed = finished(output);
  // A file error can arrive while CDP is still reading the next chunk.
  completed.catch(() => {});
  try {
    let eof = false;
    while (!eof) {
      const part = await send('IO.read', { handle, size: 1024 * 1024 });
      if (part.data) {
        const bytes = Buffer.from(part.data, part.base64Encoded ? 'base64' : 'utf8');
        if (!output.write(bytes)) await once(output, 'drain');
      }
      eof = part.eof;
    }
    output.end();
    await completed;
  } finally {
    output.destroy();
  }
}

export async function withChrome(run, { width = 1280, height = 900, chromeArgs = [] } = {}) {
  const executable = await findChrome();
  const mitata = await readFile(new URL('lib.mjs', import.meta.resolve('mitata')));
  const popper = await readFile(new URL('../umd/popper.js', import.meta.resolve('@popperjs/core')));
  const measure = await readFile(new URL('./measure.mjs', import.meta.url));
  const sources = new Map([
    ['/mitata.mjs', mitata],
    ['/popper.js', popper],
    ['/measure.mjs', measure],
  ]);

  const server = createServer((request, response) => {
    const source = sources.get(request.url);
    const page = request.url === '/';
    response.writeHead(source || page ? 200 : 404, {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Content-Type': source ? 'text/javascript' : 'text/html; charset=utf-8',
    });
    response.end(source ?? (page ? '<!doctype html><meta charset="utf-8"><title>Trace repro</title>' : ''));
  });

  let child;
  let send;
  let profile;
  let traceDirectory;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const pageUrl = `http://127.0.0.1:${server.address().port}/`;
    profile = await mkdtemp(join(tmpdir(), 'devtools-repro-profile-'));
    child = spawn(executable, [
      '--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
      '--disable-background-networking', '--disable-component-update', '--disable-sync',
      `--user-data-dir=${profile}`, `--window-size=${width},${height}`, ...chromeArgs, pageUrl,
    ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
    const connection = connect(child);
    ({ send } = connection);
    const { events } = connection;

    const { product } = await send('Browser.getVersion');
    console.log(`${product} · ${process.platform} ${process.arch}`);
    const { targetInfos } = await send('Target.getTargets');
    const page = targetInfos.find(target => target.type === 'page');
    if (!page) throw new Error('Chrome did not create its initial benchmark page.');
    const { targetId } = page;
    const attach = async () => (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    const sessionId = await attach();
    const pageSend = (method, params) => send(method, params, sessionId);

    async function evaluate(fn, ...args) {
      const expression = `(${fn.toString()})(...${JSON.stringify(args)})`;
      const { result, exceptionDetails } = await pageSend('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true,
      });
      if (exceptionDetails) throw new Error(result.description ?? exceptionDetails.text);
      return result.value;
    }

    let ready = false;
    for (let attempt = 0; attempt < 60 && !ready; attempt++) {
      ready = await evaluate(() => crossOriginIsolated && !!document.body).catch(() => false);
      if (!ready) await delay(50);
    }
    if (!ready) throw new Error('The benchmark page never became cross-origin isolated.');
    await evaluate(async () => {
      const { measureBatch } = await import('/measure.mjs');
      globalThis.measureBatch = measureBatch;
    });

    async function trace(categories, action, { filename, ...options } = {}) {
      // The page session supplies frame metadata and associates screenshot capture with the page.
      await pageSend('Tracing.start', {
        categories: ['-*', ...categories].join(','),
        transferMode: 'ReturnAsStream', streamCompression: 'gzip', ...options,
      });
      let result;
      let actionError;
      try {
        result = await action();
      } catch (error) {
        actionError = error;
      }
      const completion = once(events, 'Tracing.tracingComplete', { signal: AbortSignal.timeout(commandTimeout) });
      completion.catch(() => {});
      await pageSend('Tracing.end');
      const [capture] = await completion;
      if (!capture.stream) throw new Error('Chrome did not return a trace stream.');
      let path;
      try {
        if (filename && (process.env.TRACE_DIR || filename.alwaysSave)) {
          if (!traceDirectory) {
            const root = resolve(process.env.TRACE_DIR ?? tmpdir());
            await mkdir(root, { recursive: true });
            traceDirectory = await mkdtemp(join(root, 'devtools-repro-traces-'));
          }
          path = join(traceDirectory, filename.name + '.json.gz');
          await saveTrace(pageSend, capture.stream, path);
          console.log(`Trace ${path}`);
        }
      } finally {
        await pageSend('IO.close', { handle: capture.stream });
      }
      if (actionError) throw actionError;
      if (capture.dataLossOccurred) throw new Error('The trace lost data. Reduce the workload before comparing it.');
      return { result, path, dataLossOccurred: capture.dataLossOccurred };
    }

    async function warmProfiler() {
      // The Performance panel sends this evaluation before the measured action.
      await pageSend('Runtime.evaluate', {
        expression: '(async function(){ await 1; })()',
        throwOnSideEffect: true,
      });
    }

    await run({ send, pageSend, sessionId, events, attach, evaluate, trace, warmProfiler });
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit').catch(() => {});
      await send?.('Browser.close').catch(() => child.kill());
      await Promise.race([exited, delay(2500, undefined, { ref: false })]);
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
    if (server.listening) await new Promise(resolve => server.close(resolve));
    if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}
