<!-- Owns the plugin reference: every part, field, limit, type and message of the plugin contract. -->

# 014 Plugin reference

This document is the reference of the plugin contract: the `haumea` object, every field of every part, the
testing kit, the limits and the messages. To learn how to write a plugin, read
[012 Write a plugin](012-plugins.md) first. What a plugin is trusted with, and the redaction of secrets, are in
[015 Plugin trust and secrets](015-plugin-trust.md).

| To look up                                                         | Section |
| ------------------------------------------------------------------ | ------- |
| What is on the `haumea` object, and what a package imports         | 1       |
| The fields of each part                                            | 2       |
| The API version, the Layer, `start` and their lifetime             | 3       |
| Status rows                                                        | 4       |
| Named helper agents                                                | 5       |
| Skills, and home skills                                            | 6       |
| Panels and frames                                                  | 7       |
| Model endpoints, custom models, adapters                           | 8       |
| `reconcile`                                                        | 9       |
| The activity feed                                                  | 10      |
| The helpers of a full Source                                       | 11      |
| The testing kit: signatures, defaults, restart, types              | 12      |
| Every limit and deadline                                           | 13      |
| The messages of a plugin that does not load                        | 14      |
| Loading plugins from code that embeds haumea                       | 15      |
| Effect in a plugin: services, scopes, how a run ends, spans, tests | 16      |
| Coming from Effect 3                                               | 16.7    |
| Moving a plugin written before 2026-12-01 to the one form          | 17      |

## 1 The `haumea` object

haumea calls the default export of a plugin with one object. A plugin file needs no import for anything on it.
The rule of the whole object: **data stays data, and every function that haumea calls returns an Effect**
([012](012-plugins.md), section 1.1).

| What the plugin gets                                                                                                                                                | Use                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `haumea.plugin`                                                                                                                                                     | The parts of the plugin under one name (section 2).                                                                                            |
| `haumea.configure`                                                                                                                                                  | Decode named settings before making parts ([012](012-plugins.md), section 1.4).                                                                |
| `haumea.tool`                                                                                                                                                       | A tool ([012](012-plugins.md), section 2).                                                                                                     |
| `haumea.hooks`                                                                                                                                                      | The hooks: `toolCall`, `toolResult`, `activity` ([012](012-plugins.md), section 3).                                                            |
| `haumea.command`                                                                                                                                                    | A command ([012](012-plugins.md), section 4).                                                                                                  |
| `haumea.model`                                                                                                                                                      | A custom model (section 8.1).                                                                                                                  |
| `haumea.source`, `haumea.defineSource`                                                                                                                              | A Source kind in the simple form (a webhook, a poll), or with the full contract ([009](009-sources.md), sections 1.2 and 1.7).                 |
| `haumea.Settings`                                                                                                                                                   | Declare a plugin's settings as a service class (section 2.5).                                                                                  |
| `haumea.ToolCall`, `haumea.CurrentTicket`, `haumea.CurrentCommand`, `haumea.PluginData`, `haumea.PluginDataError`                                                   | The services haumea hands to a part, and the failure of a store (section 16.2).                                                                |
| `haumea.ToolCallDenied`, `haumea.ConfirmationRequired`                                                                                                              | The two refusals a `toolCall` hook can fail with (section 2.4).                                                                                |
| `haumea.args`                                                                                                                                                       | The arguments of a tool, or the settings of a plugin, in the short form. The answer is a Schema ([012](012-plugins.md), "Schema cheat sheet"). |
| `haumea.hmac`, `haumea.sharedSecret`                                                                                                                                | A ready `verify` for a Source whose provider signs its requests, or sends a secret in a header ([009](009-sources.md), section 1.2).           |
| `haumea.anySettings`                                                                                                                                                | An open record of JSON settings for a Source that checks its own settings.                                                                     |
| `haumea.Inbox`, `haumea.http`, `haumea.bodyLimited`, `haumea.routePath`, `haumea.sameSecret`, `haumea.ChannelError`, `haumea.webhookRoutes`, `haumea.UnusableEvent` | The parts of a full Source, so that a file needs no import for them (section 11).                                                              |
| `haumea.adapters`                                                                                                                                                   | `anthropicMessages`: a custom model's `generate` for that wire format (section 8.2).                                                           |
| `haumea.Schema`, `haumea.Effect`, `haumea.Layer`                                                                                                                    | The same Effect that haumea runs on.                                                                                                           |
| `haumea.apiVersion`                                                                                                                                                 | The version of this object. It changes when an existing part changes meaning or is removed.                                                    |

The constructors are on this object only: a package gets them the same way, from the argument of its default
export. `@haumea/core/plugin` exports what a module needs at its top level: the object itself as `API` with its
type `Api`, the services `ToolCall`, `CurrentTicket`, `CurrentCommand` and `PluginData`, `PluginDataError`,
`Settings`, the refusals `ToolCallDenied` and `ConfirmationRequired`, `defineSource` with the helpers of a full
Source, `hmac`, `sharedSecret`, `anySettings`, `anthropicMessages`, and the types of each part, such as `Plugin`,
`PluginParts`, `ToolDefinition`, `ToolFailure`, `PluginToolAnswer`, `ToolCallEvent`, `CommandContext`,
`PluginSkill`, `PluginAgent`, `EndpointModel`, `ModelRequest`, `PanelBlock`, `PluginStore`, `SourceFields` and
`PollTurn`. A plugin file of the home can import from `@haumea/core/plugin` too, with nothing installed: haumea
resolves `@haumea/core/plugin`, `@haumea/core/testing`, `effect` and `effect/*` to its own copies for the files
of the home.

haumea checks each part before use. Missing required fields stop the start. Unknown fields on plugin parts,
hooks, commands and models also stop it. Source kinds can have extra fields. The message names the place,
such as `tools[0].name` (section 14). A part that no constructor made, such as an object in `tools` in place of
`haumea.tool({ ... })`, stops the start too.

## 2 The parts, field by field

A tool needs a tool rule, or no agent can call it. `haumea doctor` lists
each plugin with its parts and names each tool that has no rule. `doctor` builds configured plugins with their
settings and reports the address of each model role. `haumea plugin check` also validates settings and parts.

`haumea.plugin({ ... })` takes these parts. `haumea.configure` takes the same ones next to `settings`, or from
`make`. Every part is optional. "Effect of X" stands for a function's answer: an Effect that succeeds with X.

| Part       | Type                                                  | What it is                                                                                        | Guide                              |
| ---------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `name`     | text                                                  | The name of the plugin. It is the heading of its notes, and its name in messages, logs and spans. |                                    |
| `api`      | number                                                | The API version the plugin was written for. Another version stops the load.                       | section 3                          |
| `layer`    | a Layer                                               | The plugin's own services, built once for serving.                                                | section 3                          |
| `start`    | an Effect                                             | Work for the start of serving, in the plugin's scope.                                             | section 3                          |
| `sources`  | list of Source kinds                                  | Each one from `haumea.source` or `haumea.defineSource`.                                           | [009](009-sources.md), section 1   |
| `tools`    | list of tools                                         | Each one from `haumea.tool`.                                                                      | [012](012-plugins.md), section 2   |
| `hooks`    | `haumea.hooks({ toolCall?, toolResult?, activity? })` | Checks before a call, and observations.                                                           | [012](012-plugins.md), section 3   |
| `commands` | list of commands                                      | Each one from `haumea.command`.                                                                   | [012](012-plugins.md), section 4   |
| `notes`    | text, or `(ticket) => Effect of text`                 | Facts for the worker prompt.                                                                      | [012](012-plugins.md), section 1.5 |
| `skills`   | list of `{ name, description, text }`                 | Guidance read on demand. `text` is a text, or `() => Effect of text`.                             | section 6                          |
| `agents`   | list of `{ name, description, prompt, tools? }`       | Named helper kinds.                                                                               | section 5                          |
| `models`   | list of endpoints (data) and `haumea.model(...)`      | Named models for the two roles.                                                                   | section 8                          |
| `panels`   | list of `{ id, title, pin?, render }`                 | Dashboard cards. `render` is `() => Effect of blocks`.                                            | section 7                          |
| `status`   | `() => Effect of [{ label, value }]`                  | Short dashboard rows.                                                                             | section 4                          |

`haumea.configure({ settings, ...parts })` or `haumea.configure({ settings, make })`: `settings` is the settings
class of the plugin (section 2.5), whose name is the plugin's name, and `make(settings)` answers the parts from
the decoded entry.

**A tool** (`haumea.tool`):

| Field            | Type                                                                                    | Meaning                                                                                                                     |
| ---------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `name`           | text                                                                                    | What the model calls and the tool rules match. Lower case letters, digits and `_`, at most 63 characters, not `haumea_...`. |
| `description`    | text                                                                                    | What the model reads to decide when to call it.                                                                             |
| `parameters`     | `haumea.args({ ... })`, a Schema (also a `Schema.Class`), or a plain JSON Schema object | The arguments. The model gets the JSON Schema.                                                                              |
| `run`            | `(args) => Effect of text or { text, isError?, unknownOutcome?, data? }`                | Runs the call. Its failures are tagged errors.                                                                              |
| `reconcile`      | `(args) => Effect of "done" or "not done" or undefined`                                 | Optional. Reads whether a cut write happened (section 9).                                                                   |
| `readOnly`       | boolean                                                                                 | Optional. The tool's own claim that it only reads. It gives no permission. A failure of such a tool changed nothing.        |
| `changedNothing` | list of tags                                                                            | Optional. The tags of the failures that prove the call changed nothing (section 16.4).                                      |
| `timeoutSeconds` | number                                                                                  | Optional. The deadline of one call. Default 120.                                                                            |

The call is the service `ToolCall`, and the Ticket the service `CurrentTicket`, for `run` and `reconcile`:

| Field                                          | Meaning                                                                                                                |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `ToolCall.id`                                  | The id of the call in the Journal. It stays the same when a cut call is looked up again: use it as an idempotency key. |
| `ToolCall.tool`                                | The name of the tool that runs.                                                                                        |
| `ToolCall.timeoutSeconds`, `ToolCall.deadline` | The seconds the host waits, and when it interrupts the call, in milliseconds of the host's Clock.                      |
| `ToolCall.progress(text)`                      | An Effect that shows one line (at most 500 characters) to a person who watches the Ticket. In memory only.             |
| `CurrentTicket`                                | `{ id, title, source }` of the Ticket the call is made for. Facts to read; no handle on the Ticket.                    |

There is no abort signal. At the deadline, at a stop of haumea and on interruption, the host interrupts the
Effect: its finalizers run, and `Effect.tryPromise({ try: (signal) => ... })` aborts the signal it gave.

How `run` ends:

| `run` ends with                         | Meaning                                                                                                                                                                      |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a text, or `{ text }`                   | The result that the model reads.                                                                                                                                             |
| `{ text, isError: true }`               | The call failed, and it changed nothing.                                                                                                                                     |
| `{ text, unknownOutcome: true }`        | The call may have had its effect, and the tool cannot tell. A person checks it. It counts as failed.                                                                         |
| `{ text, data }`                        | `data` is any JSON value for a person: the dashboard's Ticket history shows it. At most 20000 characters as JSON. The model reads only `text`, and `data` is never evidence. |
| a failure with a tag                    | A failed call with the error's `message`. Of a `readOnly` tool, or with a tag in `changedNothing`, it changed nothing; else its outcome is unknown (section 16.4).           |
| a defect, the deadline, an interruption | A call with an unknown outcome.                                                                                                                                              |
| a value that is no Effect               | A call with an unknown outcome, with the sentence that says what to write.                                                                                                   |

**Hooks** (`haumea.hooks`):

| Hook         | Gets                                                                         | Its Effect succeeds with                                                                  | Deadline                                           |
| ------------ | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `toolCall`   | `{ ticket: { id, title, source }, call: { id, tool, args }, tier, purpose }` | nothing, `{ deny: "why" }` or `{ confirm: "why" }`; or fails with one of the two refusals | 10 seconds; a late or failed hook refuses the call |
| `toolResult` | the same, and `result: { text, isError }`                                    | nothing                                                                                   | 10 seconds; a failure is logged                    |
| `activity`   | one `ActivityEntry` (section 10)                                             | nothing                                                                                   | 5 seconds; a failure is logged                     |

**A command** (`haumea.command`): `name` (lower case letters, digits and `-`, at most 32 characters, not a
command of haumea), `description` (one line for `haumea help`), `run(words)`, which returns an Effect, and
`layer: false` for a command that needs no service of the plugin's Layer (section 3). The service
`CurrentCommand` has:

| Field                | Meaning                                                                          |
| -------------------- | -------------------------------------------------------------------------------- |
| `say(text)`          | An Effect that prints one text for the person.                                   |
| `words`              | The words after the command's name.                                              |
| `env`, `cwd`         | The environment and the directory of the command line.                           |
| `config`             | The path of the config file.                                                     |
| `secrets`            | The secrets file with the environment over it.                                   |
| `settings(sourceId)` | The raw settings of one Source, with `env:` references resolved, or `undefined`. |
| `dataDir`            | The plugin's data directory, the same as `PluginData.dir`.                       |

### 2.1 Tool arguments: the short form in full, and a plain JSON Schema

A tool's `parameters` and a plugin's `settings` are written with `haumea.args({ ... })`, the short form, or with
`haumea.Schema.Struct({ ... })`, the long form. Both give the same Schema: the model sees the same JSON Schema
(the fourth column), and `run` gets the same decoded value. Each row is the value of one key. The two forms mix:
a `haumea.Schema` value is a valid key of `haumea.args`, as in the two rows that have no short form.

| To take                      | Short form, in `haumea.args({ ... })`                              | Long form, in `haumea.Schema.Struct({ ... })`                                                | The model sees                                                  | Must be given |
| ---------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------- |
| A text                       | `"string"`                                                         | `haumea.Schema.String`                                                                       | `{"type":"string"}`                                             | yes           |
| A number                     | `"number"`                                                         | `haumea.Schema.Finite`                                                                       | `{"type":"number"}`                                             | yes           |
| A whole number               | `"integer"`                                                        | `haumea.Schema.Int`                                                                          | `{"type":"integer"}`                                            | yes           |
| Yes or no                    | `"boolean"`                                                        | `haumea.Schema.Boolean`                                                                      | `{"type":"boolean"}`                                            | yes           |
| A key that may be left out   | `"boolean?"`                                                       | `haumea.Schema.optionalKey(haumea.Schema.Boolean)`                                           | `{"type":"boolean"}`                                            | no            |
| One of a few words           | `["staging", "production"]`                                        | `haumea.Schema.Literals(["staging", "production"])`                                          | `{"type":"string","enum":["staging","production"]}`             | yes           |
| A list                       | `"string[]"`                                                       | `haumea.Schema.Array(haumea.Schema.String)`                                                  | `{"type":"array","items":{"type":"string"}}`                    | yes           |
| An object inside             | `haumea.args({ from: "string", to: "string" })`                    | `haumea.Schema.Struct({ from: haumea.Schema.String, to: haumea.Schema.String })`             | `{"type":"object","required":["from","to"]}`                    | yes           |
| A map with free keys         | `haumea.Schema.Record(haumea.Schema.String, haumea.Schema.String)` | `haumea.Schema.Record(haumea.Schema.String, haumea.Schema.String)`                           | `{"type":"object","additionalProperties":{"type":"string"}}`    | yes           |
| A number with a minimum      | `{ type: "number", min: 1 }`                                       | `haumea.Schema.Finite.check(haumea.Schema.isGreaterThanOrEqualTo(1))`                        | `{"type":"number","minimum":1}`                                 | yes           |
| A whole number in a range    | `{ type: "integer", min: 1, max: 50 }`                             | `haumea.Schema.Int.check(haumea.Schema.isBetween({ minimum: 1, maximum: 50 }))`              | `{"type":"integer","minimum":1,"maximum":50}`                   | yes           |
| A text with a longest length | `{ type: "string", max: 200 }`                                     | `haumea.Schema.String.check(haumea.Schema.isMaxLength(200))`                                 | `{"type":"string","maxLength":200}`                             | yes           |
| A default value              | `{ type: "number", default: 20 }`                                  | `haumea.Schema.Finite.pipe(haumea.Schema.withDecodingDefaultKey(haumea.Effect.succeed(20)))` | `{"type":"number"}`                                             | no            |
| A value or null              | `haumea.Schema.NullOr(haumea.Schema.String)`                       | `haumea.Schema.NullOr(haumea.Schema.String)`                                                 | `{"anyOf":[{"type":"string"},{"type":"null"}]}`                 | yes           |
| A description for the model  | `{ type: "string", description: "The team, such as payments." }`   | `haumea.Schema.String.annotate({ description: "The team, such as payments." })`              | `{"type":"string","description":"The team, such as payments."}` | yes           |

The guide's [Schema cheat sheet](012-plugins.md#schema-cheat-sheet) is the first, second and last column of this
table.

The short form in full. A key is one of:

- a type name: `"string"`, `"number"`, `"integer"` or `"boolean"`; `[]` after it makes a list (`"string[]"`),
  and `?` at the end makes a key that may be left out (`"number?"`, `"string[]?"`);
- a list of the words it may be: `["sev1", "sev2"]`;
- a Schema: any `haumea.Schema` value, or `haumea.args({ ... })` again for an object inside;
- options: `{ type, list, optional, default, description, min, max }`. Only `type` is needed, and it is any of
  the three forms above. `list: true` makes a list of the type. `min` and `max` bound a number, the length of a
  text, or the count of a list. `default` is what `run` gets when the model leaves the key out.

