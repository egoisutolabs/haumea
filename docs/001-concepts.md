# 001 Concepts

This document gives the concepts of haumea and the rules of each concept.
The code, the prompts and the other documents use these words and no other words.
Language: ASD-STE100 (Simplified Technical English).

## 1 What haumea does

haumea is an agent that runs all the time for one maintenance team.
It does the routine work of a service:

- It answers questions in the team's chat: Microsoft Teams, or comments on GitHub issues and pull requests.
- It reads Datadog logs, metrics and monitors.
- It reads Jenkins jobs and GitHub Actions runs, and it starts builds.
- It creates Jira issues.
- It looks at an alert or a failed build that nobody asked about, when a rule of the team lets it.

haumea acts only when a person asks it, or when a rule of the team lets it act.
It speaks only when a person must act, or when a person can use a result.
When an allowed person addresses haumea and haumea starts no work, haumea gives a short answer. It does not stay silent.

haumea keeps the domain model of dsh-superagent (its `docs/001-domain.md`).
It uses Effect as the runtime, for the agent loop, the model calls (through LiteLLM) and the MCP tools.
The agent loop and the durable state follow the design of pi: `pi-agent-core` and `pi-durable`.

Three promises hold in every part of haumea. The other documents tell how:

| Promise                                             | How                                                                                                           |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| No work starts without authority.                   | Only an `accept` Decision makes a Ticket, and code checks each one against the Policy ([002](002-policy.md)). |
| No tool call runs without a rule.                   | The tool guard finds the tier of each call. There is no default tier ([002](002-policy.md), section 4).       |
| A crash loses no work, and does no write two times. | Each change is one transaction, with its next step stored in it ([007](007-execution.md)).                    |

## 2 Flow

![From an event to a result: Source, Inbox, Engine, Eval, Decision, Ticket, Executor, tool guard, Approval, Channel](images/flow.svg)

1. A Source receives an event. It makes a Trigger and gives it to the Inbox.
2. The Engine stores the Trigger one time, with its routing marked as not done. Only then does the Source answer its sender.
3. If an open Ticket is on the Thread of the Trigger, the Engine sends the Trigger to that Ticket.
4. If no Ticket owns the Trigger, an Eval starts. The gate and the assessment make a Decision.
5. An `accept` Decision makes a Ticket and its first Assignment. The launch effect starts the agent of the Assignment.
6. Each tool call of the Executor goes through the tool guard.
7. The Executor sends Reports. The Engine posts the results to the Channels of the Ticket.

## 3 Concepts

| Concept    | Definition                                                                                         | Rules                                                                                                        |
| ---------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Source     | A stream of events. Teams, GitHub and Datadog are Sources.                                         | A Source drops its own messages. It gives each Trigger its Threads, its Channels and its receiving scope.    |
| Trigger    | One event that does not change.                                                                    | A Trigger has one or more Threads. The Engine stores a Trigger one time. A second copy has no effect.        |
| Thread     | Triggers in time order. A Teams reply chain and a Datadog monitor are Threads.                     | One Eval at a time runs on a Thread. A Thread holds its Subscriptions.                                       |
| Channel    | The write side of a Thread, such as a Teams conversation.                                          | A Ticket holds a set of Channels.                                                                            |
| Policy     | The rules for who can start work, and for which tools can run.                                     | See [002 Policy](002-policy.md). Every Mandate records the Policy version.                                   |
| Eval       | The judgement of one Trigger. It has two layers: the gate and the assessment.                      | The gate is code. The assessment is a model call. The Engine checks the assessment against the Policy again. |
| Decision   | The result of an Eval: `accept`, `ignore` (a `chat` is one with a reply), `stop` or `unavailable`. | The Engine records each Decision with its reason.                                                            |
| Mandate    | What an accept gives: strength, scope, sender, basis and matched rules.                            | A Mandate does not change. Wider scope needs a new Ticket.                                                   |
| Ticket     | One unit of authorized work.                                                                       | Only an `accept` makes a Ticket. A Ticket is open or ended.                                                  |
| Assignment | One execution attempt of a Ticket: the binding to one run of its agent.                            | pending → running → ended. Only the current one can report or take Inputs. A restart can replace it.         |
| Membership | The relation between an open Ticket and a Thread: participant, or context follower.                | A Trigger on the Thread goes to its open participants and takes no Eval.                                     |
| Executor   | The part that does the work of a Ticket. In haumea, one agent loop for each Ticket.                | The Executor is outside the domain. It speaks to the Engine only through Reports.                            |
| Report     | The state that an Executor gives for its Ticket.                                                   | `ready` ends the Ticket and posts the result. `blocked` and `failed` post a question or a cause.             |
| Approval   | A question to a person before a `confirm` tool call runs.                                          | Only an allowed person can answer it. A model cannot answer it.                                              |

