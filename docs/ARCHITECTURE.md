# ByteLens Architecture

## Runtime path

1. The frontend sends language, source and stdin to `POST /api/execute`.
2. The backend chooses a language adapter.
3. Python is executed through `trace_runner.py`, which uses `sys.settrace` to capture actual interpreter events.
4. C++ is compiled with `g++ -std=c++17 -O0 -g` and executed as a native process. Fine-grained debugger events are not yet wired.
5. The frontend consumes normalized event-like records to render the current line, variable snapshot, function history, timeline and explanation.

## Design rule

Language-specific mechanisms stay inside adapters. The UI consumes a common event vocabulary and should not contain language-specific debugger logic.

## Planned event vocabulary

- `line`
- `variable_update`
- `function_call`
- `function_return`
- `condition_evaluated`
- `memory_allocate`
- `memory_release`
- `exception`

Events must distinguish observed facts from derived/inferred information. Every event should carry a monotonically increasing `step`, language, source location when available, and execution/session identity.
