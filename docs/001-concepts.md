# 001 Concepts

This document gives the words of haumea and the rules of each word. It starts with one request, from the first
message to the answer, so that each word has an example before its definition.
The code, the prompts and the other documents use these words. [GLOSSARY.md](../GLOSSARY.md) has every one of
them in one list, with the words that name parts of the code.

## 1 What haumea does

haumea is an agent that runs all the time for one maintenance team.
It does the routine work of a service:

- It answers questions in the team's chat: Microsoft Teams, or comments on GitHub issues and pull requests.
- It reads Datadog logs, metrics and monitors.
- It reads Jenkins jobs and GitHub Actions runs, and it starts builds.
- It creates Jira issues.
- It looks at an alert or a failed build that nobody asked about, when a work rule of the team lets it.

haumea acts only when a person asks it, or when a work rule of the team lets it act.
It speaks only when a person must act, or when a person can use a result.
When an allowed person addresses haumea and haumea starts no work, haumea gives a short answer. It does not stay silent.

Three promises hold in every part of haumea. The other documents tell how:

| Promise                                             | How                                                                                                           |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| No work starts without authority.                   | Only an `accept` Decision makes a Ticket, and code checks each one against the Policy ([002](002-policy.md)). |
| No tool call runs without a tool rule.              | The tool guard finds the tier of each call. There is no default tier ([002](002-policy.md), section 4).       |
| A crash loses no work, and does no write two times. | Each change is one transaction, with its next step stored in it ([007](007-execution.md)).                    |

[018 Security model](018-security.md) says what these promises cover, what they do not cover, and which test
holds each one.

## 2 One request, from start to end

Each word in bold is defined in section 3.

Dana writes "@haumea rerun the staging deploy" in the team's chat. The chat is a **Source**: one connected
place that requests and events come from. The Source turns the message into a **Trigger** (one stored event)
on a **Thread** (the events of one conversation, in time order). The **Engine**, the one part of haumea that
writes its records, stores the Trigger before the chat gets its answer.

No open work is on this Thread, so an **Eval** starts: the judgement of the message. First comes the **gate**,
which is code. It reads the **Policy**, the team's rules. Dana is on the allowed list and addressed haumea, so
the request is `explicit`. An alert that nobody sent to haumea would need an **admission row** to pass, and
would be `inferred`. Then the **assessor**, which is a model, reads the message. By default the assessor is the
**orchestrator**, one agent that runs all the time. The Engine checks the model's answer against the Policy
again, and records a **Decision**: `accept`.

The `accept` makes a **Ticket**, one unit of authorized work. The Ticket has a **Mandate** (who asked, how
strongly, and for what) and its first **Assignment** (one attempt to do the work). In the same transaction the
Engine stores an **effect**: a step that it owes after the commit. Here the step is the launch. The
**Executor** then starts the Ticket's agent, which the documents also call the worker.

Each tool call of the agent goes through the **tool guard**, which finds the **tier** of the call in the tool
rules of the Policy. To read the Jenkins job is `read`, and the call runs. The deploy is `confirm`, so haumea
posts an **Approval** card and waits until an allowed person clicks Approve. The **Journal** records the intent
of the deploy before it runs and the outcome after it. So after a crash haumea knows that the deploy started,
and does not run it a second time.

While the build runs, the agent sets a **watch**: the host polls a read tool until a condition holds, and no
model runs. Dana's next message, "also tell Sam", reaches the same Ticket as an **Input**. If a message on the
Thread is not this Ticket's business, the agent gives it back: this is a **hand-back**, and the message gets an
Eval of its own. The agent can also ask for a **context follow** of a related Thread, such as the monitor of
the service: the messages of that Thread then reach the Ticket as information only.

At the end the agent sends a `ready` **Report**, with quotes from the tool results as its evidence. The Engine
puts the answer in the **Outbox**, and the Source's **Channel** (the write side of the Thread) posts it. Dana
also wrote "remember that the staging job is checkout-stg". If a tool rule allows it, that fact stays as a
**Lesson** for later Tickets.

## 3 Concepts