A person is not a concept.
A Trigger holds the identity of its sender, as the Source gives it.
haumea does not map an identity on one Source to an identity on a different Source.

## 4 Strength

| Strength   | Meaning                                                                              |
| ---------- | ------------------------------------------------------------------------------------ |
| `explicit` | A person asked the agent. For example, an allowed person mentions the bot in Teams.  |
| `inferred` | Nobody asked. A rule of the team can let the agent act. A Datadog alert is inferred. |

An inferred Ticket writes without an Approval only with a tool that its rule names.
For each other tool, the tool guard changes `auto` to `confirm` ([002 Policy](002-policy.md), section 4).

## 5 Ticket life

![The life of a Ticket: open, ended, waits for a person, stopped, resume](images/ticket-life.svg)

1. An `accept` makes the Ticket. The Ticket takes part in the Thread of the Trigger.
2. The Engine holds the acknowledgement for 15 seconds. If the Ticket answers or asks in that time, the person gets only that message. Else the Engine posts the acknowledgement.
3. The Executor starts a turn with the Trigger text.
4. A new message on the Thread goes to the open Ticket.
5. A `ready` Report ends the Ticket as `completed`. The Engine posts the result.
6. A message on the Thread of an ended Ticket goes to an Eval. The Eval may `attach` it to the ended Ticket, which resumes it, or `accept` it as new work.
   The Engine first checks the Mandate against the current Policy.
7. A Ticket that a person stopped never resumes.

## 6 Differences from dsh-superagent

| Part                                      | dsh-superagent                                                                                     | haumea                                                                                                                                                                                      |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sources                                   | GitHub, Feishu                                                                                     | Microsoft Teams, GitHub, Datadog, a generic webhook (for Jenkins and others), and the console of the dashboard. Jira is a tool, not a Source.                                               |
| Executor                                  | A DeepSeek Harness Session and a directory for each Ticket                                         | An Effect agent loop for each Ticket, with MCP tools and a Journal                                                                                                                          |
| Assessment                                | A long-lived main Session                                                                          | The orchestrator: one agent that runs all the time ([006 Evals and routing](006-routing.md), section 2). One model call for each Eval is the other choice.                                  |
| Tool control                              | Blocked commands, and prompt text                                                                  | Tool tiers in the Policy, and Approvals                                                                                                                                                     |
| Runtime                                   | Cordis, synchronous SQLite                                                                         | Effect services and layers                                                                                                                                                                  |
| Panel                                     | A web panel                                                                                        | The operator's dashboard, on the loopback address ([010 The operator's dashboard](010-dashboard.md)). The Policy is changed there.                                                          |
| Ended Tickets                             | Keep their Subscriptions; a person's message resumes one at once, without an Eval                  | Leave their Threads; a message there goes to an Eval, which may `attach` it to reopen the Ticket (2026-11-07)                                                                               |
| A `ready` Ticket that follows             | Only Threads a Source binds (a pull request) keep it open, until the Source says they closed       | The same, since 2026-11-09 (`bindThread`, `threadClosed`, `followsDone`); a watch keeps it open too                                                                                         |
| Verifying, evidence, watches, self-repair | None (a recovery note after a crash)                                                               | From the waixv fork of dsh (018 S3/S6, 017 I4) and Claude Code's Monitor                                                                                                                    |
| Schedules                                 | None (a condition that needs waiting is a Source)                                                  | Config schedules are such a Source; a person may also set one in chat                                                                                                                       |
| The team's procedures                     | Skills: versioned markdown the worker reads; a full shell, held back by time limits and PATH shims | Stored scripts: reviewed JavaScript the agent runs by name under the Policy (`haumea_run_script`), and `haumea_code` for its own multi-step work; no shell (a bash script is a Jenkins job) |
