# Contributing to haumea

This document tells you how to report problems, how to set up the project, and how to send a change.

## Report a problem

To report a security problem, do not open an issue. Read [SECURITY.md](SECURITY.md).

For other problems, open an issue. Include this information:

- The haumea version, or the commit, and the output of `node --version`.
- The command that you ran, and the output of `haumea doctor`.
- The config without its secrets, and the Policy (`haumea policy`).
- What haumea did, and what you expected. For a Ticket, include its history from the dashboard.

## Set up the project

You must have Node.js 22.19 or later and pnpm (the version in `package.json`, through corepack).

```sh
git clone https://github.com/egoisutolabs/haumea.git
cd haumea
pnpm install
pnpm check
```

The repository is a workspace (pnpm, with Turborepo for the tasks): `apps/cli` is the `haumea` command,
`apps/web` the dashboard, `packages/core` the runtime, and each directory of `sources/` one Source as its own
package (`@haumea/github`, `@haumea/datadog`, ...). [003 Architecture](docs/003-architecture.md), section 1, says
which package and which directory has which part. [AGENTS.md](AGENTS.md) has the rules of the code, for people
and for coding agents. [GLOSSARY.md](GLOSSARY.md) has the names.

`pnpm haumea <command>` runs the command from the sources. `pnpm build` builds every package and the dashboard's
page, and `pnpm release` makes `release/haumea-<version>.tgz`.

## Try a checkout in a terminal

`pnpm ask` runs haumea in the terminal with the config `haumea.dev.json`: the models from the environment, a
Policy, and no Sources. You are an allowed person in a direct chat. The Engine, the assessor, the agent loop and
the MCP tools are the real ones. The state is in memory. An Approval card becomes a `y/n` question.
`pnpm ask --offline` needs no model.

To use an Anthropic API key without LiteLLM, use the OpenAI compatibility endpoint of the Claude API:

```sh
LITELLM_URL=https://api.anthropic.com/v1 \
LITELLM_API_KEY=$ANTHROPIC_API_KEY \
HAUMEA_WORKER_MODEL=claude-opus-5-5 \
HAUMEA_ASSESSOR_MODEL=claude-sonnet-5-5 \
pnpm ask
```

Anthropic recommends this endpoint for tests, not for production. Add servers to the `mcp` list of
`haumea.dev.json` to give the agent tools.

## The checks

`pnpm check` runs, for each package, the typecheck and the tests, and for the whole workspace oxlint with the
anti-slop rules and the oxfmt check. Turborepo runs only what a change touched.
[003](docs/003-architecture.md), section 6, has each command and the rules of the code style.

- `pnpm coverage` runs the tests with coverage of the production code of every package and fails below 80% of
  statements or of branches, for all the code or for one package alone. Of the dashboard it counts the logic of
  the Policy editor (`apps/web/src/lib/policy.ts`). Some components have tests in `apps/web/test`; the coverage
  count does not include them. `apps/cli/src/dev/` (the terminal harness) is not counted, and
  `apps/cli/src/serve.ts` runs as a child process in `apps/cli/test/start.test.ts`, which the count cannot see.
- `pnpm test:sqlite` runs the same tests with every Engine suite on SQLite instead of the memory Store, so the
  rules are also proven under transactions that roll back.
- `packages/core/test/crash-matrix.test.ts` is part of the tests: it stops the process at each commit of one
  piece of work, before it and after it, starts again on the same file, and checks that nothing is lost and no
  write runs twice.
- `pnpm golden` asks the real assessor model to judge a set of candidates with known answers
  (`packages/core/test/golden/`). It needs the model's settings in `.env` and costs tokens, so it is not part of
  `pnpm check`. Run it after a change of a prompt or of the model.
- The examples are tested too: each example of `examples/` has its test beside it, and `examples/test/` has tests that read the
  plugin guide ([012](docs/012-plugins.md)), so a change of the guide can fail a test.
- `python3 examples/check-docs.py` checks the links and the section numbers of the documents.
- `.github/workflows/check.yml` runs the checks, and builds the dashboard, on each push and pull request.

## Built on

haumea keeps the agent policy and the domain model of dsh-superagent, and uses Effect as its runtime.
Its agent loop and its durable state follow the design of pi (`pi-agent-core`, `pi-durable`); the QuickJS sandbox
of `haumea_code` is pi's package. Model calls use OpenAI-compatible endpoints: the main endpoint of the config, or
a model of a plugin. [003](docs/003-architecture.md), section 2, has the packages, and
[004](docs/004-roadmap.md), section 6, the differences from dsh-superagent. [NOTICE](NOTICE) names the projects.

## Send a change

1. Make a branch. `main` takes changes only through a pull request.
2. Read [INVARIANTS.md](INVARIANTS.md) before you change behavior. A change of a guarantee needs its reason and
   a test.
3. Add tests that fail without your change. Tests tell the behavior, not the implementation.
4. Run the checks:
    - `pnpm check`: types, lint, format and tests of each package.
    - `pnpm test:sqlite`: the same tests on SQLite.
    - `pnpm coverage`: at least 80% of statements and of branches.
5. Open the pull request. Say what the problem was, and how you checked the change. A change of a prompt needs
   `pnpm golden`, with the result in the pull request.

A pull request is merged with a squash, after a review and when the `check` job is green.

## A new provider

A provider, such as Slack, is a plugin. Write it as a plugin file in your own setup first
([011 Setup and plugins](docs/011-setup.md), section 4). A provider that many teams need can become a package in
`sources/`: open an issue before you write it. Do not add a provider to `packages/core`.

## Style of the documents

The documents use ASD-STE100 Simplified Technical English, written so that it reads naturally:

- Short sentences in the active voice and the present tense. One idea for each sentence.
- One word for one thing. Use the words of [GLOSSARY.md](GLOSSARY.md): when a word has two near meanings, the
  glossary says which the documents use ("tool rule" and "work rule", "context follow" and "bound Thread").
- Everyday words where they say the same: "says" or "describes", "once", "if not", "even when".
- A code name goes after the sentence that a reader needs, not inside it.
- A message that haumea prints is quoted exactly.

This is the one statement of the style. [docs/README.md](docs/README.md), section 4, has the other rules of the
documents: sections with numbers, references by number, and no plans outside the roadmap.
