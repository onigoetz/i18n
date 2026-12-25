// Precise, Chrome-free profiling through the V8 inspector protocol.
//
// For each scenario this runs three passes, kept separate so they don't skew each other:
//   1. CPU profile at a fine sampling interval -> self time per function and per source line
//   2. Precise coverage (deterministic)         -> exact call counts per operation
//   3. Sampling heap profile                    -> bytes allocated per function
//
// It also writes a .cpuprofile and a .heapprofile per scenario. You can open those in
// Chrome DevTools, VS Code or speedscope.

import fs from "node:fs";
import { Session } from "node:inspector/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import v8 from "node:v8";

const args = new Map(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, v = "true"] = a.slice(2).split("=");
      return [k, v];
    }),
);

const config = {
  interval: Number(args.get("interval") ?? 50), // µs between CPU samples
  duration: Number(args.get("duration") ?? 2000), // ms of CPU profiling per scenario
  warmup: Number(args.get("warmup") ?? 2000), // ms of warm-up so the JIT has settled
  top: Number(args.get("top") ?? 15),
  only: args.get("only"), // substring filter on scenario names
  all: args.has("all"), // also show functions outside the library under test
  out: args.get("out") ?? "profiles",
  // TurboFan inlines small functions into their callers, which then get their samples.
  // Turning inlining off attributes time to the function that really spends it, but
  // the absolute numbers get worse.
  noInline: args.has("no-inline"),
};

if (config.noInline) {
  v8.setFlagsFromString("--no-turbo-inlining");
  v8.setFlagsFromString("--no-maglev-inlining");
}

const session = new Session();
session.connect();

function runFor(ms, fn) {
  const end = performance.now() + ms;
  let ops = 0;
  while (performance.now() < end) {
    // Batch so the clock reads don't dominate the profile
    for (let i = 0; i < 1000; i++) fn();
    ops += 1000;
  }
  return ops;
}

function shortUrl(url, scriptId) {
  // Builtins have scriptId 0. Code from `new Function` or eval has its own id but no URL
  if (!url) return scriptId === "0" ? "(native)" : "(new Function)";
  const file = url.startsWith("file://") ? fileURLToPath(url) : url;
  return path.relative(process.cwd(), file);
}

const sourceCache = new Map();
async function sourceLine(scriptId, url, line) {
  if (!sourceCache.has(scriptId)) {
    let source = "";
    if (url.startsWith("file://")) {
      source = fs.readFileSync(fileURLToPath(url), "utf8");
    } else {
      // Code from `new Function` has no file, so ask V8 for it. The debugger is only
      // enabled after profiling so it can't affect the measurements.
      await session.post("Debugger.enable");
      ({ scriptSource: source } = await session.post(
        "Debugger.getScriptSource",
        {
          scriptId,
        },
      ));
    }
    sourceCache.set(scriptId, source.split("\n"));
  }
  return (sourceCache.get(scriptId)[line - 1] ?? "").trim().slice(0, 70);
}

function frameKey({ functionName, url, scriptId, lineNumber }) {
  return `${functionName || "(anonymous)"}  ${shortUrl(url, scriptId)}:${lineNumber + 1}`;
}

// Builtins like String#split are native frames. Charge them to the library function
// that called them so their cost shows up where you can act on it.
function attribute(callFrame, ownParentKey, isOwn) {
  if (isOwn(callFrame)) return frameKey(callFrame);
  if (callFrame.scriptId === "0" && ownParentKey) {
    return `${ownParentKey} → ${callFrame.functionName}`;
  }
  return config.all ? frameKey(callFrame) : null;
}

function pct(n, total) {
  return `${((n / total) * 100).toFixed(1).padStart(5)}%`;
}

function table(title, rows) {
  console.log(`\n  ${title}`);
  if (rows.length === 0) {
    console.log("    (nothing matched)");
    return;
  }
  for (const row of rows) console.log(`    ${row}`);
}

// Pass 1
async function cpuProfile(scenario, isOwn) {
  await session.post("Profiler.enable");
  await session.post("Profiler.setSamplingInterval", {
    interval: config.interval,
  });
  await session.post("Profiler.start");
  const ops = runFor(config.duration, scenario.run);
  const { profile } = await session.post("Profiler.stop");
  await session.post("Profiler.disable");

  const samples = profile.samples.length;
  const selfByFn = new Map();
  const selfByLine = new Map();
  let outside = 0;
  let harness = 0;

  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parents = new Map();
  for (const n of profile.nodes) {
    for (const child of n.children ?? []) parents.set(child, n);
  }
  const ownParentKey = (node) => {
    const parent = parents.get(node.id);
    return parent && isOwn(parent.callFrame)
      ? frameKey(parent.callFrame)
      : null;
  };

  for (const node of nodes.values()) {
    const { functionName, url } = node.callFrame;
    const own = isOwn(node.callFrame);
    const ticks = node.hitCount ?? 0;
    if (ticks === 0) continue;

    let fnKey = attribute(node.callFrame, ownParentKey(node), isOwn);
    // V8 internals like (garbage collector) or (program) are always worth seeing
    if (!fnKey && functionName.startsWith("(")) fnKey = functionName;
    if (!fnKey) {
      if (url === import.meta.url) harness += ticks;
      else outside += ticks;
      continue;
    }
    selfByFn.set(fnKey, (selfByFn.get(fnKey) ?? 0) + ticks);

    if (own) {
      for (const { line, ticks: t } of node.positionTicks ?? []) {
        const key = `${node.callFrame.scriptId}\0${url}\0${line}`;
        selfByLine.set(key, (selfByLine.get(key) ?? 0) + t);
      }
    }
  }

  const fnRows = [...selfByFn]
    .sort((a, b) => b[1] - a[1])
    .slice(0, config.top)
    .map(([k, t]) => `${pct(t, samples)}  ${k}`);
  if (harness > 0) {
    fnRows.push(
      `${pct(harness, samples)}  profiling loop: usually library code inlined into it${config.noInline ? "" : ", try --no-inline"}`,
    );
  }
  if (outside > 0) {
    fnRows.push(
      `${pct(outside, samples)}  everything else: the scenario, other packages, natives (--all lists them)`,
    );
  }

  const lineRows = [];
  for (const [k, t] of [...selfByLine]
    .sort((a, b) => b[1] - a[1])
    .slice(0, config.top)) {
    const [scriptId, url, line] = k.split("\0");
    const loc = `${shortUrl(url, scriptId)}:${line}`.padEnd(42);
    const code = await sourceLine(scriptId, url, Number(line));
    lineRows.push(`${pct(t, samples)}  ${loc} ${code}`);
  }

  const nsPerOp = (config.duration * 1e6) / ops;
  console.log(
    `  ${ops.toLocaleString("en-US")} ops in ${config.duration}ms (~${nsPerOp.toFixed(0)} ns/op, profiler overhead included), ${samples} samples every ${config.interval}µs`,
  );
  table("Self time by function", fnRows);
  table("Self time by line (library only)", lineRows);

  return profile;
}

