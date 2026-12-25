# Profiling

How to find out where `@onigoetz/messageformat` and `@onigoetz/make-plural` spend their time.
For throughput numbers, use `benchmark.js` instead; profilers slow the code down while they
measure it.

## Choosing a tool

| Tool | Precision | Shows | Setup |
| ---- | --------- | ----- | ----- |
| [`profile` scripts](#the-profile-scripts) (recommended) | 50µs samples, exact call counts | Time per function and per line, calls and bytes per operation, flame graphs | None |
| [`node --prof`](#node---prof) | ~5ms | Time per function, including C++ and builtins | None |
| [pprof](#pprof) | ~2ms | Time per function, without native functions | `yarn add @datadog/pprof` |
| [`perf`](#perf-linux-only) | Very detailed, but misses things under 1ms | Native stacks, kernel included | Linux, or Docker on macOS |
| [Deopt Explorer](#deoptimizations) | n/a | Why V8 deoptimizes a function | `npm install --global dexnode` |

## The `profile` scripts

The `profile` scripts collect the same data Chrome DevTools does, through the
[`node:inspector`](https://nodejs.org/api/inspector.html) API, without opening Chrome. On top
of a flame graph you get plain-text tables that point at the line of code to change.

| Script | Profiles | Scenarios |
| ------ | -------- | --------- |
| [`profile-precise.mjs`](profile-precise.mjs) | `@onigoetz/messageformat` | `parse:` and `render:` for each message from `benchmark.js` |
| [`../benchmark-plural/profile.mjs`](../benchmark-plural/profile.mjs) | `@onigoetz/make-plural` | `Compile rules`, and `Select <locale>` for en, fr, ru, ar, pl, cy |

Both use the shared harness in [`/profile-utils.mjs`](../../profile-utils.mjs). They import the
libraries' workspace builds (`dist/esm`, unminified), so build them first:

```bash
yarn build
yarn workspace @onigoetz/messageformat-benchmark profile
yarn workspace @onigoetz/benchmark-plural profile

# Narrow down to one scenario, and see where the time goes inside small functions
yarn workspace @onigoetz/benchmark-plural profile --only="Select ru" --no-inline
```

| Option | Default | Effect |
| ------ | ------- | ------ |
| `--only=<text>` | | Only run scenarios whose name contains `<text>`, e.g. `--only="render:"` |
| `--no-inline` | off | Disable V8 inlining, see [Inlining](#inlining) |
| `--all` | off | Also list functions outside the library under test |
| `--interval=<µs>` | `50` | CPU sampling interval. `node --cpu-prof` uses 1000 |
| `--duration=<ms>` | `2000` | CPU profiling time per scenario |
| `--warmup=<ms>` | `2000` | Time spent running the scenario before measuring, so the JIT settles |
| `--top=<n>` | `15` | Rows per table |
| `--out=<dir>` | `profiles` | Where `.cpuprofile` and `.heapprofile` files are written |

### What it measures

Every scenario is warmed up and then measured in three separate passes, so one kind of
instrumentation can't distort another:

1. **CPU profile** sampled every 50µs: self time per function and **per source line**.
2. **Precise coverage**: exact, not sampled, number of calls per operation. This only counts
   calls; V8's block-level counts are left off because they undercount code that is already
   optimized.
3. **Sampling heap profile**: bytes allocated per operation, by function.

Native builtins such as `String#split` are charged to the library function that called them,
shown as `caller → split`, so their cost shows up where you can act on it.

### Reading the output

This is `Select ru` with `--no-inline`, before the integer fast path was added to make-plural:

```text
==> Select ru
  713,000 ops in 1000ms (~1403 ns/op, profiler overhead included), 14358 samples every 50µs

  Self time by function
     72.1%  (anonymous)  (new Function):1
      2.3%  (program)
      1.4%  (garbage collector)
     24.2%  everything else: the scenario, other packages, natives (--all lists them)

  Self time by line (library only)
     60.3%  (new Function):3     var s = String(n).split('.'), i = s[0], v0 = !s[1], i10 = i.slice(-1),
      4.0%  (new Function):5     return (v0 && i10 == 1 && i100 != 11) ? 'one'

  Exact calls per operation (precise coverage, 1000 ops)
          13  (anonymous)  (new Function)

  Allocated bytes per operation (sampled, 755 B/op total)
       625.1 B  (anonymous)  (new Function):1 → split
```

- **ns/op** includes the profiler's overhead. Use it to compare runs of the profiler with each
  other, and `benchmark.js` for real throughput numbers.
- **Self time** is the share of samples spent in the function or line itself, not in what it
  calls. `(garbage collector)` is worth watching: a high value means too many allocations.
- **`(new Function)`** is code with no file, such as make-plural's generated selectors. The
  harness fetches its source from V8 so the line tables still show the code.
- **Exact calls** are per operation, i.e. per call of the scenario's `run()`. They're the
  quickest way to spot work repeated more often than expected.
- **Allocated bytes** are sampled every 4KiB, which is accurate on average over millions of
  operations, but individual small values are approximate.

Each scenario also writes `profiles/<scenario>.cpuprofile` and `.heapprofile`. Open them in Chrome
DevTools (Performance or Memory panel), VS Code, or `speedscope` for flame graphs and call trees.

### Inlining

V8 inlines small hot functions into their callers, and their samples then go to the caller.
For a fast library this often means nearly everything lands in the harness's loop, which the
report labels `profiling loop: usually library code inlined into it, try --no-inline`.

`--no-inline` turns inlining off so time stays with the function that spends it. Use it to
find *where* time goes, but not to measure how fast something is, since code without inlining
is slower than the real thing.

### Adding a scenario

Scenarios are plain objects passed to `profileAll`. `run()` is called millions of times and
its return value is printed once, so you can check the scenario does what you expect:

```js
import { profileAll } from "../../profile-utils.mjs";

await profileAll({
  // Decides which functions count as "the library" in the tables
  isOwn: ({ url }) => url.includes("/packages/messageformat/"),
  scenarios: [{ name: "render: my message", run: () => render(tokens, values) }],
});
```

Keep setup work such as parsing or compiling plural rules outside `run()`, unless that work is
what you want to profile.

## Other profilers

`profile.mjs` and `profile.sh` in this folder are the entry point for these tools.

### `node --prof`

- Easy to get started
- Not very precise (minimum reported size is ~5ms)

```bash
rm -f isolate*.log
node --prof profile.mjs
node --prof-process --preprocess -j isolate*.log | speedscope -
```

### pprof

- Seems to uses slices of minimum 2ms
- missing native / embedded functions (e.g. Intl APIs)

```bash
rm -f pprof-profile-*.pb.gz

yarn add @datadog/pprof

node --require @datadog/pprof profile.mjs
```

Upload result to https://www.speedscope.app/

Links:
- https://github.com/google/pprof
- https://github.com/DataDog/pprof-nodejs (fork)

### `perf` (Linux only)

- Super high level of details
- Does not seem to report on things < 1ms
- you need to run this in Docker if you are on macOS

```bash
docker build -t example-perf .
docker run -it --rm --privileged -v $PWD:/workdir example-perf

perf record  -a -F 999 -g -- node --interpreted-frames-native-stack --perf-prof --perf-basic-prof --perf-prof-unwinding-info profile.mjs
perf script > perfs.out

cat perfs.out | speedscope -
```

Links:

- https://nodejs.org/en/docs/guides/diagnostics-flamegraph
- https://www.brendangregg.com/perf.html
- https://www.yld.io/blog/cpu-and-i-o-performance-diagnostics-in-node-js/
- https://perf.wiki.kernel.org/index.php/Tutorial#Sampling_with_perf_record
- https://github.com/jlfwong/speedscope/wiki/Importing-from-perf-(linux)
- https://nodejs.org/en/docs/guides/diagnostics-flamegraph/#perf-output-issues
- https://opeonikute.dev/posts/how-to-use-perf-on-macos

### Deoptimizations

Investigate v8 Deoptimizations

```
npm install --global dexnode
dexnode --out v8.log profile.js
```

Links:
- https://devblogs.microsoft.com/typescript/introducing-deopt-explorer/

## Further reading

### Node APIs

APIs related to performance in Node.js

- https://nodejs.org/dist/latest-v20.x/docs/api/diagnostics_channel.html
- https://nodejs.org/api/perf_hooks.html#class-performanceentry
- https://nodejs.org/api/tracing.html

Node.js workgroup to improve performance tooling and integrations

https://github.com/nodejs/diagnostics/tree/main

### Other tools

- https://www.npmjs.com/package/flamebearer
- https://www.npmjs.com/package/njstrace
- https://www.npmjs.com/package/0x / https://github.com/davidmarkclements/0x/blob/HEAD/docs/kernel-tracing.md
- https://www.npmjs.com/package/stackvis
- https://github.com/spy-js/spy-js

### APM integrations

> Could be used for research into how profiling is done in an APM tool

https://github.com/googleapis/cloud-profiler-nodejs
https://github.com/DataDog/dd-trace-js/tree/master
https://github.com/DataDog/dd-trace-js/blob/master/packages/dd-trace/src/profiling/profilers/events.js