A mistake in the short form stops the load with the argument's name and the valid choices:
``haumea.args: the argument `count` has the type "nunber", which does not exist. The types are "string", "number", "integer" and "boolean"; add [] for a list ("string[]") and ? for one that may be left out ("number?").``
In a `.mjs` file with `// @ts-check`, `run`'s argument is typed from the short form: `environment` above is
`"staging" | "production"`, and `force` is `boolean | undefined`.

A tool's `parameters` can also be a plain JSON Schema object, such as one copied from another tool definition:
`parameters: { type: "object", properties: { service: { type: "string" } }, required: ["service"] }`. The
model gets it as written, and the host checks each call against it before `run`. The host checks a subset:
`type`, `properties`, `required`, `enum`, `items`, `minimum`, `maximum` and `additionalProperties` (true or
false), with `description` and `title` for the model. Any other keyword stops the load:
`` `properties.a.pattern` is a keyword the host does not check. ... For more than that, write the arguments with haumea.args or haumea.Schema. ``
`run` then gets the arguments as the JSON they are, with no types. See the tested
[json-schema-tool example](../examples/tools/json-schema-tool.mjs).

The same tool in the long form:

```js
parameters: haumea.Schema.Struct({
    service: haumea.Schema.String.annotate({ description: "The service name, such as checkout." }),
    environment: haumea.Schema.Literals(["staging", "production"]),
    force: haumea.Schema.optionalKey(haumea.Schema.Boolean),
}),
run: ({ service, environment, force = false }) => Effect.sync(() => `deployed ${service} to ${environment}${force ? " (forced)" : ""}`),
```

- A key that may be left out is `undefined` in `run`. A default in the function's own arguments, as `force = false`
  above, is the plain way to give it a value; the "default value" row does the same inside the Schema.
- Write `Finite` for a number. `haumea.Schema.Number` also takes `NaN` and `Infinity`, and the model then sees a
  longer schema.
- Describe each argument the model could get wrong. The description is all the model knows about it.
- A key that the Struct does not name is dropped before `run`. A value that does not fit never reaches `run`:
  the model reads `The arguments of <tool> are not valid: SchemaError(Expected an integer at ["count"])` and can
  call again.
- [A test](../examples/test/schema-cheat-sheet.test.ts) runs the short and the long form of every row of this table against the
  Effect that haumea runs on, and checks that the short form gives the Schema of the long form.

### 2.2 The plugin store

Each plugin has a directory of its own, `state/plugins/<name>/` in the home (next to the state file when the
config names another `state.path`). `<name>` is the name of the plugin's file without its ending
(`plugins/todo.mjs` gives `todo`) or the name of its package. The service `PluginData` gives it to every part:
`dir` is an Effect of the path, and `store(name)` a store of JSON values in one file of the directory, with
`get(key)`, `set(key, value)`, `delete(key)` and `entries` as Effects that fail with `PluginDataError`. The host
makes the directory, for the owner only, when the plugin first reads it. A command gets the same path as
`CurrentCommand.dataDir`. There is one store: [012](012-plugins.md), section 2.1, has an example.

What the store is, and what it is not:

- It is the plugin's convenience store. It is not haumea's durable state: it has no transaction with the
  Journal, and no rule of the host reads it.
- One process writes a store; any number may read it. A write replaces the file in one step (a new file takes
  its name), so a reader sees the old content or the new content, never half a file. Two processes that write
  the same store at the same time can lose one of the writes: give each store one writer.
- A command runs in its own process, not in the serving one. It cannot see a counter in the serving process's
  memory. It can read a store the serving process writes, and the serving process can read a store a command
  writes (a mode, a switch). That is how a command reads live state: see the tested
  [todo](../examples/state/todo.ts) and [pirate](../examples/agents/pirate.mjs) examples.
- If haumea stops between a tool's effect and its `set`, the store does not have the write, and the Journal
  has the call's intent without an outcome: the host treats the call as one with an unknown outcome and never
  runs a write again by itself. For a write that must not repeat, do not rely on the store alone: use `call.id`
  as the idempotency key in the system you write to, and give the tool a `reconcile` that reads there whether
  the write happened ([012](012-plugins.md), section 2).
- In a test, `loadPlugin` and `runTicket` give each load a new temporary directory. Name one with `dataRoot`
  to load a plugin twice on the same data, as the serving process and a command do: `dataRoot` takes the place
  of `state/plugins/`, and each plugin's directory is `<dataRoot>/<name>/`. Both processes of one `runTicket`
  with a `restart()` share one directory.

The calls of a store:

| Call                    | What it does                                                              |
| ----------------------- | ------------------------------------------------------------------------- |
| `store.get(key)`        | The value of a key, or `undefined`.                                       |
| `store.set(key, value)` | Set a key to a JSON value. A value that is not JSON throws, with the key. |
| `store.delete(key)`     | Remove a key. Answers whether it was there.                               |
| `store.entries()`       | Every `[key, value]`, in the order the keys were first set.               |

A store name has lower case letters, digits, `-` and `_`, so it cannot name a file outside the directory: a
plugin reaches no other plugin's data through this API. Each call reads or writes the file, and the calls are
synchronous.

### 2.3 The rules of a tool call

- The name starts with a lower case letter and has at most 63 characters: lower case letters, digits and `_`.
  It cannot start with `haumea_`: those names are haumea's own
  tools, and no tool from outside can have one (a tool of a tool server with such a name is left out too). A name
  that another plugin has stops the start. A tool of a tool server with the name of a plugin's tool is left out,
  and the log names it.
- haumea gives the model the JSON Schema of `parameters`. Arguments that do not decode do not reach `run`: the
  model reads why.
