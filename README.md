# haumea

haumea is an agent that runs all the time for a maintenance team.
It takes requests and events from Sources, such as a chat, monitor alerts or CI builds.
It does the work with tools, such as Datadog, Jenkins and Jira, and it answers in the conversation.
It acts only when a person asks it, or when a rule of the team lets it act.

Sources are plugins. haumea has Microsoft Teams, GitHub, Datadog and a generic webhook (for Jenkins and others).
A new provider, such as Slack or Discord, is one plugin file in your own setup. haumea's code does not change.

haumea uses the agent policy of dsh-superagent and Effect as the runtime.
Its agent loop and its durable state follow the design of pi (`pi-agent-core`, `pi-durable`).
All model calls go to LiteLLM.

![haumea at a glance: people and events in; the Engine, the orchestrator, the Ticket agents, the tool guard and the durable state inside; LiteLLM, MCP servers and the operator outside](docs/images/overview.svg)

## Documents

Start with the [index of the documents](docs/README.md): it tells which one to read for what you want to do. They use ASD-STE100 (Simplified Technical English).

| Document                                              | Contents                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------- |
| [001 Concepts](docs/001-concepts.md)                  | The domain model and the flow.                                            |
| [002 Policy](docs/002-policy.md)                      | The gate, the accept mode, the tool tiers and Approvals.                  |
| [003 Architecture](docs/003-architecture.md)          | The map of the code: layers, services, the start, the config, the checks. |
| [004 Roadmap](docs/004-roadmap.md)                    | What is built, what ran against real systems, and the next steps.         |
| [005 GitHub Source](docs/005-github-source.md)        | Setup with a token or an App, and a test with only GitHub available.      |
| [006 Evals and routing](docs/006-routing.md)          | Eval batching, the orchestrator, hand-backs, Thread membership.           |
| [007 Durable execution](docs/007-execution.md)        | Effects, Assignments, the restart rule, timers, the outbox, the state.    |
| [008 Agents at work](docs/008-agents.md)              | The agent loop, the Executor, and what an agent can ask the host to do.   |
| [009 Sources and tool servers](docs/009-sources.md)   | The Source contract, the kinds, how to add one, MCP servers.              |
| [010 The operator's dashboard](docs/010-dashboard.md) | What it shows, who can reach it, what a person can do.                    |
| [011 Setup and plugins](docs/011-setup.md)            | The home directory, the commands, and plugins that add Source kinds.      |
| [Glossary](GLOSSARY.md)                               | The names of the code's parts and rules, such as the Ticket lifecycle.    |

## Start

You do not change a file of haumea to run it. A team's setup is in one home directory, `~/.config/haumea`:
the config, the secrets, the state and your plugins. See [011 Setup and plugins](docs/011-setup.md).

1. Install it: unpack a release and put its `bin/haumea.mjs` on your `PATH` as `haumea`; or in a checkout run
   `pnpm install && pnpm build` and use `pnpm haumea` for `haumea`.
2. `haumea init` makes the home directory and a first config. At a terminal it asks for the model endpoint and its
   key; without one, `haumea secret set LITELLM_URL` and `haumea secret set LITELLM_API_KEY` store them.
3. `haumea mcp add <name> <url>` gives it a tool server. `haumea policy tool '<name>_get_*' read` lets it call tools.
4. `haumea source add teams ops` adds a Source. `haumea policy allow ops <id>` lets a person ask for work there.
5. `haumea doctor` checks all of it and says what is missing.
6. `haumea serve` starts it in this terminal. `haumea service install` runs it in the background, from each login
   on (macOS and Linux).
7. Point each Source at its route. The default route of a Source is `https://<host>/sources/<id>`:
    - the messaging endpoint of the Azure Bot, for a Teams Source;
    - the webhook URL in Datadog or Jenkins, with the header `x-haumea-token`;
    - the webhook URL of a GitHub repository or App, with its secret (005, section 5).

`haumea.example.json` shows every part of a config. The file's `policy` is the Policy of the first start only:
after that it lives in the state, and you change it with `haumea policy` or in the dashboard's Settings.

Keep the accept mode `observe` until the recorded Decisions are correct.

A provider haumea does not have, such as Slack or a pager, is a plugin: one file in `~/.config/haumea/plugins/`
([011](docs/011-setup.md), section 4).

### In a container

`docker build -t haumea .` makes one image from the release: the command, the runtime, the Source plugins and the built dashboard (Node 22, as the user `node`). Run it with your home directory as its volume:

```sh
docker run -v ~/.config/haumea:/data -p 3978:3978 haumea
```

- `/data` is the home directory of the container: the config, the secrets, the plugins and the state (`state/haumea.db`) are in the volume. The container's user `node` must be able to write there.
- To set it up, run the commands in the container: `docker run -it -v ~/.config/haumea:/data haumea init`, and the same for `secret`, `mcp`, `source`, `policy` and `doctor`.
- The image has Node only. An MCP server that is a child process (`command`) must be in the image too: build your own image on this one, or reach the server over HTTP (`url`).
- The dashboard listens on the loopback address inside the container. Do not publish its port: use `kubectl port-forward` or `docker exec`.

## Watch it work

haumea serves a dashboard for the person who looks after it, on `http://127.0.0.1:3979`: **Ask** (talk to haumea, approve its calls, see what it does while it does it), what needs a person now, whether the background work is healthy, and the full history of each Ticket. In a checkout, build its page one time with `pnpm build`. It listens on the loopback address only, so open it from the machine itself, or through `kubectl port-forward pod/<pod> 3979:3979` or `ssh -L 3979:127.0.0.1:3979 <host>`. See [010 The operator's dashboard](docs/010-dashboard.md).

## Try it in a terminal

`pnpm ask` runs haumea in the terminal. It needs no Teams tenant. You are an allowed person in a direct chat.
The Engine, the assessor, the agent loop and the MCP tools are the real ones. The state is in memory.
An Approval card becomes a `y/n` question.

To use an Anthropic API key without LiteLLM, use the OpenAI compatibility endpoint of the Claude API:

```sh
LITELLM_URL=https://api.anthropic.com/v1 \
LITELLM_API_KEY=$ANTHROPIC_API_KEY \
HAUMEA_WORKER_MODEL=claude-opus-5-5 \
HAUMEA_ASSESSOR_MODEL=claude-sonnet-5-5 \
pnpm ask
```

`pnpm ask` reads `haumea.dev.json` (`haumea ask` reads the config of your home directory): the models from these variables, the Policy, and no Sources.
Add servers to its `mcp` list to give the agent tools. Without them, it can answer, but it cannot read Datadog or Jira.
A server started as a command gets only the basics of haumea's environment (`PATH`, `HOME`, the locale, the proxy and certificate variables), not haumea's secrets. Give a server the variables it needs in its `env`, such as `"env": { "DD_API_KEY": "env:DD_API_KEY" }`.
Anthropic recommends this endpoint for tests, not for production. In production, use LiteLLM.

## Checks

The repository is a workspace (pnpm, with Turborepo for the tasks): `apps/cli` is the `haumea` command, `apps/web` the dashboard, `packages/core` the runtime, and each directory of `plugins/` one Source as its own package (`@haumea/github`, `@haumea/datadog`, ...). See [003 Architecture](docs/003-architecture.md), section 1.

`pnpm check` runs, for each package, the typecheck and the tests, and for the whole workspace oxlint with the anti-slop rules and the oxfmt check. Turborepo runs only what a change touched. `pnpm build` builds every package, and `pnpm release` makes `release/haumea-<version>.tgz`.

- `pnpm coverage` runs the tests with coverage of the production code of every package and fails below 80% of statements or of branches, for all the code or for one package alone. Of the dashboard it counts the logic of the Policy editor (`apps/web/src/lib/policy.ts`); of its components, the tool rules of the editor have tests (`apps/web/test`), and the others have none. `apps/cli/src/dev/` (the terminal harness) is not counted, and `apps/cli/src/serve.ts` runs as a child process in `apps/cli/test/start.test.ts`, which the count cannot see.
- `pnpm test:sqlite` runs the same tests with every Engine suite on SQLite instead of the memory Store, so the rules are also proven under transactions that roll back.
- `packages/core/test/crash-matrix.test.ts` is part of the tests: it stops the process at each commit of one piece of work, before it and after it, starts again on the same file, and checks that nothing is lost and no write runs twice.
- `pnpm golden` asks the real assessor model to judge a set of candidates with known answers (`packages/core/test/golden/`). It needs the model's settings in `.env` and costs tokens, so it is not part of `pnpm check`. Run it after a change of a prompt or of the model.
- `.github/workflows/check.yml` runs all three, and builds the dashboard, on each push and pull request.

## License

haumea is licensed under the [Apache License 2.0](LICENSE). [NOTICE](NOTICE) names the projects it builds on.
To report a security problem, read [SECURITY.md](SECURITY.md). To send a change, read [CONTRIBUTING.md](CONTRIBUTING.md).
