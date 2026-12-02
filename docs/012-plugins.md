<!-- Owns the plugin author's guide: Effect for a plugin author, the first plugin, each part with one example, tests and the edit-run loop. -->

# 012 Write a plugin

This guide shows how to add to haumea without a change of haumea's code. It teaches the little of Effect that a
plugin needs, then goes from a first tool to each part of a plugin, with one example for each, then to tests and
to the loop of edit and run.

A plugin is written in one way. **Data stays data, and every function that haumea calls returns an Effect.** A
description, a fixed text of notes and a list of status rows are plain values. A tool's `run`, a hook, a command
and every other function return an [Effect](https://effect.website): a description of work, which haumea runs.
haumea is built on Effect, and a plugin uses the same copy of it. You need no knowledge of Effect to start: the
next section has all of it that a plugin uses.

Every field, limit, type and message is in [014 Plugin reference](014-plugin-reference.md); recipes to copy
are in [013 Plugin cookbook](013-cookbook.md); what a plugin is trusted with is in
[015 Plugin trust and secrets](015-plugin-trust.md); where a plugin file goes is in
[011 Setup and plugins](011-setup.md), section 4. To move a plugin written before 2026-12-01, see
[014](014-plugin-reference.md), section 17.

## Effect in ten minutes, for a plugin author

<a id="which-one"></a>

An **Effect** is a value that describes work. Making it runs nothing. haumea runs it, and so haumea can stop it
at a deadline, see how it ended, and give it what it needs. A plugin uses seven things of Effect. Each example
is from a plugin in [`examples/`](../examples/README.md).

**A value you already have: `Effect.succeed`.** The tool of the starter answers its argument:

```js
run: ({ text }) => Effect.succeed(text),
```

`Effect.sync(() => ...)` is the same for code that must run each time
([on-call.mjs](../examples/tools/on-call.mjs) looks up a rota in it).

**Steps in order: `Effect.gen` and `yield*`.** Inside `Effect.gen(function* () { ... })`, `yield*` runs an Effect
and gives its result, as `await` does for a promise ([fleet-check.mjs](../examples/tools/fleet-check.mjs)):

```js
run: ({ hosts }) =>
    Effect.gen(function* () {
        const call = yield* haumea.ToolCall;
        ...
        yield* call.progress(`${index + 1} of ${hosts.length} hosts checked`);
        ...
        return { text: `${healthy} of ${rows.length} hosts are healthy.`, data: { rows } };
    }),
```

**A promise you already have: `Effect.tryPromise`.** It turns a function that returns a promise, such as `fetch`,
into an Effect, and hands it a signal that aborts when haumea stops the work
([log-searcher-agent.mjs](../examples/agents/log-searcher-agent.mjs)):

```js
const answer = yield* Effect.tryPromise({
    try: async (signal) => {
        const response = await fetch(url, { signal });
        ...
    },
    catch: () => ({ _tag: "LogsUnreachable", message: "The log search could not be reached." }),
});
```

`catch` makes the failure; without it the Effect fails with the promise's own error. `Effect.promise(() => ...)`
is for a promise that cannot reject.

**A failure with a name.** An Effect succeeds or fails. A failure that a tool expects has a tag: an object with
`_tag` and `message`, or a class ([idempotent-restart.ts](../examples/tools/idempotent-restart.ts)):

```ts
class RestartUnclear extends Data.TaggedError("RestartUnclear")<{ readonly message: string }> {}
const unclear = () => new RestartUnclear({ message: "The restart's outcome is unclear." });
...
if (response.status >= 400) return yield* unclear();
```

The agent reads `message` as the result of a call that failed. A bug, such as a `throw`, is not a failure: Effect
calls it a defect, and haumea treats it as a call whose outcome nobody knows (section 2).

**A service: something haumea, or your plugin, provides.** `yield*` of a service gives its value. haumea provides
the running call (`ToolCall`), the Ticket (`CurrentTicket`), the command line (`CurrentCommand`), the plugin's
data (`PluginData`), its settings and an HTTP client ([hello.mjs](../examples/commands/hello.mjs)):

```js
run: (words) =>
    Effect.flatMap(haumea.CurrentCommand, (command) => command.say(`Hello, ${words.join(" ") || "team"}!`)),
```

**`pipe`: one more step on an Effect.** `effect.pipe(step, step)` reads top to bottom. A plugin mostly uses
`Effect.map` (change the result), `Effect.flatMap` (run another Effect with it), `Effect.orElseSucceed` (a value
in place of a failure) and `Effect.timeout` ([pirate.mjs](../examples/agents/pirate.mjs)):

```js
const on = Effect.gen(function* () {
    const data = yield* haumea.PluginData;

    return (yield* data.store("mode").get("pirate")) === true;
}).pipe(Effect.orElseSucceed(() => false));
```

**A Layer: a client that your parts share.** A Layer builds a service once. haumea builds the plugin's `layer`
when it starts to serve, and closes it at shutdown ([shared-client.ts](../examples/state/shared-client.ts)):

```ts
export class StatusClient extends Context.Service<StatusClient, { readonly read: Effect.Effect<string, ClientError> }>()(
    "shared-client/StatusClient"
) {}

export const StatusClientLive = Layer.effect(StatusClient, Effect.gen(function* () { ... }));
...
run: () => Effect.flatMap(StatusClient, (client) => client.read),
```

A first tool needs only the first three, and no plugin needs fibers or runtimes. Section 1.1 has the rule.

## Start here

**Ten minutes to a first tool, with no model.** You need Node 22.19 or later and the `haumea` command. In a
checkout, run `pnpm install` and `pnpm build` once, then `alias haumea='pnpm --silent haumea'`. These commands use
a fresh home, so no real setup changes:

```sh
export HAUMEA_HOME="$(mktemp -d)"
export HAUMEA_CONFIG="$HAUMEA_HOME/haumea.json"
```

Keep this terminal open for all seven steps. None of them calls a model or needs a key.

1. Make the home and a first config: `haumea init`. Press Enter at each question.
2. Write a starter: `haumea plugin new demo`. It writes `plugins/demo.mjs` with a tool and a Source kind, the
   test `plugins/demo.test.mjs` next to it, and `jsconfig.json` so that an editor checks both files.
3. Edit the tool: `vi "$HAUMEA_HOME/plugins/demo.mjs"`. Change the description of `plugin_demo_echo`. Keep its
   name and its `text` argument for now: the test and the next steps use them.
4. Run the tests: `haumea plugin test`. They import `@haumea/core/testing` and run on Node's own test runner,
   with nothing installed. Each line with `✔` is a test that passed.
5. See what haumea loads: `haumea plugin list`. The line of `demo` names `plugin_demo_echo`.
6. Give the tool its rule, or no agent can call it: `haumea policy tool plugin_demo_echo read`. `read` is one of
   [the four tiers](#the-four-tiers).
7. Drive one call through the real host: `haumea ask --offline`. Type the first line after `you>`:

    ```text
    you> call plugin_demo_echo {"text": "hello"}
    [engine] accepted

    haumea [result]> plugin_demo_echo answered [1]:
    hello

    **Evidence**

    [1] `plugin_demo_echo {"text":"hello"}` (read 2026-12-01 17:58 UTC): `hello`
    ```

    An empty line quits. In an evidence line, `(read 2026-12-01 17:58 UTC)` is the time at which haumea read
    that result, not the tier of the call.

The starter is JavaScript with `// @ts-check`: no build, and nothing to install. Its tool is the first example
of "Effect in ten minutes".

`--offline` puts a built-in rule model in place of both model roles. It accepts every message and follows one
syntax: `call <tool> {json arguments}`. Everything else is the real host: the Policy's tiers, a hook's `deny`
and `confirm`, Approvals (`approve? (y/n)` in the terminal), the Journal and your plugin's `layer` and `start`.
Try it: remove the rule with `haumea policy tool plugin_demo_echo --remove` and send the same line. The answer
starts with `plugin_demo_echo did not run. haumea may not call plugin_demo_echo: no tool rule covers it.`
`--logs` also prints what your parts log with `Effect.log`, and `--trace` the spans of the parts that ran.
With a model endpoint in the config, `haumea ask` without `--offline` runs the same session on your model.

## 1 What a plugin can add

| Part                                 | What it is                                              | Who decides its use                         |
| ------------------------------------ | ------------------------------------------------------- | ------------------------------------------- |
| Source kind (`sources`)              | Events and replies (section 5).                         | The config and the Policy.                  |
| Tool (`tools`)                       | A function an agent can call (section 2).               | The Policy, for each call.                  |
| Hook (`hooks`)                       | Call checks, results and activity (section 3).          | It can refuse or ask, never grant.          |
| Command (`commands`)                 | A terminal command (section 4).                         | The person at the terminal.                 |
| Notes (`notes`)                      | Facts for the worker (section 1.5).                     | The worker checks them.                     |
| Skills (`skills`)                    | Named guidance read on demand (section 1.8).            | The worker chooses when to read it.         |
| Agents (`agents`)                    | Named helper kinds (section 1.7).                       | The worker selects one; tools stay guarded. |
| Models (`models`)                    | Named model endpoints and custom models (section 1.10). | The config selects each role.               |
| Panels (`panels`)                    | Dashboard cards (section 1.9).                          | The dashboard reads them.                   |
| Status (`status`)                    | Short dashboard rows (section 1.6).                     | The dashboard reads them.                   |
| Layer and Start (`layer`, `start`)   | Shared clients, opened and closed (section 1.3).        | The serving process.                        |
| API version (`api`)                  | The expected contract version (section 1.3).            | The loader checks it.                       |
| Settings recipe (`haumea.configure`) | Decode settings before making parts (section 1.4).      | The config supplies the values.             |

A plugin is one module. Its default export is a function. haumea calls the function once per load, with one
object, `haumea`. The function answers what the plugin adds, at once: it is not `async`. Work that takes time
belongs in a part.

The starter of "Start here" is such a module. Give each tool a tier, or no agent can call it:
`haumea policy tool plugin_demo_echo read`. `haumea doctor` and `haumea plugin check` list each plugin with its
parts, and name each tool that has no rule.

A file of the home imports `effect`, `effect/*` and `@haumea/core/plugin` with nothing installed. The same
things are on the object: `haumea.Effect`, `haumea.Schema`, `haumea.Layer`, and the services.

#### The four tiers

A tool rule of the Policy gives a tool a tier. The first rule whose pattern matches a call decides. A tool that
no rule names is denied ([002 Policy](002-policy.md)).

| Tier      | What happens to a call                                                                     | Use it for                                             |
| --------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `read`    | It runs.                                                                                   | A tool that only reads.                                |
| `auto`    | It runs without a question when a person asked for the work. Its intent is in the Journal. | A write that is safe to repeat or easy to undo.        |
| `confirm` | It waits until an allowed person approves it in the conversation.                          | A write a person must see first: a deploy, a restart.  |
| `deny`    | It never runs.                                                                             | A tool that must stay off, whatever a later rule says. |

Write a rule with `haumea policy tool <pattern> <tier>`; `*` in the pattern matches any text. When you are not
sure about a write, choose `confirm`. A hook can make a call harder (section 3), and nothing in a plugin can
make it easier.

#### Schema cheat sheet

A tool's `parameters` and a plugin's `settings` are written with `haumea.args({ ... })`. Each row is the value
of one key. A `haumea.Schema` value is a valid key too, as in the two rows that have no shorter form.

| To take                      | Write, in `haumea.args({ ... })`                                   | Must be given |
| ---------------------------- | ------------------------------------------------------------------ | ------------- |
| A text                       | `"string"`                                                         | yes           |
| A number                     | `"number"`                                                         | yes           |
| A whole number               | `"integer"`                                                        | yes           |
| Yes or no                    | `"boolean"`                                                        | yes           |
| A key that may be left out   | `"boolean?"`                                                       | no            |
| One of a few words           | `["staging", "production"]`                                        | yes           |
| A list                       | `"string[]"`                                                       | yes           |
| An object inside             | `haumea.args({ from: "string", to: "string" })`                    | yes           |
| A map with free keys         | `haumea.Schema.Record(haumea.Schema.String, haumea.Schema.String)` | yes           |
| A number with a minimum      | `{ type: "number", min: 1 }`                                       | yes           |
| A whole number in a range    | `{ type: "integer", min: 1, max: 50 }`                             | yes           |
| A text with a longest length | `{ type: "string", max: 200 }`                                     | yes           |
| A default value              | `{ type: "number", default: 20 }`                                  | no            |
| A value or null              | `haumea.Schema.NullOr(haumea.Schema.String)`                       | yes           |
| A description for the model  | `{ type: "string", description: "The team, such as payments." }`   | yes           |

`haumea.args` and a plain JSON Schema object are ways to describe arguments. Both become a Schema, and
`parameters` also takes a Schema itself (`Schema.Struct`, a `Schema.Class`). [014](014-plugin-reference.md),
section 2.1, has the long form and the JSON Schema of each row.
[A test](../examples/test/schema-cheat-sheet.test.ts) runs every row.

#### Words you will meet

These words show up in types, in editor hints and in messages:

| Word               | What it means                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `Effect<A, E, R>`  | Work that succeeds with `A`, can fail with `E`, and needs the services `R`. The compiler reads it for you.         |
| `Schema.Json`      | Any JSON value: a text, a number, `true`, `false`, `null`, or a list or an object of these.                        |
| `SchemaError(...)` | A value did not fit a Schema: `SchemaError(Expected an integer at ["count"])`. Read what was expected, then where. |
| Layer, service     | A thing a plugin opens once and its parts share, such as a client (section 1.3).                                   |
| defect             | A bug: a `throw`, or a function that returned no Effect. haumea never reads it as "nothing happened".              |

A plugin that adds only Source kinds can answer the kinds themselves ([011](011-setup.md), section 4). Every
part of the `haumea` object is in [014](014-plugin-reference.md), section 1, and every field in section 2. A
plugin that throws while it loads has added nothing, and haumea does not start: the message names the plugin
and the cause ([014](014-plugin-reference.md), section 14).

### 1.1 The one rule: data stays data, functions return Effects

<a id="11-the-two-forms-of-a-part"></a>

What you give haumea is data or a function. Data is written as it is: a `name`, a `description`, a fixed text of
`notes`, the `rows` of a Source, an endpoint model. A function that haumea calls returns an Effect: `run` and
`reconcile` of a tool, the three hooks, `run` of a command, `generate` of a model, `verify`, `receive`, `send`
and `poll.run` of a Source, and `notes`, `status`, a panel's `render` and a skill's `text` when they are
functions. Two small functions of a Source only pick a value, `secret` and `binds`: they return the value.

A function that returns a plain value or a promise is refused, with one sentence that says what to write:

- **By the compiler**, in TypeScript and in JavaScript with `// @ts-check`:
  `` `run` must return an Effect. Write Effect.succeed(value) for a value, ... ``
- **At load**, for an `async` function or one with a parameter that is gone: the plugin does not load.
  `` `run` of the tool greet is an `async` function, which answers a promise. ... ``
- **At the first run**, for any other function: the call fails closed. A tool call has an unknown outcome, a
  hook refuses the call, a command ends with code 1.

How a part ends decides what haumea records: a value, a failure with a tag, a defect (a `throw`), or an
interruption at the deadline. Section 2 has the table for a tool, and [014](014-plugin-reference.md), section
16.4, the one for every part.

No part gets the Engine, the state or the Policy: a part's Effect runs with the services of
[014](014-plugin-reference.md), section 16.2, and nothing else. A plugin is still not sandboxed
([015](015-plugin-trust.md), sections 1 and 1.1).

### 1.2 Start a plugin, and the editor

`haumea plugin new <name>` writes a starter file into `plugins/` next to the config: a Source and a tool, or the
parts you name (`--tool`, `--hook`, `--command`, `--source`). The starter is JavaScript with `// @ts-check`;
`--ts` writes TypeScript, which haumea loads with no build. Next to it the command writes a test,
`plugins/<name>.test.mjs` (section 6), and `jsconfig.json`, so that an editor checks the files against the
types of the installed haumea and of its `effect`: a `run` that returns a text shows as an error while you
type. The command never replaces a file.

`--service` writes a larger starter in TypeScript: a tool that uses a service of its own in a Layer and fails
with a tagged error, and a test that puts a fake Layer in its place. `--package [directory]` writes a
standalone package, which `haumea plugin add <folder>` installs in a home once it is built
([014](014-plugin-reference.md), section 2.10). haumea installs no peer dependency of a package: it gives
`@haumea/core` and `effect` itself.

**The version of Effect.** haumea runs `effect` 4.1.2, and a plugin of the home gets that copy: it cannot bring
its own. A package names `effect` as a peer dependency. For code written for Effect 3, see
[014](014-plugin-reference.md), section 16.7.

### 1.3 API version, a Layer and a scoped start

<a id="13-api-version-and-a-shared-client"></a>

Set `api: 1` in `haumea.plugin` to name the API your plugin was written for. The loader refuses a different
version before serving starts. Without `api`, the plugin uses the current version (`haumea.apiVersion`).

A client that the tools share is a service, and the plugin gives the Layer that makes it. Every part reads the
service with `yield*`. "Effect in ten minutes" shows such a Layer, and [013](013-cookbook.md), recipe 20, the whole plugin. Give it as
`layer: StatusClientLive` in `haumea.plugin`. A tool that needs a service the Layer does not give does not compile: the
error names the tool and the service.

When the Layer is built and closed:

| Process                                         | The Layer                                                                               |
| ----------------------------------------------- | --------------------------------------------------------------------------------------- |
| `haumea serve`, `haumea dev`, `haumea ask`      | Built once before the first call, closed at shutdown: the last finalizer first.         |
| `haumea plugin list`, `help`, `doctor`, `tools` | Not built.                                                                              |
| `haumea plugin check`                           | Built once and closed, and the line of the plugin says so. `--no-layers` builds none.   |
| A command of the plugin                         | Built for that one run and closed after it; not built with `layer: false` (section 4).  |
| A test                                          | Built for each call of a helper, or once for the test with `startPlugin` (section 6.3). |

`start` is an Effect that runs once in the same scope, after the Layer, in each serving process:
`start: Effect.acquireRelease(open, close)`. A Layer or a start has 30 seconds, and a finalizer five. One that
fails, throws or is late stops the start of haumea: `The plugin rota did not start: its Layer failed: Error:
...`, with the plugin's secrets replaced ([014](014-plugin-reference.md), sections 3 and 16.3). See the tested
[shared-client.ts](../examples/state/shared-client.ts).

### 1.4 Settings for tools, hooks and commands

Use `haumea.configure` when a plugin needs config before it can make its parts. The settings are a class with
the plugin's name and the Schema of its entry in `pluginSettings`. haumea decodes the entry first.

```js
// @ts-check
import { Effect, Schema } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea */
export default (haumea) =>
    haumea.configure({
        settings: haumea.Settings()(
            "rota",
            Schema.Struct({ token: Schema.String })
        ),
        make: ({ token }) => ({
            tools: [
                haumea.tool({
                    name: "rota_status",
                    description: "Read the rota status.",
                    parameters: Schema.Struct({}),
                    readOnly: true,
                    run: () =>
                        Effect.tryPromise((signal) =>
                            fetch("https://rota.example/status", {
                                signal,
                                headers: { authorization: `Bearer ${token}` },
                            }).then((response) => response.text())
                        ),
                }),
            ],
        }),
    });
```

`make` gets the decoded settings and answers the parts. In place of `make`, give the parts next to `settings`,
and read the settings in a part as a service: `const { token } = yield* RotaSettings`, with
`class RotaSettings extends Settings<RotaSettings>()("rota", Schema.Struct({ ... })) {}`. Use `make` when the
data of a part needs a setting, such as the `url` of an endpoint model (section 1.10).

Write the entry with `haumea plugin set rota token=env:ROTA_TOKEN`, and store the secret with
`haumea secret set ROTA_TOKEN`. The loader decodes the entry strictly, before `make` runs: a wrong value, an
extra key or a missing required key stops the start with the plugin's name. To keep a secret out of a log line
by its type too, decode it with `Schema.RedactedFromValue(Schema.String)` and read it with
`Redacted.value(token)` ([014](014-plugin-reference.md), section 2.5). See
[configured-status.ts](../examples/tools/configured-status.ts).

### 1.5 Facts for the worker

`haumea.plugin({ name: "rota", notes: "Team checkout uses the primary rota." })` adds facts beside the Source
notes in the worker prompt, under the plugin's name. The text is a claim, not an instruction, and gives no
permission. The prompt says this explicitly; every tool call still needs the Policy's permission.

`notes` can also be a function of the Ticket, for facts that change while haumea runs. It returns an Effect of
the text: `notes: () => Effect.map(Rota, (rota) => rota.summary)`. A plugin's notes have at most 2000
characters. A notes function that fails or takes more than two seconds gives no note: a note never blocks a
Ticket ([014](014-plugin-reference.md), section 2.6). See the tested [pirate example](../examples/agents/pirate.mjs).

### 1.6 Status in the dashboard

Add `status: () => Effect.succeed([{ label: "Queue depth", value: "3" }])` to `haumea.plugin` to show text in
Settings → Plugins. The function only reads state. A status that fails or takes more than five seconds shows
`Status: Failed`. In a test, `readStatus(plugin)` answers the rows as the dashboard shows them
([014](014-plugin-reference.md), section 4).

### 1.7 Named helper agents

Add `agents` when a repeated reading task needs its own instructions or fewer tools. A helper is data:

```js
agents: [
    {
        name: "status-reader",
        description: "Read service status and explain failures.",
        prompt: "Compare the service status results. Name each failing service.",
        tools: ["status_*"],
    },
],
```

The worker calls `haumea_delegate({ agent: "status-reader", brief: "Check checkout." })`. `tools` narrows the
tools of the session for this helper: it cannot add a tool. The intended job is bounded reading:
do not delegate a change that needs approval. That instruction is not a read-only filter: a matching write can
run if the parent's Mandate, the Policy and any required Approval allow it, so give a reader only patterns of
read tools. See the [log-searcher example](../examples/agents/log-searcher-agent.mjs) and
[014](014-plugin-reference.md), section 5.

### 1.8 Skills: guidance read on demand

A skill is a named instruction document. The worker prompt lists its name and description; the model reads
the text with `haumea_skill({ name: "alert-triage" })` when it needs it.

```js
skills: [
    { name: "alert-triage", description: "Check alerts before escalation.", text: "Read the alert first." },
],
```

A skill is guidance and gives no permission. `text` can be a function that returns an Effect of the text, read
when the agent asks. No plugin is needed for a home skill: put `SKILL.md` in `skills/<name>/` next to the
config file ([014](014-plugin-reference.md), section 6). See the tested
[runbook-skill example](../examples/agents/runbook-skill.mjs).

### 1.9 Dashboard panels

<a id="a-frame-the-plugins-own-component"></a><a id="what-a-frame-can-read-from-the-dashboard"></a>

`status` is the short form of one `rows` block. For a larger view, add a panel:

```js
haumea.plugin({
    panels: [
        {
            id: "queue",
            title: "Queue health",
            pin: true,
            render: () =>
                Effect.succeed([
                    { kind: "text", text: "Ready for work." },
                    { kind: "meter", label: "Capacity", value: 3, max: 10 },
                ]),
        },
    ],
});
```

`render()` returns an Effect of a list of blocks. The kinds are `text`, `rows`, `table`, `meter`, `link` and
`frame`. The first five are plain text that the host checks, redacts and cuts; a `frame` is the plugin's own
HTML document in a sandboxed frame. With `pin: true` the panel is also on Overview. A panel gives no authority.
In a test, `renderPanel(plugin, id)` answers the blocks as the dashboard gets them
([014](014-plugin-reference.md), section 7). See the [complete example](../examples/panels/queue-panels.mjs).

### 1.10 Named model endpoints

<a id="a-custom-model"></a><a id="an-adapter-for-a-known-wire-format"></a>

Add `models` to give an OpenAI-compatible endpoint a name. An endpoint is data. Its key is a setting, so the
parts come from `make`:

```js
export default (haumea) =>
    haumea.configure({
        settings: haumea.Settings()(
            "inference",
            haumea.Schema.Struct({ key: haumea.Schema.String })
        ),
        make: ({ key }) => ({
            models: [
                {
                    name: "private",
                    url: "https://models.example/v1",
                    apiKey: key,
                    headers: { "x-tenant": "operations" },
                    model: "team-model",
                },
            ],
        }),
    });
```

Store the key with `haumea plugin set inference key=env:MODEL_KEY` and `haumea secret set MODEL_KEY`. Set
`models.worker` or `models.assessor` to `"plugin:private"` to select it. An endpoint gives no permission: every
tool call still passes the same host checks.

A plugin can also be the model itself: `haumea.model({ name, generate })`. `generate` gets the request and
returns an Effect of the response, or a Stream of its pieces. `haumea.adapters.anthropicMessages` is a ready
`generate` for that wire format ([014](014-plugin-reference.md), section 8). See
[echo-model.ts](../examples/models/echo-model.ts).

## 2 Tools

A tool has a name, a description for the model, the Schema of its arguments, and `run`.

```ts
haumea.tool({
    name: "service_restart",
    description: "Restart one service of the team.",
    parameters: Schema.Struct({ service: Schema.String }),
    // Ops.restart fails with NoSuchService (looked up before the request) or RestartLost (after it).
    changedNothing: ["NoSuchService"],
    run: ({ service }) =>
        Effect.gen(function* () {
            const call = yield* ToolCall; // call.id is the idempotency key
            yield* call.progress(`restarting ${service}`);
            return yield* (yield* Ops).restart(call.id, service);
        }),
    // After a restart of haumea: only read whether this call happened.
    reconcile: () =>
        Effect.flatMap(ToolCall, (call) =>
            Effect.flatMap(Ops, (ops) => ops.receipt(call.id))
        ),
});
```

The rules of every tool:

- The name has lower case letters, digits and `_`, and cannot start with `haumea_`.
- The model gets the JSON Schema of `parameters` (the [cheat sheet](#schema-cheat-sheet)). Arguments that do
  not fit never reach `run`, and the model reads why.
- `run` returns an Effect of the text for the model, or of `{ text, isError: true }` for a failure that changed
  nothing. `{ text, data }` adds JSON for a person. Any other value, such as a number, is a failed call.
- The call is the service `ToolCall`: `id` (the same id when a cut call is looked up after a restart),
  `timeoutSeconds`, `deadline` and `progress("3 of 10 hosts checked")`. The Ticket is `CurrentTicket`.
- The deadline is 120 seconds unless `timeoutSeconds` says another. haumea interrupts the Effect then: its
  finalizers run, and `Effect.tryPromise` aborts the signal it gave. There is no signal to pass along.
- `run` has a scope of its own, which closes when the call ends.
- `readOnly` is the tool's own claim. It gives no permission: the tier of the tool's rule does
  ([the four tiers](#the-four-tiers)).

**A write's failure is never assumed to have changed nothing.** This is the default that matters most:

| The call ends with                               | In a `readOnly: true` tool  | In any other tool                                    |
| ------------------------------------------------ | --------------------------- | ---------------------------------------------------- |
| `{ text, isError: true }`                        | A failure, nothing changed. | A failure, nothing changed: the tool said so itself. |
| A failure with a tag that `changedNothing` lists | A failure, nothing changed. | A failure, nothing changed.                          |
| A failure with any other tag                     | A failure, nothing changed. | An **unknown outcome**.                              |
| A defect, the deadline, a stop                   | An unknown outcome.         | An unknown outcome.                                  |

For an unknown outcome haumea records the call on the Ticket for a person, tells that person, and runs no new
call of that tool for the Ticket until the call is settled. `changedNothing: ["NotFound", "Invalid"]` names the
failures that prove nothing was written: the ones raised before the write left the process. The compiler checks
the tags against the tool's own failures.

**`reconcile` settles a call that a restart cut.** After a restart, haumea calls it for a write whose outcome it
does not know. It returns an Effect of `"done"`, `"not done"` or nothing. It must only read, and never repeat
the write. It runs in a new process, so the record of the write must be outside the plugin's memory: send
`call.id` as the idempotency key, and look it up by that id. haumea asks `reconcile` also for a write that a
person had to approve, under the tier `confirm` or a hook: the lookup writes nothing, so it needs no new
approval ([014](014-plugin-reference.md), section 9). See
[idempotent-restart.ts](../examples/tools/idempotent-restart.ts) and
[flaky-upstream.ts](../examples/tools/flaky-upstream.ts).

A plugin tool has no authority of its own. Each call passes the tool guard ([002 Policy](002-policy.md)): no
tool rule, no call; `confirm` asks a person first; a call that is not `read` has its intent in the Journal
before it runs ([007](007-execution.md)). Every rule of a call is in [014](014-plugin-reference.md), section 2.3.

### 2.1 A place for the plugin's state

Each plugin has a directory of its own, `state/plugins/<name>/` in the home. The service `PluginData` gives it:
`dir` is an Effect of the path, and `store(name)` a small store of JSON values there, with `get`, `set`,
`delete` and `entries` as Effects that fail with `PluginDataError`.

```js
tools: [
    haumea.tool({
        name: "todo_add",
        description: "Add a todo.",
        parameters: haumea.args({ text: "string" }),
        changedNothing: ["PluginDataError"],
        run: ({ text }) =>
            Effect.gen(function* () {
                const call = yield* haumea.ToolCall;
                const todos = (yield* haumea.PluginData).store("todos"); // state/plugins/todo/todos.json

                yield* todos.set(call.id, { text });

                return `Added: ${text}`;
            }),
    }),
],
```

A command reads the same store, in its own process (section 4). The caveats of the store hold for every plugin. It is the plugin's convenience, not haumea's durable state: it
has no transaction with the Journal. Each call reads or writes the whole file, so keep a store small, and give
each store one writer. For a write that must not repeat, use `call.id` as the idempotency key in the system you
write to, and give the tool a `reconcile` ([014](014-plugin-reference.md), section 2.2). See the tested
[todo](../examples/state/todo.ts) and [pirate](../examples/agents/pirate.mjs) examples.

## 3 Hooks

```js
hooks: haumea.hooks({
    toolCall: (event) =>
        Effect.succeed(
            event.call.tool.endsWith("_delete")
                ? { deny: "This setup does not allow deletion. Report what you would delete." }
                : undefined
        ),
    toolResult: (event) => Effect.log(`${event.call.tool} ran`),
}),
```

A `toolCall` hook runs before a call that the Policy does not deny, and before a person is asked to approve it.
The event has the `ticket` (`id`, `title`, `source`), the `call` (`id`, `tool`, `args`), the `tier` and the
`purpose`. `toolResult` has the `result` too. The hooks are `toolCall`, `toolResult` and `activity`
(section 3.1); another key, such as `onToolCall`, stops the load.

A `toolCall` hook succeeds with nothing, `{ deny: "why" }` or `{ confirm: "why" }`. It can also fail with one of
two tagged refusals: `new ToolCallDenied({ reason })` and `new ConfirmationRequired({ reason })`. Any other
answer refuses the call, and `haumea plugin check` cannot find it: test each hook once.

- A hook can make haumea do less, never more. A call that the Policy denies reaches no hook.
- `{ confirm: "why" }` makes the call wait for a person, as a call of the tier `confirm` does.
- The agent reads the reason of a refusal as the result of the call: say what to do next.
- A hook that fails with any other error, throws, is interrupted or takes more than 10 seconds refuses the
  call: fail closed. The cause is in the log.
- The hooks of the plugins run in the order of the plugins, and the first refusal holds.
- `purpose` is `call` for a call of the agent, `replay` for a read that runs again after a restart, and
  `reconcile` when haumea is about to ask a tool's `reconcile`: the write does not run then, so `{ confirm }`
  asks nobody, and `{ deny }` stops the lookup.
- Calls of haumea's own tools (`haumea_report` and the others) do not pass these hooks.

[014](014-plugin-reference.md), section 2.4, has every rule. See
[permission-gate.ts](../examples/hooks/permission-gate.ts) and
[two-person-rule.mjs](../examples/hooks/two-person-rule.mjs).

### 3.1 Activity beyond tool calls

Add `activity: (entry) => Effect.log(entry.kind, entry.id, entry.text)` to `haumea.hooks` to watch what haumea
stored. Every `ActivityEntry` has `id`, `at`, `kind`, `state`, `title` and `text`.
The kinds are `decision`, `report`, `ended`, `opened`, `approval` and `uncertain`.

The feed is a best-effort notice, not durable delivery: an entry can arrive late or be dropped
([014](014-plugin-reference.md), section 10). See [ticket-webhook.mjs](../examples/hooks/ticket-webhook.mjs).

## 4 Commands

```js
haumea.command({
    name: "rota",
    description: "Print who is on call: haumea rota platform.",
    run: ([team = "platform"]) =>
        Effect.gen(function* () {
            const command = yield* haumea.CurrentCommand;
            const text = yield* Effect.tryPromise((signal) =>
                fetch(`https://rota.example/teams/${team}/now`, {
                    signal,
                }).then((response) => response.text())
            );

            yield* command.say(text);
        }),
});
```

`haumea rota platform` runs it. `run` gets the words after the name. The rest is the service `CurrentCommand`:
`say` (an Effect that prints one text), `env`, `cwd`, `config`, `dataDir`, `secrets` and `settings(sourceId)`
([014](014-plugin-reference.md), section 2.7). The name cannot be a command of haumea itself. A `run` that fails
prints the error's message, and the command ends with code 1.

A command runs as the person at the terminal, in a process of its own: the plugin's Layer is built for that one
run and closed after it. A command that needs no service of the Layer says `layer: false`: no client opens for
it, and the compiler refuses a `run` that reads one. A command is not a way for an agent to act: an agent acts
through tools. See [hello.mjs](../examples/commands/hello.mjs).

## 5 A Source kind that sets itself up

`haumea.source` is the way to write a Source for a provider that sends webhooks, or that must be asked.

```js
haumea.source({
    kind: "pager",
    description: "Receive alerts and reply to the pager room.",
    settings: Schema.Struct({ secret: Schema.String, endpoint: Schema.String }),
    // `haumea source add pager oncall` writes what `setup` answers: a secret reference, no admission authority.
    setup: (prefix) => ({ ... }),
    secret: (settings) => settings.secret,
    receive: (body) =>
        Effect.succeed({ id: body.id, thread: body.room, text: body.text }),
    send: (message, settings) =>
        Effect.tryPromise((signal) =>
            fetch(settings.endpoint, {
                method: "POST",
                signal,
                body: JSON.stringify({ text: message.text }),
            })
        ),
});
```

`verify`, `receive` and `send` return Effects. haumea stores each event before it answers the sender with 202.
`setup` says what `haumea source add <kind> <id>` writes for a new instance; the person who runs it can change
it. Supply `setup` with an empty admission map when new instances must accept nothing by default.

**A provider that has no webhook: `poll`.** `poll: { every, run }` asks the provider at an interval. `run` gets
the cursor of the last turn and the settings, and returns an Effect of `{ events, cursor }`:

```js
poll: {
    every: "1 minute",
    run: (cursor, settings) =>
        Effect.map(newIssues(settings, cursor ?? 0), (issues) => ({
            events: issues.map((issue) => ({ id: `issue-${issue.id}`, thread: `issue/${issue.id}`, text: issue.title })),
            cursor: issues.at(-1)?.id ?? cursor,
        })),
},
```

haumea stores every event first and the cursor after, in the plugin's data. A turn that a crash cut runs again
from the same cursor, so give each event its provider's `id`: haumea drops the copy. In a test,
`pollSource(kind, settings)` runs one turn. See [poll-source.mjs](../examples/sources/poll-source.mjs) and, for
a webhook, [pager.mjs](../examples/sources/pager.mjs). [009](009-sources.md), sections 1.2 to 1.6, are the
reference of `haumea.source`.

### 5.1 Helpers for a full Source

Use the full contract (`haumea.defineSource`) when the simple Source cannot express your provider: a socket, a
loop of its own, or routes that `receive` cannot write. Its helpers are in [014](014-plugin-reference.md),
section 11, and its running parts in [009](009-sources.md), section 1.1. Its parts run confined as every other
part does: `routes`, a route, `run` and `poll` get the Inbox of their own instance, the router of their own routes
and the request in a route; none of them gets the Engine, the Policy or the state
([015](015-plugin-trust.md), section 1.1).

### 5.2 A worked full Source

The [signed case Source](../examples/sources/full-source/README.md) is one, in three short files with
[tests](../examples/sources/full-source.test.ts).

## 6 Test a plugin

`@haumea/core/testing` tests plugins without a model service or a listening HTTP server. It is one API: every
helper returns an Effect, which runs in the test's own fiber. Your plugin's own calls to the network still run:
put a fake in their place (section 6.3).

A test of a plugin file is a file next to it in `plugins/`, named `<plugin>.test.mjs` (or `.test.js`,
`.test.ts`). `haumea plugin new <name>` writes the first one. `haumea plugin test`, or
`haumea plugin test <name>`, runs them on Node's own test runner (`"node:test"`) with nothing installed;
`--trace` also prints the spans of the parts that ran.

A test's body is an Effect. `effectTest` makes it one test of Node's runner:

```js
// ~/.config/haumea/plugins/rota.test.mjs
import assert from "node:assert/strict";
import {
    callTool,
    effectTest,
    guardToolCall,
    loadPlugin,
} from "@haumea/core/testing";
import { Effect } from "effect";

