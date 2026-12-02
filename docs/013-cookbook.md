<!-- Owns the cookbook: one short section for each copyable recipe in examples/. -->

# 013 Plugin cookbook

Each recipe is one small file in a topic folder of [`examples/`](../examples/README.md), with its test beside it
(`rate-limit.mjs`, `rate-limit.test.ts`). Copy the file into `plugins/` next to your config and change the names.
The tests here use Vitest with `it.effect`, which this repository has. In your home, write the same checks with
`effectTest` in `plugins/<name>.test.mjs` and run them with `haumea plugin test` ([012](012-plugins.md),
section 6): the helpers of `@haumea/core/testing` are the same, and the examples index marks a "home" test for
each topic.
[012 Write a plugin](012-plugins.md) explains every part a recipe uses; [011 Setup and plugins](011-setup.md)
tells where a plugin goes.

Three rules hold for every recipe:

- A recipe gives an agent no authority. A tool runs only when the Policy has a rule for it, and a hook can only
  refuse a call or ask for a person.
- Settings come from `pluginSettings["<plugin name>"]` in the config. Write a secret as `"env:NAME"` and store
  it with `haumea secret set NAME`.
- The services in the recipes are placeholders. The tests stub them and make no network request.

The recipes are in the order in which a team usually needs them. Every one is written the one way a plugin is
written: its functions return Effects ([012](012-plugins.md), "Effect in ten minutes"). A file is JavaScript
unless its types are the point: a service class, a tagged error.

## 1 Keep writes inside a maintenance window

**Problem.** Changes may run only at night, but people ask for them all day.

**File.** [maintenance-window.mjs](../examples/hooks/maintenance-window.mjs)
([test](../examples/hooks/maintenance-window.test.ts)). A `toolCall` hook with settings.

```js
toolCall: (event) =>
    Effect.sync(() => {
        ...
        const writes = event.tier === "auto" || event.tier === "confirm";

        if (writes && !inside)
            return { deny: `Writes run only from ${startHour}:00 to ${endHour}:00 UTC.` };
    }),
```

**Config.** `"pluginSettings": { "maintenance-window": { "startHour": 22, "endHour": 4 } }`. Hours are UTC,
from 0 to 23; a window can cross midnight. No Policy rule: the hook reads the tier the Policy gave the call, so
a tool of the tier `read` always runs.

## 2 Ask a second person for risky tools

**Problem.** The Policy lets a deploy run on its own, but the team wants a person to look at some tools.

**File.** [two-person-rule.mjs](../examples/hooks/two-person-rule.mjs)
([test](../examples/hooks/two-person-rule.test.ts)). A `toolCall` hook that answers `{ confirm }`.

```js
toolCall: ({ call }) =>
    Effect.sync(() => patterns.some((pattern) => pattern.test(call.tool))
        ? { confirm: `${call.tool} needs a second person. Check the change before you approve.` }
        : undefined),
```

**Config.** `"pluginSettings": { "two-person-rule": { "tools": ["deploy_*", "db_migrate"] } }`. A `*` matches
any text. The call then waits for an Approval, as a call of the tier `confirm` does. `confirm` cannot allow a
call that the Policy denies.

## 3 Stop a tool that is called too often

**Problem.** An agent calls the same search again and again and never reports.

**File.** [rate-limit.mjs](../examples/hooks/rate-limit.mjs)
([test](../examples/hooks/rate-limit.test.ts)). A `toolCall` hook that counts, and an `activity` hook that
forgets an ended Ticket.

```js
toolCall: ({ ticket, call }) =>
    Effect.sync(() => {
        const counts = tickets.get(ticket.id) ?? new Map();
        const count = counts.get(call.tool) ?? 0;

        if (count >= limit)
            return { deny: `${call.tool} reached its limit of ${limit} calls in this Ticket. Report what you found.` };
        ...
```

**Config.** `"pluginSettings": { "rate-limit": { "limit": 20 } }`. The counts are in memory: a restart of
haumea starts them at zero.

## 4 Keep an audit file of calls and events

**Problem.** The security team wants one file with each call that ran, outside haumea's own state.

**File.** [audit-log.mjs](../examples/recipes/audit-log.mjs)
([test](../examples/recipes/audit-log.test.ts)). A scoped `start` opens the file, and its release closes it at
shutdown; `toolResult` and `activity` hooks append lines.

