const examples = [
  'timers', 'invalidation', 'tooltip', 'abort', 'filmstrip',
  'profiler-startup', 'wasm-debugger', 'dom-tree', 'console', 'network-priority', 'automation',
  'input-timing', 'network-emulation', 'coverage', 'snapshot-layout',
];

const name = process.argv[2];
if (!name || name === '--help') {
  console.log('Usage: npm run repro -- <' + [...examples, 'all'].join('|') + '>');
} else if (name === 'all' || examples.includes(name)) {
  for (const example of name === 'all' ? examples : [name]) {
    console.log('\n' + example);
    await import('./' + example + '.mjs');
  }
} else {
  console.error('Unknown repro:', name);
  process.exitCode = 1;
}
