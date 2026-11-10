# The documents of haumea

haumea is an agent that runs all the time for one maintenance team.
These documents tell what it does, why a team can trust it, and how the code does it.
Language: ASD-STE100 (Simplified Technical English). The documents use the words of [001 Concepts](001-concepts.md) and no other words.

![The documents of haumea: 001 to 003 to start with, 006 to 009 on how it works, 011, 005, 010 and 004 to run it and to plan it](images/docs-map.svg)

## 1 Start here

| You want to                              | Read                                                                                                           |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Know what haumea is, in ten minutes      | [001 Concepts](001-concepts.md)                                                                                |
| Decide if a team can trust it            | [002 Policy](002-policy.md), then [`INVARIANTS.md`](../INVARIANTS.md)                                          |
| Run it                                   | The [README](../README.md), then [011 Setup and plugins](011-setup.md)                                         |
| Connect GitHub, or test with only GitHub | [005 GitHub Source](005-github-source.md)                                                                      |
| Look after a haumea that runs            | [010 The operator's dashboard](010-dashboard.md)                                                               |
| Change the code                          | [`AGENTS.md`](../AGENTS.md), [003 Architecture](003-architecture.md), then the document of the part you change |
| Add a provider, such as Slack            | [011 Setup and plugins](011-setup.md), section 4 (a plugin), or [009](009-sources.md), section 6 (in the code) |
| Know what is done and what is next       | [004 Roadmap](004-roadmap.md)                                                                                  |

## 2 The documents

Read 001, 002 and 003 in order. After them, each document stands alone.

| Document                                          | Contents                                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| [001 Concepts](001-concepts.md)                   | The domain model: Source, Trigger, Thread, Eval, Decision, Mandate, Ticket, Assignment, Report, Approval. The flow.       |
| [002 Policy](002-policy.md)                       | Who can start work, and which tools can run: the gate, the accept mode, the judgement, tool tiers, Approvals, stops.      |
| [003 Architecture](003-architecture.md)           | The map of the code: layers, the Engine and its parts, services, the order of the start, models, the config, the checks.  |
| [004 Roadmap](004-roadmap.md)                     | What is built, what ran against real systems, the next steps.                                                             |
| [005 GitHub Source](005-github-source.md)         | Setup with a token or an App, webhooks, and a test of the core with only GitHub available.                                |
| [006 Evals and routing](006-routing.md)           | Eval batching, the orchestrator, hand-backs, context follows, Thread membership.                                          |
| [007 Durable execution](007-execution.md)         | Commands and effects, Assignments, evidence before `ready`, the restart rule, self-repair, timers, the outbox, the state. |
| [008 Agents at work](008-agents.md)               | The agent loop, the Executor, intent and outcome, host tools: verifying, watches, schedules, scripts, outreach.           |
| [009 Sources and tool servers](009-sources.md)    | The Source contract, the kinds, Teams, GitHub, how to add a kind, MCP servers.                                            |
| [010 The operator's dashboard](010-dashboard.md)  | Who can reach it, what it shows, what a person can do, Ask.                                                               |
| [011 Setup and plugins](011-setup.md)             | The home directory, the `haumea` commands, the checks of `haumea doctor`, plugins that add Source kinds.                  |
| [ADR 0001](adr/0001-timers-apart-from-effects.md) | Why timers stay apart from the effect queue.                                                                              |

Beside the documents:

| File                                | Contents                                                  |
| ----------------------------------- | --------------------------------------------------------- |
| [`README.md`](../README.md)         | Start, the container, the terminal harness, the checks.   |
| [`GLOSSARY.md`](../GLOSSARY.md)     | The names of the code's parts and of the rules they hold. |
| [`INVARIANTS.md`](../INVARIANTS.md) | The guarantees that a change must keep.                   |
| [`AGENTS.md`](../AGENTS.md)         | The rules for a person or an agent that changes the code. |

## 3 Where a topic is

| Topic                                            | Place                                            |
| ------------------------------------------------ | ------------------------------------------------ |
| The accept mode `off`, `observe`, `auto`         | [002](002-policy.md), section 3                  |
| Admission table, rule filters                    | [002](002-policy.md), sections 2.3 and 2.4       |
| Tool tiers `read`, `auto`, `confirm`, `deny`     | [002](002-policy.md), section 4                  |
| Approvals                                        | [002](002-policy.md), section 5                  |
| The Engine and its parts                         | [003](003-architecture.md), section 1.1          |
| The config file, `env:` references               | [003](003-architecture.md), section 5            |
| `/health` and the health board                   | [003](003-architecture.md), sections 3.2 and 3.3 |
| Eval batching, the Eval deadline                 | [006](006-routing.md), section 1                 |
| The orchestrator and its memory                  | [006](006-routing.md), section 2                 |
| Hand-backs, message ownership                    | [006](006-routing.md), section 3                 |
| Durable effects and their retries                | [007](007-execution.md), section 1               |
| Evidence before `ready`                          | [007](007-execution.md), section 3.1             |
| The restart rule, self-repair, the stall watch   | [007](007-execution.md), sections 4 and 6        |
| The tables of the state, retention               | [007](007-execution.md), section 8               |
| The outbox                                       | [007](007-execution.md), section 8.3             |
| The agent loop                                   | [008](008-agents.md), section 1                  |
| Intent and outcome, a tool call that a crash cut | [008](008-agents.md), sections 2.1 and 2.2       |
| The host tools                                   | [008](008-agents.md), section 2.4                |
| Verifying, watches, schedules                    | [008](008-agents.md), sections 3, 4 and 6        |
| `haumea_code`, stored scripts                    | [008](008-agents.md), sections 7 and 8           |
| Outreach                                         | [008](008-agents.md), section 9                  |
| The `webhook` kind, for Jenkins and others       | [009](009-sources.md), section 3                 |
| MCP servers                                      | [009](009-sources.md), section 7                 |

## 4 Rules for these documents

- Write ASD-STE100: short sentences, the present tense, one word for one thing. Use the words of 001 and of the glossary.
- Tell what the code does now. A plan is in the roadmap, and in no other document.
- Name the file that holds a rule, such as `packages/core/src/core/policy/judge.ts`, so a reader can check it.
- A section has a number. Another document refers to it with the document and the number, as "[007](007-execution.md), section 4". When a section moves, change its references.
- When a change of the code changes a behavior that a document tells, change the document in the same change.
- The diagrams are in `images/`, as SVG files. A diagram shows one idea; the text beside it is complete without it.