| Concept    | Definition                                                                                                                                                                                                                 | Rules                                                                                                                                                                                                                                          |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source     | One connected place that requests and events come from, and that answers go to. A Teams bot, a GitHub repository and a Datadog webhook are Sources. Each is an instance of a Source kind (`teams`, `github`, `datadog`).   | A Source ignores the messages that haumea itself posted. It gives each Trigger its Threads, its Channels and its receiving scope.                                                                                                              |
| Trigger    | One event that does not change.                                                                                                                                                                                            | A Trigger has one or more Threads. The Engine stores a Trigger once. A second copy has no effect.                                                                                                                                              |
| Thread     | Triggers in time order. A Teams reply chain and a Datadog monitor are Threads.                                                                                                                                             | One Eval at a time runs on a Thread. A Thread holds its Memberships.                                                                                                                                                                           |
| Channel    | The write side of a Thread, such as a Teams conversation.                                                                                                                                                                  | A Ticket holds a set of Channels.                                                                                                                                                                                                              |
| Engine     | The one part of haumea that writes the records of the domain: Triggers, Threads, Tickets and Decisions.                                                                                                                    | Each command of the Engine is one transaction.                                                                                                                                                                                                 |
| Policy     | The team's rules for who can start work, and for which tools can run.                                                                                                                                                      | See [002 Policy](002-policy.md). Every Mandate records the Policy version.                                                                                                                                                                     |
| Eval       | The judgement of one Trigger. It has two layers: the gate and the assessment.                                                                                                                                              | The gate is code. The assessment is a model call by the assessor. The Engine checks the assessment against the Policy again.                                                                                                                   |
| Decision   | The result of an Eval: `accept`, `attach`, `ignore`, `stop` or `unavailable`. A `chat` is an `ignore` with a short reply.                                                                                                  | The Engine records each Decision with its reason. `attach` gives the message to an existing Ticket. `unavailable` means that the model did not judge the message; haumea does not judge it again by itself ([011](011-setup.md), section 3.6). |
| Mandate    | The authority of a Ticket: who asked (sender), how (basis: a mention or a direct message, a follow-up, an admission row, or a bot), how strongly (`explicit` or `inferred`), for what (scope), and under which work rules. | A Mandate does not change. Wider scope needs a new Ticket.                                                                                                                                                                                     |
| Ticket     | One unit of authorized work.                                                                                                                                                                                               | Only an `accept` makes a Ticket. A Ticket is open or ended.                                                                                                                                                                                    |
| Assignment | One execution attempt of a Ticket: the binding to one run of its agent.                                                                                                                                                    | pending → running → ended. Only the current one can report or take Inputs. A restart can replace it.                                                                                                                                           |
| Input      | One message or event that a Ticket's agent must read: the first request, a later message on the Thread, the end of a watch.                                                                                                | The Journal stores each Input for its Ticket until the agent takes it. A second copy of an Input has no effect.                                                                                                                                |
| Membership | The relation between an open Ticket and a Thread: participant, or context follower.                                                                                                                                        | A Trigger on the Thread goes to its open participants and takes no Eval.                                                                                                                                                                       |
| Executor   | The part that does the work of a Ticket. In haumea, one agent loop for each Ticket. The agent of a Ticket is also called the worker.                                                                                       | The Executor is outside the domain. It speaks to the Engine only through Reports.                                                                                                                                                              |
| tool guard | The check that each tool call of an agent passes: it finds the tier of the call in the tool rules.                                                                                                                         | No tool rule, no call. See [002](002-policy.md), section 4.                                                                                                                                                                                    |
| effect     | A step that the Engine owes after a commit, stored in the same transaction: a launch, a delivery, a reply.                                                                                                                 | An effect runs after its transaction, and again after a crash until it is done ([007](007-execution.md), section 1).                                                                                                                           |
| Journal    | The record of each agent's work: its transcript, the intent and the outcome of each tool call, and its Inputs.                                                                                                             | An intent is stored before a call that is not `read` runs.                                                                                                                                                                                     |
| Report     | The state that an Executor gives for its Ticket.                                                                                                                                                                           | `ready` ends the Ticket and posts the result. `blocked` and `failed` post a question or a cause.                                                                                                                                               |
| Approval   | A question to a person before a `confirm` tool call runs.                                                                                                                                                                  | Only an allowed person can answer it. A model cannot answer it.                                                                                                                                                                                |

A person is not a concept.
A Trigger holds the identity of its sender, as the Source gives it.
haumea does not map an identity on one Source to an identity on a different Source.

## 4 Flow

![From an event to a result: Source, Inbox, Engine, Eval, Decision, Ticket, Executor, tool guard, Approval, Channel](images/flow.svg)

1. A Source receives an event. It makes a Trigger and gives it to the Inbox, the port through which a Source
   hands Triggers to the Engine.
2. The Engine stores the Trigger once, with its routing marked as not done. Only then does the Source answer its sender.
3. If an open Ticket is on the Thread of the Trigger, the Engine sends the Trigger to that Ticket as an Input.
4. If no Ticket owns the Trigger, an Eval starts. The gate and the assessment make a Decision.
5. An `accept` Decision makes a Ticket and its first Assignment. The launch effect starts the agent of the Assignment.
6. Each tool call of the Executor goes through the tool guard.
7. The Executor sends Reports. The Engine posts the results to the Channels of the Ticket.

## 5 Strength

| Strength   | Meaning                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------- |
| `explicit` | A person asked the agent. For example, an allowed person mentions the bot in Teams.       |
| `inferred` | Nobody asked. A work rule of the team can let the agent act. A Datadog alert is inferred. |

An inferred Ticket writes without an Approval only with a tool that its work rule names.
For each other tool, the tool guard changes `auto` to `confirm` ([002 Policy](002-policy.md), section 4).

## 6 Ticket life

![The life of a Ticket: open, ended, waits for a person, stopped, resume](images/ticket-life.svg)

1. An `accept` makes the Ticket. The Ticket takes part in the Thread of the Trigger.
2. The Engine holds the acknowledgement for 15 seconds. If the Ticket answers or asks in that time, the person gets only that message. If not, the Engine posts the acknowledgement.
3. The Executor starts a turn with the Trigger text.
4. A new message on the Thread goes to the open Ticket.
5. A `ready` Report ends the Ticket as `completed`. The Engine posts the result.
6. A message on the Thread of an ended Ticket goes to an Eval. The Eval may `attach` it to the ended Ticket, which resumes it, or `accept` it as new work.
   The Engine first checks the Mandate against the current Policy.
7. A Ticket that a person stopped never resumes.

How haumea differs from dsh-superagent, the system whose domain model it keeps, is in
[004 Roadmap](004-roadmap.md), section 6.