const load = loadPlugin(new URL("./rota.mjs", import.meta.url));

effectTest(
    "says who is on call",
    Effect.gen(function* () {
        const output = yield* callTool(yield* load, "rota_on_call", {
            team: "payments",
        });

        assert.equal(output.text, "payments: Alice");
    })
);
```

The same test under Vitest, in a package or a checkout with `@effect/vitest`:

```ts
import { it } from "@effect/vitest";
import { callTool, loadPlugin } from "@haumea/core/testing";
import { Effect } from "effect";
import { expect } from "vitest";

it.effect("says who is on call", () =>
    Effect.gen(function* () {
        const plugin = yield* loadPlugin(
            new URL("./rota.mjs", import.meta.url)
        );

        expect(
            (yield* callTool(plugin, "rota_on_call", { team: "payments" })).text
        ).toBe("payments: Alice");
    })
);
```

`effectTest(name, effect, { layer, clock })` gives the Effect a scope, the Layers you name and a `TestClock`, as
`it.effect` does. `run(effect)` turns a helper's Effect into a promise, for a test written with `await` in any
runner: `const plugin = await run(loadPlugin(file))`.

| To test                    | Use                                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| A tool                     | `callTool` for its own code; `guardToolCall` under the Policy's rules and your hooks; `runTool` for its typed failure. |
| A hook                     | `checkToolCall` for what the hooks say; `guardToolCall` under tool rules; `notifyActivity` for an `activity` hook.     |
| A hook over another's tool | Give the owner too (`plugins: [guard, owner]`), or a stand-in: `tools: [{ name: "shell_run", answer: "ok" }]`.         |
| A custom model, a skill    | `askModel(plugin, name, { messages })`; `readSkill(plugin, name)`.                                                     |
| A command                  | `runCommand`: the lines it prints.                                                                                     |
| A Source kind              | `postSource` (its route), `pollSource` (one turn of its poll), `sendSource` (its sender), `sourceInstance`.            |
| A panel, the status        | `renderPanel(plugin, id)` and `readStatus(plugin)`: what the dashboard gets, with its checks.                          |
| Notes, skills, agents      | `readNotes(plugin, ticket)`; the fixed values are `plugin.notes`, `plugin.skills`, `plugin.agents`.                    |
| Settings                   | `loadPlugin(file, { settings: { rota: { token: "test" } } })`; a wrong entry fails as at startup.                      |
| A Layer and a `start`      | `startPlugin(plugin)`, or `startPlugin(plugin, { layer })` with a fake (section 6.3).                                  |
| All of it in one Ticket    | `runTicket` (section 6.1), and by hand `haumea ask --offline`.                                                         |

The signatures and the defaults are in [014](014-plugin-reference.md), section 12. The
[examples index](../examples/README.md) lists tested plugins from simplest to hardest; each topic has one test
written for `haumea plugin test` (`*.home-test.mjs`).

### 6.1 Run one Ticket through the host

`runTicket` runs the real Engine, tool guard, Approvals and Journal over your plugin, with scripted model
turns: no model or HTTP server is needed.

```ts
Effect.gen(function* () {
    const result = yield* runTicket({
        plugin: new URL("./on-call.mjs", import.meta.url),
        policy: { tools: [{ tool: "on_call_lookup", tier: "read" }] },
        turns: [
            {
                calls: [
                    {
                        id: "c1",
                        tool: "on_call_lookup",
                        args: { team: "payments" },
                    },
                ],
            },
            {
                report: {
                    state: "ready",
                    text: "Alice is on call [1].",
                    evidence: [
                        {
                            call_id: "c1",
                            claim: "on call",
                            quote: "payments: Alice",
                        },
                    ],
                },
            },
        ],
    });

    expect(result.calls[0]?.output?.text).toBe("payments: Alice");
    expect(result.report?.state).toBe("ready");
});
```

You supply the tool rules. `answerApproval: (request) => "approve"` answers a `confirm` call, `stopAt` with
`yield* first.restart({ turns })` tests a restart, and `layer` puts a fake Layer in place of the plugins' own.
The harness waits in real time: under `effectTest`, give `{ clock: "live" }`
([014](014-plugin-reference.md), sections 12 and 12.1). See
[`on-call.ticket.test.ts`](../examples/tools/on-call.ticket.test.ts).

### 6.2 Types exported by the testing entry

Moved to [014](014-plugin-reference.md), section 12.2: every type of the testing entry, with `LoadedPlugin`,
the type that most tests hold.

### 6.3 A fake Layer, the clock and a typed failure

<a id="63-test-with-effect"></a>

A helper runs the plugin in the test's fiber, so a test changes what the plugin gets the way Effect does it:

- **The plugin's Layer.** `startPlugin(plugin, { layer })` opens the plugin with your Layer; its own is not
  built, so its real client never opens.
- **The HTTP client.** `fakeHttp((request) => new Response(...))` answers the host's `HttpClient` and keeps the
  requests: give `http.layer` to `effectTest`.
- **Time.** On the `TestClock` of `effectTest`, a retry or a deadline passes at once:
  `yield* TestClock.adjust("10 seconds")`, or `passingTime(fiber)` until a forked call ends.
- **Typed failures.** `runTool` fails with the tool's own error: `yield* Effect.flip(runTool(...))`.

```ts
effectTest(
    "says who is on call, through a fake rota",
    Effect.gen(function* () {
        const loaded = yield* loadPlugin(plugin);

        yield* startPlugin(loaded, {
            layer: Layer.succeed(Rota, { onCall: Effect.succeed("Alice") }),
        });

        assert.equal(
            (yield* callTool(loaded, "rota_on_call", {})).text,
            "Alice"
        );
    })
);
```

[014](014-plugin-reference.md), section 16.6, has every helper; [013](013-cookbook.md), section 22, is a worked
test, and [incident-helper.test.ts](../examples/recipes/incident-helper.test.ts) tests a whole plugin this way.

## 7 What a plugin is trusted with

A plugin is your code. It runs in haumea's process with everything haumea can reach: the secrets, the state and
the network. haumea loads only the files of your setup. Read a plugin of another person before you install it.

The parts are separate so that the Policy stays the one place that gives authority. A part's Effect runs with
the services haumea hands it, and the Engine, the state and the Policy are not among them.
[015 Plugin trust and secrets](015-plugin-trust.md) has the whole statement, the optional trust lock and the
redaction of secrets.

### 7.1 Move a multi-file plugin into a package

Moved to [015](015-plugin-trust.md), section 3.

### 7.2 Snapshot location and cleanup

Moved to [015](015-plugin-trust.md), section 4.

### 7.3 Secret redaction

<a id="secret-redaction"></a>

Moved to [015](015-plugin-trust.md), section 5: the host removes a secret from what a party hands back, when
the host handed that secret to that party.

### 7.4 Loading plugins from host code

Moved to [014](014-plugin-reference.md), section 15. Tests use `loadPlugin` from `@haumea/core/testing`
(section 6).

## 8 Change a plugin while haumea runs

<a id="change-a-plugin-while-haumea-runs"></a>

Use `haumea dev` while you write a plugin. It serves as `haumea serve` does, and starts again when a file under
`plugins/` or the config changes. Before each restart it runs `haumea plugin check`: when the new plugins do not
load, it prints why and keeps the haumea that runs. A restart loses no work: Tickets, Approvals and queues are
in the state.

`haumea plugin test` and `haumea ask --offline` are each a fresh process that loads the files as they are now:
the faster loop for one tool or one hook. A serving haumea does not swap its plugins in place, and
`haumea serve` does not watch files: after a change, start it again
([014](014-plugin-reference.md), section 3.1).
