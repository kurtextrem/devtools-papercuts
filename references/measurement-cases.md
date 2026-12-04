# Chrome DevTools measurement cases

Unless attributed otherwise, the numbers below are local medians from Chrome 158.0.8127.37 on arm64 macOS. Match the configuration and workload when repeating them. The protocol sequences are starting points for a new comparison.

## Timers and trace stacks

`Debugger.setAsyncCallStackDepth({maxDepth: 32})` enabled the scheduling stack path for the debugger case. A separate trace category, `disabled-by-default-devtools.timeline.stack`, captures the call site for timer, animation-frame, and idle-callback trace events. This path can run on cancellation too. In the matching DevTools frontend, **Disable JavaScript samples** removes optional JS sampling while keeping the timeline stack category.

| Synchronous call | Domains and tracing off | Debugger with async stacks | Timeline events, stacks, and CPU samples |
| --- | ---: | ---: | ---: |
| `setTimeout` | 0.27 µs | 1.43 µs | 1.89 µs |
| `clearTimeout` | 0.20 µs | 0.27 µs | 1.84 µs |
| `requestAnimationFrame` | 0.08 µs | 3.16 µs | 1.54 µs |
| `cancelAnimationFrame` | 0.06 µs | 0.12 µs | 1.54 µs |
| `requestIdleCallback` | 0.29 µs | 4.30 µs | 1.72 µs |
| `cancelIdleCallback` | 0.08 µs | 0.06 µs | 1.50 µs |