// Pass 2
async function callCounts(scenario, isOwn) {
  const iterations = 1000;
  await session.post("Profiler.enable");
  // Leave `detailed` (block counts) off: it undercounts calls to code that is already
  // optimized, while function-level counts stay exact
  await session.post("Profiler.startPreciseCoverage", {
    callCount: true,
    detailed: false,
  });
  // The first take resets the counters, so only the loop below gets counted
  await session.post("Profiler.takePreciseCoverage");
  for (let i = 0; i < iterations; i++) scenario.run();
  const { result } = await session.post("Profiler.takePreciseCoverage");
  await session.post("Profiler.stopPreciseCoverage");
  await session.post("Profiler.disable");

  const rows = [];
  for (const script of result) {
    for (const fn of script.functions) {
      // ranges[0] covers the whole function, so its count is the call count
      const count = fn.ranges[0].count;
      if (count === 0) continue;
      const callFrame = {
        url: script.url,
        scriptId: script.scriptId,
        functionName: fn.functionName,
      };
      if (!isOwn(callFrame)) continue;
      rows.push([
        fn.functionName || "(anonymous)",
        shortUrl(script.url, script.scriptId),
        count / iterations,
      ]);
    }
  }

  table(
    `Exact calls per operation (precise coverage, ${iterations} ops)`,
    rows
      .sort((a, b) => b[2] - a[2])
      .slice(0, config.top)
      .map(
        ([name, url, n]) =>
          `${String(Number(n.toFixed(2))).padStart(8)}  ${name}  ${url}`,
      ),
  );
}

// Pass 3
async function allocations(scenario, isOwn) {
  await session.post("HeapProfiler.enable");
  await session.post("HeapProfiler.startSampling", {
    samplingInterval: 4096, // bytes; 8× finer than the 32KiB default
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  // Millions of ops still give stable per-op averages, and the saved file stays small
  const ops = runFor(Math.min(config.duration, 500), scenario.run);
  const { profile } = await session.post("HeapProfiler.stopSampling");
  await session.post("HeapProfiler.disable");

  const byFn = new Map();
  let total = 0;
  (function walk(node, ownParentKey) {
    total += node.selfSize;
    const key = attribute(node.callFrame, ownParentKey, isOwn);
    if (key && node.selfSize > 0) {
      byFn.set(key, (byFn.get(key) ?? 0) + node.selfSize);
    }
    const ownKey = isOwn(node.callFrame) ? frameKey(node.callFrame) : null;
    for (const child of node.children) walk(child, ownKey);
  })(profile.head, null);

  const perOp = (bytes) => `${(bytes / ops).toFixed(1).padStart(8)} B`;
  const rows = [...byFn]
    .sort((a, b) => b[1] - a[1])
    .slice(0, config.top)
    .map(([k, bytes]) => `${perOp(bytes)}  ${k}`);
  const rest = total - [...byFn.values()].reduce((a, b) => a + b, 0);
  if (rest > 0) {
    rows.push(
      `${perOp(rest)}  everything else, including library code inlined into the profiling loop${config.noInline ? "" : " (try --no-inline)"}`,
    );
  }
  table(
    `Allocated bytes per operation (sampled, ${(total / ops).toFixed(0)} B/op total)`,
    rows,
  );

  return profile;
}

/**
 * @param {object} options
 * @param {(callFrame: {url: string, scriptId: string, functionName: string}) => boolean} options.isOwn
 *   Decides which functions belong to the library being profiled
 * @param {{name: string, run: () => unknown}[]} options.scenarios
 */
export async function profileAll({ isOwn, scenarios }) {
  fs.mkdirSync(config.out, { recursive: true });

  for (const scenario of scenarios) {
    if (config.only && !scenario.name.includes(config.only)) continue;

    console.log(`\n==> ${scenario.name}`);
    console.log(`  Output: ${JSON.stringify(scenario.run())}`);
    runFor(config.warmup, scenario.run);

    const cpu = await cpuProfile(scenario, isOwn);
    await callCounts(scenario, isOwn);
    const heap = await allocations(scenario, isOwn);

    const slug = scenario.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    fs.writeFileSync(
      path.join(config.out, `${slug}.cpuprofile`),
      JSON.stringify(cpu),
    );
    fs.writeFileSync(
      path.join(config.out, `${slug}.heapprofile`),
      JSON.stringify(heap),
    );
  }

  session.disconnect();
  console.log(`\nProfiles written to ${path.resolve(config.out)}`);
}
