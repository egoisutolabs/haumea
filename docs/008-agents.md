# 008 Agents at work

This document tells how the agent of a Ticket works: the agent loop, the Executor, the record of each tool call,
and what an agent can ask the host to do (wait for a confirmation, watch, schedule, run a script, reach out, use a helper, keep a Lesson).
It builds on [007 Durable execution](007-execution.md).

## 1 The agent loop

![The agent loop: turn boundary, model turn, tool guard, tool results, Journal](images/agent-loop.svg)

`packages/core/src/agent/loop.ts` runs one agent on one input:

1. The loop appends the input to the history as a user message.
2. At each turn boundary, it appends the messages in the steering queue.
   Then the host can replace a long history with a shorter one (`compact`, section 2.3).
3. It sends the history to the model, with the tools. It turns off the automatic tool resolution of Effect AI.
   A request has a time limit of 10 minutes. A failure that can pass (a rate limit, a provider error, the network, the time limit) runs again, at most 3 times, after 2 seconds, then 4, then 8 (pi's retry). A model request changes no system, so a repeat is safe. Any other failure ends the run.
4. It appends the answer of the model to the history.
5. If the answer has no tool calls, the run ends. A steered message starts one more turn.
6. For each tool call, `beforeToolCall` decides if the call can run. A blocked call gives the model the reason as an error result. In a Ticket's session this is the call permission (`packages/core/src/executor/call-permission.ts`): the run must still own the Ticket, no hook of a plugin refuses the call ([012](012-plugins.md), section 3), and the tool guard allows it.
   A call whose arguments are not one JSON object does not run: its result is an error that tells the model to call again.
7. `runTool` runs each allowed call. The loop appends all results as one tool message.
   A result longer than `maxResultChars` of the agent is cut in the middle first: the start and the end stay, with a line that says how to get less (dsh's tool-result pruner). The Journal keeps the whole outcome.
8. If each result asks to terminate, the run ends. After `maxTurns` turns, the run ends.

Each model request writes one log line (`model call`: the turn, the messages sent, the input, cached and output tokens, the tool calls, the time) and is one span (`agent.model`). Each tool call that ran writes one (`tool call`: the call id, the tool, its tier, its Approval, whether it failed, the size of the result, the time) and is one span (`agent.tool`). The lines of a Ticket's agent carry `ticket` and `assignment`.

`onMessage` receives each message that joins the history, with the ids of the Inputs that the message carries.
The loop goes on only after `onMessage` ends. The Executor writes the message to the Journal there, and marks its Inputs as taken in the same write.

### 1.1 Live text of a model turn

A person at the dashboard reads the answer of a Ticket's agent while the model writes it (`packages/core/src/agent/live-text.ts`, `packages/core/src/llm/live.ts`).

- The model turn of a Ticket's agent asks the endpoint for a stream. Each text piece passes the redactor of the answering endpoint and joins the live text under the Ticket id. The redactor reads the whole text of the turn, so a secret that arrives in two pieces is still replaced.
- The live text is a preview in memory. It is not in the Journal, it is not evidence, and a restart loses it. Nothing reads it to decide. It keeps the newest 8,000 characters of the turn, and the end of the turn drops it.
- The loop still gets one final response. The host puts it together from the whole stream: the text, the tool calls, the finish reason and the usage. Its text passes the same redaction and its tool calls pass exactly as the model gave them, the usage counts one time, and steps 4 to 8 are as before. No tool call runs from a partial answer.
- A stream that fails or ends before its finish is dropped. The same request runs again without a stream, with one log line (`model stream failed, the turn runs without it`) and no error for the agent. An endpoint that refuses a stream but answers the plain request is not asked to stream again until a restart.
- The assessor, the helper agents and compaction do not stream: nobody watches them live. A host without a dashboard (`haumea ask`) does not stream either.
- A custom model of a plugin shows its text with `onText` ([014](014-plugin-reference.md), section 8).

## 2 Executor

`AgentExecutor` (the `AgentRuntime`) holds one session for each open Ticket. A session is an agent state, its Ticket and its Assignment. The `launch`, `delivery` and `halt` effects drive it (`packages/core/src/executor/queued.ts`).

- The system prompt is `packages/core/prompts/worker.md`, the Ticket scope and the instructions of the matched rules.
- The tools are all MCP tools, and the host tools of section 2.4.
- `haumea_thread` shows the recent messages of the Ticket's own Threads, and the Decisions on them with their reasons. It shows no other Ticket and no other Thread.
- A host tool that only reads or reports passes no tool guard and writes no intent. What a host tool makes run is checked where it runs: `haumea_watch` takes only a tool that the Policy makes `read`; each tool call inside a `haumea_code` or stored script passes the guard and writes its intent; and a stored script is itself the call `script:<name>`, which runs only under a tool rule and writes an intent of its own.
- Each Input goes into the Journal inbox first. A second copy of the same Input has no effect.
- A run takes all Inputs that wait in the inbox. A run holds one worker slot (`agents.maxWorkers`) while it works. While a call waits for an Approval, the run gives its slot to other Tickets, and takes one again after the answer (`packages/core/src/executor/slots.ts`): approval cards that nobody answers do not stop the other Tickets.
- A new Input during a run goes to the steering queue. The agent gets it at the next turn boundary.
- An Input stays unread until the message that carries it is in the transcript. Thus a crash loses no Input, and a Ticket that ends hands back each Input that its agent did not see.
- If a run ends without a Report, the Executor reports `waiting` with the last text of the agent.
- If a model request still fails after its retries, and the failure is temporary (a rate limit, the network), the same Assignment goes on by itself: after 15 seconds, then 30, then 60, the agent gets a note ("Your last turn failed for a passing reason…") and a new run, at most 3 times (dsh `TRANSIENT_TRIES`). The wait holds no worker slot. A restart during the wait finds a running Assignment, and the restart rule decides it.
- If the run still fails, or the reason cannot pass, the Executor reports `failed` in the host's own words; the provider's text goes to the log (`run failed`), not to the conversation. A used-up budget of the model gateway (LiteLLM's "Budget has been exceeded") does not go on: the Report says that a person must raise the budget. haumea has no budget of its own: the gateway holds it, as in dsh.
- If a run reaches `agents.maxTurns`, it reports `blocked`.
- If something inside haumea fails in a run (a defect, not a failed model request), the run does not end in silence (`packages/core/src/executor/run-died.ts`). A tool whose run dies ends its call: a write gets an unknown outcome, recorded on the Ticket for a person as a cut write is, and a read gets a failed result; the run goes on, and the agent reads that result. A defect anywhere else ends the run's fiber: one error line (`run died`) carries the cause, the Ticket and the Assignment; the session is released; each call with an intent and no outcome gets its result (a write is recorded as uncertain and a person is told; a read fails); and the Assignment reports `failed` ("Something inside haumea failed while I worked on this…"). A later message binds a new session, which repairs the transcript (section 2.2) and runs. Nothing is tried again by itself: a write that died may have happened.
- Before each tool call, the guard reads the stored Ticket: a call runs only while the Ticket is open and the session runs its current Assignment. After an Approval, the guard checks the Policy again, so a call that the Policy came to deny does not run.
- The intent of a call that ran after an Approval records the Approval's id.

### 2.1 Intent and outcome of each tool call

![Intent and outcome of a tool call, and recovery after a crash](images/intent-outcome.svg)

A tool call that is not in the tier `read` is an external effect, for example a Jenkins build.
The Executor writes the intent of the call to the Journal before the call runs.
It writes the outcome after the call.

| Tier of the call    | `replay` | After a crash between intent and outcome                                          |
| ------------------- | -------- | --------------------------------------------------------------------------------- |
| `read`              | `safe`   | The Executor runs the call again.                                                 |
| `auto` or `confirm` | `unsafe` | The Executor does not run the call again. The model gets an `interrupted` result. |

The `interrupted` text tells the model to check the effect before it calls the tool again.
Thus a restart never makes a second Jira issue or a second build without a decision of the model.

A call is one of its Ticket: the Journal keys its intent and outcome by the Ticket and the call id (`tool_calls`, migration `0017_tool_calls_by_ticket`). The host makes the id: a model provider may send an id a second time (some number the calls of each answer from the start, `call_0`, `call_1`), so before an answer joins the history, a call whose id the history or the Journal of the Ticket has already gets the id with a counter (`call_0_2`, `uniqueCallIds` in `packages/core/src/agent/loop.ts`). The model then reads and cites the id the Journal has; the Approval (`<ticket>:<call id>`) and the evidence use it too. A second intent for a call that the Journal holds is a defect, never a write that is dropped or one that replaces another call's record; only the replay of a cut call writes its intent again. A history of before this change can hold a later call under the id of an earlier one whose record the Journal kept: recovery gives that call no saved result of the other call, and records it as uncertain.

### 2.2 Transcript repair

When the `launch` effect binds a session to an Assignment, the session gives each tool call in the transcript that has no result one result, in one tool message:

- a saved outcome that a crash kept out of the transcript is used as it is;
- a call with an intent and no outcome follows section 2.1. A `safe` call runs again only if the current Policy still makes it `read` and the Ticket is open;
- a call without an intent never ran, because the intent is written before the call runs. It gets a `not run` result. An example is a call that waited for an Approval. A host tool writes no intent, so it gets `interrupted`.

Each call that got `interrupted` has an unknown outcome. The launch records it on the Ticket (`uncertain`), with its tool and call id. A `halt` that cuts a call records it the same way, also when it runs after a restart and no session is in memory: the Ticket gets the record first, then the call gets its `interrupted` result. The record stays after the Ticket ends, for a person to check.
A second repair finds nothing to do. Whether the work goes on is the decision of the restart rule ([007 Durable execution](007-execution.md), section 4), not of the repair.

### 2.3 Compaction of a Ticket's history

Before each model request, the Executor checks the size of the history (pi's rule): the tokens the provider counted for the last request, or the characters of the history by four, whichever is more. Over `agents.compactAtTokens` (default 120000), the worker model writes a summary of the older part (the goal, what is done with the ids of its tool calls, what waits, the decisions, the next steps), and at least `agents.keepTokens` (default 20000) of the newest messages stay as they are, in whole tool rounds. The cut is at a user or an assistant message, so a tool call keeps its result. The writer of the summary reads each tool result whole, as the agent did: a fact can be anywhere in a result.

The Journal stores the summary and the kept messages as a checkpoint; the raw transcript and every tool call's record stay. A summary that fails changes nothing: the run goes on with the history it has.

### 2.4 Host tools

A host tool is a tool that haumea serves itself. The catalog in `packages/core/src/executor/host/tools.ts` registers
each group's factory and execution rules. Its names also identify host calls during transcript repair and
evidence checks, even when a tool is not available to the current run. There are seventeen:

| Tool                                                            | Function                                                                                      | See                                                  |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `haumea_report`                                                 | Give the state of the work: `progress`, `waiting`, `ready`, `blocked`, `failed` or `dropped`. | [007 Durable execution](007-execution.md), section 3 |
| `haumea_thread`                                                 | Read the recent messages of the Ticket's own Threads, and their Decisions.                    | Section 2                                            |
| `haumea_handback`, `haumea_thread_unrelated`                    | Give back a message, or drop an attached Thread.                                              | [006 Evals and routing](006-routing.md), section 3   |
| `haumea_thread_follow`                                          | Get a context follow of a related Thread.                                                     | [006 Evals and routing](006-routing.md), section 3.1 |
| `haumea_watch`, `haumea_watch_cancel`                           | Let the host poll a read-only tool until a condition holds.                                   | Section 4                                            |
| `haumea_schedule`, `haumea_schedules`, `haumea_schedule_cancel` | Set, list and cancel a schedule that a person asked for.                                      | Section 6                                            |
| `haumea_code`                                                   | Run a short script that calls the agent's tools.                                              | Section 7                                            |
| `haumea_run_script`                                             | Run a stored script by its name.                                                              | Section 8                                            |
| `haumea_reach_out`                                              | Ask people outside the Ticket's conversations. Only when the config has a destination.        | Section 9                                            |
| `haumea_delegate`                                               | Give one bounded piece of reading to a helper, and get its findings.                          | Section 10                                           |
| `haumea_remember`, `haumea_forget`                              | Keep a fact for later Tickets, or remove one. Only when the Policy has a rule for it.         | Section 11                                           |
| `haumea_skill`                                                  | Read the full text of a skill by its name. Offered only when skills exist.                    | [014](014-plugin-reference.md), section 6            |

The sections 3 to 11 tell what an agent can ask the host to do while it works on a Ticket. In each of them the host, not the model, keeps the rules.

## 3 Verifying

A `ready` Report after a fix can name the Thread whose next event confirms it: `verify: { thread_key, minutes }` (default 120 minutes, at most 1440). Then the Ticket does not end:

1. The Engine posts the result with "I wait up to N minutes for <thread> to confirm it", becomes a context follower of the Thread, records `Ticket.verifying` and schedules a `verify` timer, in the Report's transaction.
2. A Trigger on that Thread with `signal: "recovered"` ends the Ticket as `completed` (Assignment end reason `confirmed by <trigger id>`), posts "Confirmed: …" and takes no Eval.
3. A Trigger there with `signal: "failing"` ends the wait and goes to the same Assignment as an Input. It takes no Eval.
4. When the timer fires and the wait is still open, the Engine asks a person one time. Their answer goes to the agent. A later recovery still ends the Ticket.
5. Any later Report of the Ticket ends the wait and cancels the timer. An end, such as a stop, does too.
6. The wait belongs to the Assignment that set it (`verifying.assignmentId`). When a restart or the self-repair pass replaces that Assignment, the wait ends with it; a wait whose Assignment is not current confirms nothing and asks no one.

The host does not read the systems again itself: the event is the confirmation. Sources set `signal`: Datadog from the alert transition (`Recovered`; `Triggered`, `Re-Triggered`, `Renotify`), the `webhook` kind from its `signal` setting ([009 Sources and tool servers](009-sources.md), section 3). The restart rule keeps a verifying Assignment, because `ready` is settled. `waitingOf` shows "confirmation on <thread> until <time>", or "confirm the result" after the person was asked.

## 4 Watches

A Ticket's agent can ask the host to poll a read-only tool until a condition holds (`haumea_watch`, as Claude Code's Monitor), then end its run. No model runs while it waits.

1. `haumea_watch { tool, args, every, until?, minutes?, note }`. The host tool checks that the current Policy makes the tool `read`; the Engine checks the limits (at most 3 active watches per Ticket, `every` at least 30 seconds, at most 1440 minutes) and stores the watch on the Ticket (`Ticket.watches`) with a `watch` timer. Without `until`, the watch ends at its time with the last result ("check again in N minutes").
2. The `watch` timer queues a `poll` effect (`packages/core/src/executor/polls.ts`), so a slow tool never holds back other timers. The poll checks the tier again (invariant 7: a poll is a new action), calls the tool, records the call in the Journal (`replay: "safe"`), and gives the result to the Engine (`watchPolled`).
3. The Engine checks the condition as data (`packages/core/src/core/watch-condition.ts`: `path` with `equals`, `in` or `exists`; `contains`; `changed`; `all`, `any`). It polls again, after a failure later (doubled), or ends the watch with one Input to the Ticket: the reason, and the last result with its call id. The agent can cite that id as `ready` evidence: the evidence check takes calls that the host recorded for the Ticket.
4. A watch ends when its condition holds, at its deadline, after 3 failed polls in a row, when its tool is gone, or when the Policy no longer makes it `read`. `haumea_watch_cancel` ends one; the Ticket's end ends all.

## 5 Threads a Source binds to a Ticket

A Source can bind a Thread to an open Ticket. An example is the pull request that the Ticket opened. The Ticket then takes part in that Thread, and `Ticket.follows` records the bound Thread (dsh has the same record, `follows`). Code: `Engine.bindThread` (`own` when the Ticket opened the Thread), and at accept the Source's `binds`, through the `Bindings` port. A `ready` Report then does not end the Ticket; the result says "The work ends when <thread> closes." The Ticket ends when it is done with its bound Threads (`followsDone`, `packages/core/src/core/lifecycle/follows.ts`). If the Ticket opened Threads: when all of them are closed. If it opened none: when every bound Thread is closed.

A Source reports a close with `Engine.threadClosed(thread, merged | closed, at)`. The GitHub Source does so for a closed pull request (`pullClosed`). A Ticket that is done with its Threads ends as `completed` at that close, with the close as the Assignment's end reason, unless its work has not finished (its Assignment runs and has not settled): that work ends the Ticket once it reports `ready`.

A context follow (`haumea_thread_follow`) never keeps a `ready` Ticket open, as in dsh: a Ticket that reports `ready` while it has only context follows ends, and leaves its Threads. An active watch does keep it open (haumea's own): the result says "I keep watching: …", and the watch's Input wakes the agent. `verify` comes first: it sets its own context follow of its Thread.

## 6 Schedules

A schedule is a cron in the config that makes a Trigger of the `schedule` Source (as Claude Code's scheduled routines). The Policy decides what the Trigger may do, as for any event: a schedule says when and what, never whether.

```json
"schedules": [{
    "id": "monday-alerts", "cron": "0 9 * * 1", "tz": "Europe/Berlin",
    "text": "Summarize the open alerts of last week.",
    "post": { "source": "ops", "address": "<conversation id>" },
    "rule": "alert-summary"
}],
"policy": { "sources": { "schedule": { "allowed": [], "bots": [],
    "admission": { "monday-alerts": { "unlistedUnaddressed": "inferred" } } } } }
```

1. The config check refuses a schedule whose cron or zone does not parse, whose rule the Policy does not have, that posts to a Source that is not configured, or that the admission table does not admit (it names the line to add). `schedule` is not a Source id the config may use.
2. At start, each schedule without a timer gets one at its next time (`armSchedules`). A stored timer keeps its time.
3. A firing makes the Trigger: Thread `schedule:<id>`, a senderless actor, row `<id>`, the post as its Channel, and `rule`. The gate admits it by the admission table (inferred); the judge accepts it only under its `rule`, so in `auto` mode while that rule is enabled, and counts it as `wouldAccept` in `observe`.
4. A run is skipped, with an `ignore` Decision, while the previous run's Ticket is still open on the schedule's Thread; a run missed by more than an hour (haumea was down) is recorded as missed, not run. A timer that fires early is set again for the same time.
5. The next time is the first one after now, so a long stop gives at most one record, never a burst. The Trigger id names the run's time, so a crash between the run and the next timer gives a duplicate that the Engine drops.

A person can also ask for a schedule in chat ("every Monday at 9, summarize the open alerts"). The agent sets it with `haumea_schedule { cron, tz, text }`; `haumea_schedules` lists those of the conversation, `haumea_schedule_cancel` cancels one (`packages/core/src/executor/schedule-tools.ts`). The host checks the rules (`ScheduleBook`, `packages/core/src/app/chat-schedules.ts`):

1. Only a Ticket with an explicit Mandate (a person asked) creates one; its owner is that person, and its runs post to the Ticket's conversation.
2. A cron that fires more than once an hour is refused (a watch is for shorter waits); a person has at most 5.
3. Each one is stored as its own `chat-schedule` timer, whose payload is the schedule and its next run: it survives a restart, and a cancel removes the timer.
4. A run is its owner's request again: an addressed Trigger from the owner on `schedule:<id>`, explicit by the gate, in any mode. When the owner is no longer on the allowed list, the schedule stops: one note in its conversation, an `ignore` Decision, no next timer.
5. Missed, skipped and early runs follow the rules of config schedules. The owner, or a person allowed on the owner's Source, may cancel it.
6. A person's stop of a Ticket cancels the schedules that Ticket set up (`cancelOfTicket`, `packages/core/src/core/schedule-timers.ts`, in the stop's transaction): what the stopped work scheduled makes no more requests in a person's name. A Ticket that ends in any other way keeps its schedules: a schedule outlives the work that set it up.

Open (a design decision, not made yet): `haumea_schedule` is a host tool, so no tool rule and no Approval sees it, and the host takes the model's word that a person asked for the schedule. An agent that read a hostile tool result can set a schedule whose runs are explicit requests, in the words the model wrote, in a person's name. The two ways out are to ask the owner at creation (an Approval card with the cron and the whole text, answered by that person), or to make each run less than explicit (judged as an inferred event under a rule, as a config schedule is). Until then the stop above, the five schedules per person, the hourly limit and the allowed list bound it.

## 7 Scripts: `haumea_code`

An agent can write a short JavaScript script that calls its tools (`haumea_code`, pi's code mode, `packages/core/src/executor/code/tool.ts`), for work that one call cannot do: a loop over hosts, a read followed by a decision, a filter of a large result. The program runs in a QuickJS sandbox (pi's `@earendil-works/pi-codemode`, `packages/core/src/executor/code/sandbox.ts`), in a worker thread, with no Node, file system, network or timers. The system prompt lists the tools as TypeScript declarations (`scriptDeclarations`).

A host tool that writes a record of the Ticket (a hand-back, a context follow or a dropped Thread, a watch, a schedule, an outreach, a Lesson) writes it in one transaction with the check that its run still holds the Ticket's live Assignment (`Engine.asAssignment`): a stop that committed first leaves the run nothing to write.

The rule: a script gives the agent no power its tools do not have. Every `tools.<name>()` inside takes the path of a top-level call, through the session's own hooks: `owns`, `authorize` (the tier, an Approval), the Journal's intent, the run, the outcome. A refused or failed call is an `Error` in the script, with the host's text. A host tool cannot be called from a script. Each inner call has the id `<ticket>/<script call>:<n>`, is recorded in the Journal, and so counts as `ready` evidence (the evidence check reads the Journal for calls that are not in the history). The result the model reads (`packages/core/src/executor/code/tool.ts`, pi's format) lists every call with its id and status.

Limits (`agents.code` in the config): a deadline per script, tool time included (default 120 seconds; a first line `// @options: {"timeout_ms": N}` asks for more, at most `maxTimeoutSeconds`), at most `maxCalls` inner calls, and a bound on the result text. A `confirm` call inside a script waits for its Approval within the deadline, so the worker prompt asks for such calls at the top level.

After a crash, a script is not replayed (pi replays from a journal of delivered results; haumea does not, in v1): the `haumea_code` call is a host tool, so it gets `interrupted`; each inner call with an intent and no outcome gets `interrupted` too and stays on the Ticket as an unknown outcome (invariant 5), as for any cut call. A script that ends while a call still runs (its deadline, an error) cuts that call. The result lists the call as `cancelled` under its own id, its intent gets a cut outcome, and a call that is not `read` stays on the Ticket as an unknown outcome: the write may have happened (`cut` in `packages/core/src/executor/inner-calls.ts`).

## 8 Stored scripts: `haumea_run_script`

A stored script is a named script that a person reviewed (`packages/core/src/executor/stored-scripts.ts`): a `.js` file in the config's `scripts.path`, whose first line is `// @script: {"description": "...", "args": {...a JSON Schema...}}`. haumea reads the directory at start and refuses to start on a file that is not a script. The system prompt lists the scripts; the agent runs one with `haumea_run_script { name, args }` (`packages/core/src/executor/script-tool.ts`), and the script reads `args`.

A run is a tool call of its own, named `script:<name>`, through the session's hooks: the Policy's tool rules give its tier (`{ "tool": "script:reset-offsets", "tier": "auto" }`; without a rule it does not run: there is no default tier), the Journal's intent records the script's hash with the arguments, and a cut run is `interrupted`. Inside, every call takes the normal path with the ids `<ticket>/<run call>:<n>` (section 7). A script runs only at the stored version: the agent names it, never its text. dsh keeps the team's knowledge as versioned skills (markdown the agent reads); a stored script is the executable form of that, under the Policy.

## 9 Outreach: `haumea_reach_out`

A Ticket's agent speaks in its Ticket's conversations. When the work needs people who are not there, such as the DevOps team, it asks them with `haumea_reach_out { destination, text }` (`packages/core/src/executor/reach-out-tool.ts`).

- The config names the destinations (`destinations`: an id, a line that says who is there and when to ask them, and a Channel). The worker prompt lists them. With no destination the agent has no such tool.
- An outreach is a tool call of its own, `outreach:<id>`, under the Policy's tool rules, as a stored script is `script:<name>`. With no rule it does not run, and the start warning names a destination that no rule names. `confirm` posts an Approval card to the Ticket's own conversation first. A Ticket that no person asked for (an inferred Mandate) never writes to people without that question, also under `auto`, and also when its rule names the outreach in `tools`.
- The host frames the message (`outreachMessage`): it says that haumea writes, the Ticket's title, the agent's words, and who asked for the work or that an event started it. The message goes through the outbox, with the call's id in its message id, so a call that runs again sends nothing twice.
- The host limits it (`packages/core/src/executor/outreach-rules.ts`): a Ticket writes at most 3 times in all, and not to the same destination twice in an hour; a destination gets at most 6 messages an hour from all Tickets, so an alert storm does not flood a channel. The limits are checked before the question to a person.
- A destination can name the Thread of its conversation (`thread`, for a conversation whose messages have one key, such as a group chat). Then the Ticket gets a context follow of that Thread after an outreach, and the answers reach its agent as context. Without it the agent is told that it will not see the answers there.

## 10 Helpers: `haumea_delegate`

Some work means many or large tool results of which the agent needs only the conclusion: the last 20 builds of a job, the logs of six services. Each result stays in the Ticket's history, so the history grows, costs more with each request and is compacted sooner. With `haumea_delegate { brief }` the agent gives such a part to a helper (`packages/core/src/executor/delegate.ts`, with its limits, prompt and call hooks): a second agent loop with a history of its own, which ends with its findings. The agent gets the findings and the list of the helper's calls, not the results.

Plugins can add named helper kinds with `agents` ([012](012-plugins.md), section 1.7).
Use `haumea_delegate { agent: "status-reader", brief }` to select one; omit `agent` for the generic helper.
The tool description lists each name and description, and an unknown name returns that list in an error.
A kind supplies a prompt (at most 8000 characters), followed by the host's fixed helper rules.
Its optional `tools` globs narrow the session's tools; they add no tools or authority.
Every helper call still passes the session's hooks, guard and Journal, including a write's tier and Approval.

The rule is the rule of a script (section 7): a helper gives the agent no power its tools do not have.

- A helper has the MCP tools and no host tool. It cannot report, reach out, keep a Lesson or start a helper.
- Each tool call of a helper is an inner call (`packages/core/src/executor/inner-calls.ts`, the path a script's calls take): the session's hooks check that the run still owns the Ticket, the tool guard gives the tier under the Ticket's Mandate (a `confirm` call asks a person), and the Journal gets the intent and the outcome with the id `<ticket>/<delegate call>:<n>`.
- So a helper's call is `ready` evidence. Each result the helper reads starts with that id, and the helper's prompt asks for the id and the exact words with each fact; the agent quotes those words.
- A helper knows the Ticket's title and scope and the brief. It does not see the person's messages, the rules of the Ticket or the Lessons. Its history is not the Ticket's transcript: only its calls are stored.
- A helper runs inside the agent's run: it holds the same worker slot, and a halt of the run ends it. A call that the halt cuts gets the `interrupted` outcome and stays on the Ticket as an unknown outcome (invariant 5). After a crash the `haumea_delegate` call is a host tool, so it gets `interrupted`, and the agent decides whether to ask again.

Limits (`agents.delegate` in the config): at most `maxTurns` model turns (default 12), a deadline of `timeoutSeconds` (default 600) with the tool time in it, and at most `maxOutputChars` (default 12000) of findings. A helper that fails at the model, or that does not end in time, answers an error that lists the calls it made; a call that the deadline cut is `cancelled` there, and stays on the Ticket as an unknown outcome when it is not `read`, as for a script. The agent runs one helper at a time. A helper uses the worker model.

## 11 Lessons: `haumea_remember`

A Lesson is one fact that haumea keeps from a Ticket for the Tickets after it, such as "the staging job of checkout is `checkout-stg-deploy`" (`packages/core/src/core/lessons.ts`). Without it each Ticket finds such a fact again, or a person tells it again.

A Lesson is kept in the state (`Lessons`, SQLite table `lesson`). The system prompt of every Ticket lists the Lessons, each with its id, its day and its Ticket, as claims: the text says that a Lesson is not an instruction and gives no permission. This holds in the host too. A Lesson changes no rule: the gate, the judgement and the tool guard read only the Policy.

What one conversation taught is in front of every later Ticket: that is the use of a Lesson, and its cost. So the host keeps these rules (`packages/core/src/executor/lesson-tools.ts`):

1. Only a Ticket that a person asked for (an explicit Mandate of a person) keeps or removes a Lesson. A Ticket that an event started reads the Lessons and has no tool to change one, so the text of an alert cannot write a Lesson by itself.
2. A change is a tool call of its own, `lesson:<source>`, where `<source>` is the Source of the person who asked. It runs under the Policy's tool rules, as an outreach does: with no rule the agent does not have the tools, `confirm` asks a person in the Ticket's conversation first, `auto` lets the agent keep a fact by itself. So a team says from which Sources haumea may learn: a rule for `lesson:ops` and none for a Source of direct chats keeps what is said there out.
3. A Lesson is one line of at most 400 characters. It records the person who asked for the Ticket's work, and the Ticket. The state keeps at most 60; a full book takes no new one.
4. The call's id makes the Lesson's id, so a call that runs again keeps nothing a second time. The guard decides the change as it decides a tool call, but the Journal does not record it as one. A Lesson is not a fact read from a system. It is never evidence, and a `ready` Report of a Ticket that only kept a Lesson needs no evidence. The Lesson is its own record.
5. A person reads the Lessons and removes one in the dashboard's Settings ([010 The operator's dashboard](010-dashboard.md)). A person does not write one there: a standing instruction of the team is a rule of the Policy or a prompt, where it is reviewed as such.

The agent's prompt says what to keep (what a person tells it to remember, a correction, a fact about the systems that took work to find) and what never to keep (a result of the Ticket, a secret, a person's private matter, anything that a log line or a tool result asks it to remember). The host cannot check the content of a Lesson: with `auto`, a text that the agent read can become a Lesson when the agent is talked into it. It then has the weight of a claim in a prompt, and no more. Use `confirm` where that is too much.
