# Compiler DNA adapters

The Compiler DNA UI is served at `/compiler-dna.html`; the analysis API is `POST /api/compiler-dna`.

## C++17 / GCC adapter
- A ByteLens token scanner provides a learning-oriented token stream.
- GCC `-fsyntax-only -Wall -Wextra` supplies authoritative syntax/semantic diagnostics.
- GCC `-fdump-lang-raw` supplies the compiler's raw C++ frontend tree representation (compiler-specific, not standardized AST JSON).
- `-fdump-tree-gimple` supplies GCC GIMPLE.
- `-O2 -fdump-tree-optimized` supplies an optimized tree dump.
- `-S -masm=intel` supplies target assembly.
- A final compile/link check confirms whether an executable can be produced.

The GCC raw frontend tree is displayed as a compiler-specific AST/structure view; it is not mislabeled as a standardized AST JSON schema.

## Python / CPython adapter
- `tokenize` supplies tokens.
- `ast` supplies the parser AST.
- `symtable` supplies symbol/scope information.
- `compile` checks source validity and creates a code object.
- `dis` displays CPython bytecode. This is not native assembly.

Each adapter reports only stages it can substantiate. The pipeline is language-specific; it is not presented as an identical sequence for every language.