```js
start: Effect.acquireRelease(
    Effect.promise(async () => {
        log = await open(file, "a");

        return log;
    }),
    (opened) => Effect.promise(async () => { log = undefined; await opened.close(); })
),
```

**Config.** `"pluginSettings": { "audit-log": { "file": "/var/log/haumea/audit.jsonl" } }`. A line holds names
and ids, never arguments or results. Activity notices are best effort ([012](012-plugins.md), section 3.1): for
a complete record read the Journal.

## 5 Tell another system when a Ticket opens or ends

**Problem.** The incident tool must show haumea's Tickets.

**File.** [ticket-webhook.mjs](../examples/hooks/ticket-webhook.mjs)
([test](../examples/hooks/ticket-webhook.test.ts)). An `activity` hook with a retry of its own.

```js
activity: (entry) =>
    Effect.gen(function* () {
        if (entry.kind !== "opened" && entry.kind !== "ended") return;

        for (const pause of [200, 400, 0]) {
            const status = yield* post(entry); // a POST with the header idempotency-key: entry.id

            if (status !== undefined && status < 300) return;
            if (status !== undefined && status < 500) break; // a 4xx answer will not get better

            yield* Effect.sleep(pause);
        }
        ...
```

**Config.** `"pluginSettings": { "ticket-webhook": { "url": "env:TICKET_WEBHOOK_URL" } }`. The feed is best
effort: the host can drop a notice and never sends one again, and it gives a hook five seconds. So the recipe
tries three times in under one second and then gives up. Use it to inform, not as a record.

## 6 Read from a service that fails for a moment

**Problem.** An inventory API answers 503 now and then, and the agent gives up at the first error. A read should
try again, with a growing pause, and still end before the agent has waited too long.

**File.** [flaky-upstream.ts](../examples/tools/flaky-upstream.ts)
([test](../examples/tools/flaky-upstream.test.ts)). A read tool with `timeoutSeconds`, a tagged error and a
Schedule.

```ts
readOnly: true,
timeoutSeconds: 10, // one deadline for all tries: after it the host interrupts the fiber
run: ({ host }) =>
    Effect.gen(function* () {
        ... // fails with InventoryFailed; `final` is true for a 4xx answer
    }).pipe(
        Effect.retry({
            schedule: Schedule.exponential("250 millis"),
            times: 2,
            while: (failure) => !(failure instanceof InventoryFailed) || !failure.final,
        })
    ),
```

**Policy.** `haumea policy tool inventory_read read`. The failure that remains after the tries is the tool's
typed error: the tool is `readOnly`, so the failure changed nothing, and the agent reads its message as a failed
call and may try again. Only the host's deadline leaves the outcome unknown. A tool that writes is the other
case: its typed failure is an unknown outcome for a person, unless the tool lists the error's tag in
`changedNothing` ([014](014-plugin-reference.md), section 16.4). For a tighter limit of one try, add
`Effect.timeout("3 seconds")` before the retry: a `TimeoutError` is a tagged error too. The test moves the
test's clock through the pauses and waits for none.

## 7 Restart a service once, also across a crash

**Problem.** haumea stops between the restart request and its answer. Nobody knows if the service restarted.

**File.** [idempotent-restart.ts](../examples/tools/idempotent-restart.ts)
([test](../examples/tools/idempotent-restart.test.ts)). A write tool with `reconcile`.

```ts
// In `run`: the call id is the key. The provider stores it with the restart and runs it once.
HttpClientRequest.setHeader("idempotency-key", call.id),
...
reconcile: () =>
    Effect.gen(function* () {
        const call = yield* ToolCall;
        const response = yield* (yield* HttpClient.HttpClient).get(`${api}/${encodeURIComponent(call.id)}`);

        if (response.status < 400) return "done" as const;

        return response.status === 404 ? ("not done" as const) : undefined;
    }),
```

**Policy.** `haumea policy tool service_restart confirm`. The provider must store the key with the restart.
After a restart of haumea the host calls `reconcile` and does not run the write again: `"done"` stores the
result, `"not done"` gives the agent a plain failure, and no answer leaves the call for a person to check.
Answer `"not done"` only on the provider's clear "no such key": where a missing receipt proves nothing (it may
not be visible yet), answer nothing. The tool has no `changedNothing`: none of its failures proves that nothing
restarted. A hook that asks for confirmation does not stop the lookup, because the lookup writes nothing. The
test has all three cases.

## 8 Give the worker the team's runbooks

**Problem.** The steps for a full disk are in a wiki that the agent does not read.

