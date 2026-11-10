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

The repository is a workspace. [003 Architecture](docs/003-architecture.md), section 1, tells which package has
which part. [AGENTS.md](AGENTS.md) has the rules of the code, for people and for coding agents.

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
`plugins/`: open an issue before you write it. Do not add a provider to `packages/core`.

## Style of the documents

The documents in `docs/` use ASD-STE100 Simplified Technical English, and the words of
[001 Concepts](docs/001-concepts.md): short sentences, one word for one thing, the active voice.
