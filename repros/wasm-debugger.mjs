import { readFile } from 'node:fs/promises';
import createWabt from 'wabt';
import { withChrome } from './lib/browser.mjs';
import { cpuSamples, timeline } from './lib/categories.mjs';

const wabt = await createWabt();
const wat = await readFile(new URL('./wasm-debugger.wat', import.meta.url), 'utf8');
const parsed = wabt.parseWat('wasm-debugger.wat', wat);
const bytes = Array.from(parsed.toBinary({}).buffer);
parsed.destroy();

await withChrome(async ({ evaluate, pageSend, send, attach, trace, warmProfiler }) => {
  await evaluate(async bytes => {
    const { instance } = await WebAssembly.instantiate(Uint8Array.from(bytes));
    globalThis.mix = instance.exports.mix;
  }, bytes);

  const rows = {};
  let expectedChecksum;
  async function time(label) {
    const { µs, checksum } = await evaluate(async label => {
      const run = () => mix(1_000_000, 42);
      for (let i = 0; i < 24; i++) run();
      performance.mark(label + '-start');
      const µs = await measureBatch({ samples: 24, run });
      performance.mark(label + '-end');
      return { µs, checksum: run() };
    }, label);
    expectedChecksum ??= checksum;
    if (checksum !== expectedChecksum) throw new Error('The Wasm checksum changed between configurations.');
    rows[label] = { ms: (µs / 1000).toFixed(2), checksum };
  }

  await time('No debugger');
  await pageSend('Debugger.enable');
  await time('Debugger enabled');
  await trace([...timeline, cpuSamples, 'v8.wasm'], async () => {
    await warmProfiler();
    await time('Debugger + raw trace');
    const second = await attach();
    await send('Debugger.enable', {}, second);
    await pageSend('Debugger.disable');
    await time('Second debugger still enabled');
    await send('Debugger.disable', {}, second);
    await time('Both disabled, same trace');
  }, { filename: { name: 'wasm-debugger' } });
  console.log('Median ms per warmed call to the same Wasm export');
  console.table(rows);
});