- `run` returns an Effect that succeeds with the text for the model, or with `{ text, isError: true }` for a
  failure that changed nothing. Any other value, such as a number, a list or nothing at all, is a failed call:
  the model reads
  `<tool> answered number, not a text`, and the log has the same. Turn a value into text yourself, with
  `String(count)` or `JSON.stringify(rows)`.
  The Schema forms for `parameters` are in the [cheat sheet](012-plugins.md#schema-cheat-sheet); the tiers a rule can give the
  tool are in [the four tiers](012-plugins.md#the-four-tiers).
- A `run` that ends with a defect, and a failure that the tool did not classify (section 16.4), is a call with
  an unknown outcome ([012](012-plugins.md), section 2). For a call that is not of the tier `read`,
  haumea records it on the Ticket for a person to check, as it does for a tool server that broke during a call.
  For a failure other than a deadline, the model reads the fixed text
  `<tool> failed inside the plugin; its outcome is unknown; the cause is in haumea's log`.
  The cause stays out of tool results, transcripts and Approval cards. The host logs the [redacted cause](015-plugin-trust.md#secret-redaction).
  Succeed with `{ text, unknownOutcome: true }` when the tool itself cannot tell. A call with an unknown outcome is a
  failed call for the agent: no Report can show it as evidence.
- While a call of a tool has an unknown outcome on a Ticket and nobody settled it, haumea runs **no new call of
  that tool for that Ticket**, whatever its arguments and whatever the model asks: the agent reads
  `Not run: an earlier call of <tool> on this Ticket (call <id>) has an unknown outcome ...`, haumea itself
  sends the person an `attention` message that names the call, and the Ticket's `ready` Report is refused, so
  the work does not end as completed. The rule is by the tool, not by the arguments: a write that a model words
  anew is the same write. Calls of the tier `read` are not held back. The call is settled when the tool's
  `reconcile` answers (section 9), or when a person says what they found on the Ticket in the dashboard; the
  agent is told, and the tool runs again. A tool with `reconcile` so costs its team no wait.
- `run` reads the call's id from the service `ToolCall` (`(yield* ToolCall).id`). It is the id in the Journal, and a call that runs
  again after a restart has the same id. Only replay-safe reads run again, and only if still allowed. Recovery
  never repeats a write by calling `run`. For a cut write, use `reconcile` (section 9) to read whether it happened.
- `run` reads the Ticket of the call from the service `CurrentTicket`: `{ id, title, source }`, the same facts a hook gets.
  `source` is the id of the Source the request came from. They are facts to read, such as a key for the tool's
  own records; they give no handle on the Ticket. A call outside a Ticket has empty texts there, and `callTool`
  in a test gives `test-ticket`.
- `run` can succeed with `{ text, data }`: `data` is any JSON value, for a person. The host keeps it with the call's
  outcome, and the dashboard's Ticket history shows it. The model still reads only `text`, and no rule of the
  host reads `data`: it is never evidence. Written as JSON it has at most 20000 characters, and its texts are
  [redacted](015-plugin-trust.md#secret-redaction) as `text` is. Data over the limit, or data that is not JSON, is dropped with a
  warning in the log; the call keeps its text.
- `run` can run `yield* call.progress("3 of 10 hosts checked")` while it works, with `call` from `ToolCall`. A person who watches the Ticket in the
  dashboard reads the newest line, under the tool's name. It is a preview in memory: at most 500 characters,
  redacted, never stored, and gone when the call ends. Nothing decides by it. In a test, `run.progress` of
  `runTicket` has the lines. See the tested [fleet-check example](../examples/tools/fleet-check.mjs).
- There is no abort signal to pass along. When the run is interrupted, haumea stops, or the tool's deadline
  passes, the host interrupts the Effect of `run`: its finalizers run, and `Effect.tryPromise({ try: (signal) =>
  fetch(url, { signal }) })` aborts the signal it gave to a client that is no Effect. Cancellation does not
  prove that a remote write was prevented or undone.
- Set `timeoutSeconds` on the tool to change its deadline. It defaults to 120 seconds and must be positive and
  finite, including when converted to milliseconds. There is no config setting. A deadline returns
  `<tool> did not answer in time. Deadline passed after <seconds> seconds; its outcome is unknown`.
  A promise that ignores its signal can keep working after the deadline; its late answer cannot replace the result.
- `readOnly` is the tool's own claim. It gives no permission.

### 2.4 The rules of hooks

A hook's answer is checked when the hook runs, not at load: `haumea plugin check` cannot call a hook, so it
says `ok` for a hook that would answer a wrong value. A `toolCall` hook answers nothing, `{ deny: "why" }` or
`{ confirm: "why" }`, each with a text. Any other answer, such as `{ block: true }` or `{ deny: true }`,
refuses the call (a check that answered nonsense is not a check that passed), and the log and the agent read
which forms a hook may answer. In a test, `checkToolCall` and `guardToolCall` reject on such an answer:
`The toolCall hook of the plugin m6 answered an object with the keys block. A toolCall hook answers nothing
(the call goes on), { deny: "why" } or { confirm: "why" }.` Test each hook once to catch it before the first Ticket.

Rules:

- A hook can make haumea do less, never more. `toolCall` can refuse a call that the Policy allows. Nothing a hook
  answers lets a call run that the Policy denies: such a call reaches no hook.
- `toolCall` can also answer `{ confirm: "why" }`: the call then waits for a person, as a call of the tier
  `confirm` does, and the Approval card shows the reason with the plugin name. This makes a call harder, never easier: a `read` or `auto`
  call gets a question, and a call the Policy denies stays denied. On a path with nobody to ask (a poll of a watch,
  a read that runs again after a restart), such a call does not run. When one plugin asks for a person and another
  refuses, the refusal holds.
- `toolCall` runs before a person is asked to approve the call. So nobody approves a call that a hook refuses.
- A hook gets its own deep copy of the arguments (`event.call.args`). What a hook writes to it changes nothing:
  the tool runs with the arguments of the model, and the Approval card shows those, also when the hook writes
  to the copy later, while a person is asked.
- The agent reads the reason of a refusal as the result of the call. Write it for the agent: say what to do next.
- A `toolCall` hook that fails ([012](012-plugins.md), section 1.1) refuses the call. A check that broke is not a check that passed. The
  log has the [redacted cause](015-plugin-trust.md#secret-redaction). The agent reads the fixed text
  `A check of the plugin <name> failed, so <tool> does not run. Report blocked and say so.`
  The log is what haumea prints: the terminal of `haumea serve` or `haumea ask`, or `haumea service logs`. In a
  test it is the test's own output: look for the line `a plugin's toolCall hook failed`, which has what the hook
  threw. `runTicket` prints warnings and errors only, so that line is easy to find.
- Each `toolCall` and `toolResult` hook has a fixed deadline of 10 seconds. A `toolCall` hook that passes it refuses
  the call and logs the cause. A `toolResult` hook that fails or passes its deadline is logged, and the run goes on.
  A hook that returns an Effect is interrupted at its deadline.
- A hook sees every path that runs a guarded tool: the agent's call, a call inside a script or a helper, each poll
  of a watch, and a read that runs again after a restart. A poll that a hook refuses stops its watch, and the
  agent reads why.
- The hooks of the plugins run in the order of the plugins. The first refusal holds.
- Calls to haumea's own tools (`haumea_report`, `haumea_watch` and the others) do not pass these hooks.
  Guarded operations they request do. An outreach and a change of a Lesson are guarded calls, so `toolCall` sees them. A change of a
  Lesson runs no tool, so `toolResult` does not see it.

### 2.5 How a settings entry is decoded and listed

`haumea plugin set` writes `"pluginSettings": { "rota": { "token": "env:ROTA_TOKEN" } }` into the config. It
checks the entry against the plugin's own `settings` first, and writes nothing when the entry does not fit.
A nested key has dots (`retry.limit=3`). `haumea plugin unset rota token` removes a key, and
`haumea plugin settings rota` shows the entry, with each secret as `env:NAME`. The key of `pluginSettings` is
the declared plugin name, not its file path. Nested `env:NAME` and `env?:NAME` references resolve as in the rest
of the config, before the plugin decodes its entry. Never put a secret in `notes`. The host removes a secret that
it handed to a plugin from every text the plugin gives back: [015](015-plugin-trust.md), section 5, has the
whole rule.

The loader decodes the entry strictly: wrong values and extra keys stop startup before `make` runs. A missing
entry is `{}`. If the schema requires a key, startup stops with the plugin name, its `pluginSettings` entry and
the missing key. An all-optional schema can use an absent entry. `make` returns the parts themselves, at once:
a `make` that answers a promise or an Effect stops the load, with a sentence that says where the work belongs
(`layer` or `start`). The normal part checks still apply.

The settings are a service class: `class RotaSettings extends Settings<RotaSettings>()("rota", Schema.Struct({
... })) {}`, or in JavaScript `haumea.Settings()("rota", haumea.args({ ... }))` in place. Its first argument is
the plugin's name and the key of the entry. A part reads the decoded value with `yield* RotaSettings`; `make`
gets it as its argument. With `make`, no other part stands next to `settings`. A setting that is a secret can be
decoded with `Schema.RedactedFromValue(Schema.String)`: the value is then a `Redacted<string>`, which prints as
`<redacted>`, and a part reads the text with `Redacted.value(token)`. `Schema.Redacted(Schema.String)` does not
fit an entry: it expects a value that is redacted already. The host's own redaction of `env:` secrets does not
need it ([015](015-plugin-trust.md), section 5).

`haumea plugin list` can list the name without secrets. It does not run `make`, so it has no parts to show and
says `parts need settings; run haumea plugin check to see them`. `haumea plugin check` and `haumea doctor` resolve
the settings, run `make` and list the parts. `haumea help` lists a configured plugin's commands only when its
settings resolve; for a plugin that reads settings it says to run `haumea plugin check`, and the command itself
says which secret to store. A secret that is not set stops only the plugin whose settings name it: `haumea plugin
check` says so one time, on the line of that plugin.

### 2.6 Notes: a function, and the limits

`notes` can also be a function, for facts that change while haumea runs, such as who is on call or whether a
freeze is on: `notes: (ticket) => Effect.succeed("Alice is on call.")`. The host calls it each time it builds a Ticket's prompt
(at least once for each Assignment), with the Ticket's `id`, `title` and `source`, and puts the answer where
fixed notes go: under the same heading that calls them claims, and under the same limit. The function has two
seconds. One that fails, is late, answers no text, or brings the plugin's notes over the limit gives no note for
that prompt, with one warning in the log (`a plugin's notes were left out`); the Ticket goes on. Its text is
redacted as the plugin's other texts are. A note cannot allow a call or change a tier: it is text for the model,
and the Policy decides each call as before. See the tested [pirate example](../examples/agents/pirate.mjs), and
read the prompt a test gets in `run.system` ([012](012-plugins.md), section 6.1).

Fixed notes must be text. A plugin can add at most 2000 characters, including line breaks. The loader refuses longer
text, with the plugin's name. If one plugin returns several parts, their notes are joined with a line break and
the combined text has the same limit. A missing or empty combined notes string adds no section.

### 2.7 What a command reads

`haumea rota platform` runs it. `run` gets the words; the service `CurrentCommand` has `say`, `words`, `env`,
`cwd`, `config` (the config file) and `dataDir` (the plugin's own data directory, section 2.2). The name starts
with a lower case letter and has at most 32 characters: lower case letters, digits and `-`, and it cannot be a
command of haumea itself: such a plugin stops `haumea serve` too, not only the command line. A `run` that fails
prints the error's message, and the command ends with code 1. `haumea help` lists the commands of the plugins.

`secrets` reads the setup's secrets file with the environment over it, as `haumea serve` does. An
environment value wins. `env` stays the original environment. These reads change no file.
`settings(sourceId)` answers that Source's raw settings with nested `env:` references resolved from
`secrets`, or `undefined` when the Source or its settings are absent. It does not decode the kind's settings
schema. Missing required secrets throw an error that names the missing keys; absent `env?:` values are left out.
Only the requested Source's settings are resolved by this method. Command dispatch resolves the whole
`pluginSettings` map first; a missing required secret there can still stop the command. A command does not run
the plugin's `start`. The plugin's Layer is built for the command's one run and closed after it, unless the
command says `layer: false` (section 3). What a command says or fails with passes the
[command's redactor](015-plugin-trust.md#secret-redaction), which knows every `env:` reference of the config and
every stored secret, because a command can read them all.

```js
run: () =>
    Effect.gen(function* () {
        const command = yield* haumea.CurrentCommand;
        const settings = command.settings("oncall");
        const token = command.secrets["ONCALL_SECRET"];

        yield* command.say(`${settings === undefined ? "no" : "a"} Source, ${token === undefined ? "no" : "a"} secret`);
    }),
```

### 2.8 A Source kind

The person who runs `haumea source add` reads what the command wrote, and can change it. A kind without `setup`
gets empty settings and the default `events.unlistedUnaddressed: "inferred"` admission entry.
Supply `setup` with an empty admission map when new instances must accept nothing by default. `haumea doctor` reports missing required settings when it loads the instance.
The route of `haumea.source` is `POST /sources/<id>`, or the kind's own `route: { path, methods }`.
[009](009-sources.md), sections 1.2 to 1.6, are the reference of `haumea.source`: every field, the provider's own
request signature (`verify`), each answer of `receive`, approvals with buttons, rows, `binds`, message length and
failed sends, with a worked chat provider. [009](009-sources.md), section 1.7, tells when `haumea.defineSource` is needed.
The guide to `setup` is [012](012-plugins.md), section 5. See [pager.mjs](../examples/sources/pager.mjs) and its
[test](../examples/sources/pager.test.ts) for a complete setup and route.

The fields of `haumea.source` are `kind`, `description`, `setup`, `settings`, `secret`, `verify`, `receive`,
`send`, `buttons`, `maxChars`, `rows`, `binds`, `notes` and `route`: the loader refuses any other, and names
these. They are in [009](009-sources.md), sections 1.2 to 1.6. `respond`, `closed`, `reopened` and `approval`
are no fields of the definition: they are answers of `receive` (009, section 1.2).
Section 11 has the helpers of the full contract.

`binds: (event) => thread | undefined` gets the event as `receive` answered it, after the host read it:
`{ id, thread, text, actor: { id, human, name }, addressed, row, observed, signal, meta, replyTo }`. It is not
the Trigger: `thread` and `id` are the kind's own, without the instance id in front. Answer the thread for the
event whose work the thread's close ends, and nothing for every other event:

```js
// An incident kind: the work an incident starts ends when the incident is resolved. A person's question on
// the incident is ordinary work: it ends with its answer.
binds: (event) =>
    event.signal === "failing" && event.meta?.type === "incident.opened"
        ? event.thread
        : undefined,
```

`binds: (event) => event.thread` binds every event. It is right only where every piece of work on a thread
should wait for the thread to close, such as a pull request. A Ticket opened by a message that came after the
thread closed owns nothing: the host does not bind a thread whose close it already has (and no `reopened`
since), so such a Ticket ends with its own work (009, section 1.5).

### 2.9 What a function returns, and what it gets

Every function that haumea calls returns an Effect ([012](012-plugins.md), section 1.1): a tool's `run` and
`reconcile`, the hooks, a command's `run`, a model's `generate` (an Effect or a Stream), a simple Source's
`verify`, `receive`, `send` and `poll.run`, and the functions of `notes`, `status`, a panel's `render` and a
skill's `text`. What each Effect can require is in section 16.2.

These return a value, at once: the plugin's default export and `make` of `haumea.configure` (they declare the
parts), a Source's `setup`, `secret` and `binds`, the readers of `haumea.hmac` (`payload`, `signature`,
`timestamp`), and `defineSource.make`. The full Source contract uses Effect for routes, intake and delivery
([009](009-sources.md), section 1.1).

A function that returns a plain value or a promise is refused: by the compiler, at load for an `async`
function, and else at its first run, where it fails closed (section 14). No function receives the Engine, the
Store or the Policy. This is not a sandbox: [015](015-plugin-trust.md), section 1, describes the process access
of a plugin. A plugin package can import `effect` itself; it must be the version haumea runs on, so name it as a
peer dependency.

### 2.10 The starter of `haumea plugin new`

`haumea plugin new <name>` writes a starter file into `plugins/` next to the selected config: a Source and a tool, or the
parts you name (`--tool`, `--hook`, `--command`, `--source`). `--ts` writes TypeScript; haumea loads a `.ts` file as
it is, with no build. It writes a test next to the starter too, `plugins/<name>.test.mjs` (or `.test.ts`), with one
test for each part: `haumea plugin test <name>` runs it ([012](012-plugins.md), section 6). haumea does not pick up a file of `plugins/` whose
name ends in `.test.mjs`, `.test.js` or `.test.ts` as a plugin. The command never replaces a file. The starter name begins with a lower case letter
and has at most 32 characters: lower case letters, digits and `-`. Package starters use TypeScript and do
not accept the single-file part flags.

Each starter is in the one form: its functions return Effects, and its test uses `effectTest` on Node's runner.
The default is a `.mjs` file with `// @ts-check`.

`haumea plugin new <name> --service` writes a larger starter, always in TypeScript: `plugins/<name>.ts` has one
service (`Greeter`) in a Layer, one tagged error (`NobodyNamed`) and one `readOnly` tool that uses both;
`plugins/<name>.test.ts` has three tests: the tool with the plugin's own Layer, with a fake Layer through
`startPlugin(loaded, { layer })`, and the declared failure through `runTool` and `Effect.flip`.
`haumea plugin test <name>` runs them with nothing installed. It takes no `--tool`, `--hook`, `--command` or
`--source`. `--service --package [directory]` writes the same plugin as a package, with its test on Vitest.

It also writes `jsconfig.json` next to the selected config, so that an editor checks the plugin files against the
types of the haumea that is installed, with nothing to install: a tool without `description` shows as an error
while you type. It covers the test files too. `haumea plugin types` writes that file again, such as after you moved haumea. It adds missing defaults and refreshes its
type paths: `@haumea/core/plugin`, `@haumea/core/testing`, and `effect` with `effect/*` (the copy haumea runs). It preserves other existing options. A file with comments or trailing commas stays unchanged.

`haumea plugin new <name> --package [directory]` writes a standalone package in the given directory, or `<name>`
under the current directory. It includes a tool, a Source with `setup`, a test using `@haumea/core/testing`, a
TypeScript config, and a README. Run `npm install`, `npm run typecheck`, `npm test`, and `npm run build` there.
The package names `@haumea/core` and `effect` as peer dependencies and has the `haumea` keyword. To try it in a
home before you publish it, run `haumea plugin add <folder>`: haumea installs a copy of the folder as it is now
(build it first: a folder without its built entry is refused). The install takes no peer: haumea gives
`@haumea/core` and `effect` itself, so no registry needs to have them ([015](015-plugin-trust.md), section 6). After a change, `haumea plugin update <name>` installs it again. Its README tells how to
publish it; `haumea plugin add <name>` then installs it from the registry.

The single-file starter's `--source` part has `setup` too: it writes an `env:<PREFIX>_SECRET` reference, an empty
admission policy, and the next step for the person who adds the Source.

`haumea plugin test` runs `node --test` on the test files of `plugins/`, and makes `@haumea/core/testing` and `@haumea/core/plugin`
resolve to the haumea that is installed. The home needs no `package.json` entry and no `node_modules`. It prints
what Node's runner prints and ends with code 0 only when every test passed. haumea does not pick up a `.test.` file
of `plugins/` as a plugin. A plain `node plugins/rota.test.mjs` does not work: only `haumea plugin test` knows where haumea is.

## 3 API version and plugin lifetime

Set `api: 1` in `haumea.plugin` to name the API your plugin was written for. The loader refuses a different
version before serving starts. Its error names your version and the host's version. Without `api`, the plugin
uses the current version. `haumea.apiVersion` and the export `PLUGIN_API_VERSION` give that number.

A plugin has one scope in a serving process. haumea builds the plugin's `layer` in it, then runs `start` in it,
before a Source or a tool can use the client. Section 16.3 has the table of when the Layer is built and closed
in each process, and the deadlines.

`start` is an Effect, not a function: `start: Effect.acquireRelease(open, close)`, or
`start: Effect.forkScoped(loop)` for work that lasts as long as serving. What it acquires is released when the
scope closes, at shutdown, the last one first. There is no stop to return. `haumea serve`, `haumea dev`,
`haumea ask` and `runTicket` run it. Loading the plugin for `plugin list`, `help` or `doctor` does not, and a
command does not either.

A Layer or a start that fails, dies, is interrupted or exceeds 30 seconds stops startup:
`The plugin rota did not start: its Layer failed: ...` or `its start failed: ...`, with the plugin's secrets
replaced. The scopes of the plugins that already started are closed. A finalizer that fails or exceeds five
seconds is logged with the plugin's name; the other finalizers still run. A deadline cannot stop blocking
JavaScript or undo an external request.

### 3.1 Why a serving haumea does not swap its plugins

A serving haumea does not swap its plugins in place, and `haumea serve` does not watch files. After you add,
remove or update a plugin of a haumea that runs under `haumea serve` or as a service, start it again. The
reasons:

- A serving process holds the plugins in many places that are built one time at its start: the hooks as the
  call gates of every tool call, the Source kinds and their routes, the notes and skills of the prompt, the
  models of the roles, and each client that a plugin's `start` opened. A swap that missed one of them would
  leave a hook of the old set deciding calls, or run two clients.
- Node keeps every module it imported. A second import of a changed file in the same process gives the old code
  again. So a process cannot read the new plugins reliably.
- A restart is safe by design: every accepted piece of work has a durable owner, a session binds again from
  the Journal, and the restart rule repairs a cut call (a read runs again, a write is looked up or goes to a
  person).

For host code, `reloadPlugins(options)` of `@haumea/core/plugins/load.ts` is the check as a value: it loads the
plugins again and answers `{ _tag: "Loaded", plugins }` or `{ _tag: "Failed", faults }`, and it touches nothing
of a running set. Run it in a new process to see edited files.

## 4 Status rows

Add `status: () => Effect.succeed([{ label: "Queue depth", value: "3" }])` to `haumea.plugin` to show text in
Settings → Plugins. Each row has `label: string` and `value: string`; the type `PluginStatusRow` is exported by
`@haumea/core/plugin`. The function returns an Effect of the rows, which can read the plugin's services, and
must only read state.
The host waits at most five seconds, then shows `Status: Failed` if the function fails or times out and logs the
[redacted cause](015-plugin-trust.md#secret-redaction). It also refuses rows whose label or value is not text. The host redacts both the label and value
with the [same four-character env rule](015-plugin-trust.md#secret-redaction) before it cuts the text. Across all parts of one plugin, it keeps
the first 12 rows and cuts each row to 200 characters in total, label first, then value. Status text gives
no permission and adds no tool. In a test, `readStatus(plugin)` answers the rows as the dashboard shows them, and
`haumea plugin check` reads the status once ([012](012-plugins.md), section 6).

## 5 Named helper agents

Add `agents` when a repeated reading task needs its own instructions or fewer tools:

```js
haumea.plugin({
    agents: [
        {
            name: "status-reader",
            description: "Read service status and explain failures.",
            prompt: "Compare the service status results. Name each failing service.",
            tools: ["status_*"],
        },
    ],
});
```

The worker calls `haumea_delegate({ agent: "status-reader", brief: "Check checkout." })`.
Its tool description lists the names and descriptions. An unknown name returns an error with at most 20 choices.
Omit `agent` to use the existing generic helper. Names use only lower case letters, digits and `-`,
and must be unique across plugins. Each name has at most 64 characters; each description has at most 1024.
A setup can load at most 32 agent kinds. Their catalog shares the 16384-character limit with skills below.
A prompt has at most 8000 characters. Packages can import the
`PluginAgent` type from `@haumea/core/plugin`.

`tools` is optional. Its patterns use the same glob form as the Policy's tool rules (`*` matches any text).
It narrows the session's tools: `[]` gives the helper no tools; omission keeps all non-host tools.
A pattern cannot add a missing tool or a host tool. Every call still passes the session's hooks,
tool guard and Journal. The intended job is bounded reading: do not delegate a change that needs approval.
That instruction is not a read-only filter. The host does not filter tools by tier; a matching write can run
only if the parent's current Mandate, Policy and any required Approval allow it. Use read-tool patterns for a
reader. A helper has no host tools: it cannot Report for the Ticket, reach out, or start another helper.
The host appends its fixed helper rules after the kind's prompt. A plugin cannot replace them.

`haumea plugin list` and Settings → Plugins show agent names. See the runnable
[log-searcher example](../examples/agents/log-searcher-agent.mjs) and its
[Ticket tests](../examples/agents/log-searcher-agent.test.ts).

## 6 Skills

A skill is a named instruction document. Add one with
`haumea.plugin({ skills: [{ name: "alert-triage", description: "Check alerts before escalation.", text: "Read the alert and its time range first." }] })`.
`PluginSkill` is exported by `@haumea/core/plugin`. Names contain only lower case letters, digits and `-`.
Names must be unique across all plugins and home skills and have at most 64 characters. A clash stops startup.
Each text can have at most 20000 characters; a description must be nonempty and at most 1024 characters.
A setup can load at most 64 skills, including home skills. The rendered skill and agent catalogs, including
their headings and line separators, have a combined limit of 16384 characters. Exceeding a field, count or
catalog limit stops startup with a message naming the plugin and the limit.

The worker prompt lists only each name and its one-line description. When needed, the model reads the full
text with `haumea_skill({ name: "alert-triage" })`. This read-only host tool is offered only when skills exist.
An unknown name returns an error with at most 20 available names. A skill is guidance and gives no permission:
it cannot change a tool's tier or let a call pass without a Policy rule.

A skill's `text` can be a function of nothing: `text: () => readFileSync(runbook, "utf8")`. The host calls it
when an agent asks for the skill, so the text is the one of that moment. It has five seconds and the same
20000-character limit. When it fails, is late or answers no text, the agent reads
`The skill "<name>" cannot be read now. Go on without it, and say so in your Report.`, and the cause is in the
log. `readSkill(plugin, name)` of the testing entry reads a skill as the agent does.

No plugin is needed for a home skill. Put `SKILL.md` in `skills/<name>/` next to the config file:

```markdown
---
name: alert-triage
description: Check alerts before escalation.
---

Read the alert and its time range first.
```

The header uses YAML front matter from the Agent Skills format. The text after the header is the skill's
instruction text and has the same 20000-character limit. Extra header fields, including `allowed-tools`,
grant no permission. Invalid skill files stop startup; directories without `SKILL.md` are skipped.
The scan reads direct child directories of `skills/`. Restart to load changes.
`haumea plugin list` shows skill names (home documents appear as `home skills`), and `haumea doctor` counts them.
See the tested [runbook-skill example](../examples/agents/runbook-skill.mjs).

## 7 Dashboard panels

`status` is the short form of one `rows` block. Its existing limits above still apply.
For a larger view, add `panels: [{ id, title, render, pin: true }]` to `haumea.plugin`.
`id` is unique within the plugin; another plugin can use the same id. `title` names the card.
Both are nonempty strings of at most 200 characters. Omit `pin` or set it to `false` to show the
panel only in Settings → Plugins. With `pin: true`, it also appears on Overview, in a section under the activity.
`PluginPanel`, `PanelBlock` and `PanelDocument` are type exports of `@haumea/core/plugin`.

```ts
haumea.plugin({
    panels: [
        {
            id: "queue",
            title: "Queue health",
            pin: true,
            render: () =>
                Effect.sync(() => [
                    { kind: "text", text: "Ready for work." },
                    { kind: "meter", label: "Capacity", value: 3, max: 10 },
                ]),
        },
    ],
});
```

`render()` returns an Effect of a list of blocks. The Effect can read the plugin's services and must only read
state. The host gives each request a five-second deadline.

| Kind    | Fields                                                                            |
| ------- | --------------------------------------------------------------------------------- |
| `text`  | `text: string`                                                                    |
| `rows`  | `rows: [{ label: string, value: string }]`                                        |
| `table` | `columns: string[]`, `rows: string[][]`; one cell per column                      |
| `meter` | `label: string`, finite numbers `value` and `max`; `0 <= value <= max`, `max > 0` |
| `link`  | `label: string`, `href: string`; an absolute HTTP or HTTPS URL                    |
| `frame` | `html: string`, a whole HTML document; optional `height` in pixels, and `data`    |

The host checks the document with a strict Schema. It refuses unknown fields and block kinds,
more than 12 blocks, more than 50 rows in a rows or table block, or more than 8 table columns.
A table needs at least one column. The host redacts every text field with the [plugin redactor](015-plugin-trust.md#secret-redaction),
then cuts each displayed string to 200 characters. A URL must have at most 200 characters;
if its literal text or a decoded host, path, query key or value, fragment or userinfo contains a secret,
the host replaces the link with plain text and `(link hidden)`.
The [same rule](015-plugin-trust.md#secret-redaction) redacts panel ids and titles too. Invalid documents, failures and timeouts show `Panel failed.`;
the [redacted log](015-plugin-trust.md#secret-redaction) names the panel and the invalid field's place.

You do not need the dashboard to find a wrong block. `renderPanel(plugin, id)` from `@haumea/core/testing` answers
the blocks as the dashboard gets them, or throws with the place: `The panel "queue" of the plugin rota is not
valid: block [0] has the kind "chart", which does not exist. Use text, rows, table, meter, link or frame.`
`haumea plugin check` renders each panel and reads the status once, with a two-second deadline. An invalid
document fails the check. A render that throws or is late is a note, `could not render: <cause>`, and no failure:
a panel may need a service that only the serving process has.

Each panel has its own guarded GET request, so a slow panel does not hold other panels.
The page polls every 20 seconds in Plugins and every 5 seconds on Overview, with the usage card.
Blocks other than `frame` are plain text, without HTML, scripts or markdown. Links open in a new tab with
`rel="noopener noreferrer"`. No block calls a tool or changes the Policy. Panels grant no authority.
See the [complete example](../examples/panels/queue-panels.mjs) and its
[test](../examples/panels/queue-panels.test.ts).

### 7.1 A frame: the plugin's own component

Use `{ kind: "frame", html, height }` for a view the other blocks cannot draw, such as a chart. `html` is a
whole HTML document as a string of at most 200,000 characters. `height` is a whole number of pixels from 80
to 800; the default is 320. The [frame example](../examples/panels/frame-chart.mjs) draws a bar chart as
inline SVG with a script inside the frame ([test](../examples/panels/frame-chart.test.ts)).

The dashboard never puts this HTML into its own page. The panel's answer holds only an address,
`/api/plugin-frame?plugin=<index>&panel=<index>&block=<index>&v=<name of the text>`. The dashboard loads it in
`<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" loading="lazy">`, with the panel's title.
The sandbox has `allow-scripts` and nothing else. This is what keeps the frame apart:

- The document gets an origin of its own. It cannot read the dashboard's DOM, cookies or storage.
- It cannot call the dashboard's API as the operator. A request from it carries the origin `null`, and the
  dashboard's guard refuses that origin.
- Without `allow-forms`, `allow-popups` and `allow-top-navigation` it cannot send a form, open a window or
  replace the dashboard.
- The host writes the start of the document itself and puts
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">`
  first in `<head>`. It sends the same policy as a header, with `sandbox allow-scripts`. So the document can
  fetch or post nothing on a network and load no remote script, style, image or font. Inline scripts, inline
  styles and `data:` images work.
- The HTML passes the [plugin redactor](015-plugin-trust.md#secret-redaction) before the host serves it. It is not cut.

To serve the document the host calls `render()` again, with the same five-second deadline. A text that
changed gets a new address, and the dashboard loads the frame again. A frame that is missing, or whose panel
failed, answers 404 with no text.

One thing the policy does not stop: a script or a link can send the frame itself to another address. That
request can carry text that is in the document. It cannot read the answer, and a GET changes nothing on the
dashboard. So escape every text you did not write before you put it into the HTML, as the example does.

### 7.2 What a frame can read from the dashboard

A frame can read the dashboard's state. It can say nothing back. Add `data` to the block with the views it
needs: `{ kind: "frame", html, data: ["tickets"] }`. The host refuses any other name. After the frame loads,
and at each refresh of the dashboard's own reads (every three seconds), the page posts one message to it:
`{ type: "haumea:data", version: 1, data: { overview?, tickets?, health? } }`.

| View       | What `data` holds for it                                                                     |
| ---------- | -------------------------------------------------------------------------------------------- |
| `overview` | `{ open, person, worker, event, ended }`: how many Tickets are open, wait on each, and ended |
| `tickets`  | The open Tickets: `[{ id, title, state, source, updatedAt }]`                                |
| `health`   | `[{ name, state }]`: each background loop, and `ok`, `degraded` or `error`                   |

A Ticket's `state` is who it waits on (`person`, `worker`, `event` or `none`), or `ended`. `source` is the
id of the Source of its first Thread. `updatedAt` is an ISO time, or `""`. The message holds only the views
the block named, and only these fields: no message text, no Report text, no tool arguments and nothing of
the Policy. The type `FrameMessage` in `apps/web/src/lib/api/frame-message.ts` is the whole contract; a
change that removes a field gets a new `version`. Listen in the frame's script:

```js
window.addEventListener("message", (e) => {
    if (e.data?.type === "haumea:data") render(e.data.data);
});
```

The channel has one direction. The dashboard registers no `message` listener, so a frame cannot ask it to
do anything. A frame without `data` receives nothing: its values are only what `render()` wrote into the
HTML. The page posts with the target origin `*`, because a sandboxed frame has an opaque origin and no other
target can name it; the dashboard's own policy keeps the frame on documents of this host. A frame that
received values can send them away only by navigating itself, as described above. The plugin already runs
in the server process and can read the same state there, so the feed gives it nothing it did not have.
The [feed example](../examples/panels/frame-tickets.mjs) draws open Tickets by Source as bars
([test](../examples/panels/frame-tickets.test.ts)).

The host serves the document from its own address and not as inline `srcdoc`. An inline document would
inherit the dashboard's own Content-Security-Policy, which allows no inline script, so its scripts would not run.

## 8 Models

Add `models` to give an OpenAI-compatible endpoint a name. For example, use settings to supply its key:

```js
export default (haumea) =>
    haumea.configure({
        settings: haumea.Settings()(
            "inference",
            haumea.Schema.Struct({ key: haumea.Schema.String })
        ),
        make: ({ key }) =>
            haumea.plugin({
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

Set `pluginSettings.inference.key` to `"env:MODEL_KEY"` and store it with `haumea secret set MODEL_KEY`.
Set `models.worker` or `models.assessor` to `"plugin:private"` to select this endpoint and its `model` id.
`assessment.model` accepts the same selector and overrides `models.assessor`. A plain model id keeps using
`models.url` and `models.apiKey`. The main endpoint fields remain required in the config.

`name`, `url` and `model` are required. `apiKey` and `headers` are optional. Names start with a letter or digit
and use letters, digits, `.`, `_` or `-`. They must be unique across plugins. A missing selected name stops
startup and lists the available names. Packages can import the `PluginModel` type from `@haumea/core/plugin`.
`haumea plugin list` lists model names for loaded parts; configured plugins need settings before their parts
can be listed. `haumea doctor` resolves settings and shows each role's address with its path, with credentials replaced
and no userinfo, query or fragment; a piece of the path that looks like a token is hidden.

Keys and header values are sent only as HTTP headers. Read a key from the plugin's settings and put it behind an
`env:` reference of the config: the host then removes it from the plugin's texts, and from the text and the
failures of the endpoint that is sent it. A plain key or header value is ordinary text. The host never rewrites
a tool call of the response ([secret redaction](015-plugin-trust.md#secret-redaction)).
The usage meter still counts by `worker`
and `assessor`, and the usual request retries and timeouts apply. An endpoint grants no tool tier or Policy
permission. Every tool call still passes the same host checks.

The runnable [model example](../examples/models/README.md) includes a config, missing-name checks and response
redaction tests with a fake HTTP client. No paid model runs in its tests.

### 8.1 A custom model

Use the second form of an entry when your provider does not speak the OpenAI-compatible API. Give a `name` and a
`generate` function in place of `url` and `model`. The host calls `generate` for each model request:

```js
import { Effect } from "effect";

export default (haumea) =>
    haumea.plugin({
        models: [
            haumea.model({
                name: "rules",
                generate: ({ system, messages, tools }) =>
                    Effect.tryPromise(async (signal) => {
                        const reply = await myProvider(
                            { system, messages, tools },
                            { signal }
                        );

                        return {
                            text: reply.text,
                            usage: {
                                inputTokens: reply.in,
                                outputTokens: reply.out,
                            },
                        };
                    }),
            }),
        ],
    });
```

A role selects it the same way: `"plugin:rules"`. `generate` returns an Effect of the response, or a Stream of
its pieces: `{ text: "..." }` pieces, which a person who watches the Ticket reads at once, and at the end the
`toolCalls` and the `usage`.

| Request field | What it holds                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------- |
| `system`      | The system prompt as one string.                                                                  |
| `messages`    | The history in order. Each message is one of the three forms below.                               |
| `tools`       | The tools the model may call: `{ name, description, parameters }`. `parameters` is a JSON Schema. |

A message is `{ role: "user", text }`, `{ role: "assistant", text, toolCalls }` or `{ role: "tool", results }`.
A tool call is `{ id, name, arguments }` and a result is `{ id, name, text, isError }` with the id of its call.

There is no abort signal in the request: at the request timeout and when the host stops the run, the Effect is
interrupted, and `Effect.tryPromise` aborts the signal it gave.

Succeed with `{ text?, toolCalls?, usage? }`. `toolCalls` has the same form as in the history: `id` and `name` are
strings and `arguments` is one JSON object. `usage` is `{ inputTokens?, outputTokens? }` in whole numbers; leave it
out when you do not know it. The host checks the answer. An answer with a wrong or unknown field is a failed model
request, and the failure names the model. The host tries a failed request again as it does for an endpoint, and it
does the same when `generate` fails or does not answer in time.

The text of a Stream's pieces is a preview only, redacted as the answer is: the host uses the whole answer.

The same rules as for an endpoint hold. The usage counts under `worker` or `assessor`. Its text and its failures
are redacted for the secrets of the plugin that defines the model; its tool calls pass as it gave them. A custom model grants no tool tier or Policy permission: the tool calls it
answers pass the same host checks. `haumea doctor` shows such a role as `custom`, because it has no host.
The types `CustomModel`, `ModelRequest` and `ModelResponse` come from `@haumea/core/plugin`.
The [echo model](../examples/models/echo-model.ts) is a runnable example with rules in place of a provider.

When `generate` fails or throws, the host logs a warning `a plugin's model failed` with the plugin's name, the model's
name and the cause, with the plugin's secrets replaced. The health entry of the role (`model: worker`) has a
short form of the same cause: `The model claude of the plugin private-llm failed: The endpoint answered 401:
authentication_error: invalid x-api-key.` `haumea doctor` sends one small request through each role's model, a
plugin's model included, and prints that sentence when it fails.

To test a model, call it as the host does, with `askModel` of the testing entry:

```ts
Effect.gen(function* () {
    const answer = yield* askModel(plugin, "claude", {
        system: "Be brief.",
        messages: [{ role: "user", text: "Who is on call?" }],
        tools: [
            {
                name: "rota_on_call",
                description: "Who is on call.",
                parameters: { type: "object" },
            },
        ],
    });
    // { text, toolCalls, usage }
});
```

`generate` gets the plain request through the host's adapter, its answer is checked against the response
contract, and its text is redacted. A model that fails, is late or answers what the host cannot use fails
the Effect with the sentence above. Offer in `tools` every tool the model may call: the host refuses an answer
that calls a tool it did not offer. Stub `fetch` in the test for a model that calls an endpoint with it.

### 8.2 An adapter for a known wire format

An adapter is a function that answers a `generate` for one wire format, so a plugin gives only an address, a key
and a model name. haumea has one, for the anthropic-messages format (one `POST` to `<url>/v1/messages`):

```js
models: [
    haumea.model({
        name: "claude",
        generate: haumea.adapters.anthropicMessages({ url, apiKey, model }),
    }),
],
```

It takes `{ url, apiKey, model }`, and `maxTokens` (default 16000), `version` (the `anthropic-version` header,
default `2026-10-21`) and `headers` when needed. It sends the system text, the history and the tools, reads the
text, the tool calls and the token counts of the answer, and aborts its `fetch` when the host interrupts it. It does
not stream, and it sends no thinking blocks back. A failed request throws the endpoint's own words
(`The endpoint answered 401: authentication_error: ...`) as a failure; a refusal and an answer cut at the token limit fail too.
See the tested [messages-model example](../examples/models/messages-model.mjs).

To write an adapter for another format, copy its two pure halves from
[`anthropic-messages.ts`](../packages/core/src/plugins/models/formats/anthropic-messages.ts): a function from haumea's
plain request to the request body, and a function from a response body to `{ text, toolCalls, usage }`. Test
both against bodies you recorded or wrote from the format's public description, with no network, and test the
whole `generate` with `askModel` and a stubbed `fetch`. `@haumea/core/plugin` exports the two halves of this
adapter (`anthropicMessagesBody`, `anthropicMessagesAnswer`) as the example.

### 8.3 A model written as rules

A real model reads the prompt and knows what to do. A model you write as rules must itself speak to the host
as its role does:

- As the assessor, each request offers the tool `orchestrator_decide`, and the last message holds one or more
  cards with a line `card_id: <id>`. Call the tool once for each card, with `card_id`, `decision` (`accept`,
  `chat`, `ignore`, `attach` or `stop`), and for an `accept` a `title`, a `scope` and a `reason`. A model that
  answers text only decides nothing, and the Eval fails with `The orchestrator did not decide the candidate.`
- As the worker, each request offers `haumea_report` beside the other tools. A person gets an answer only
  through a call of it: `{ state: "ready", text }`, with `evidence` when the Ticket called a tool ([012](012-plugins.md), section 6.1).
- After a tool result, answer text with no tool call to end the turn.
- A line that a person wrote starts with `> ` in a message; the host writes the other lines.

The [rule table model](../examples/models/local-model.mjs) does this for both roles in a hundred lines. The
rule model of `haumea ask --offline` is the export `offlineModel` of `@haumea/core/testing`.

## 9 Tool reconciliation

A tool may also define `reconcile: (args) => Effect of "done" | "not done" | undefined`:

- After a restart, haumea calls it for an intent that is not replay-safe and has no saved result, or whose stop
  left an unchecked interrupted outcome. It also calls it, the next time the Ticket's calls are recovered, for a
  write that ended with an unknown outcome while haumea ran (a failure the tool did not classify, a deadline, a
  lost answer) and that no person has checked yet. It gets the same arguments, decoded by `parameters`, and the same
  `ToolCall.id` as `run`.
- The author must make `reconcile` read only. It must never run or repeat the write. The host cannot prove this.
- `reconcile` runs in a new process: the plugin was loaded again, and every variable of the old process is gone.
  A record of the write must live outside the process, in the system that was written to or in a file. A map in
  the plugin's memory answers nothing after a restart, and the outcome stays unknown.
  Use the call id to look up the write in the external system. Answer `not done` only if you can prove it did not
  happen; a missing record alone may not prove that.
- `done` becomes a success text that says the host confirmed the call after a restart. `not done` becomes an
  error text that says it did not happen and the agent may call again. The host saves this answer in the Journal,
  then marks any uncertain entry for the call checked on the Ticket. The saved text says the tool's `reconcile`
  confirmed it. A stop may have recorded uncertainty first; its entry stays as a checked record.
- `undefined`, invalid arguments, a failure, or the tool's `timeoutSeconds` deadline leaves the outcome unknown,
  recorded on the Ticket for a person. A `reconcile` that returns no Effect leaves it unknown too.
- The current Policy must give the tool a tier other than `deny`, the Ticket's Mandate must still hold, and the
  before-call hooks must not refuse it. The hooks get the event with `purpose: "reconcile"`. The host checks the
  Policy and Mandate again after the hooks, immediately before the lookup. A refusal (`{ deny }`,
  `ToolCallDenied`, a hook that fails) leaves the original write's outcome unknown, and the log says
  `reconcile of <tool> was not asked: ...`. A hook that asks for confirmation (`{ confirm }`,
  `ConfirmationRequired`) does not stop the lookup, and neither does the tier `confirm`: the write is not run
  again, the lookup only reads, and so nobody is asked.
- The host saves the result in the Journal before repairing the transcript. A later restart uses that result
  without calling `reconcile` again. If a crash left the Ticket entry unchecked, the next recovery uses the saved
  answer to mark it checked, including a call inside a script with no transcript entry. Halt and recovery share
  one outcome owner per Ticket, so a late halt cannot overwrite the answer or add an unchecked entry for it.
  A crash before the result is saved can cause this read to run again.

## 10 The activity feed

Add `hooks: { activity: (entry) => console.log(entry.kind, entry.id, entry.text) }` to watch what haumea
stored. Every `ActivityEntry` has `id` (stable for one event), `at` (epoch milliseconds), `kind`, `state`,
`title` and `text`. Long text is shortened as it is on the dashboard.

| Kind        | When                                         | `state`                                                     | Other fields                                                             |
| ----------- | -------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------ |
| `decision`  | A message was judged.                        | The Decision's kind.                                        | `title`: the message. `text`: the reason. `actor`, `source`, `ticketId`. |
| `report`    | A Ticket reported.                           | The Report's state.                                         | `title`: the Ticket's title. `text`: the Report. `ticketId`.             |
| `ended`     | A Ticket ended.                              | The outcome.                                                | `title`, `ticketId`. `text`: who ended it.                               |
| `opened`    | A Ticket was opened.                         | `explicit` or `inferred`.                                   | `title`, `ticketId`. `text`: the scope. `actor`: who asked. `source`.    |
| `approval`  | An Approval was asked, and again at its end. | `asked`, then `approve`, `deny`, `timeout` or `superseded`. | `title`: the Ticket's title. `ticketId`, `tool`. Never the arguments.    |
| `uncertain` | A call's outcome is unknown.                 | `unknown`.                                                  | `title`, `ticketId`, `tool`, `callId`.                                   |

The ids are `<ticket>:opened`, `<approval>:approval:asked`, `<approval>:approval:answered` and
`<ticket>:uncertain:<call>`. An Approval is `superseded` when its wait was cut by a restart or by the end of
its run. Approval entries come from the durable Approval record, which keeps the times since this version; the
other two come from the Ticket record. The dashboard's own activity list still shows `decision`, `report`
and `ended` only: it has its own views for Approvals that wait and for calls nobody checked.

This is a best-effort notice for metrics, audits and chat-ops, not durable delivery or a complete audit log.
A supervised background fiber reads Decisions, Tickets and Approvals through indexed activity times, in pages of at most
200 records until each read returns an empty page. The feed handles every record in a page before reading the
next; it holds at most one Store page. Both adapters order pages by time, then by the UTF-8 bytes of the
record id. A Ticket's indexed time is its newest opening, Report, unknown outcome or end; an Approval's is
its end, or the time it was asked. The next page starts after the last time and
id of the earlier page, so equal times cannot skip records. The feed handles Decision pages first, then
Ticket pages, then Approval pages; it does not sort all notices across the pass. The fiber waits three seconds after each pass.
Old history does not take part in each scan. A changed Ticket still requires reading its record.
No activity hook means no polling work.

Each plugin has its own queue of 200 waiting entries and its own delivery fiber. A slow plugin does not delay
other plugins. When a queue fills, the feed drops its oldest waiting entry to make room for the newest one.
Once a minute, each queue that dropped entries logs one warning with the plugin name and the count dropped
since its last warning. Each hook runs through the same handling as [012](012-plugins.md), section 1.1, with a five-second timeout.
A failure or timeout is logged. A timeout interrupts the hook's Effect; it cannot undo an external request or
stop blocking JavaScript. The feed does not retry failed, timed-out or dropped notices.

The feed accepts only entries whose `at` is at or after the process start time. Future-dated entries wait
until their time arrives. A successful pass advances the cursor to the time the pass began. Every pass also
reads the last ten seconds before that cursor, including the boundary. The feed keeps the ids and times it
already gave inside this overlap. A late commit inside the overlap is given; an entry already given there is
not given twice. Entries older than the overlap are not given: a commit more than ten seconds late can be
missed once the cursor has passed its time. This is a bounded overlap, not a commit log.

A Decision that haumea judges again is a new entry: its entry id includes the Decision id and judgment time.
Saving the same Decision with the same time keeps the entry id. Report and end ids stay tied to their Ticket.
Records removed or overwritten between polls can also be missed. After a restart, the new process start time
excludes earlier entries and downtime. There is no durable record of delivery or deduplication across
processes. Use haumea's telemetry ([003](003-architecture.md)) for spans and log lines too.

## 11 Helpers for a full Source

A package, or a plugin file of the home, can import these helpers from `@haumea/core/plugin`. A file of the
home needs nothing installed for it: haumea resolves `@haumea/core/plugin`, `@haumea/core/testing`, `effect` and
`effect/*` to its own copies for the files of the home, when it serves, checks and tests. Most of them are on the
API object too (section 1). Use the full contract when the simple Source cannot express your provider. [009](009-sources.md), section 1.1, describes the running parts and their services.

| Export                                                                            | Use                                                                                                                                                                    |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `defineSource`, `SourceKind`, `SourceInstance`, `SourceParts`, `LoadedSource`     | Define a kind and the parts of each instance. Settings decode before synchronous `make`.                                                                               |
| `SourceError`                                                                     | Refuse an instance with its `source` id and a `message`.                                                                                                               |
| `Sender`, `OutboundMessage`, `ChannelError`                                       | Type delivery and its failure. A message includes its id, Channel, text and purpose.                                                                                   |
| `ScopeView`, `listensToAll()`                                                     | Describe receiving scopes. The helper returns `{ listened: true, observed: false }`.                                                                                   |
| `routePath(path)`                                                                 | Return a path with one leading slash. It does not register a route.                                                                                                    |
| `Inbox`                                                                           | Admit a Trigger durably, or report `threadClosed` and `threadReopened`. Await admission before acknowledging the sender.                                               |
| `collectingInbox(into, closes?, reopened?)`, `ThreadClose`                        | Collect events and Thread changes in arrays for tests. This Inbox is not durable.                                                                                      |
| `Trigger`, `Signal`, `ActorRef`, `ChannelRef`                                     | Schemas and types for domain events, actors and reply addresses.                                                                                                       |
| `bodyLimited(handler)`, `MAX_BODY_BYTES`                                          | Set the Effect HTTP body limit to 5 MiB for the handler.                                                                                                               |
| `sameSecret(given, expected)`                                                     | Compare nonempty secrets with a timing-safe comparison when their byte lengths match.                                                                                  |
| `signatureMatches({ algorithm, secret, payload, signature, prefix?, encoding? })` | Check an HMAC signature in constant time. An empty secret matches nothing. `hmac` and `sharedSecret` are the ready `verify` functions built on it and on `sameSecret`. |
| `bodyId(body)`                                                                    | Hash the JSON serialization for a repeatable fallback event id.                                                                                                        |
| `webhookRoutes(instance, secret, header, toTrigger, path)`                        | Build an authenticated POST route with a body limit; `undefined` path uses `/sources/<id>`. The mapper gets body, ISO time and fallback id.                            |
| `new UnusableEvent({ reason })`                                                   | What the mapper of `webhookRoutes` answers for a body that cannot be an event: the sender gets 422 with the reason, and nothing is stored.                             |
| `lookup(body, path)`, `fill(template, body)`                                      | Read a dotted JSON path or fill `{path}` fields. Missing fields become empty text.                                                                                     |
| `approvalFromText(text)`                                                          | Parse an approve or deny reply. The Engine still checks who sent it.                                                                                                   |

`SimpleSource`, `PluginEvent`, `PluginMessage`, `PluginRequest`, `ReceiveAnswer` and `SendRefusal` type the simpler adapter from [012](012-plugins.md), section 5 and
[011](011-setup.md), section 4. `simpleSource` is its package export; `haumea.source` is its file API name.

## 12 The testing kit

`@haumea/core/testing` tests plugins without a model service or a listening HTTP server.
[012](012-plugins.md), section 6, tells where a test goes, how to run it, and which helper tests which part.

It is one API: every helper returns an Effect, which runs in the test's own fiber, so the Clock, the HTTP client
and the Layers of the test are the plugin's too. The signatures below show each Effect's result. `plugin` is a
`LoadedPlugin`, except where stated. `args: ToolArgs` is a JSON object. A Source's `settings` is
`Readonly<Record<string, Schema.Json>>`; `body` is `Schema.Json`. These type names describe the signatures;
`Schema` comes from `effect`, and `ToolArgs` is not exported by the testing entry.

| Signature                                                                                                                                               | Result and behavior                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loadPlugin(plugin: Plugin \| string \| URL, options?: LoadOptions): Effect<LoadedPlugin, PluginError>`                                                 | Loads a function, file path or file URL through the real loader. Builds no Layer and does not run `start`.                                                                                      |
| `loadPluginSet(plugins: ReadonlyArray<Plugin \| string \| URL>, options?: LoadOptions): Effect<ReadonlyArray<LoadedPlugin>, PluginError>`               | Loads several plugins together, as a real setup does: a name two of them have is a fault.                                                                                                       |
| `startPlugin(plugins: LoadedPlugin \| ReadonlyArray<LoadedPlugin>, options?: { layer? }): Effect<void, PluginFailure, Scope>`                           | Opens the Layer and runs `start` in the test's scope, as serving does; with `layer`, your Layer in place of the plugins' own. Without it, each call of a helper builds the Layer and closes it. |
| `callTool(plugin, name: string, args: ToolArgs, id?: string): Effect<ToolOutput>`                                                                       | Runs a tool directly and answers what the agent reads. The default call id is `test-call`.                                                                                                      |
| `runTool(plugin, name: string, args: ToolArgs, id?: string): Effect<answer, ToolFailure>`                                                               | Runs a tool and fails with the tool's own tagged error; `runTool<E>()` names the error type.                                                                                                    |
| `guardToolCall(plugins, call: GuardToolCall): Effect<GuardToolResult, Error>`                                                                           | Checks tool rules and the hooks of every plugin; runs permitted `read` or `auto` calls. `call.tools` adds stand-in tools.                                                                       |
| `checkToolCall(plugins, event: ToolCallInput): Effect<undefined \| { deny: string } \| { confirm: string }, Error>`                                     | What the hooks say of a call: nothing, a refusal, or that a person must approve it. A hook's wrong answer fails. `purpose` defaults to `call`.                                                  |
| `notifyActivity(plugin, entry: ActivityEntry): Effect<void>`                                                                                            | Delivers one notice with the feed's deadline and failure handling. Does not test polling or queue overflow.                                                                                     |
| `runCommand(plugin, name: string, words?: ReadonlyArray<string>, context?: Partial<Omit<CommandContext, "say">>): Effect<ReadonlyArray<string>, Error>` | Runs a command and answers its printed lines. A command that fails, fails the Effect.                                                                                                           |
| `askModel(plugin, name: string, request: AskModelRequest): Effect<ModelResponse, Error>`                                                                | Calls a custom model as the host does and answers `{ text, toolCalls, usage }`. A failure has the health sentence.                                                                              |
| `readSkill(plugin, name: string): Effect<string, Error>`                                                                                                | Reads a skill's text as the agent does, also when the text is a function.                                                                                                                       |
| `readNotes(plugin, ticket?): Effect<string>`                                                                                                            | The fixed notes and what the notes function answers for one Ticket, as the prompt gets them.                                                                                                    |
| `renderPanel(plugin, id: string, seconds?: number): Effect<ReadonlyArray<PanelBlock>, DisplayFault>`                                                    | Renders one panel as the dashboard gets it. An invalid document fails with the place of the block.                                                                                              |
| `readStatus(plugin, seconds?: number): Effect<ReadonlyArray<PluginStatusRow>, DisplayFault>`                                                            | Reads the status rows as the dashboard shows them: at most 12, redacted and cut.                                                                                                                |
| `postSource(kind: SourceKind, settings, body?: Schema.Json, request?: SourceRequest): Effect<SourceResponse, Error>`                                    | Sends one request through the Source's routes and answers its status, body and headers, and what the route stored.                                                                              |
| `pollSource(kind: SourceKind, settings, cursor?: Schema.Json): Effect<PollResult, Error>`                                                               | Runs one turn of the kind's `poll` and answers the Triggers it admitted and the new cursor.                                                                                                     |
| `sendSource(kind: SourceKind, settings, message: OutboundMessage): Effect<SendResult>`                                                                  | Sends one message through the sender as the host gives it, and closes its scope.                                                                                                                |
| `sourceInstance(kind: SourceKind, settings, id?: string): Effect<SourceInstanceView, Error>`                                                            | Loads one instance as the host does at its start, and answers its parts as plain values and functions.                                                                                          |
| `runTicket(options: RunTicketOptions): Effect<TicketRun, Error>`                                                                                        | Runs one Ticket with real host services and scripted model turns ([012](012-plugins.md), section 6.1).                                                                                          |

Three things run a test's Effect, and two more help inside one:

| Export                                                 | What it does                                                                                                                                                                                                                 |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effectTest(name, effect, { layer?, clock?, trace? })` | One test of `node:test`: the Effect gets a scope, the Layers of `layer` and a `TestClock` (`clock: "live"` for the real clock), as `it.effect` of `@effect/vitest` does. `effect` can be a function that returns the Effect. |
| `run(effect, { layer?, clock?, trace? })`              | A promise of the Effect's result, for a test written with `await` in any runner. It uses the real clock unless `clock: "test"`. A failure rejects with the error itself.                                                     |
| `it.effect`, `it.live` of `@effect/vitest`             | The same in a package or a checkout that uses Vitest. The kit does not depend on Vitest.                                                                                                                                     |
| `passingTime(fiber, step?)`                            | Under a `TestClock`: moves the clock in steps (250 milliseconds) until the forked fiber ends, and answers its result. For a call that retries or waits.                                                                      |
| `fakeHttp((request) => Response)`                      | A stand-in for the host's `HttpClient`: `{ layer, requests, seen }`. `requests` has `METHOD url` of every request.                                                                                                           |

The same test in both runners is in [012](012-plugins.md), section 6. `trace: true`, or `haumea plugin test
--trace` for every test, prints after the run the spans of the parts that ran: one line for each part with its
time and how it ended, and under it the spans the part made itself (section 16.5).

`SourceKind`, `OutboundMessage`, `ActivityEntry` and `CommandContext` come from `@haumea/core/plugin`.
`ToolOutput` has `text`, `isError`, `terminate`, optional `unknownOutcome` and optional `reconciled`
(`"done"` or `"not done"`). It is the structural result type, not an
export of `@haumea/core/testing`.

`renderPanel` and `readStatus` run the dashboard's own check, redaction and cut. The blocks keep their kinds; a
`frame` block has in `html` the whole document that its frame loads, with the host's policy in front. A failure
is a `DisplayFault` (an export of the testing entry). Its `invalid` is `true` when the plugin answered something
the dashboard does not take, such as an unknown block kind, a missing field or a row that is not text: the
message names the block, `block [1] (meter): expected number at ["value"]`. It is `false` when `render` or
`status` failed, threw or passed its deadline (five seconds, or `seconds`): `could not render: <cause>`.
`PanelBlock` and `PluginStatusRow` are types of `@haumea/core/plugin`. The export `offlineModel` is the rule
model of `haumea ask --offline`, as a custom model (section 8).

`postSource` uses instance id `test` unless `request.id` is set. It uses `request.path`, then the loaded
Source's route, then `/sources/<id>`. `request.method` is `POST` by default. `request.headers` are sent as
given: no secret or signature header is added for you, and only `content-type: application/json` is added when
you name no content type. `body` is sent as `JSON.stringify(body)`; give `request.rawBody` to send exact text,
for a signature over exact bytes or for a body that is not JSON. The answer has `status`, `body` (JSON when it is
JSON, else text), `headers`, and what the route put in a fresh collecting Inbox: `admitted` (Triggers), `closed`
and `reopened` (Threads), and `approvals` (`{ id, verdict, actor }` of each admitted approval answer). A missing
route or invalid settings fail the Effect.
`sendSource` takes the host's own message, not what `send` gets:

| Field of the message you give `sendSource` | What `send` gets from it                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------ |
| `id`                                       | `id` (with `:0`, `:1` for the parts of a long text), and the `idempotencyKey`. |
| `channel: { source, address }`             | `address`. `source` is the instance id the kind is loaded with.                |
| `text`, `purpose`                          | The same.                                                                      |
| `approvalId`                               | `approval.id`, only with `purpose: "approval"`.                                |
| `approval: { tool, summary }`              | `approval.tool` and `approval.summary`, beside `approval.id`.                  |
| `ticketId`, `storedAt`                     | Not given to a simple `send`.                                                  |

`sendSource` gets the instance id from `message.channel.source`. It gives the sender what the host would: a text
over the kind's `maxChars` goes out in parts, and an approval (`purpose: "approval"` with `approvalId`) gets the
`approve <id>` line on a kind without buttons. It returns `{ success: true }`, or
`{ success: false, error: string }`, including a missing sender or invalid settings; `retry: false` is added when
the sender refused the message for good ([009](009-sources.md), section 1.6). `error` is the sentence the kind
gave, with no class name in front, as the dashboard shows it. A secret is removed from `error`
only when the plugin was loaded with it: `loadPlugin(file, { secrets })`.
`sourceInstance` answers `id`, `kind`, `route`, `notes`, `buttons`, `maxChars`, `scope(row)` and
`binds(trigger)`. The default id is `test`.

`runCommand` defaults to no words, empty `env` and `secrets`, `cwd: "."`, `config: "haumea.json"`, and a
`settings` function that returns `undefined`. Its context takes resolved values; it reads no secrets file.
Use it to test commands that read `secrets` or `settings(sourceId)` of `CurrentCommand`. What the command says and
the message of the error it fails with are redacted as the `haumea` command redacts them: for the `secrets` that
the test gave to `loadPlugin`, and for the values of the context's `secrets`, each under its name
(`[redacted:env:NAME]`). The error is the host's copy of the failure: its `_tag`, `name` and `message`
(section 16.2).

`loadPlugin` takes `{ name, reserved, settings, secrets }`: `secrets` are the secrets handed to this plugin, by name
(the values the config would read from `env:NAME` references in its settings or in the settings of its Sources), so a
test can check that the host replaces them in the plugin's texts ([secret redaction](015-plugin-trust.md#secret-redaction)); `reserved` are command words that are taken, to check that the `haumea`
command will refuse a command of that name. `settings` is the resolved map keyed by plugin name, for example
`{ settings: { rota: { token: "test-token" } } }`. Omit it to test startup with an empty map; required settings
then fail, as they do at startup. The helper does not read environment variables.

The direct helpers test your code: `callTool` asks no Policy, `postSource` stores nothing, and
`sendSource` tries one time. `checkToolCall` uses the real handling of hooks, so a hook that fails or throws
refuses there too.

`guardToolCall` also tests the real tool rule matcher, including argument globs and first-match order:

```ts
Effect.gen(function* () {
    const result = yield* guardToolCall(plugin, {
        policy: {
            tools: [
                { tool: "rota_*", args: { team: "payments" }, tier: "read" },
            ],
        },
        tool: "rota_on_call",
        args: { team: "payments" },
    });
    expect(result.tier).toBe("read");
    expect(result.output?.isError).toBe(false);
});
```

The rules are checked as the config checks them. A tier that does not exist fails, in `guardToolCall` and in
`runTicket`: `The tool rule policy.tools[0] has the tier "write", which does not exist. The tiers are read, auto,
confirm and deny.` A plain JavaScript test has no types, so without this check a typing mistake would run the tool.

The result has `tier`, `refusal` when a hook refuses, `confirm` when a hook asks for a person, and `output`
only when the tool ran. A confirmation reason starts with the plugin name. No matching rule means
`deny`: neither hooks nor the tool run. `confirm` reaches hooks but leaves the tool unrun. Hooks run by default;
set `hooks: false` to test the rules and tool alone. A call uses the test identities `test-ticket` and `test-call`.
This helper does not check the Mandate, Approvals, or the Journal. Its `auto` tier is the rule's tier before any
Mandate restrictions. It starts no model or Engine. Allowed tool calls can still make real network requests.

**What `runTicket` gives and takes.** [012](012-plugins.md), section 6.1, has the example.

State stays in memory. The harness adds one allowed person in one test conversation; you must supply the tool
rules. No matching rule means deny. To answer a `confirm` call, set `answerApproval: (request) => "approve"`
or return `"deny"`. The callback returns the answer at once. Its answer enters through the Engine as that person.
A missing answer fails the test. Each process has a ten-second deadline; `timeoutMs` changes it and must be positive and finite.
A plugin that does not load, such as a configured plugin without its `settings`, fails with the loader's own
message. The test prints the host's warnings and errors, not its progress lines; `log: true` prints them all.

The result contains `calls` (actual plugin invocations and outputs), `refused` (call ids and reasons from the
agent's transcript), `approvals` (requests and recorded states), `journal.intents`, `journal.outcomes`,
`journal.transcript`, `ticket`, the latest `report`, and captured `messages`. A hook refusal keeps the hook's
reason; a Policy refusal keeps the guard's reason. A script must reach a final Report or its named cut point.
The real Report tool checks evidence, so a `ready` Report after a system call needs a valid quote and call id.
A Report that the host refuses is in `refused` too, under the tool `haumea_report`, with the host's reason. When
the script ends on such a Report, the error says it: `The Ticket model script ended before a final Report or cut
point. The host refused the script's last Report: The evidence does not hold: lookup (on_call_lookup): the quote
is not in the result of this call.` Copy the quote from `result.calls[n].output.text`.

### 12.1 Restart tests

To exercise a restart, add `stopAt: { callId: "lookup", at: "outcome" }` and supply only the first turn above.
This lets the tool return, then suspends before the Journal stores its outcome. `at: "intent"` instead stops
after the intent is stored, before the tool runs. The first result has `stoppedAt` and no outcome for that call.
Call `yield* first.restart({ turns: [/* the new model turns */] })` to start a second process on the same state.
Each stopped result can restart once. Snapshots include records and invocations from both processes.
Each process loads the plugin again, so what the plugin function keeps in its own variables is new after
`restart()`, as after a real restart. A `reconcile` that must find an earlier write reads it from outside the
plugin: in a test, from a stub that the test file owns.

The real restart rule replaces the Assignment and reconciles the transcript before the next model turn.
A cut read runs again with the same call id if it remains allowed. A cut write without a confirmed outcome
gets `unknownOutcome: true` and stays on the Ticket for a person to check. A tool's `reconcile`,
when present, can establish the write's outcome. The harness never repeats the write itself.

The process scope closes at the cut, so the plugins' finalizers run. This simulates loss at a Journal
boundary, not an OS crash. The memory Store serializes transactions but does not roll them back; this test
does not prove SQLite durability. See [`on-call.ticket.test.ts`](../examples/tools/on-call.ticket.test.ts) for a complete test.

### 12.2 Types exported by the testing entry

These are type exports. The runtime exports are the functions in the tables above, the class `DisplayFault` and
the model `offlineModel`.
Fields are read-only; arrays are `ReadonlyArray` values.

| Type                 | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Plugin`             | `(haumea: Api) => PluginAnswer \| ConfiguredPlugin`: the parts, at once. A function that answers a promise or an Effect does not load.                                                                                                                                                                                                                                                                                                                                         |
| `LoadedPlugin`       | `name`, optional `origin`, `notes`, `settingsPending`, `statuses`, `skills`, `agents`, `models` and `panels`; required arrays `sources`, `tools`, `hooks` and `commands`; and `hosts`, the scope of each part of the plugin that has a `layer` or a `start`. The functions in it are bound: each returns an Effect that needs nothing. `api` is checked at load and `haumea.configure` is resolved before these parts are collected.                                           |
| `PluginSettings`     | `Readonly<Record<string, Readonly<Record<string, Schema.Json>>>>`, keyed by plugin name with references already resolved.                                                                                                                                                                                                                                                                                                                                                      |
| `LoadOptions`        | Optional `name: string`, `reserved: ReadonlySet<string>`, `settings: PluginSettings` `secrets: Readonly<Record<string, string>>` (the secrets handed to the plugin, by name) and `dataRoot: string` (the directory in place of `state/plugins/`, [012](012-plugins.md), section 2.1). A name applies to a function input.                                                                                                                                                      |
| `SourceRequest`      | Optional `id: string`, `path: string`, `method: string`, `headers: Readonly<Record<string, string>>` and `rawBody: string`.                                                                                                                                                                                                                                                                                                                                                    |
| `SourceResponse`     | `status: number`, `body: Schema.Json \| undefined`, `headers`, `admitted: ReadonlyArray<Trigger>`, `closed: ReadonlyArray<ThreadClose>`, `reopened: ReadonlyArray<string>` and `approvals: ReadonlyArray<SourceApproval>`.                                                                                                                                                                                                                                                     |
| `SourceApproval`     | `id: string`, `verdict: "approve" \| "deny"` and `actor: ActorRef`.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `SendResult`         | `{ success: true }` or `{ success: false, error: string, retry?: false }`.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `SourceInstanceView` | `id`, `kind`, `route: string \| undefined`, `notes`, `buttons: boolean`, `maxChars: number \| undefined`, `scope(row): ScopeView` and `binds(trigger): string \| undefined`.                                                                                                                                                                                                                                                                                                   |
| `ToolCallInput`      | What a test gives `checkToolCall`: a `ToolCallEvent` whose Ticket may leave `source` out, and whose `purpose` may be left out (`"call"`).                                                                                                                                                                                                                                                                                                                                      |
| `StandInTool`        | `name: string`, optional `answer` (a text, an answer object or a function of the arguments) and `readOnly: boolean`.                                                                                                                                                                                                                                                                                                                                                           |
| `AskModelRequest`    | `messages: ReadonlyArray<ModelMessage>`, optional `system: string` and `tools: ReadonlyArray<ModelTool>`.                                                                                                                                                                                                                                                                                                                                                                      |
| `ToolCallEvent`      | `ticket: { id, title, source }`, `call: { id, tool, args: ToolArgs }`, `tier` and `purpose` (`"call"`, `"replay"` or `"reconcile"`). Ids, title, source and tool are strings.                                                                                                                                                                                                                                                                                                  |
| `GuardToolCall`      | `policy: Pick<PolicyConfig, "tools">`, `tool: string`, `args: ToolArgs`, optional `hooks: boolean` and `tools: ReadonlyArray<StandInTool>`.                                                                                                                                                                                                                                                                                                                                    |
| `GuardToolResult`    | `tier: ToolTier`, optional `refusal: string`, `confirm: string` and `output: ToolOutput`.                                                                                                                                                                                                                                                                                                                                                                                      |
| `TicketCall`         | `id: string`, `tool: string`, `args: ToolArgs`.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `TicketTurn`         | `{ calls: ReadonlyArray<TicketCall> }` or `{ report: ReportArgs.Type }`; the Report fields go to `haumea_report`.                                                                                                                                                                                                                                                                                                                                                              |
| `TicketCut`          | `callId: string` and `at: "intent" \| "outcome"`.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `TicketScript`       | `turns: ReadonlyArray<TicketTurn>` and optional `stopAt: TicketCut`.                                                                                                                                                                                                                                                                                                                                                                                                           |
| `RunTicketOptions`   | `TicketScript` plus `plugin: Plugin \| string \| URL` or `plugins` (a list of them) or both, optional `tools: ReadonlyArray<StandInTool>` and `dataRoot: string`, `policy: Pick<PolicyConfig, "tools">`, optional `name`, `settings` and `secrets` as in `LoadOptions`, `text: string`, `timeoutMs: number`, `log: boolean`, `layer` (a Layer in place of the plugins' own) and `answerApproval`. The callback takes an `ApprovalRequest` and returns `"approve"` or `"deny"`. |
| `TicketInvocation`   | `TicketCall` plus optional `output: ToolOutput`.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `TicketRefusal`      | `id: string`, `tool: string`, `reason: string`. A call the Policy or a hook refused, or a Report the host refused (`haumea_report`).                                                                                                                                                                                                                                                                                                                                           |
| `TicketRun`          | The snapshot in [012](012-plugins.md), section 6.1: `ticket`, `report`, `calls`, `refused`, `approvals`, `messages`, `journal`, `system`, `progress`, `stoppedAt`, and `restart(script: TicketScript): Effect<TicketRun, Error>`. `report` and `stoppedAt` can be `undefined`.                                                                                                                                                                                                 |
| `PollResult`         | `admitted: ReadonlyArray<Trigger>` and `cursor: Schema.Json \| undefined`: what one turn of a poll stored.                                                                                                                                                                                                                                                                                                                                                                     |
| `TestOptions`        | `layer`, `clock: "test" \| "live"` and `trace: boolean`, for `effectTest` and `run`.                                                                                                                                                                                                                                                                                                                                                                                           |

The nested domain types above describe the contract; they are not additional exports of the testing entry.
For Report arguments, see [008 Agents at work](008-agents.md), section 2.4. For a complete restart test, see
[idempotent-restart.test.ts](../examples/tools/idempotent-restart.test.ts).

### 12.3 Hooks over other plugins' tools, stand-ins, and a package's own runner

`checkToolCall` answers `undefined` when no hook objects, `{ deny: text }` with the refusal as the agent reads
it (`The plugin freeze refused the call: No changes on a Friday.`), or `{ confirm: text }` with the reason as
the person reads it on the Approval (`permission-gate: Dangerous command: rm -rf /`). It uses the real handling
of hooks, so a hook that fails or throws refuses there too. The first argument of `checkToolCall` and `guardToolCall` is
one loaded plugin or a list of them.

The direct helpers test your code: `callTool` asks no Policy, `postSource` stores nothing, and `sendSource`
tries one time.

A guard is most often a hook over tools of other plugins or of a tool server. Test it with the owner of the
tool, or with a stand-in for it:

```ts
Effect.gen(function* () {
    const gate = yield* loadPlugin(
        new URL("./permission-gate.ts", import.meta.url)
    );

    const asked = yield* guardToolCall(gate, {
        policy: { tools: [{ tool: "shell_run", tier: "auto" }] },
        tool: "shell_run",
        args: { command: "rm -rf build" },
        // No plugin of this test has shell_run: a stand-in answers for it.
        tools: [{ name: "shell_run", answer: "ran" }],
    });

    expect(asked).toEqual({
        tier: "confirm",
        confirm: "permission-gate: Dangerous command: rm -rf build",
    });
});
```

A stand-in has a `name`, an `answer` (a text, an answer object, or a function of the arguments; `ok` by
default) and optionally `readOnly`. It takes any arguments. The Policy and the hooks decide its calls as for a
real tool. A stand-in with the name of a real tool of the test is an error. A call of a tool that neither a
plugin nor a stand-in has fails, and names the tools that are there. See the tested
[permission-gate example](../examples/hooks/permission-gate.ts). To try a plugin by hand, run `haumea ask --offline`: it loads the tools and the hooks of your setup, with the
state in memory, and you name each call yourself (`call <tool> {json arguments}`, see "Start here" of [012](012-plugins.md)). `haumea ask`
without the option does the same with your real model.

The session decides each call with the Policy in force, as `haumea tools` and `haumea policy` read it: the state's
newest revision once the home has served, else the config file's. It opens the state read-only, writes no
revision, and its first lines say which Policy it uses. `--plugin <file>` loads one more file for this run only.
Its tools have no rule yet, so the session names them; `haumea ask --offline --plugin ./pager.mjs --allow
'pager_*=read'` gives each tool of that file that the pattern names, and that no rule of the Policy names, the
tier you typed, for this run only, and prints it. `--allow` exists only with `--offline`, never touches a tool of
the setup or of a tool server, and never changes a rule that is there, a deny included.

A plugin package has its own `node_modules`, so its tests can use any runner. The examples of this repository
use Vitest with `@effect/vitest`:

```ts
import { it } from "@effect/vitest";
import { callTool, loadPlugin } from "@haumea/core/testing";
import { Effect } from "effect";
import { expect } from "vitest";

it.effect("says who is on call", () =>
    Effect.gen(function* () {
        const plugin = yield* loadPlugin(
            new URL("../plugins/on-call.mjs", import.meta.url)
        );

        expect(
            yield* callTool(plugin, "on_call_lookup", { team: "payments" })
        ).toMatchObject({
            text: "payments: Alice",
            isError: false,
        });
    })
);
```

A runner without Effect support uses `run`: `const plugin = await run(loadPlugin(file))`. The package starter
is written that way, so that it depends on Vitest alone.

What `runTicket` runs, in full: the real Engine, effect queue,
agent Executor, tool guard, call permission, Approvals, Journal and outbox. It loads your plugin through the serving
loader and uses its tools, hooks, Layer and `start`. Give one plugin as `plugin`, or several that load
together as `plugins: [guard, owner]`, and `tools: [{ name, answer }]` for stand-ins of tools that no plugin of
the test has. A turn that calls a tool nobody offers fails the test at once: `The script calls the tool
service_restart, which no plugin of this test has. The tools here: ...`. The result also has `system` (the
system prompt of the worker's last turn, with the plugins' notes) and `progress` (the lines the tools showed
with `progress` of `ToolCall`). It takes `name`, `settings`, `secrets` and `dataRoot` as
`loadPlugin` does, and loads the plugin with them in each process of the Ticket: a configured plugin needs its
`settings` here. The model turns and the accepting assessment are
scripted. A test person asks for the Ticket; Source sends go into `messages`. No model or HTTP server is needed.
Your plugin's own network calls still run, so stub them in the test.

## 13 Limits and deadlines

Every limit of the contract in one place. A text over a limit stops the load, unless the row says another thing.

| What                                              | Limit                                                                                                                                                                                |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tool name                                         | Lower case letters, digits and `_`; starts with a letter; at most 63 characters; not `haumea_...`                                                                                    |
| Command name, starter name                        | Lower case letters, digits and `-`; starts with a letter; at most 32 characters                                                                                                      |
| Skill name, agent kind name                       | Lower case letters, digits and `-`; at most 64 characters                                                                                                                            |
| Model name                                        | Letters, digits, `.`, `_` and `-`; starts with a letter or a digit                                                                                                                   |
| Store name                                        | Lower case letters, digits, `-` and `_`                                                                                                                                              |
| Notes of one plugin                               | 2000 characters; a notes function has 2 seconds, and a late or long answer gives no note for that prompt                                                                             |
| Skill                                             | Description 1024 characters, text 20000; a text function has 5 seconds; 64 skills in a setup                                                                                         |
| Agent kind                                        | Description 1024 characters, prompt 8000; 32 kinds in a setup                                                                                                                        |
| The lists of skills and agent kinds in the prompt | 16384 characters together                                                                                                                                                            |
| Status                                            | 12 rows of one plugin, 200 characters for each row; 5 seconds                                                                                                                        |
| Panel                                             | `id` and `title` 200 characters; 12 blocks; 50 rows in a rows or table block; 8 columns; each shown text is cut to 200 characters; a link URL 200 characters; 5 seconds for `render` |
| Frame                                             | `html` 200,000 characters; `height` 80 to 800 pixels, default 320                                                                                                                    |
| Tool call                                         | `timeoutSeconds`, default 120; after it the outcome is unknown                                                                                                                       |
| Tool `data`                                       | 20000 characters as JSON; larger data is dropped with a warning                                                                                                                      |
| `progress` of `ToolCall`                          | 500 characters for each line                                                                                                                                                         |
| `toolCall` and `toolResult` hooks                 | 10 seconds each                                                                                                                                                                      |
| `activity` hook                                   | 5 seconds; a queue of 200 entries for each plugin                                                                                                                                    |
| `layer` and `start`, and a finalizer              | 30 seconds, and 5 seconds                                                                                                                                                            |
| A request body of a Source route                  | 5 MiB                                                                                                                                                                                |
| One turn of a Source's `poll`                     | 60 seconds; `every` is the wait between two turns                                                                                                                                    |
| A message of a simple Source                      | `maxChars`, default 4000; a longer text goes out in parts                                                                                                                            |
| `haumea plugin check`                             | 2 seconds for each panel and status                                                                                                                                                  |
| `runTicket`                                       | 10 seconds for each process; `timeoutMs` changes it                                                                                                                                  |
| `haumea doctor` on a custom model                 | One request, 10 seconds                                                                                                                                                              |

## 14 Messages of a plugin that does not load

The words of these messages:

| Word                                                              | What it means                                                                                                                                                                                                  |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A place                                                           | Where the value is, as you wrote it: `tools[0].name` is the `name` of the first tool (a list counts from 0), `hooks.onToolCall` is a key of `hooks`.                                                           |
| `is missing`                                                      | The key at the place is not there, such as `` `token` is missing `` for a setting that was not set.                                                                                                            |
| `is not a hook`, `is not a field of`, `is not a part of a plugin` | The name is not one the host knows there. It is most often a typing mistake, so the message lists the names that exist: `` `hooks.onToolCall` is not a hook. The hooks are: toolCall, toolResult, activity. `` |

A load that fails says where and why in one sentence. A file with a syntax error is told with its line and column
(`it has a syntax error at line 3, column 46: Unexpected token '}'`). A text over its limit is told with its
length and the limit (`` `skills[0].text` has 20001 characters; the limit is 20000. ``). A tool without a
description is named (`the tool ping needs the text description`), and a tool without a name is told by its place
(`` `tools[1]` has no `name` ``).

One run tells every fault it can find, not only the first: each fault of each plugin's parts, each limit, and
each name that is not allowed or that two plugins have. One fault is one sentence. Several are a numbered list,
each with its plugin and its place, and the start still stops:

```text
3 problems stop the plugins from loading:
1. The plugin plugins/rota.mjs did not load: the parts of `haumea.plugin({ ... })` cannot be used: `tool` is not a part of a plugin. The parts are: name, notes, ...
2. The plugin plugins/rota.mjs did not load: the parts of `haumea.plugin({ ... })` cannot be used: `comands` is not a part of a plugin. The parts are: name, notes, ...
3. The plugin b adds the tool "greet", which is there already.
```

A file that does not pass the trust check, or that cannot be imported (a syntax error, a default export that is
no function), ends the load at once: no code of a later plugin runs after it. `haumea plugin check` prints the
same list. Two things still show one fault at a time: a plugin whose function
throws (nothing after the throw ran), and the names between plugins, which are checked only among the plugins
that loaded.

A function that does not return an Effect, and a name of the API that haumea had before 2026-12-01, stop the
load with one sentence that says what to write. Section 17 has the table of them.

| Message                                                                                                                                                                                                                                                                                                              | When                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `` `run` of the tool greet is an `async` function, which answers a promise. Every function of a plugin returns an Effect: write it without `async`. Write Effect.succeed(value) for a value, Effect.promise(() => promise) for a promise that cannot fail, and Effect.tryPromise(() => promise) for one that can. `` | Any function of a part is `async`. Known at load.                                                                           |
| `` `run` of the tool greet takes 2 parameters and gets 1. ... ``                                                                                                                                                                                                                                                     | A function still names a parameter that is gone (`call`, `context`). Known at load.                                         |
| `` `start` is a function. It is an Effect now, ... ``                                                                                                                                                                                                                                                                | `start: () => stop`. Known at load.                                                                                         |
| `` `haumea.effect` is gone: its constructors are the only ones now. ... ``                                                                                                                                                                                                                                           | The plugin reads `haumea.effect`, `haumea.store` or `haumea.dataDir`. Known at load.                                        |
| `` `tools[0]` was not made with `haumea.tool({ ... })`. Wrap the object in it: ... ``                                                                                                                                                                                                                                | A part is a plain object that no constructor made. Known at load.                                                           |
| `` `run` of the tool greet answered a string, not an Effect. Every function of a plugin returns an Effect. Write ... ``                                                                                                                                                                                              | A function that is not `async` returned a value or a promise. Known only when it runs: the call fails closed (section 2.9). |

What the agent reads when a part of a plugin fails while it serves:

| Message                                                                                          | When                                                                   |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `<tool> failed inside the plugin; its outcome is unknown; the cause is in haumea's log`          | `run` ended with a defect, or returned no Effect.                      |
| `<tool> did not answer in time. Deadline passed after <seconds> seconds; its outcome is unknown` | `run` passed `timeoutSeconds`.                                         |
| `<tool> answered number, not a text`                                                             | `run` answered a value that is no text and no answer object.           |
| `The arguments of <tool> are not valid: SchemaError(...)`                                        | The model's arguments did not fit `parameters`.                        |
| `A check of the plugin <name> failed, so <tool> does not run. Report blocked and say so.`        | A `toolCall` hook failed, threw, was late, or answered a wrong value.  |
| `The plugin <name> refused the call: <reason>`                                                   | A `toolCall` hook answered `{ deny }` or failed with `ToolCallDenied`. |
| `The skill "<name>" cannot be read now. Go on without it, and say so in your Report.`            | A skill's text function failed or was late.                            |

[016 Troubleshooting](016-troubleshooting.md) has what a person does about each.

## 15 Loading plugins from host code

This is for code that embeds haumea, not for a plugin. `haumea plugin list` loads a configured plugin without its
settings, and does not run its `make` ([012](012-plugins.md), section 1.4).
For host code, `loadPlugins({ files, bundled, reserved })` keeps this listing behavior. Pass the resolved settings map
as `settings` to construct parts; `{}` checks missing entries. Startup always passes a map.
The file array must carry the trust context from discovery: do not copy it, spread it, or pass a raw nonempty
array. The loader checks this even when trust is off. Host code discovers first, then loads the same array:

```ts
import { pluginFiles } from "@haumea/core/plugins/files.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import { Effect } from "effect";

const files = pluginFiles("/absolute/path/haumea.json", ["team-plugin"]);
const loaded = await Effect.runPromise(loadPlugins({ files }));
```

This is host wiring, not a plugin API. Tests use `loadPlugin` from `@haumea/core/testing` ([012](012-plugins.md), section 6);
it establishes test context for a function, path or URL. It does not test a setup's trust lock.

A failed load is a `PluginError`. Its `faults` has every fault of the run, one sentence each, and its `message`
numbers them when there are several (section 14). A listing load gives each plugin made with `haumea.configure`
a `settingsFaults(entry)`: every fault of one `pluginSettings` entry against the plugin's settings Schema, in
plain sentences, with nothing built. A command that writes settings calls it before it writes:
``[ "`token` is missing.", "`colour` is not a setting of this plugin. The settings are: token, limit." ]``.
`dataRoot` names the directory of the plugins' data ([012](012-plugins.md), section 2.1); the default is `plugins/` next to the state
file of the setup that the files belong to.

[003](003-architecture.md), section 1.3, shows where each part of a loaded plugin goes in the host.

## 16 Effect in a plugin

<a id="16-effect-api"></a>

A plugin is written with Effect: its functions return Effects, its clients are a Layer, its failures are typed.
[012](012-plugins.md) teaches it from zero. This section is the reference of what an Effect of a plugin gets,
how it is scoped, how its end is read, and how it is tested.

haumea runs on `effect` **4.1.2**. A plugin file of the home always gets the host's copy: `effect` and
`effect/*` resolve to the copy haumea runs, whatever is installed elsewhere, so `Effect.isEffect` of the host
knows the plugin's Effects and a service key means the same on both sides. A plugin package names `effect` as a
peer dependency and must resolve to that version too; a second copy of `effect` in the process is not supported.
`haumea.Effect`, `haumea.Schema` and `haumea.Layer` are the same copy. Section 16.7 has what differs from
Effect 3.

The form follows the libraries of Effect itself. A part is declared with what it requires in its type, as a
handler of `HttpApiBuilder`, a `Command` of `effect/cli` and a tool of an `effect/ai` Toolkit are; the plugin
then provides a Layer for those requirements; what nobody provides is a compile error.

### 16.1 The constructors

| Constructor                                              | What its functions return                                                                                                                         |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `haumea.plugin({ ... })`                                 | The parts below, with `layer` and a scoped `start`.                                                                                               |
| `haumea.configure({ settings, ... })`                    | The same, for a plugin with settings: `settings` is a settings class (section 16.2), and gives the plugin its name. `make` is optional.           |
| `haumea.tool({ ..., run, changedNothing?, reconcile? })` | `run: (args) => Effect<string \| { text, isError?, unknownOutcome?, data? }, E, R>`, with `E` a tagged error; `changedNothing` lists tags of `E`. |
| `haumea.hooks({ toolCall?, toolResult?, activity? })`    | Each hook returns an Effect. `toolCall` succeeds with nothing, `{ deny }` or `{ confirm }`, or fails with a refusal.                              |
| `haumea.command({ name, description, run, layer? })`     | `run: (words) => Effect<void, E, R>`. With `layer: false`, `R` cannot name a service of the plugin's Layer.                                       |
| `haumea.model({ name, generate })`                       | `generate: (request) => Effect<ModelResponse>` or `Stream<Partial<ModelResponse>>` (the pieces of the answer).                                    |
| `haumea.source({ ... })`                                 | `verify`, `receive`, `send` and `poll.run` return Effects; `setup`, `secret` and `binds` return values.                                           |

In `haumea.plugin`, the function of `notes`, `status`, a skill's `text` and a panel's `render` returns an Effect
too. `agents`, an endpoint model and a fixed text are data.

The check is in the types. A function that returns a plain value or a promise does not compile, and the error
is a sentence: `` `run` must return an Effect. Write Effect.succeed(value) for a value, Effect.promise(() =>
promise) for a promise that cannot fail, and Effect.tryPromise(() => promise) for one that can. `` It shows in
an editor for a `.mjs` file with `// @ts-check` as for TypeScript.

`haumea.plugin` reads from the type of its argument what each part requires, and compares it with what the
Layer gives and what haumea gives to that kind of part (section 16.2). A part that requires more does not
compile. The error has the sentence "A part of this plugin requires a service that neither its Layer nor haumea
provides. Missing, by part", and then each such part with the services it misses, such as
`{ "the tool rota_on_call": Rota; "the command rota": Rota }`. A `toolCall` hook that answers another form of
data is refused with "A toolCall hook answers nothing, { deny: text } or { confirm: text }". One case passes
the compiler: a wrong object in one branch of a conditional whose other branch is `Effect.void`, because
TypeScript reads an Effect of any value as an Effect of nothing. The host checks every answer when the hook
runs, and refuses the call for a wrong one, so test each hook once.

A tool's failure type must be a tagged error: an object with `_tag`, most often a class of
`Data.TaggedError`. `HttpClientError`, `SchemaError` and `TimeoutError` of Effect are such errors, so they may
stay in the failure type of a tool.

### 16.2 The services

A part's Effect gets these services, and no other of haumea. Each is a read-only fact, or the plugin's own thing.

| Service                            | Which parts get it                                  | What it exposes                                                                                                                                                                                                                                           |
| ---------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ToolCall`                         | A tool's `run` and `reconcile`                      | `id` (the same id when a cut call is looked up again), `tool`, `timeoutSeconds`, `deadline` (milliseconds of the host's Clock), `progress(text)` as an Effect.                                                                                            |
| `CurrentTicket`                    | A tool, a `toolCall` and a `toolResult` hook, notes | The Ticket's facts: `id`, `title`, `source`. No handle on the Ticket.                                                                                                                                                                                     |
| `CurrentCommand`                   | A command                                           | `words`, `say(text)` as an Effect, `env`, `cwd`, `config`, `secrets`, `settings(sourceId)`, `dataDir` (section 2.7).                                                                                                                                      |
| `PluginData`                       | Every part, and the Layer                           | `dir`: an Effect of the plugin's data directory. `store(name)`: `get`, `set`, `delete`, `entries` as Effects that fail with `PluginDataError`. Only this plugin's data.                                                                                   |
| The plugin's settings class        | Every part, and the Layer, of a configured plugin   | The decoded entry of `pluginSettings`, with the type of its Schema.                                                                                                                                                                                       |
| The services of the plugin's Layer | Every part of that plugin                           | What the plugin itself made. Another plugin's services are not there, also under the same key.                                                                                                                                                            |
| `HttpClient` (`effect/http`)       | Every part, and the Layer                           | The host's HTTP client, or `fetch` as Effect's platform wraps it. A request is a span under the part's span, and is interrupted with the part.                                                                                                            |
| `Scope`                            | Every part                                          | The scope of this one run: it closes when the run ends. In `start`, it is the plugin's scope.                                                                                                                                                             |
| Clock, log, tracer                 | Every part, and the Layer                           | Effect's own: `Effect.sleep`, `Clock.currentTimeMillis`, `Effect.log*`, `Effect.withSpan`, `Effect.annotateLogs`. They are the host's, so a test's `TestClock` is the time; the log, the tracer and `Console` redact the plugin's secrets (section 16.5). |
| `Inbox`                            | A full Source's `routes`, its routes, `run`, `poll` | `admit`, `threadClosed`, `threadReopened` for its own instance: an event in the name of another Source is refused.                                                                                                                                        |
| `HttpRouter`, `HttpServerRequest`  | A full Source's `routes`; the request in a route    | A router of the Source's own routes, and the request a route answers.                                                                                                                                                                                     |

The settings class is declared once, with the plugin's name and a Schema, and is then a service:

```ts
class RotaSettings extends Settings<RotaSettings>()(
    "rota",
    Schema.Struct({ token: Schema.String })
) {}
```

The name is the plugin's name and the key of its entry in `pluginSettings`. The entry is decoded as section 2.5
tells, before any part is built.

The Engine, the Store, the Policy, the Toolbox, Approvals, the Journal and every other service of haumea's
runtime are not in the context of a plugin's Effect, of any kind of part, a full Source's included. A plugin that
imports one of their tags by a deep path and asks for it gets a missing-service defect, and never the host's
instance. Each part runs on a fiber of the plugin's own, so a fiber or a context that the plugin keeps never
holds more later. What a part answers or fails with reaches the host as a copy: a test that reads a failure of a
command or a hook (`runCommand`, `checkToolCall`) gets its `_tag`, `name` and `message`, not an instance of the
plugin's class; `runTool` keeps the tool's own error for a test. This is not a sandbox: a plugin still has Node's
files, network and processes ([015](015-plugin-trust.md), section 1.1).

### 16.3 The Layer, `start` and scopes

| Scope                | Opened                                                                  | Closed                                                            | What lives in it                                         |
| -------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------- |
| The plugin's scope   | Once in each serving process, before Sources and tools (section 3).     | At shutdown, and when a later plugin's start fails.               | The services of `layer`, and what `start` acquired.      |
| The scope of one run | For each tool call, hook, command, note, status, render, model request. | When that run ends: with an answer, a failure or an interruption. | What the run acquired, and the fibers it forked into it. |

When the Layer is built, and when it is closed:

| Process                                                              | The Layer                                                                                                                                                                                                                                                                    | `start`                               |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `haumea serve`, `haumea dev`, `haumea ask` (also `--offline`)        | Built once, before the first Source or tool call, for every plugin that has one. Closed at shutdown.                                                                                                                                                                         | Run once after the Layer.             |
| `haumea plugin list`, `haumea help`, `haumea doctor`, `haumea tools` | Not built.                                                                                                                                                                                                                                                                   | Not run.                              |
| `haumea plugin check`                                                | Built once for each plugin, used to read the status and the panels, and closed before the command ends. The line of the plugin says so: `its Layer was built once for this check and closed`. A Layer that cannot be built is a fault of the check, with the cause redacted. | Not run.                              |
| `haumea plugin check --no-layers`                                    | Not built. The status and the panels of a plugin with a Layer are not read, and the output says that.                                                                                                                                                                        | Not run.                              |
| A command of a plugin (`haumea <name>`)                              | Built for that one run and closed after it. Not built for a command with `layer: false`.                                                                                                                                                                                     | Not run.                              |
| `haumea plugin test`, any test                                       | Built for each call of a helper and closed after it; or once for the test's scope by `startPlugin`; or never, with `startPlugin(plugin, { layer })` and `runTicket({ layer })`.                                                                                              | Run by `startPlugin` and `runTicket`. |

Serving builds the Layer of every plugin at its start, also when no call of that run will read a service of it:
a client that cannot open then stops the start, where a person sees it, and not the first Ticket that needs it.
haumea cannot build it later on demand, because a part reads a service at once, without waiting.

- `layer` is built in the plugin's scope. It may require `PluginData`, `HttpClient` and the settings class. It
  has 30 seconds. A Layer that fails, dies, is interrupted or is late stops the start:
  `The plugin <name> did not start: its Layer failed: <cause>`, with the plugin's secrets replaced. Plugins that
  already started are closed.
- `start` is an Effect that runs in the same scope after the Layer, with its services: use
  `Effect.acquireRelease` or `Effect.addFinalizer` for shutdown work. One that fails is
  `The plugin <name> did not start: its start failed: <cause>`.
- At shutdown the finalizers of the scope run, the last one first: `start`'s, then the Layer's services in the
  reverse order of their build. Closing has five seconds; a close that fails or is late is logged with the
  plugin's name and the redacted cause, and the other plugins still close.
- A fiber that a run forks (`Effect.forkChild`, `Effect.forkScoped`) is interrupted when the run ends. A fiber
  forked with `Effect.forkDetach` is the plugin's to stop: the host cannot find it.
- The finalizers of one run have five seconds, as the close of the plugin's scope has. A finalizer that is late
  does not hold the call: the run ends as a defect (a tool's outcome is then unknown, whatever `run` answered,
  because a release that did not end may have left its work half done), and the log has
  `a plugin's finalizer did not end in time; the run goes on without it` with the plugin and the part. With a
  deadline, a call so ends at most five seconds after its `timeoutSeconds`. The late finalizer itself cannot be
  interrupted: it runs until it ends by itself.
- The restart rule and call recovery do not change: a cut call is recovered from the Journal, and `reconcile`
  runs in a new process with a Layer built there (section 9).

### 16.4 How a run ends: the error mapping

For a tool's `run`:

| The Effect ends with                                                                                     | The agent reads                                                                                                                                                                                                                                                             | The Journal and the Ticket                                                                                                                                                                              | The log                                                                            |
| -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| A text, or `{ text, ... }`                                                                               | The text.                                                                                                                                                                                                                                                                   | The outcome (section 2.3).                                                                                                                                                                              | The `tool call` line.                                                              |
| A tagged failure of a tool with `readOnly: true`                                                         | The error's `message` (its tag when it has none), as a failed call.                                                                                                                                                                                                         | An outcome with `isError`, and `data: { error: { tag } }` for a person who reads the Ticket's history.                                                                                                  | A warning with the tool, the tag, the message and `outcome: changed nothing`.      |
| A tagged failure whose tag the tool lists in `changedNothing`                                            | The same.                                                                                                                                                                                                                                                                   | The same: the tool says that this failure proves nothing was written.                                                                                                                                   | The same warning.                                                                  |
| Any other tagged failure of a tool that is not `readOnly`                                                | The error's `message`, then `The outcome of <tool> is unknown: it may have taken effect. Check its effect before you call it again.`                                                                                                                                        | An outcome with `unknownOutcome`, and the tag. A call that is not `read` stays on the Ticket for a person; `reconcile`, when the tool has one, is asked at the next recovery of the Ticket (section 9). | The warning, with `outcome: unknown`.                                              |
| A tagged failure with `unknownOutcome: true`, in any tool                                                | The error's `message` alone: the author wrote the words for it.                                                                                                                                                                                                             | As the row above.                                                                                                                                                                                       | The warning, with `outcome: unknown`.                                              |
| A failure without a `_tag` (a text, a number, an object, `undefined`, an `Error` of no class of its own) | Its own words: the `message` of an `Error`, a text or a number as it is, an object as JSON, else `The tool failed and gave no reason.` Its tag is `Unknown`, so the rows above decide: a failed call for a `readOnly` tool, an unknown outcome with the note for any other. | As the matching row above, with `data: { error: { tag: "Unknown" } }`.                                                                                                                                  | The warning, with the tag `Unknown`, the plugin's text (redacted) and the outcome. |
| A defect (`Effect.die`, a throw, a service nobody gave)                                                  | `<tool> failed inside the plugin; its outcome is unknown; the cause is in haumea's log`                                                                                                                                                                                     | An outcome with `unknownOutcome`.                                                                                                                                                                       | An error with the cause.                                                           |
| The deadline (`timeoutSeconds`)                                                                          | `<tool> did not answer in time. Deadline passed after N seconds; its outcome is unknown`                                                                                                                                                                                    | An outcome with `unknownOutcome`. The fiber was interrupted, and its finalizers ran.                                                                                                                    | An error with the deadline.                                                        |
| An interruption by the host (a stop of the Ticket, a shutdown)                                           | Nothing: the run is over.                                                                                                                                                                                                                                                   | The intent has no outcome: the call is a cut call, and recovery decides it (section 9).                                                                                                                 | Nothing of the plugin's.                                                           |
| An interruption by the plugin itself (`Effect.interrupt`)                                                | As a defect.                                                                                                                                                                                                                                                                | As a defect.                                                                                                                                                                                            | An error: `The plugin's Effect interrupted itself.`                                |

The default follows the tool's kind, because a write's outcome is never assumed ([INVARIANTS](../INVARIANTS.md),
5): an author who forgets to classify a failure of a write gets a call that a person checks, never a half-done
write recorded as "nothing happened". `changedNothing` is on the tool and not on the error class, because the
same error can be raised before the write in one tool and after it in another, and because an error of a library
(`HttpClientError`, `SchemaError`) cannot carry a field. It takes the tags of the tool's own failure type: a tag
the tool cannot fail with does not compile.

```ts
haumea.tool({
    name: "incident_note",
    description: "Add a note to an incident's timeline.",
    parameters: haumea.args({ id: "string", text: "string" }),
    // The system refused the note for an incident it does not have: nothing was written.
    changedNothing: ["IncidentNotFound"],
    run: ({ id, text }) => Effect.sync(() => notes.add(id, text)), // fails with IncidentNotFound | WriteUnclear
});
```

Every text of these rows passes the plugin's redactor: a secret the host handed to the plugin is replaced in a
typed error's message, in `data`, and in each line the plugin's Effect logs, its annotations too.

For the other parts:

| Part                                   | A failure of the Effect, a defect, an interruption by itself, or its deadline                                          |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `toolCall` hook                        | `ToolCallDenied` is `{ deny }`, `ConfirmationRequired` is `{ confirm }`. Anything else refuses the call (section 2.4). |
| `toolResult`, `activity`               | Logged; the run goes on.                                                                                               |
| `reconcile`                            | The outcome stays unknown (section 9).                                                                                 |
| Command                                | The error's message is printed, and the command ends with code 1.                                                      |
| Notes, a skill's text                  | No note for that prompt; the agent reads that the skill cannot be read.                                                |
| Status, a panel's `render`             | The dashboard shows it as failed.                                                                                      |
| A model's `generate`                   | The model request failed (section 8.1).                                                                                |
| A Source's `verify`, `receive`, `send` | The request is refused, or the message is not sent ([009](009-sources.md), sections 1.2 and 1.6).                      |

### 16.5 Spans and log lines

Each run of a part is one span, named for the plugin and the part. A span that the plugin's own Effect
opens with `Effect.withSpan` is its child, and so are the requests of `HttpClient`. With `observability.otlp` in
the config they go to the collector with haumea's own spans.

| Part                            | Span name                                                                            | Attributes                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| A tool's `run`                  | `plugin.<plugin>.tool.<tool>`, under `agent.tool`                                    | `plugin`, `call`, `ticket`; `error.tag` for a tagged failure |
| A tool's `reconcile`            | `plugin.<plugin>.reconcile.<tool>`                                                   | `plugin`, `call`, `ticket`                                   |
| Hooks                           | `plugin.<plugin>.hook.toolCall`, `.toolResult`, `.activity`                          | `plugin`, `call`, `ticket`, `tool`; `entry` for `activity`   |
| A command                       | `plugin.<plugin>.command.<name>`                                                     | `plugin`                                                     |
| Notes, status, a skill, a panel | `plugin.<plugin>.notes`, `.status`, `.skill.<name>`, `.panel.<id>`                   | `plugin`                                                     |
| A model                         | `plugin.<plugin>.model.<name>`                                                       | `plugin`                                                     |
| A simple Source                 | `plugin.<plugin>.source.<kind>.verify`, `.receive`, `.send`, `.poll`                 | `plugin`; `message` for `send`                               |
| A full Source                   | `plugin.<plugin>.source.<id>.routes`, `.route`, `.run`, `.poll`, `.channel`, `.send` | `plugin`, `instance`; `message` for `send`                   |

`Effect.log*` of a plugin lands in haumea's log, with the annotation `plugin: <name>` and with the plugin's
secrets replaced. `Effect.annotateLogs` and `Effect.withLogSpan` of the plugin are kept on its lines, with the
plugin's secrets replaced in their values and in the labels of the log spans. The same holds for spans: the
name of a span the plugin opens, the keys and the values of the attributes it adds (`Effect.annotateCurrentSpan`,
`attributes` of `Effect.withSpan`), its events and its links reach the host's tracer with the plugin's secrets
replaced, and so does what it prints with `Console` of Effect ([015](015-plugin-trust.md), section 5). What it
writes past Effect (`console` of Node, a file) is not.

To see them without a collector: `haumea plugin test --trace` prints, after each test, one line for each part
that ran, with its time and how it ended, and the part's own spans under it; `haumea ask --offline --trace` does
the same when the session ends. `haumea ask --logs` (with or without `--offline`) prints the lines that the parts
log, which a session otherwise keeps out of the conversation.

### 16.6 Testing

<a id="166-testing-with-effect"></a>

The helpers of `@haumea/core/testing` are in section 12. Each returns an Effect and runs the plugin in the
test's own fiber, so what the test provides reaches the plugin:

| Helper                                                                                              | What of the test reaches it                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `callTool`, `runTool`, `checkToolCall`, `guardToolCall`, `notifyActivity`, `runCommand`, `askModel` | The Clock, the HTTP client, the log, and the Layer the test opened with `startPlugin`.                                                                                                          |
| `runTicket(options)`                                                                                | The same, and `options.layer`: a Layer in place of the plugins' own for the whole Ticket. A failure of the run, a script that ran out and the harness's deadline (`timeoutMs`) fail the Effect. |
| `postSource`, `pollSource`                                                                          | The Clock (a `verify` that checks a timestamp reads the test's time) and the HTTP client of `verify`, `receive` and `poll.run`; `fetch` when the test gives none.                               |
| `sendSource`, `sourceInstance`                                                                      | The HTTP client of `send`; `fetch` when the test gives none.                                                                                                                                    |
| `readSkill`, `readStatus`, `renderPanel`, `readNotes`                                               | The Clock, and the Layer the test opened with `startPlugin`.                                                                                                                                    |

With a `TestClock`, `runTicket` does not go on by itself: the Engine's own loops and the harness wait on the
clock (the harness in steps of 5 milliseconds). Fork it and give the fiber to `passingTime`, or run that test
on the real clock (`effectTest(name, effect, { clock: "live" })`, `it.live`). A tool's `timeoutSeconds` then
passes with no wait on the wall. One thing does not follow the test's clock: the `receivedAt` of an event is the
wall time.

What a test replaces, and how:

| To replace                   | Write                                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| The plugin's Layer           | `yield* startPlugin(plugin, { layer: Layer.succeed(Rota, fake) })`. The plugin's own is not built.                |
| Time                         | `effectTest` and `it.effect` run on a `TestClock`; then `TestClock.adjust("10 seconds")` or `passingTime(fiber)`. |
| The host's HTTP client       | `const http = fakeHttp((request) => new Response("ok"))`, then `effectTest(name, effect, { layer: http.layer })`. |
| A plugin's Layer in a Ticket | `runTicket({ ..., layer: Layer.succeed(Rota, fake) })`: no plugin's own Layer is built in that run.               |
| The settings and the secrets | `loadPlugin(file, { settings, secrets })`, as section 12 tells.                                                   |

`@effect/vitest` works where it is installed: a package, or this repository. A test file of the home runs on
Node's test runner under `haumea plugin test`, with nothing installed: there, `effectTest` is the test.
`effect`, `effect/testing` and `effect/http` resolve to haumea's own copies.

### 16.7 Coming from Effect 3

haumea runs on Effect 4.1.2. Each row was checked against that package. The left column does not exist there.

| In Effect 3                                                                 | In Effect 4.1.2                                                                                        |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `Context.Tag("key")<Self, Shape>()`, `Effect.Service`, `Context.GenericTag` | `class Rota extends Context.Service<Rota, Shape>()("key") {}`                                          |
| `Layer.scoped(Tag, effect)`                                                 | `Layer.effect(Tag, effect)`: it takes an Effect that needs a `Scope`.                                  |
| `Effect.fork`, `Effect.forkDaemon`                                          | `Effect.forkChild` (ends with its parent), `Effect.forkScoped`, `Effect.forkDetach`                    |
| `Effect.catchAll`, `Effect.catchAllCause`                                   | `Effect.catch`, `Effect.catchCause`; `Effect.catchTag` stays.                                          |
| `Effect.either`, the `Either` module                                        | `Effect.result`, the `Result` module                                                                   |
| `Effect.zipRight`, `Effect.zipLeft`                                         | `Effect.andThen`, `Effect.tap`                                                                         |
| `Schema.Literal("a", "b")`                                                  | `Schema.Literals(["a", "b"])`; `Schema.Literal` takes one value.                                       |
| `Schema.decodeUnknown`, `Schema.decode` (as Effects)                        | `Schema.decodeUnknownEffect`, `Schema.decodeEffect`; `decodeUnknownSync` stays.                        |
| `Schema.Redacted(Schema.String)` to decode a text into a `Redacted`         | `Schema.RedactedFromValue(Schema.String)`; `Schema.Redacted` expects a value that is redacted already. |
| `@effect/platform` (`HttpClient`, `HttpApi`), `@effect/cli`                 | `effect/http`, `effect/cli`: they are in the one package.                                              |
| `TestClock`, `TestContext` from `effect`                                    | `effect/testing`; `TestClock.layer()` is the Layer.                                                    |
| `@effect/schema`                                                            | `Schema` from `effect`.                                                                                |

## 17 Move a plugin written before 2026-12-01

Until 2026-12-01 a part could also be written with plain functions and promises, and the Effect constructors
were under `haumea.effect`. There is one form now. A plugin in the old form does not load, and each message
says what to write. The whole change, one row for each thing:

| Before                                                                                                | Now                                                                                                                                     | The message of an old plugin                                                                                                                      |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `haumea.effect.plugin`, `haumea.effect.tool`, `.hooks`, `.command`, `.model`, `.source`, `.configure` | The same names without `.effect`: `haumea.plugin`, `haumea.tool`, ...                                                                   | `` `haumea.effect` is gone: its constructors are the only ones now. ... ``                                                                        |
| `PluginEffect` from `@haumea/core/plugin`                                                             | The `haumea` object of the default export; `ToolCall`, `Settings` and the other services are exports.                                   | A compile error: the export does not exist.                                                                                                       |
| `run: async (args, call) => text`                                                                     | `run: (args) => Effect.tryPromise(...)`, or `Effect.gen`; `call` is `yield* haumea.ToolCall`.                                           | `` `run` of the tool <name> is an `async` function, which answers a promise. ... ``                                                               |
| `run: (args, call) => text`                                                                           | `run: (args) => Effect.succeed(text)`                                                                                                   | `` `run` of the tool <name> takes 2 parameters and gets 1. ... ``; with one parameter, at its first call: `... answered a string, not an Effect.` |
| `call.signal`                                                                                         | Nothing: the host interrupts the Effect. For a promise: `Effect.tryPromise({ try: (signal) => fetch(url, { signal }) })`.               | The compiler; at run, the signal is `undefined`.                                                                                                  |
| `call.id`, `call.ticket`, `call.progress(text)`                                                       | `(yield* haumea.ToolCall).id`, `yield* haumea.CurrentTicket`, `yield* call.progress(text)`                                              | The two-parameter message above.                                                                                                                  |
| `throw new Error("...")` in a tool, for a failure that changed nothing                                | `Effect.succeed({ text, isError: true })`, or a tagged failure in `changedNothing`                                                      | None: a throw is still a defect, an unknown outcome.                                                                                              |
| `hooks: { toolCall: (event) => ({ deny }) }`                                                          | `hooks: haumea.hooks({ toolCall: (event) => Effect.succeed({ deny }) })`                                                                | `` `hooks` was not made with `haumea.hooks({ ... })`. Wrap the object in it: ... ``                                                               |
| `haumea.command({ run: async (words, context) => ... })`                                              | `run: (words) => Effect.gen(...)` with `yield* haumea.CurrentCommand`; `say` returns an Effect.                                         | `` `run` of the command <name> ... The second parameter `context` is gone: it is the service CurrentCommand ... ``                                |
| `start: () => stop`, `start: async () => stop`                                                        | `start: Effect.acquireRelease(open, close)`; a shared client in `layer`.                                                                | `` `start` is a function. It is an Effect now, run in the plugin's scope when serving starts: ... ``                                              |
| `haumea.store(name)`, `haumea.dataDir`                                                                | The service `PluginData`: `(yield* haumea.PluginData).store(name)`, whose methods return Effects, and `.dir`.                           | `` `haumea.store` is gone: a plugin's stores are the service PluginData. ... ``                                                                   |
| `haumea.configure({ name, settings: schema, make })`                                                  | `haumea.configure({ settings: haumea.Settings()("name", schema), make })`, or the parts next to `settings`.                             | `` `haumea.configure({ name, settings, make })` changed: the name and the Schema of the settings are one service class now. ... ``                |
| `make: async (settings) => parts`                                                                     | `make: (settings) => parts`; work belongs in `layer` or `start`.                                                                        | `` `make` of the plugin <name> answered a promise. It must answer the parts themselves, ... ``                                                    |
| `notes: (ticket) => text`, `status: () => rows`, `render: () => blocks`, a skill's `text: () => text` | The same function with `Effect.succeed(...)` around the value, or an Effect that reads a service.                                       | At its first run: `... answered a string, not an Effect.`; the note, the status or the panel is left out as one that failed.                      |
| A model's `generate: async ({ signal, onText }) => response`                                          | `generate: (request) => Effect.tryPromise(...)`, or a Stream of pieces in place of `onText`.                                            | `` `generate` of the model <name> is an `async` function ... ``                                                                                   |
| A Source's `verify`, `receive`, `send` as plain or `async` functions                                  | The same functions, each returning an Effect; `secret`, `binds` and `setup` stay as they are.                                           | `` `receive` of the Source kind <kind> is an `async` function ... ``                                                                              |
| A default export that is `async`, or answers an Effect                                                | A function that answers the parts at once.                                                                                              | `its default export answered a promise. It must answer the parts themselves: ...`                                                                 |
| `PluginTest.callTool(...)`, and `await callTool(...)`                                                 | One kit: `callTool(...)` returns an Effect. In a test: `effectTest(name, Effect.gen(...))`, `it.effect`, or `await run(callTool(...))`. | A compile error, or `callTool(...).then is not a function` in JavaScript.                                                                         |
| `haumea plugin new <name> --effect`                                                                   | `haumea plugin new <name> --service`; every starter is in the one form.                                                                 | `` `--effect` is gone: every starter is written with Effect now, ... ``                                                                           |
| `plugin.effect.ts` next to `plugin.mjs` in `examples/`                                                | One file for each example.                                                                                                              |                                                                                                                                                   |

Nothing of a setup changes: the config, the Policy, the settings entries, the state and the stores of
`state/plugins/` are read as before.
