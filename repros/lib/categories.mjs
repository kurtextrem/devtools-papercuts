// DevTools frontend TraceEvents.ts DefaultCategories, without the timer stack category.
// https://chromium.googlesource.com/devtools/devtools-frontend/+/047c90eca37c7170d826d72245d5df9281989cf3/front_end/models/trace/types/TraceEvents.ts
export const timeline = [
  'blink.console', 'blink.user_timing', 'loading', 'devtools.timeline',
  'disabled-by-default-devtools.target-rundown', 'disabled-by-default-devtools.timeline.frame',
  'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.v8-source-rundown-sources',
  'disabled-by-default-devtools.v8-source-rundown', 'disabled-by-default-layout_shift.debug',
  'disabled-by-default-v8.inspector', 'disabled-by-default-v8.cpu_profiler.hires',
  'disabled-by-default-lighthouse', 'v8.execute', 'v8', 'cppgc', 'navigation', 'rail',
];
export const cpuSamples = 'disabled-by-default-v8.cpu_profiler';
export const timerStacks = 'disabled-by-default-devtools.timeline.stack';
export const invalidation = 'disabled-by-default-devtools.timeline.invalidationTracking';
export const screenshots = 'disabled-by-default-devtools.screenshot';

export function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