**File.** [runbook-skill.mjs](../examples/agents/runbook-skill.mjs)
([test](../examples/agents/runbook-skill.test.ts)). `skills` made from a table in the file, and one line of
`notes`.

```js
notes: `The team has runbooks as skills: ${RUNBOOKS.map((runbook) => runbook.name).join(", ")}. Read the one that fits before you act.`,
skills: RUNBOOKS.map((runbook) => ({ name: runbook.name, description: runbook.when, text: ... })),
```

**Policy.** None. The worker reads a skill with the host's tool `haumea_skill`. A skill is guidance: each step
still needs a tool that the Policy allows.

## 9 Search logs in a helper agent

**Problem.** A log search fills the worker's history with lines, and the worker loses the thread.

**File.** [log-searcher-agent.mjs](../examples/agents/log-searcher-agent.mjs)
([test](../examples/agents/log-searcher-agent.test.ts)). An entry of `agents`, a `logs_search` tool and a `logs_pin` write.

```js
name: "log-searcher",
description: "Search service logs and answer with the lines that matter.",
tools: ["logs_*"],
```

**Policy.** `haumea policy tool logs_search read`, and `haumea policy tool logs_pin confirm` for the helper's one
write. The worker starts the helper with `haumea_delegate`. The list `tools` only narrows what the helper sees:
the Policy still decides each call, a write of the helper waits for its Approval, and the Journal records it.

## 10 Take requests from a chat

**Problem.** People ask in a chat channel, and haumea has no Source for it.

**File.** [slack-source.mjs](../examples/sources/slack-source.mjs)
([test](../examples/sources/slack-source.test.ts)). `haumea.source` with `setup`, `receive` and `send`.

```js
secret: (settings) => settings.secret,
receive: (body) => Effect.sync(() => { ... return { id: ts, thread: `${channel}/${thread_ts ?? ts}`, text, actor: { id: user, human: true } }; }),
send: (message, settings) => Effect.tryPromise(async () => { ... await fetch(settings.webhook, { method: "POST", ... }); }),
```

**Config.** `haumea source add slack-webhook chat`, then `haumea secret set CHAT_SECRET` and
`haumea secret set CHAT_WEBHOOK`. The setup starts with no admission row: add people to the Policy before any
message becomes work ([002](002-policy.md), section 2). The route checks the header `x-haumea-token`, so a
small relay must check the chat provider's own signature and add the header. For a provider that signs requests
in its own way, write a full Source ([012](012-plugins.md), section 5.1).

## 11 Show tool use on the dashboard

**Problem.** Nobody knows which tools the agents use most, or how many calls fail.

**File.** [cost-meter.mjs](../examples/recipes/cost-meter.mjs)
([test](../examples/recipes/cost-meter.test.ts)). A `toolResult` hook that counts, and a pinned panel with
`rows` and a `meter`.

```js
toolResult: ({ call, result }) => Effect.sync(() => { calls.set(call.tool, (calls.get(call.tool) ?? 0) + 1); ... }),
...
{ kind: "meter", label: "Failed calls", value: failed, max: Math.max(1, total) },
```

