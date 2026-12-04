import { withChrome } from './lib/browser.mjs';
import { median } from './lib/categories.mjs';

await withChrome(async ({ pageSend, evaluate }) => {
  await evaluate(() => {
    const container = document.createElement('main');
    container.id = 'fixture';
    container.style.cssText = 'width:920px; display:grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 2px;';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 3600; i++) {
      const row = document.createElement('div');
      row.textContent = 'Grid item ' + i + ': a few words that wrap differently at narrower widths.';
      frag.appendChild(row);
    }
    container.appendChild(frag);
    document.body.replaceChildren(container);
    window.fixture = container;
    window.initialHeight = container.offsetHeight;
  });
  await pageSend('Performance.enable', { timeDomain: 'timeTicks' });
  async function layoutMetrics() {
    const { metrics } = await pageSend('Performance.getMetrics');
    const map = new Map(metrics.map(({ name, value }) => [name, value]));
    return { count: map.get('LayoutCount'), duration: map.get('LayoutDuration') * 1000 };
  }

  const modes = ['No inspection', 'DOMSnapshot', 'AX full tree'];
  const layout = Object.fromEntries(modes.map(name => [name, []]));
  for (let round = 0; round < 12; round++) {
    const offset = round % modes.length;
    for (const mode of [...modes.slice(offset), ...modes.slice(0, offset)]) {
      await evaluate(() => { fixture.style.width = '920px'; return fixture.offsetHeight; });
      const base = await layoutMetrics();
      await evaluate(() => { fixture.style.width = '620px'; });
      const afterWrite = await layoutMetrics();
      if (afterWrite.count !== base.count) continue;

      if (mode === 'DOMSnapshot') await pageSend('DOMSnapshot.captureSnapshot', { computedStyles: [] });
      else if (mode === 'AX full tree') await pageSend('Accessibility.getFullAXTree', { depth: 1 });
      else await evaluate(() => 0);
      const afterInspection = await layoutMetrics();

      const observed = await evaluate(() => {
        const start = performance.now();
        const height = fixture.offsetHeight;
        return { ms: performance.now() - start, height };
      });
      const afterRead = await layoutMetrics();
      if (observed.height === await evaluate(() => initialHeight)) throw new Error('The layout did not change');
      layout[mode].push({
        layoutBeforeRead: afterInspection.count - afterWrite.count,
        layoutDuringRead: afterRead.count - afterInspection.count,
        layoutMsBeforeRead: afterInspection.duration - afterWrite.duration,
        layoutMsDuringRead: afterRead.duration - afterInspection.duration,
        readMs: observed.ms,
        height: observed.height,
      });
    }
  }
  const heights = new Set(Object.values(layout).flat().map(x => x.height));
  if (heights.size !== 1) throw new Error('Measured geometry changed between cases');
  if (Object.values(layout).some(runs => !runs.length)) throw new Error('No dirty-layout controls recorded');
  // Runs where Chrome laid out the page before inspection were excluded above.
  console.table(Object.fromEntries(Object.entries(layout).map(([k, v]) => [k, {
    runs: v.length,
    'Layouts before read': median(v.map(x => x.layoutBeforeRead)),
    'Layouts during read': median(v.map(x => x.layoutDuringRead)),
    'Layout before read (ms)': median(v.map(x => x.layoutMsBeforeRead)).toFixed(3),
    'Layout during read (ms)': median(v.map(x => x.layoutMsDuringRead)).toFixed(3),
    'Read (ms)': median(v.map(x => x.readMs)).toFixed(3),
  }])));
  await pageSend('Performance.disable');
});