For a local probe, batch either registrations or cancellations and do the corresponding cleanup or setup outside the timed interval. Hold call-stack depth and script origin constant. `TimerRemove` records a removal attempt before Blink looks up the ID, so a count of those events alone cannot tell you how many live timers were cancelled. Google Chat saw a CPU win from timer coalescing in DevTools and no improvement in its production A/B test. [Blink timer removal](https://chromium.googlesource.com/chromium/src/+/b8c2be851f62f6a394ec57955d7f31335d7cb6d4/third_party/blink/renderer/core/scheduler/dom_timer.cc#300) · [Blink trace payloads](https://chromium.googlesource.com/chromium/src/+/b8c2be851f62f6a394ec57955d7f31335d7cb6d4/third_party/blink/renderer/core/inspector/inspector_trace_events.cc#997) · [Chromium issue 585544830](https://issues.chromium.org/issues/585544830)

### Disabling JavaScript samples

The follow-up used headless Chrome 158.0.8127.89 on arm64 macOS and one cross-origin-isolated page. The trace runs used the Performance panel’s default category list via CDP with no debugger or Runtime event subscription. Toggle `disabled-by-default-v8.cpu_profiler` for sampling and `disabled-by-default-devtools.timeline.stack` for timer call stacks. Run five rounds, rotating the order of conditions. Each round measures 48 Mitata batches of 256 calls per API and condition, with setup and cleanup outside the timed interval. Each value below is the median of the five per-run medians. [DevTools recording categories](https://chromium.googlesource.com/devtools/devtools-frontend/+/047c90eca37c7170d826d72245d5df9281989cf3/front_end/models/trace/types/TraceEvents.ts#3380)

| Synchronous call | No trace | Trace, both on | Trace, samples off | Trace, stacks off | Trace, both off |
| --- | ---: | ---: | ---: | ---: | ---: |
| `setTimeout` | 0.35 µs | 2.73 µs | 1.97 µs | 1.56 µs | 1.21 µs |
| `clearTimeout` | 0.27 µs | 2.60 µs | 1.78 µs | 1.23 µs | 0.86 µs |
| `requestAnimationFrame` | 0.10 µs | 2.25 µs | 1.45 µs | 1.17 µs | 0.72 µs |
| `cancelAnimationFrame` | 0.08 µs | 2.34 µs | 1.54 µs | 1.02 µs | 0.61 µs |
| `requestIdleCallback` | 0.33 µs | 2.73 µs | 1.82 µs | 1.50 µs | 1.02 µs |
| `cancelIdleCallback` | 0.06 µs | 1.68 µs | 1.21 µs | 0.35 µs | 0.29 µs |

With samples off, the saved trace had no `Profile` or `ProfileChunk` events and still had timer events with `args.data.stackTrace`. The median call times dropped 28–36% and remained about 5–21× higher than with tracing off. Both figures use unrounded medians.

## Invalidation tracking and tooltip portals

For a timing comparison, keep base categories fixed and toggle `disabled-by-default-devtools.timeline.invalidationTracking`. In the Performance panel, both Invalidation tracking and CSS Selector Stats can enable it. In one controlled run, median `removeChild` time rose from 0.25 to 2.78 µs and `body.appendChild` from 0.06 to 1.25 µs. A separate recording on a crowded page showed a typical `UpdateLayoutTree` slice rising from about 2.4 to 10 ms with the same affected-element count. Invalidation tracking can also fill a trace buffer early. Chrome DevTools MCP 1.8.0 removed this category from its defaults. [Trace categories](https://chromium.googlesource.com/devtools/devtools-frontend/+/047c90eca37c7170d826d72245d5df9281989cf3/front_end/models/trace/types/TraceEvents.ts#3401) · [MCP buffer-loss report](https://github.com/ChromeDevTools/chrome-devtools-mcp/issues/2499)

To expose real rendering work, insert an absolutely positioned tooltip, read its `offsetParent`, remove it, and read an existing anchor’s `offsetParent`. Compare a parent with 3,000 cards against an empty sibling with the same page content. With tracing off and `.card:nth-last-child(even)`, the median append–read–remove–read cycle was 5.44 ms under `body`, 0.58 ms in the empty sibling, and 5.90 ms in a div holding the same cards. With plain styles those medians were 0.60, 0.58, and 0.59 ms. A tooltip appended at the end can change positions counted from the end of that sibling list. Selectors can also cross the portal boundary, such as a descendant-based `:has()` on `body`. [Blink sibling invalidation](https://chromium.googlesource.com/chromium/src/+/b8c2be851f62f6a394ec57955d7f31335d7cb6d4/third_party/blink/renderer/core/dom/container_node.cc#1678) · [Original Popper case study](https://atfzl.com/articles/don-t-attach-tooltips-to-document-body/)

The Popper 2.11.8 benchmark used the default absolute strategy and disabled scroll and resize listeners for the comparison.

| Empty sibling host | Show and hide, already mounted | First open |
| --- | ---: | ---: |
| Plain | 0.72 ms | 0.44 ms settled, 3.29 ms created on demand |
| Absolutely positioned | 0.12 ms | — |
| Absolute with zero size and visible overflow | 0.11 ms | 0.10 ms settled, 3.08 ms on demand |
| Same zero-size host mounted in `requestIdleCallback`, then two frames before opening | — | 0.39 ms |

Zero size, `z-index: 0`, and `contain: layout` had little effect on their own. `contain: content`, `contain: strict`, and hidden or clipped overflow on the positioned zero-size host hid the tooltip. Validate visibility with a hit test as well as coordinates. With all 3,000 cards inside the portal, the tested containment variants stayed around 6.0–6.4 ms per cycle. The idle callback moved the initial body mutation and restyle earlier. Keep one empty host mounted in the app shell or use a shared mount function that can also run synchronously on first open. [Popper constructors](https://popper.js.org/docs/v2/constructors/) · [CSS containment](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Containment/Using) · [Idle callback behavior](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestIdleCallback)

## Runtime, DOM, and accessibility sessions

- **Abort.** Compare a bare `abort()` on a fresh controller at fixed recursion depth with Runtime events off, `Runtime.enable`, then `Runtime.setMaxCallStackSizeToCapture({size: 0})` if supported. The 100-level benchmark measured 1.91, 13.55, and 1.80 µs per call. V8 uses the greatest inspector stack limit among enabled Runtime agents. Preserve the abort reason in production code. Calling `abort("")` changes the reason to an empty string. [V8 capture limits](https://chromium.googlesource.com/v8/v8/+/b601a2347f005e8bfadd32f285df97ffba5cf1bd/src/inspector/v8-debugger.cc#1123) · [Experimental CDP command](https://chromedevtools.github.io/devtools-protocol/tot/Runtime/#method-setMaxCallStackSizeToCapture) · [Abort reason](https://developer.mozilla.org/en-US/docs/Web/API/AbortController/abort#reason)
- **Console.** Compare logging the same payload with and without Runtime events. Logging a short message with an object went from 1.41 to 18.55 µs per call. V8 wraps arguments and emits `Runtime.consoleAPICalled`, even when the receiving harness discards the event. [V8 console dispatch](https://chromium.googlesource.com/v8/v8/+/b601a2347f005e8bfadd32f285df97ffba5cf1bd/src/inspector/v8-console-message.cc#376)
- **DOM.** Compare `DOM.enable` alone against the same session after `DOM.getDocument({depth: -1})`. Median sibling insertion went from 0.16 to 0.78 µs after requesting the tree. Across repeated batches the client received 35,040 insertions and 35,040 removals. Blink serializes insertion payloads for parents whose children the client requested. `depth: -1` requests all descendant levels. Set `pierce: true` to request traversal into iframes and shadow roots too. Record both options when comparing snapshots. [Blink DOM dispatch](https://chromium.googlesource.com/chromium/src/+/b8c2be851f62f6a394ec57955d7f31335d7cb6d4/third_party/blink/renderer/core/inspector/inspector_dom_agent.cc#2931) · [CDP `DOM.getDocument`](https://chromedevtools.github.io/devtools-protocol/tot/DOM/#method-getDocument)
- **Accessibility.** On an already-loaded test page, `Accessibility.enable` alone produced zero AX lifecycle events in the sampled window. After `Accessibility.getRootAXNode`, the same mutations produced 30 across 10 frames. Blink’s cache can perform work later in the frame. An AX snapshot taken for automation can therefore change a subsequent measurement. [Blink AX root query](https://chromium.googlesource.com/chromium/src/+/b8c2be851f62f6a394ec57955d7f31335d7cb6d4/third_party/blink/renderer/modules/accessibility/inspector_accessibility_agent.cc#256)

## Filmstrip CPU and coverage

Repeat the same animated workload in a warmed tab with the screenshot category off and on. Read `SystemInfo.getProcessInfo` immediately before and after the animation, before exporting the trace. Sum CPU-time deltas for the same processes. Keep process CPU, renderer measurements, frame cadence, and actual presentation latency distinct.

For a 1.8-second, 1200 × 800 headless canvas animation on an M4 Max, four runs per configuration gave these medians.

| Screenshot preset | Browser plus GPU CPU | GPU CPU |
| --- | ---: | ---: |
| Off | 275 ms | 231 ms |
| Up to 500 × 500 | 623 ms | 433 ms |
| Up to 1000 × 1000 | 641 ms | 216 ms |

The p95 `requestAnimationFrame` interval stayed at 16.67 ms across all runs. The experiment established additional CPU time, with actual display presentation latency outside its scope. The 1000 px preset reached its 100-frame cap in the saved trace. A separate 36-frame run capped at three screenshots retained the end mark and reported `dataLossOccurred: false`. Use the cap and action markers to distinguish filmstrip coverage from recording coverage. [Chromium frame capture](https://chromium.googlesource.com/chromium/src/+/b8c2be851f62f6a394ec57955d7f31335d7cb6d4/content/browser/devtools/protocol/tracing_handler.cc#1123) · [Screenshot serialization](https://chromium.googlesource.com/chromium/src/+/b8c2be851f62f6a394ec57955d7f31335d7cb6d4/content/browser/devtools/devtools_traceable_screenshot.cc#28) · [CDP process info](https://chromedevtools.github.io/devtools-protocol/tot/SystemInfo/#method-getProcessInfo)

## CPU profiler startup inside the first action

On a page with 10,000 compiled functions, `CpuProfiler::StartProfiling` ran inside `EventDispatch(click)` on the relevant renderer thread, before the handler, in three raw sampled traces. The startup slices were 26.05–27.43 ms. Repeat with the Performance panel’s warmup sent to the page session after starting the trace and before marking or dispatching the timed action.

```json
{
  "id": 1,
  "method": "Runtime.evaluate",
  "params": {
    "expression": "(async function(){ await 1; })()",
    "throwOnSideEffect": true
  }
}
```

| Setup | Median event timestamp to handler | Median click dispatch |
| --- | ---: | ---: |
| Raw trace with CPU sampling | 26.83 ms | 27.14 ms |
| Same sampling with warmup | 0.30 ms | 0.63 ms |
| Same base categories without sampling | 0.35 ms | 0.54 ms |

Look for the startup event on the measured target’s thread. The warmup shifts that work earlier in the trace. [DevTools warmup implementation](https://chromium.googlesource.com/devtools/devtools-frontend/+/047c90eca37c7170d826d72245d5df9281989cf3/front_end/panels/timeline/TimelineController.ts#360)

## Wasm debug mode and tiering

V8 can remove optimized Wasm when the first debugger enables on the isolate. The last debugger must disable before the module can leave debug mode. The Performance panel suspends its own debugger when recording starts. Raw `Tracing.start` keeps existing debugger state.

In one synthetic integer-mixing loop, every condition used the same module, input, and checksum, with warmup repeated after each change. There were no breakpoints.

| Condition | Median call |
| --- | ---: |
| Warm baseline | 2.72 ms |
| After `Debugger.enable` | 5.41 ms |
| Raw sampling with debugger enabled | 5.81 ms |
| First debugger disables, second stays enabled | 5.84 ms |
| Last debugger disables, same trace continues | 3.26 ms |
| Warm repeat after trace ends | 2.87 ms |

The `v8.wasm` category showed two `wasm.TopTierCompilation` slices after the final debugger was disabled and before the next benchmark mark. Use a fixed input and compare checksums when reproducing. Warm each configuration and use the tier events to place recompilation in time. [Debugger lifecycle](https://chromium.googlesource.com/v8/v8/+/b601a2347f005e8bfadd32f285df97ffba5cf1bd/src/inspector/v8-debugger.cc#104) · [Wasm engine transitions](https://chromium.googlesource.com/v8/v8/+/b601a2347f005e8bfadd32f285df97ffba5cf1bd/src/wasm/wasm-engine.cc#856) · [DevTools debugger suspension](https://chromium.googlesource.com/devtools/devtools-frontend/+/047c90eca37c7170d826d72245d5df9281989cf3/front_end/core/sdk/DebuggerModel.ts#967)

## CPU throttling, request interception, and history navigation

These runs used headless Chrome 158.0.8127.89 on arm64 macOS and localhost fixtures.

- **CPU throttling.** The same integer loop ran on the main thread and in a dedicated worker with rates set to 1 and 6. The rate order was 1, 6, 6, 1. Each value is the median of two per-run Mitata medians, with 12 samples per run. Main-thread time went from 12.68 to 74.76 ms. Worker time went from 12.22 to 12.47 ms and was measured inside the worker. [Chrome’s CPU throttling overview](https://developer.chrome.com/blog/devtools-grounded-real-world#how_cpu_throttling_works_in_devtools)
- **Pass-through interception and cache.** For 30 sequential uncached requests, the medians of five batches were 14.8 ms with interception off, 21.0 ms when the client continued each request immediately, and 208.0 ms when it waited 5 ms before continuing. Separately, a repeat fetch for a fresh cached response made zero requests to the server with caching on and one with the CDP settings Playwright uses for routing. [CDP Fetch protocol](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Fetch.pdl#L65-L76) · [Playwright Chromium adapter](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/server/chromium/crNetworkManager.ts#L152-L175)
- **Back/forward cache.** On A → B → Back, default Chrome reported `pageshow.persisted === true` and kept A’s per-document ID. With Playwright’s default `--disable-back-forward-cache` flag, Chrome reported `false` and created a new document ID. A made no additional document request to the server in either run. [Playwright launch flags](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/server/chromium/chromiumSwitches.ts#L62-L67)

## Input timing and network emulation

These runs used headless Chrome 158.0.8127.89 on arm64 macOS and localhost fixtures.

- **Input timing.** A scripted `element.click()` ran a 60 ms handler and produced no click entry. CDP mouse press and release ran the same handler and produced a 64 ms entry with a nonzero interaction ID at a 16 ms observer threshold. The default observer omitted it. Backdating the input timestamp by 250 ms raised reported input delay from 0.16 to 252.09 ms. The handler stayed at about 60 ms. [Event Timing specification](https://www.w3.org/TR/event-timing/#sec-events-exposed) · [Chromium timestamp handling](https://github.com/chromium/chromium/blob/main/content/browser/devtools/protocol/input_handler.cc#L124-L134)
- **Latency floor.** For server delays of 0, 55, and 170 ms, median fetch-to-headers times over five requests were 1.2, 57.2, and 172.2 ms with CDP latency off. They were 105.2, 105.4, and 172.7 ms with 100 ms of request-level CDP latency. [Chromium request-level throttler](https://github.com/chromium/chromium/blob/main/services/network/throttling/throttling_network_interceptor.cc#L120-L137)
- **Packet loss.** All five HTTP fetches completed with the 100 ms latency rule still active and `packetLoss: 100`. The CDP setting applies to WebRTC. [CDP Network protocol](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Network.pdl#L938-L957)

## Block coverage and layout inspection

These runs used headless Chrome 158.0.8127.89 on arm64 macOS and localhost fixtures.

- **Block coverage.** V8 compiled an integer loop after starting `Profiler.startPreciseCoverage({callCount: false, detailed: true})`. The median was 12.775 ms with coverage on. After stopping coverage and warming the same function again it was 7.525 ms. Compiling a fresh copy of the same loop with coverage off brought it down to 1.200 ms. Each number is the median of three per-run Mitata medians, with 18 samples per run and matching checksums. [V8 coverage implementation](https://github.com/v8/v8/blob/main/src/debug/debug-coverage.cc#L774-L825)
- **Snapshot layout.** The fixture changed the width of a 3,600-element grid and then read `offsetHeight`. Median read time was 11.155 ms without a snapshot and 0.005 ms after either `DOMSnapshot.captureSnapshot({computedStyles: []})` or `Accessibility.getFullAXTree({depth: 1})`. `Performance.getMetrics` showed that layout ran during the read in the control and before it in both snapshot cases. The comparison excluded runs where a frame had already done layout before inspection and verified that the geometry matched. [DOM snapshot source](https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/core/inspector/inspector_dom_snapshot_agent.cc#L262-L280) · [Accessibility snapshot source](https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/modules/accessibility/inspector_accessibility_agent.cc#L215-L234)