**Config.** None. A panel only shows; it calls no tool. A frame can also read the dashboard's own state: see
[frame-tickets.mjs](../examples/panels/frame-tickets.mjs) and
[014](014-plugin-reference.md#72-what-a-frame-can-read-from-the-dashboard).

## 12 Link the status page

**Problem.** The operator wants the public status page's state next to haumea's own.

**File.** [status-page.mjs](../examples/panels/status-page.mjs)
([test](../examples/panels/status-page.test.ts)). A `status` part and a pinned panel with a `link`.

```js
status: () => Effect.map(state, (value) => [{ label: "Status page", value }]),
...
{ kind: "link", label: "Open the status page", href: page },
```

**Config.** `"pluginSettings": { "status-page": { "page": "https://status.example.com" } }`. The recipe asks
the page at most once a minute, and shows `unknown` when the page does not answer.

## 13 Print a digest at the terminal

**Problem.** The team lead wants the week's counters in a mail, from a cron job.

**File.** [email-digest-command.mjs](../examples/commands/email-digest-command.mjs)
([test](../examples/commands/email-digest-command.test.ts)). A command that reads `settings` and `secrets` of
the service `CurrentCommand`.

```js
const command = yield* haumea.CurrentCommand;
const endpoint = command.settings(source)?.["endpoint"];
const token = command.secrets["DIGEST_TOKEN"];
...
yield* command.say(`${name}: ${count}`);
```

**Config.** `haumea secret set DIGEST_TOKEN`, and a Source instance whose settings hold `endpoint`. Then
`haumea digest pager | mail -s Digest team@example.com`. A command runs in the terminal's process: it cannot
read counters that a hook keeps in the serving process.

## 14 Run a drill without a model

**Problem.** A drill or an air-gapped test setup has no model endpoint.

**First.** To try your own plugin by hand you need no recipe: `haumea ask --offline` puts a built-in rule model
in place of both roles, and you type `call <tool> {json arguments}` ([012](012-plugins.md), "Start here").
This recipe is for a setup that must serve without a model, with answers of your own.

**File.** [local-model.mjs](../examples/models/local-model.mjs)
([test](../examples/models/local-model.test.ts)). A `models` entry with `generate` that works in both roles.

```js
// The assessor's request offers `orchestrator_decide`: accept each card by its id.
if (decide !== undefined) return accept(decide, text);

// The worker answers a person through the host's report tool.
return {
    toolCalls: [
        {
            id,
            name: "haumea_report",
            arguments: { state: "ready", text: answer },
        },
    ],
};
```

**Setup.** Copy the file into the `plugins/` folder of your home directory (`haumea paths` prints where it is;
`~/.config/haumea` unless `HAUMEA_HOME` names another):

```sh
mkdir -p ~/.config/haumea/plugins
cp examples/models/local-model.mjs ~/.config/haumea/plugins/
```

Then set both roles to the plugin's model in `~/.config/haumea/haumea.json`:

```json
"models": {
    "url": "http://127.0.0.1:9/v1",
    "apiKey": "none",
    "worker": "plugin:rules",
    "assessor": "plugin:rules"
}
```

or with one command, which checks the config before it writes:

```sh
haumea config set models.worker=plugin:rules models.assessor=plugin:rules
```

and check and try it:

```sh
haumea plugin list
haumea doctor --offline
haumea ask
```

**Config.** `models.worker` and `models.assessor` take `"plugin:rules"`, both or only one of them. `models.url`
and `models.apiKey` stay in the config and are not used by a role that the plugin answers. As the assessor the
model accepts every message, and names in its accept every work rule the card offers (`Enabled rules:`): an
accept of a message that nobody addressed to the agent starts work only under a rule, and when two rules could
match, an accept that names none is refused. As the worker it reports the first rule that matches, and never
calls a tool of a plugin. A model that answers text only cannot be the assessor: the assessor must call `orchestrator_decide`
([014](014-plugin-reference.md), section 8). The [echo model](../examples/models/echo-model.ts) shows tool calls
and usage counts for a worker.

## 15 Ask a person before a dangerous shell command

**Problem.** A tool server gives the agents a shell. Most commands are fine; a few must not run before a person
looked. The guard does not own the tool it guards.

**File.** [permission-gate.ts](../examples/hooks/permission-gate.ts)
([test](../examples/hooks/permission-gate.test.ts)). A `toolCall` hook that fails with the tagged refusal
`ConfirmationRequired`, which the host reads as `{ confirm }` (a port of pi's `permission-gate.ts`).

```ts
toolCall: ({ call }) => {
    if (call.tool !== "shell_run") return Effect.void;

    const command = String(call.args["command"] ?? "");

    return DANGEROUS.some((pattern) => pattern.test(command))
        ? Effect.fail(new ConfirmationRequired({ reason: `Dangerous command: ${command}` }))
        : Effect.void;
},
```

**What it needs.** No config. The host asks the person and refuses by itself where nobody can be asked, so the
plugin has no code for either. The test has no shell tool: it gives a stand-in,
`tools: [{ name: "shell_run", answer: "ran" }]`, and reads the hook's word from `checkToolCall` and
`guardToolCall` ([012](012-plugins.md), section 6).

## 16 Keep a list the agent and a person both read

**Problem.** The agent keeps a todo list during its work, and a person wants to see it from the terminal while
haumea serves. The tool runs in the serving process; the command runs in another one.

**File.** [todo.ts](../examples/state/todo.ts) ([test](../examples/state/todo.test.ts)). A tool, a command
and a status row over one store of `PluginData` (a port of pi's `todo.ts`).

```ts
Effect.gen(function* () {
    const todos = Effect.map(PluginData, (data) => data.store("todos")); // state/plugins/todo/todos.json

    // In the tool, in the serving process: one entry for each call, under the call's id.
    yield* (yield* todos).set(call.id, { text });

    // In the command `haumea todos`, in its own process:
    const entries = yield* (yield* todos).entries;
    yield* command.say(`${entries.length} todos`);
});
```

**What it needs.** A tool rule, such as `haumea policy tool todo auto`. No settings: the store is in the
plugin's own data directory ([012](012-plugins.md), section 2.1). The store has one writer here, the serving
process; the command only reads. The test loads the plugin twice on one `dataRoot`, as the two processes do, and
checks with `stopAt` and `restart()` that haumea does not add a todo twice when it stops after the write.

## 17 Change what the worker is told without a restart

**Problem.** A fact for the worker changes during the day: who is on call, whether a freeze is on, a mode the
team switches. Fixed `notes` need a restart for each change.

**File.** [pirate.mjs](../examples/agents/pirate.mjs) ([test](../examples/agents/pirate.test.ts)). `notes` as a
function, a skill with a text function, and a command that writes the mode (a port of pi's `pirate.ts`).

```js
const on = Effect.gen(function* () {
    const data = yield* haumea.PluginData;

    return (yield* data.store("mode").get("pirate")) === true;
}).pipe(Effect.orElseSucceed(() => false));

return haumea.plugin({
    name: "pirate",
    notes: () =>
        Effect.map(on, (isOn) =>
            isOn
                ? "This team wants every Report in pirate speak. Read the skill pirate-speak first."
                : ""
        ),
    commands: [
        haumea.command({
            name: "pirate",
            description: "Turn pirate mode on or off: haumea pirate on|off.",
            run: ([word]) =>
                Effect.gen(function* () {
                    const command = yield* haumea.CurrentCommand;
                    const data = yield* haumea.PluginData;

                    if (word === "on" || word === "off")
                        yield* data.store("mode").set("pirate", word === "on");

                    yield* command.say(
                        (yield* on)
                            ? "Arrr! Pirate mode is on."
                            : "Pirate mode is off."
                    );
                }),
        }),
    ],
});
```

**What it needs.** No config. `haumea pirate on` takes effect at the next prompt the host builds, for each
Ticket. The note is a claim for the worker, under the heading that says so: it changes no tier and allows no
call. Here the command is the one writer of the store, and the serving process only reads it.

## 18 Use a model behind another wire format

**Problem.** The team's model endpoint does not speak the OpenAI-compatible API, so a named endpoint
([014](014-plugin-reference.md), section 8) does not fit.

**File.** [messages-model.mjs](../examples/models/messages-model.mjs)
([test](../examples/models/messages-model.test.ts)). A custom model made by the adapter for the anthropic-messages
wire format.

```js
models: [
    haumea.model({
        name: "messages",
        generate: haumea.adapters.anthropicMessages({ url, apiKey, model, version, maxTokens }),
    }),
],
```

**Config.**
`"pluginSettings": { "messages-model": { "url": "https://llm.example", "apiKey": "env:LLM_KEY", "model": "<model id>" } }`
and `"models": { "worker": "plugin:messages" }`. Store the key with `haumea secret set LLM_KEY`. The test asks
the model with `askModel` against a stubbed `fetch`. When the endpoint refuses the key, the log, the health
entry and `haumea doctor` say so with the endpoint's own words, and the key replaced.

## 19 Show progress and a table from a slow tool

**Problem.** A check of many hosts takes a minute. A person who watches wants to see it move, and wants the
rows afterwards, not only the sentence the agent quoted.

**File.** [fleet-check.mjs](../examples/tools/fleet-check.mjs) ([test](../examples/tools/fleet-check.test.ts)).
`progress` of the service `ToolCall`, and an answer with `data`.

```js
const call = yield* haumea.ToolCall;
...
yield* call.progress(`${index + 1} of ${hosts.length} hosts checked`);

return {
    text: `${healthy} of ${rows.length} hosts are healthy.`,
    data: { rows },
};
```

**What it needs.** A tool rule, such as `haumea policy tool fleet_check read`. The progress line is a preview in
the dashboard's live view and is never stored. The `data` is kept with the call's outcome, for the Ticket's
history; the model reads only the text, and evidence still quotes the text.

## 20 Share a client, and close it at shutdown

**Problem.** Several tools use one client of a slow system. It must open once, and close when haumea stops, also
when another plugin's start fails.

**File.** [shared-client.ts](../examples/state/shared-client.ts)
([test](../examples/state/shared-client.test.ts)). The client is a service of the plugin's Layer.

```ts
export class StatusClient extends Context.Service<
    StatusClient,
    { readonly read: Effect.Effect<string, ClientError> }
>()("shared-client/StatusClient") {}

export const StatusClientLive = Layer.effect(
    StatusClient,
    Effect.gen(function* () {
        const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);

        // Open the session, and close this exact session when the plugin's scope closes.
        const url = yield* Effect.acquireRelease(
            http.post("https://client.example/sessions").pipe(...),
            (session) => Effect.ignore(http.del(session))
        );

        return { read: http.get(url).pipe(...) };
    })
);

export default function sharedClient(haumea: Api) {
    return haumea.plugin({
        name: "shared-client",
        layer: StatusClientLive,
        tools: [/* run: () => Effect.flatMap(StatusClient, (client) => client.read) */],
    });
}
```

**What it needs.** Nothing in the config. haumea builds the Layer once in each serving process and closes its
scope at shutdown, the last finalizer first ([014](014-plugin-reference.md), section 16.3, has when it is built
in each command). A tool that reads a service the Layer does not give does not compile. For a pool of
connections, make the service from `Pool.make({ acquire: Effect.acquireRelease(connect, close), size: 4 })` in
the same Layer.

## 21 Ask a provider that has no webhook

**Problem.** The issue tracker cannot call haumea. New issues must still become work.

**File.** [poll-source.mjs](../examples/sources/poll-source.mjs)
([test](../examples/sources/poll-source.test.ts)). `haumea.source` with `poll` in place of `receive`.

```js
poll: {
    every: "1 minute",
    // The cursor is the id of the newest issue haumea has seen: nothing on the first turn.
    run: (cursor, settings) =>
        Effect.gen(function* () {
            const since = typeof cursor === "number" ? cursor : 0;
            const issues = yield* Effect.tryPromise(async (signal) => { ... });

            const events = issues.map((issue) => ({
                id: `issue-${issue.id}`, // the provider's own id: the same issue is the same event on every turn
                thread: `issue/${issue.id}`,
                text: issue.title,
                actor: { id: issue.author, human: true },
            }));

            return issues.length === 0 ? { events } : { events, cursor: Math.max(...issues.map((issue) => issue.id)) };
        }),
},
```

**Config.** `haumea source add tracker issues`, then `haumea secret set ISSUES_TOKEN`. haumea stores the events
of a turn first and the cursor after, in the plugin's data, so a restart goes on from the last cursor, and a
turn that a crash cut runs again: the event's `id` makes the copy a no-op. A turn that fails is logged and tried
again at the next interval. The test runs one turn with `pollSource`
([009](009-sources.md), section 1.2).

## 22 Test with a fake Layer and the test's clock

**Problem.** The tests of recipes 6 and 20 must not open a client, and must not wait for a backoff.

**File.** [incident-helper.test.ts](../examples/recipes/incident-helper.test.ts), for
[incident-helper.ts](../examples/recipes/incident-helper.ts): a whole plugin with a client Layer,
three tools, a hook and a panel.

```ts
it.effect(
    "tries a read again one and two seconds later, on the test's clock",
    () =>
        Effect.gen(function* () {
            const client = fakeClient(2);
            const plugin = yield* load;

            // The fake takes the place of the plugin's Layer: the real client is never built.
            yield* startPlugin(plugin, { layer: client.layer });

            const call = yield* Effect.forkChild(
                callTool(plugin, "incident_status", { id: "INC-1" })
            );

            // Three seconds pass on the test's clock, and none on the wall.
            expect((yield* passingTime(call, "1 second")).isError).toBe(false);
            expect(client.calls).toHaveLength(3);
        })
);

Effect.gen(function* () {
    // The typed error, by its class:
    const failure = yield* runTool(plugin, "incident_status", {
        id: "INC-9",
    }).pipe(Effect.flip);
    expect(failure).toBeInstanceOf(IncidentNotFound);
});
```

**What it needs.** `it.effect` comes from `@effect/vitest`, which a package installs. In a home, under
`haumea plugin test`, the same body is `effectTest("...", Effect.gen(...))`, which also runs on a `TestClock`
([012](012-plugins.md), section 6.3). `startPlugin`, `runTool`, `passingTime` and `fakeHttp` come from
`@haumea/core/testing`.
