# 010 The operator's dashboard

This document tells what the operator's dashboard shows, who can reach it, and what a person can do there.
It builds on [002 Policy](002-policy.md) and [003 Architecture](003-architecture.md).
Language: ASD-STE100 (Simplified Technical English).

A person who looks after haumea opens the dashboard (dsh's panel and its loopback API, `docs/005-panel.md` there). It answers three questions, in this order:

1. Does anything need a person now?
2. Is the system healthy?
3. What is the history of one piece of work?

It also lets that person talk to haumea (Ask, section 4), and change the Policy (Settings, section 2).

## 1 Who can reach it

The dashboard has its own listener (`packages/core/src/admin/server.ts`), apart from the Sources' port. It binds `127.0.0.1` and no other address, so no other machine can connect: not from the internet, and not from the same network or cluster. `http.adminPort` sets its port (default 3979); 0 turns it off.

A person opens it through access they have already:

- Kubernetes: `kubectl port-forward pod/<pod> 3979:3979`, then `http://localhost:3979`.
- A virtual machine: `ssh -L 3979:127.0.0.1:3979 <host>`, then the same address.

So the access to the pod or the machine is the lock; haumea has no login of its own. Three checks stop a web page in a browser on the same machine (`packages/core/src/admin/guard.ts`): the `Host` header must be the loopback address with the dashboard's port, an `Origin` header must be the dashboard's own, and an action needs the header `x-haumea-admin: 1`. The page puts every value into the page as text, never as HTML, and its content security policy loads nothing from another site.

## 2 What it shows

| View                               | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ask                                | A person's conversation with haumea (section 4): their messages, haumea's answers, Approval cards with Approve and Deny, and what the agent does at this moment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Overview                           | What needs a person: a background loop that failed, Approvals that wait, Tickets that wait for a person, tool calls with an unknown outcome, messages that did not go out. Then the counts of Tickets by who acts next (`waitingOf`), the background loops, the accept mode and Policy version, and the effect queue by kind. Beside them: the agents that work now with the tool each one runs; what haumea did, newest first (`packages/core/src/admin/activity.ts`: each message it judged with the Decision and its reason, each Report, each Ticket's end, the last 60); the model requests and tokens since the start, in all, by model role and for each of the last 60 minutes (`packages/core/src/llm-usage.ts`: kept in memory, so a restart sets it to zero; the budget stays LiteLLM's)                       |
| Tickets                            | The open Tickets, or the last 100 ended ones: who acts next and what they must do, the latest Report, what the agent runs now. A filter by who acts next and a search over title, person, id and Thread. `#tickets/<id>` opens one Ticket                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| One Ticket (a panel over any view) | Why it exists (scope, Mandate, the person's words), its Reports with their evidence as numbered references (one opens the whole result of its call, with the quoted words marked), the messages it got; what the agent read and did (the history as the agent has it, the last 200 messages, each tool call and result folded); the Decisions on its Threads and its Assignments                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Queues                             | Every stored effect with its failed attempts and last error, and the messages that are parked, abandoned or failed and wait                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Settings                           | What haumea is configured to do, as it runs now. The Policy is edited here (`packages/core/src/admin/policy.ts`, `apps/web/src/views/policy/`): the accept mode, the rules, per Source the allowed people, the bots and the admission table, the tool rules and their order; a bar shows what a save would change, a person confirms the list, and the save is the next revision (002 section 1). The saved revisions are listed with what each changed; loading one puts it in the editor. The rest is read only and changes in the config file (`packages/core/src/admin/settings.ts`): the Sources, each tool with the tiers it can get, the models and limits, the schedules, the scripts and the prompts. No secret is in any answer: not a key, not a Source's settings, not an MCP server's environment or headers |

The page is a React app (`web/`: Vite, Tailwind, shadcn components, `motion`). `pnpm web:install` and `pnpm web:build` write `apps/web/dist`; the listener reads those files one time at start and serves them (`/` and `/assets/<name>`: a request names an asset, never a path). Without a build, the page says how to make one, and the API still answers. `pnpm --dir web dev` serves the app with hot reload and sends `/api` to a running haumea. The app asks the API again every 1 to 3 seconds. Cmd or Ctrl and K opens a palette that goes to a view, a Ticket or a conversation; the digits 1 to 5 go to the views; the theme follows the system or the person's choice, kept in the browser.

## 3 What a person can do

The actions are the Engine's commands for people (`EngineForPeople`, [007 Durable execution](007-execution.md), section 7); the dashboard adds no power of its own.

| Action                     | Command                | When it does nothing                                        |
| -------------------------- | ---------------------- | ----------------------------------------------------------- |
| Stop a Ticket (two clicks) | `Engine.stop`          | The Ticket is not open                                      |
| Retry                      | `Engine.retry`         | The Ticket is not blocked or failed                         |
| Ask for status             | `Engine.requestStatus` | The agent does not wait                                     |
| Send a note                | `Engine.note`          | The Ticket is not open. A note is a fact; it grants nothing |
| Evaluate a message again   | `Engine.reevaluate`    | No such Trigger                                             |
| Run parked work again      | `EffectQueue.unpark`   | Nothing is parked                                           |

The dashboard changes the Policy only in Settings, as a new revision that a person confirms (section 2). Settings also lists the Lessons with where each came from, and a person removes one there (`packages/core/src/admin/lessons.ts`, [008 Agents at work](008-agents.md), section 11); a person does not write one. It cannot change the rest of the config: that is the config file, and needs a restart. It answers an Approval only in Ask, for a request that was posted to that conversation, as the operator the Policy lists (section 4).

## 4 Ask: the console Source

A person at the dashboard talks to haumea as a person in the team chat does. Ask is not a side door: it is one more Source kind, `console` (`packages/core/src/sources/console.ts`), and its intake is the dashboard's loopback listener (`packages/core/src/admin/ask.ts`) instead of a public route.

```json
"sources": { "console": { "kind": "console" } },
"policy": { "sources": { "console": { "allowed": [{ "id": "operator" }], "bots": [], "admission": {} } } }
```

1. A message becomes a Trigger: Source `console`, Thread `console:<conversation id>`, actor `operator` (a person), addressed `direct`, with the conversation as its Channel. It goes to the Inbox, so the gate, the Eval, the judgement and the tool guard treat it as any message. Without the operator on the allowed list, the gate refuses it, and Ask says which line the Policy needs.
2. haumea's answers are the outbox's messages for that Channel (`Receipts.sentTo`). The console's sender has no transport: the stored message is what the page shows. Each receipt records when it was stored (migration `0010_outbox_time`), so a conversation is in the order of time.
3. An Approval that a Ticket of the conversation asks for is posted there as a card. Approve and Deny send a Trigger with the verdict, as a card click in Teams does; the Engine checks that an allowed person answers, in a conversation of the request.
4. The page shows what haumea does for the conversation now: an Eval that runs, or the tool an agent runs and for how long (`Activities`).

A person who can reach the dashboard is the operator: the lock is the access to the pod or the machine (section 1). Give the operator the trust that this access deserves in the Policy; the tool tiers apply to their Tickets as to any explicit Ticket.
