# ByteLens — See Beyond the Code

ByteLens is an interactive compiler and code-execution visualization prototype. It combines a browser coding workspace with a local execution API and a normalized event stream.

## What works in this prototype

- Browser-based editor with Python and C++ examples.
- Python execution with real `sys.settrace` events for line execution, function calls/returns, exceptions and local-variable snapshots.
- Step forward/backward, autoplay, speed control, event timeline and variable inspector for captured Python events.
- C++17 compilation and execution through the locally installed `g++` compiler.
- Compiler/execution stage reporting and output/error panels.
- Shared event-oriented response contract and modular backend/frontend folders.

## Requirements

- Node.js 18+
- Python 3.9+
- `g++` with C++17 support for C++ execution

## Run locally

```bash
cd ByteLens
npm start
```

Open http://localhost:4173.

No npm packages are required. The frontend is served directly by the Node.js backend.

## Controls

- **Run code** or `Ctrl + Enter`: execute the current source.
- **Previous / Play / Next / Restart**: navigate captured Python trace events.
- **Execution / Compiler / Output** tabs: inspect the active trace, adapter-reported pipeline, and program output.
- **Examples**: load sample Python or C++ programs.

## Current limitations — important

1. Python has line-level tracing in this prototype. The tracer captures Python interpreter line/call/return/exception events and snapshots visible local variables. These are runtime trace events, not a complete representation of CPython internals.
2. C++ compilation and execution work, but detailed C++ line-by-line tracing is **not implemented** in this version. The UI reports this honestly instead of fabricating events. A GDB/LLDB or compiler-instrumentation adapter is the next major task.
3. Java, JavaScript, C, Go and other languages are shown as planned, not enabled.
4. The compiler tab currently reports stages available from each adapter. It does not yet implement a custom universal IR, lexer/parser, optimization pipeline, or cross-language code generation.
5. The memory panel is currently a call-frame/state overview, not a byte-accurate stack/heap debugger. Accurate native memory tracking requires language-specific debugger/instrumentation support.
6. This is a local development prototype, **not a secure public code-hosting service**. It executes submitted source code as the operating-system user running Node. Do not expose it to the internet or run untrusted code. Before multi-user/public deployment, move execution into hardened containers/VMs with non-root users, seccomp/AppArmor, read-only filesystems, no network, CPU/memory/process limits, per-job isolation and strict cleanup.

## Architecture

```text
frontend/                 Browser editor and synchronized visual panels
backend/src/server.js     HTTP API, execution orchestration, static server
backend/python/           Python runtime trace adapter
shared/                   Reserved for versioned event schemas/contracts
compiler-engine/          Planned language frontends, IR, optimizers, backends
execution-engine/         Planned debugger adapters and sandbox orchestration
visualization-engine/     Planned state reconstruction and trace replay library
```

## API

- `GET /api/health` — health check
- `GET /api/languages` — supported/planned language registry
- `POST /api/execute` — `{ "language": "python|cpp", "code": "...", "input": "..." }`

The Python response includes ordered `events`. Each line event contains `step`, `event`, `line`, `function`, `variables`, `changes` and `source` fields. C++ currently returns compiler output and program output without fabricated trace events.

## Next milestones

1. Add GDB/LLDB-backed C++ stepping and variable inspection.
2. Version and validate the shared execution event schema.
3. Add trace-state snapshots and reliable replay across function scopes.
4. Add containerized isolated execution.
5. Integrate Clang/LLVM analysis and AST/IR inspection for C/C++.
6. Add language adapters incrementally (Java/JVM, JavaScript/Node, etc.).


## Observatory interface refresh

The frontend has been redesigned as a Code Execution Observatory:
- Source Bay for the editor and standard input
- Runtime Observatory for step controls and active source statements
- Trace Topology map that plots captured execution events
- Variable Signals and Stack & Memory inspection
- Compiler Stages, Event Archive, interpretation and output panels

Run locally with `npm start` from the project root, then open http://localhost:4173.


## Compiler DNA (new module)

Open **◈ Compiler DNA** from the Code Studio command bar, or visit `/compiler-dna.html`.

The module is separate from the existing execution workspace; the original editor, execution trace, variable inspector, timeline and output panels remain intact.

### Current compiler analysis adapters
- **C++17 / GCC:** lexical token stream, GCC syntax and semantic diagnostics, GIMPLE intermediate representation, optimized-tree dump (`-O2`), target assembly (`-S`) and link check.
- **Python / CPython:** Python tokenizer output, parser AST, symbol-table inspection, CPython bytecode and syntax diagnostics. Python bytecode is identified as bytecode, not mislabeled as native machine code.

Compiler stages that a toolchain does not expose are explicitly marked as unavailable or partial. C++ syntax-tree inspection uses GCC's raw frontend tree dump; it is compiler-specific rather than a standardized AST JSON format. Compiler DNA does not claim that the supported languages share one compiler pipeline.

## Compiler DNA — separate inspection page

From Code Studio, click **Inspect** in the Compiler stages panel. ByteLens opens `/compiler-dna.html` as a separate page, transfers the current editor language and source code through same-origin session storage, and automatically starts Compiler DNA analysis. The Compiler DNA page displays the stages and outputs exposed by the selected toolchain; unsupported or unavailable outputs are identified rather than invented.

Currently enabled Compiler DNA adapters: Python (CPython) and C++ (GCC).
