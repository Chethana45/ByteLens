# Shared execution event contract

All language adapters should emit ordered records using this vocabulary. The event schema intentionally allows language-specific metadata while keeping the common fields stable.

`variables` is a snapshot of values visible to the adapter at the event. `changes` is a derived diff and should not be treated as a complete memory model. `line` and `column` refer to original user source, not generated wrapper code.

Adapters must never fabricate events for information they cannot observe. Use `metadata.observation` to distinguish `observed`, `derived` and `inferred` values where necessary.
