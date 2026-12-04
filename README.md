# DevTools Trace Papercuts

> [!NOTE]
> If you're a human, this is the pair blog post that explains all of the covered papercuts: [DevTools trace papercuts you and your agent should know about](https://calendar.perfplanet.com/2026/devtools-papercuts/), part of the WebPerf Calendar 2026🎄

This repo documents Chrome DevTools trace & CDP papercuts, which can make agents or you spend time on optimizing numbers that appear higher just because you observe them through DevTools.

## Install

Installing the skill makes your agent aware of these papercuts and how to avoid them automatically:

```
npx skills add kurtextrem/devtools-papercuts
```

Alternatively, copy the [SKILL.md](SKILL.md) into a new directory inside an `.agents/skills/` folder (or ask your agent to do it).

<sup>Tip: Have many skills installed? Check out my [skillzero](https://github.com/kurtextrem/skillzero) project, which can save tons of tokens.</sup>

<br />

<hr />

The following is only relevant if you want to reproduce (or contribute) cases (e.g. to check if they've been fixed or not).

### Repro examples

| Repro | What it compares | What to check |
| --- | --- | --- |
| [`timers`](repros/timers.mjs) | Six timer, frame, and idle APIs with no trace, then with CPU samples and call stacks toggled independently | Median synchronous time per call. Check `ProfileChunk` and `args.data.stackTrace` separately. Turning off samples can help while call-stack capture continues. |
| [`invalidation`](repros/invalidation.mjs) | The same three DOM operations and timeline categories with invalidation tracking off and on | Median synchronous time per edit. No explicit layout read is inside the measured interval. |
| [`tooltip`](repros/tooltip.mjs) | Appending beside 3,000 cards versus into an empty sibling, with and without a structural selector. Also compares first-open timings for different Popper host mount strategies. | Layout cost with tracing off. Compare the crowded parent, the persistent host, and mounting the host on demand or during idle. |
| [`abort`](repros/abort.mjs) | Bare `abort()` at 100 levels of recursion with Runtime events off, on, and with a zero inspector stack limit when supported | Median time per call. The abort reason and the workload are identical. |
| [`filmstrip`](repros/filmstrip.mjs) | The same canvas animation with screenshots off and on, plus a separate run with a three-image cap | Browser and GPU process CPU time, p95 frame callback interval, and screenshot coverage independently. Look for the end mark after the last screenshot. |
| [`profiler-startup`](repros/profiler-startup.mjs) | The first click with raw CPU sampling, with the Performance panel warmup, and with sampling off | Click event timestamp to handler. In the saved traces, check when `CpuProfiler::StartProfiling` ran relative to `EventDispatch` and the handler mark. |
| [`wasm-debugger`](repros/wasm-debugger.mjs) | A warmed [Wasm loop](repros/wasm-debugger.wat) with zero, one, or two active debugger sessions | Timings and matching checksums. With a saved trace, look for `wasm.TopTierCompilation` after the last debugger disables. |
| [`dom-tree`](repros/dom-tree.mjs) | Sibling insertion with the DOM domain off, enabled, and after `DOM.getDocument({depth: -1})` | Median insertion time and the insertion/removal notifications received after the full snapshot. |
| [`console`](repros/console.mjs) | Logging the same object with Runtime events off and on | Median time per log call and `Runtime.consoleAPICalled` count. |
| [`network-priority`](repros/network-priority.mjs) | Four concurrent HTTP/2 downloads at equal urgency and with one request at higher initial urgency, using CDP throttling or a priority-aware server at the same nominal rate | Critical response completion time and the initial on-wire `Priority` header. Testing a mid-flight boost also requires a server that honors `PRIORITY_UPDATE` frames. |
| [`automation`](repros/automation.mjs) | Main-thread and worker timings with CPU throttling, request interception with and without a handler delay, and Chromium’s routing and history behavior under Playwright’s settings | Compare loop times, elapsed time for uncached requests, warm-cache server requests, and `pageshow.persisted`. The repro applies the relevant Chromium flags and CDP commands directly. |
| [`input-timing`](repros/input-timing.mjs) | The same click handler triggered by `element.click()`, a CDP press and release, and CDP with a timestamp 250 ms in the past | Check the handler time, Event Timing entries, interaction ID, and reported input delay. |
| [`network-emulation`](repros/network-emulation.mjs) | Three server delays with request-level CDP latency off and at 100 ms, plus HTTP fetches at `packetLoss: 100` | Compare median time to response headers and count completed HTTP requests under the packet-loss setting. |
| [`coverage`](repros/coverage.mjs) | Code compiled during block coverage, the same code after stopping and warming it again, and freshly compiled code with coverage off | Median loop timings with matching checksums. Look at whether a warmup alone restores the timing. |
| [`snapshot-layout`](repros/snapshot-layout.mjs) | A geometry read immediately after a width change, with a DOM or accessibility snapshot in between, and with no inspection | Compare elapsed read time and Chrome’s layout counts before and during the read. The fixture checks that the returned geometry matches. |

The [measurement cases](references/measurement-cases.md) document the original runs and the CDP options that affect the comparisons.

### Run locally

Use Node.js 22 or newer and an installed Chrome or Chromium. Run these commands from this folder.

```sh
npm install

# npm run repro -- <name>
npm run repro -- timers
npm run repro -- network-priority
npm run repro -- all
```

Set `CHROME_PATH` to the browser executable if Chrome is installed somewhere else. Each case starts a separate headless browser with a temporary profile. The network priority repro uses OpenSSL to generate a temporary local TLS certificate.

### Inspect a trace

Set `TRACE_DIR` to save comparison captures. The filmstrip cap and profiler startup examples save traces by default and print their paths.

```sh
TRACE_DIR=/tmp/devtools-repro-traces npm run repro -- timers
npx -y trace-engine-cli scan /tmp/devtools-repro-traces --name Profile,ProfileChunk
npx -y trace-engine-cli scan /tmp/devtools-repro-traces --name TimerInstall,TimerRemove --fields args.data.stackTrace
```

You can also load the `.json.gz` files in Chrome’s Performance panel. The timer, invalidation, filmstrip, and Wasm runs mark the measured windows. The profiler example marks the click handler. A capture reporting data loss fails the repro so its numbers are easy to distinguish from a complete capture.

For the cap check, run `npx -y trace-engine-cli scan <cap-file> --name Screenshot` and look for three screenshots. Then look for the `filmstrip-cap-end` event in the same file.

The trace cases pin the [DevTools category list](https://chromium.googlesource.com/devtools/devtools-frontend/+/047c90eca37c7170d826d72245d5df9281989cf3/front_end/models/trace/types/TraceEvents.ts) for consistent comparisons. The filmstrip case requires the [screenshot cap parameters](https://chromedevtools.github.io/devtools-protocol/tot/Tracing/#method-start) to demonstrate early screenshot cutoff. Its callback intervals and process CPU data measure different things from presentation latency.
