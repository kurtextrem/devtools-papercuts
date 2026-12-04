import { withChrome } from './lib/browser.mjs';
import { median, screenshots, timeline } from './lib/categories.mjs';

await withChrome(async ({ send, evaluate, trace }) => {
  await evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 800;
    document.body.style.margin = '0';
    document.body.append(canvas);
    globalThis.context = canvas.getContext('2d', { alpha: false });
  });

  async function animate(label, frames) {
    const intervals = [];
    let last;
    performance.mark(label + '-start');
    for (let i = 0; i < frames; i++) {
      const stamp = await new Promise(resolve => requestAnimationFrame(resolve));
      if (last !== undefined) intervals.push(stamp - last);
      last = stamp;
      const hue = i * 7 % 360;
      context.fillStyle = `hsl(${hue} 60% 76%)`;
      context.fillRect(0, 0, 1200, 800);
      for (let tile = 0; tile < 300; tile++) {
        context.fillStyle = `hsl(${(hue + tile) % 360} 70% 45%)`;
        context.fillRect((tile * 73 + i * 13) % 1200, (tile * 31 + i * 9) % 800, 28, 28);
      }
    }
    performance.mark(label + '-end');
    return intervals.toSorted((a, b) => a - b)[Math.ceil(intervals.length * 0.95) - 1];
  }

  async function cpuDelta(label) {
    const { processInfo: before } = await send('SystemInfo.getProcessInfo');
    const p95 = await evaluate(animate, label, 105);
    const { processInfo: after } = await send('SystemInfo.getProcessInfo');
    const cpu = { browser: 0, gpu: 0 };
    for (const type of Object.keys(cpu)) {
      const original = before.filter(process => process.type.toLowerCase() === type);
      if (!original.length) throw new Error(`Chrome did not report a ${type} process.`);
      for (const start of original) {
        const end = after.find(process => process.id === start.id && process.type === start.type);
        if (!end || end.cpuTime < start.cpuTime) throw new Error(`The ${type} process changed during the sample.`);
        cpu[type] += (end.cpuTime - start.cpuTime) * 1000;
      }
    }
    return { 'Browser + GPU CPU ms': cpu.browser + cpu.gpu, 'GPU CPU ms': cpu.gpu, 'rAF p95 ms': p95 };
  }

  await evaluate(animate, 'filmstrip-warmup', 12);
  const runs = { Off: [], On: [] };
  for (let round = 0; round < 4; round++) {
    for (const enabled of [round % 2 !== 0, round % 2 === 0]) {
      const label = `filmstrip-${enabled ? 'on' : 'off'}-${round + 1}`;
      const { result } = await trace(enabled ? [...timeline, screenshots] : timeline, () => cpuDelta(label), {
        screenshotMaxSize: 500,
        filename: round === 0 ? { name: label } : undefined,
      });
      runs[enabled ? 'On' : 'Off'].push(result);
    }
  }
  console.log('Median of four runs per filmstrip setting');
  console.table(Object.fromEntries(Object.entries(runs).map(([label, samples]) => [
    label, Object.fromEntries(Object.keys(samples[0]).map(metric => [
      metric, median(samples.map(sample => sample[metric])).toFixed(2),
    ])),
  ])));

  const cap = await trace([...timeline, screenshots], () => evaluate(animate, 'filmstrip-cap', 36), {
    screenshotMaxSize: 500, screenshotMaxCount: 3,
    filename: { name: 'filmstrip-cap', alwaysSave: true },
  });
  console.log(`Three-image cap on a 36-frame animation; dataLossOccurred: ${cap.dataLossOccurred}.`);
  console.log('Compare the Screenshot count with the filmstrip-cap-end mark in the saved trace.');
});
