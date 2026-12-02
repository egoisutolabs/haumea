<!-- Owns the document index: one reading path for each reader, and where each topic is. -->

# The documents of haumea

haumea is an agent that runs all the time for one maintenance team.
These documents say what it does, why a team can trust it, how to run it, and how the code does it.
They use the domain words of [001 Concepts](001-concepts.md); the [Glossary](../GLOSSARY.md) has every word in one list.

![The documents of haumea: 001 to 003 to start with, 006 to 009 on how it works, 011, 005, 010 and 004 to run it and to plan it, and 012 to 015 to write a plugin](images/docs-map.svg)

## 1 Start here

There are four readers. Each has a path: read the documents in this order.

| You want to                  | Read, in this order                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decide whether to use haumea | The [README](../README.md); [001 Concepts](001-concepts.md), with one request from start to end; [018 Security model](018-security.md); [004 Roadmap](004-roadmap.md), section 2, for what ran against real systems                                                                                                                                                                                   |
| Run it, and look after it    | The [README](../README.md), "Start"; [011 Setup and plugins](011-setup.md); the page of your Source: [009](009-sources.md), section 3.1, for a webhook, [019 Teams setup](019-teams-setup.md), [005 GitHub Source](005-github-source.md); [002 Policy](002-policy.md); [010 The operator's dashboard](010-dashboard.md); [016 Troubleshooting](016-troubleshooting.md); [017 Day two](017-day-two.md) |
| Write a plugin               | The [examples](../examples/README.md); [012 Write a plugin](012-plugins.md); [013 Plugin cookbook](013-cookbook.md); [014 Plugin reference](014-plugin-reference.md); [015 Plugin trust and secrets](015-plugin-trust.md). For a Source kind, also [009](009-sources.md), sections 1.2 to 1.7                                                                                                         |
| Change the code              | [`CONTRIBUTING.md`](../CONTRIBUTING.md); [`AGENTS.md`](../AGENTS.md); [003 Architecture](003-architecture.md); [`INVARIANTS.md`](../INVARIANTS.md); the [Glossary](../GLOSSARY.md); then the document of the part you change: [006](006-routing.md), [007](007-execution.md), [008](008-agents.md); the [ADRs](adr/0001-timers-apart-from-effects.md)                                                 |

## 2 The documents

| Document                                            | Contents                                                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| [001 Concepts](001-concepts.md)                     | One request from start to end, and the words: Source, Trigger, Thread, Eval, Decision, Mandate, Ticket, Report, Approval. |
| [002 Policy](002-policy.md)                         | Who can start work, and which tools can run: the gate, the accept mode, the judgement, tool tiers, Approvals, stops.      |
| [003 Architecture](003-architecture.md)             | The map of the code: packages, directories, the Engine and its parts, services, the order of the start, models, checks.   |
| [004 Roadmap](004-roadmap.md)                       | What is built, what ran against real systems, the next steps, and how haumea differs from dsh-superagent.                 |
| [005 GitHub Source](005-github-source.md)           | Setup with a token or an App, webhooks, and a test of the core with only GitHub available.                                |
| [006 Evals and routing](006-routing.md)             | Eval batching, the orchestrator, hand-backs, context follows, Thread membership.                                          |
| [007 Durable execution](007-execution.md)           | Commands and effects, Assignments, evidence before `ready`, the restart rule, self-repair, timers, the outbox, the state. |
| [008 Agents at work](008-agents.md)                 | The agent loop, the Executor, intent and outcome, host tools: verifying, watches, schedules, scripts, outreach.           |
| [009 Sources and tool servers](009-sources.md)      | The Source contract, a Source from plain functions, the kinds and their settings, tool servers.                           |
| [010 The operator's dashboard](010-dashboard.md)    | Who can reach it, what it shows, what a person can do, Ask.                                                               |
| [011 Setup and plugins](011-setup.md)               | The home directory, the `haumea` commands, `haumea doctor`, the service, the config keys, where a plugin goes.            |
| [012 Write a plugin](012-plugins.md)                | The guide: a first tool in ten minutes, each part with one example, tests, the loop of edit and run.                      |
| [013 Plugin cookbook](013-cookbook.md)              | Small tested recipes: windows, limits, audit files, webhooks, helpers, panels, a chat Source.                             |
| [014 Plugin reference](014-plugin-reference.md)     | Every field of every part, the `haumea` object, the testing kit, the limits and the messages.                             |
| [015 Plugin trust and secrets](015-plugin-trust.md) | What a plugin is trusted with and cannot do, the trust lock, package installs, secret redaction.                          |
| [016 Troubleshooting](016-troubleshooting.md)       | Each message that the command, a Source route or the dashboard gives: what it means and what to do.                       |
| [017 Day two](017-day-two.md)                       | Backup and restore, upgrade, secrets, past work, health and readiness, logs.                                              |
| [018 Security model](018-security.md)               | What haumea trusts, what it guarantees with which test, and what it does not protect.                                     |
| [019 Teams setup](019-teams-setup.md)               | What haumea needs from Azure, the commands, the Policy of a Teams Source, the limits.                                     |
| [ADR 0001](adr/0001-timers-apart-from-effects.md)   | Why timers stay apart from the effect queue.                                                                              |

Beside the documents:

| File                                    | Contents                                                               |
| --------------------------------------- | ---------------------------------------------------------------------- |
| [`README.md`](../README.md)             | What haumea is, a two-minute trial with no model, and the first setup. |
| [`GLOSSARY.md`](../GLOSSARY.md)         | Every word of the documents and of the code, one line each.            |
| [`INVARIANTS.md`](../INVARIANTS.md)     | The guarantees that a change must keep, each with its tests.           |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | The setup of a checkout, the checks, how to send a change.             |
| [`SECURITY.md`](../SECURITY.md)         | How to report a security problem, and what counts as one.              |
| [`AGENTS.md`](../AGENTS.md)             | The rules for a person or an agent that changes the code.              |
| [`examples/`](../examples/README.md)    | Tested plugins to copy.                                                |

## 3 Where a topic is

| Topic                                            | Place                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------- |
| The accept mode `off`, `observe`, `auto`         | [002](002-policy.md), section 3                                        |
| Admission table, rule filters                    | [002](002-policy.md), sections 2.3 and 2.4                             |
| Tool tiers `read`, `auto`, `confirm`, `deny`     | [002](002-policy.md), section 4                                        |
| Approvals                                        | [002](002-policy.md), section 5                                        |
| The Engine and its parts                         | [003](003-architecture.md), section 1.1                                |
| The config keys, `env:` references               | [011](011-setup.md), section 3.7                                       |
| The health board                                 | [003](003-architecture.md), sections 3.2 and 3.3                       |
| `/health`, `/ready`, a model that is down        | [011](011-setup.md), section 3.6; [017](017-day-two.md), section 5     |
| The ports                                        | [011](011-setup.md), section 3.5                                       |
| A container                                      | [011](011-setup.md), section 2                                         |
| Backup, restore, upgrade, a new secret           | [017](017-day-two.md), sections 1 to 3                                 |
| A message that you do not understand             | [016](016-troubleshooting.md)                                          |
| Every setting of each Source kind                | [009](009-sources.md), section 3.2                                     |
| The id that `haumea policy allow` needs          | [009](009-sources.md), section 3.3                                     |
| The dashboard's API routes                       | [010](010-dashboard.md), section 2.4                                   |
| Eval batching, the Eval deadline                 | [006](006-routing.md), section 1                                       |
| The orchestrator and its memory                  | [006](006-routing.md), section 2                                       |
| Hand-backs, message ownership                    | [006](006-routing.md), section 3                                       |
| Durable effects and their retries                | [007](007-execution.md), section 1                                     |
| Evidence before `ready`                          | [007](007-execution.md), section 3.1                                   |
| The restart rule, self-repair, the stall watch   | [007](007-execution.md), sections 4 and 6                              |
| The tables of the state, retention               | [007](007-execution.md), section 8                                     |
| The outbox                                       | [007](007-execution.md), section 8.3                                   |
| The agent loop                                   | [008](008-agents.md), section 1                                        |
| Intent and outcome, a tool call that a crash cut | [008](008-agents.md), sections 2.1 and 2.2                             |
| The host tools                                   | [008](008-agents.md), section 2.4                                      |
| Verifying, watches, schedules                    | [008](008-agents.md), sections 3, 4 and 6                              |
| `haumea_code`, stored scripts                    | [008](008-agents.md), sections 7 and 8                                 |
| Outreach                                         | [008](008-agents.md), section 9                                        |
| The `webhook` kind, with a complete example      | [009](009-sources.md), section 3.1                                     |
| A Source from plain functions, a signed webhook  | [009](009-sources.md), sections 1.2 and 1.3                            |
| Tool servers (MCP)                               | [009](009-sources.md), section 7                                       |
| Plugin commands, where a plugin goes             | [011](011-setup.md), sections 3 and 4                                  |
| A first plugin, the tiers, the Schema forms      | [012](012-plugins.md), section 1                                       |
| Plugin settings and `haumea plugin set`          | [012](012-plugins.md), section 1.4                                     |
| Tools, the plugin's data store                   | [012](012-plugins.md), sections 2 and 2.1                              |
| Hooks                                            | [012](012-plugins.md), section 3                                       |
| Test a plugin, `runTicket`                       | [012](012-plugins.md), sections 6 and 6.1                              |
| `haumea dev`, a change while haumea runs         | [012](012-plugins.md), section 8                                       |
| Every field of a plugin part                     | [014](014-plugin-reference.md), section 2                              |
| Skills, helper kinds, panels, frames             | [014](014-plugin-reference.md), sections 5, 6 and 7                    |
| Model endpoints, custom models, adapters         | [014](014-plugin-reference.md), section 8                              |
| `reconcile`, the activity feed                   | [014](014-plugin-reference.md), sections 9 and 10                      |
| The testing kit's signatures and types           | [014](014-plugin-reference.md), section 12                             |
| Limits, and the messages of a failed load        | [014](014-plugin-reference.md), sections 13 and 14                     |
| The trust lock, snapshots                        | [015](015-plugin-trust.md), sections 2 and 4                           |
| Secret redaction                                 | [015](015-plugin-trust.md), section 5                                  |
| Which test holds which promise                   | [018](018-security.md), section 2; [`INVARIANTS.md`](../INVARIANTS.md) |

## 4 Rules for these documents

- Write Simplified Technical English (ASD-STE100) so that it reads naturally: short active sentences, the present tense, one word for one thing. Use the words of the glossary. [`CONTRIBUTING.md`](../CONTRIBUTING.md) has the rule in full.
- Say what the code does now. A plan is in the roadmap, and in no other document.
- Name the file that holds a rule, such as `packages/core/src/core/policy/judge.ts`, so a reader can check it.
- A section has a number. Another document refers to it with the document and the number, as "[007](007-execution.md), section 4". When a section moves, change its references, and leave its heading with a link to the new place.
- When a change of the code changes a behavior that a document describes, change the document in the same change.
- A message that haumea prints is quoted exactly. [016](016-troubleshooting.md) has each one; `python3 examples/check-docs.py` checks links and section numbers.
- The diagrams are in `images/`, as SVG files. A diagram shows one idea; the text beside it is complete without it.
