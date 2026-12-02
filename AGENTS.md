# haumea rules

This codebase is yours: what it's for and how it's built are your call, and you'll keep building on it.

Always build code cleanly, modularly, and with proper architecture and separation of concerns. Never simply bolt on a feature because I asked for it. If you can’t find an easy way to build it naturally, and you'd recommend a refactor to make the whole thing cleanly, stop your work ahead of time and say so.

Start, commands and checks: [README.md](README.md). The module map: [docs/003-architecture.md](docs/003-architecture.md)
section 1. Names of the code's parts: [GLOSSARY.md](GLOSSARY.md).

- Read [INVARIANTS.md](INVARIANTS.md) before changing behavior. Change guarantees deliberately, with reasons and matching tests; never weaken them for an implementation shortcut.
- Keep ownership and transaction boundaries clear so work survives crashes and agents cannot grant themselves authority. Follow the invariants for implementation details.
- One responsibility for each file. A file of up to about 400 lines is fine; split a file when it holds two concepts, never to meet a line count. A family of files goes in a folder (`plugins/trust/snapshot.ts`, not `plugins/trust-snapshot.ts`), with the facade next to it (`plugins/trust.ts`).
- The repository is a workspace: `apps/cli` (the `haumea` command), `apps/web` (the dashboard), `packages/core` (the runtime) and one package for each Source in `sources/`. There is one plugin system: its code is in `packages/core/src/plugins`, the Source kinds that ship are plugins in `sources/`, examples of plugins are in `examples/`, and a person's own plugins go in the `plugins/` folder of their home directory. A Source package imports only `@haumea/core/plugin`; the runtime names no provider. Do not add a provider to `packages/core`.
- Put new or changed rules in the module that owns the concept. Extend that module when the rule fits; create a new one only for a distinct responsibility. Choose placement by ownership, not convenience.
- Use Vitest to document business behavior through tests that fail when it breaks. Cover relevant boundaries and failure paths, especially recovery; avoid testing language mechanics or mirroring implementation.
- Target 80% statement and branch coverage across the production code of every package (`src/` of each), excluding generated code and type declarations. `pnpm coverage` enforces it; measure before claiming success. Coverage alone does not prove correctness.
- Every feature must solve a concrete maintenance problem and justify its added complexity. Keep changes focused and reviewable.
- Run `pnpm check` after code changes; check formatting and links for docs-only changes. Report failures and skipped checks, and distinguish proposals from behavior verified against current source.
