import { withChrome } from './lib/browser.mjs';

await withChrome(async ({ evaluate }) => {
  await evaluate(async () => {
    await import('/popper.js');
    const stylesheet = document.createElement('style');
    stylesheet.textContent = `
      .card { height: 4px; }
      .structural .card:nth-last-child(even) { color: red; }
      #anchor { position: fixed; top: 50px; left: 100px; }
      .tooltip { position: absolute; background: white; }
      .portal { position: absolute; top: 0; left: 0; width: 0; height: 0; }
    `;
    document.head.append(stylesheet);
    globalThis.makePage = function (structural, wrapCards = false) {
      document.body.className = structural ? 'structural' : '';
      const cards = document.createDocumentFragment();
      for (let i = 0; i < 3000; i++) {
        const card = document.createElement('div');
        card.className = 'card';
        cards.append(card);
      }
      const root = wrapCards ? document.createElement('main') : document.body;
      const anchor = document.createElement('button');
      anchor.id = 'anchor';
      anchor.textContent = 'Tooltip anchor';
      const host = document.createElement('div');
      document.body.replaceChildren(anchor, host);
      if (wrapCards) document.body.append(root);
      root.append(cards);
      anchor.getBoundingClientRect();
      return { root, anchor, host };
    };
  });

  console.log('Median µs per append → layout read → remove → layout read, tracing off');
  const layout = [];
  for (const structural of [false, true]) {
    for (const placement of ['body', 'empty div', 'div holding cards']) {
      const time = await evaluate(async (structural, placement) => {
        const { root, anchor, host } = makePage(structural, placement === 'div holding cards');
        const parent = placement === 'empty div' ? host : root;
        const tooltip = document.createElement('div');
        tooltip.className = 'tooltip';
        return measureBatch({
          samples: 24,
          run() {
            parent.append(tooltip);
            // The interleaved reads deliberately reproduce the forced style and layout.
            void tooltip.offsetParent;
            tooltip.remove();
            void anchor.getBoundingClientRect();
          },
        });
      }, structural, placement);
      layout.push({ selector: structural ? 'nth-last-child' : 'plain', placement, µs: time.toFixed(1) });
    }
  }
  console.table(layout);

  console.log('Median µs to open a Popper tooltip on the crowded page');
  const mountTimes = [];
  for (const mode of ['settled plain', 'settled absolute', 'on demand', 'during idle']) {
    const time = await evaluate(async mode => {
      const { anchor } = makePage(true);
      const tooltip = document.createElement('div');
      tooltip.className = 'tooltip';
      tooltip.textContent = 'Tooltip';
      const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
      let host;
      let popper;

      function mount() {
        host = document.createElement('div');
        if (mode !== 'settled plain') host.className = 'portal';
        document.body.append(host);
      }

      function close() {
        popper?.destroy();
        tooltip.remove();
      }

      if (mode.startsWith('settled')) {
        mount();
        await nextFrame();
        await nextFrame();
      }

      try {
        return await measureBatch({
          samples: 16,
          async prepare() {
            close();
            if (mode.startsWith('settled')) return;
            host?.remove();
            host = undefined;
            anchor.getBoundingClientRect();
            if (mode === 'during idle') {
              await new Promise(resolve => requestIdleCallback(() => {
                mount();
                resolve();
              }, { timeout: 500 }));
              await nextFrame();
              await nextFrame();
            }
          },
          run() {
            if (!host) mount();
            host.append(tooltip);
            popper = Popper.createPopper(anchor, tooltip, {
              modifiers: [{ name: 'eventListeners', enabled: false }],
            });
            popper.forceUpdate();
          },
        });
      } finally {
        close();
      }
    }, mode);
    mountTimes.push({ host: mode, µs: time.toFixed(1) });
  }
  console.table(mountTimes);
});
