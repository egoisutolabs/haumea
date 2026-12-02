<!-- Owns the index of the copyable plugin examples and their test instructions. -->

# Plugin examples

haumea has one plugin system. Its code is in [`packages/core/src/plugins`](../packages/core/src/plugins/);
[`sources/`](../sources/) at the top of the repository holds the Source kinds that ship with haumea, and they are
plugins like these. This folder holds tested plugins to copy: one folder for each topic, and in it each example
as one file beside its tests (`hello.mjs`, `hello.test.ts`, `hello.home-test.mjs`). Your own plugins go in the
`plugins/` folder of your home directory.

Copy a file into `plugins/` next to your config. Each file runs on its own, with no build: a `.mjs` file as it
is, and a `.ts` file too, which haumea loads without a compiler. An example is TypeScript where its types are
the point: a service class, a tagged error, typed settings. The host passes its API to the default function,
and the JSDoc types help an editor without adding a runtime import.
Give each tool a tool rule of the Policy before agents use it (`haumea policy tool <pattern> <tier>`). A read hint grants no authority.
To try a file with no model and no config change, run `haumea ask --offline --plugin <file>`.

Every example is written the one way a plugin is written: data stays data, and each function returns an Effect
([012](../docs/012-plugins.md), section 1.1). A "home" test is written for Node's test runner with `effectTest`,
as a test in your home is: `haumea plugin test` runs it there, and
[home-tests.test.ts](test/home-tests.test.ts) runs each of them that way here. The other tests use Vitest. The
"Recipe" column names the section of the
[013 Plugin cookbook](../docs/013-cookbook.md) that gives the problem, the lines that matter and the config.

## Tools

A tool is a function the agents may call when the Policy has a rule for it.

| Example            | What it teaches                                                                                 | File                                                 | Tests                                                                                                      | Recipe |
| ------------------ | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------ |
| on-call            | A first tool: typed arguments, a read hint, an error the agent can read.                        | [on-call.mjs](tools/on-call.mjs)                     | [test](tools/on-call.test.ts), [Ticket](tools/on-call.ticket.test.ts), [home](tools/on-call.home-test.mjs) |        |
| json-schema-tool   | Arguments given as a plain JSON Schema object.                                                  | [json-schema-tool.mjs](tools/json-schema-tool.mjs)   | [test](tools/json-schema-tool.test.ts)                                                                     |        |
| configured-status  | Settings decoded with `configure`, and an `env:` secret the host resolves.                      | [configured-status.ts](tools/configured-status.ts)   | [test](tools/configured-status.test.ts)                                                                    |        |
| flaky-upstream     | A read that retries with a Schedule inside one deadline (`timeoutSeconds`), and fails honestly. | [flaky-upstream.ts](tools/flaky-upstream.ts)         | [test](tools/flaky-upstream.test.ts)                                                                       | 6      |
| idempotent-restart | A write with the call id as its key, and `reconcile` after a crash: done, not done, unknown.    | [idempotent-restart.ts](tools/idempotent-restart.ts) | [test](tools/idempotent-restart.test.ts)                                                                   | 7      |
| fleet-check        | A slow read that shows progress (`ToolCall.progress`) and keeps its rows as `data`.             | [fleet-check.mjs](tools/fleet-check.mjs)             | [test](tools/fleet-check.test.ts)                                                                          | 19     |

## Hooks

A hook guards calls or hears of activity. It can refuse a call or ask for a person; it can never allow one.

| Example            | What it teaches                                                                               | File                                                   | Tests                                                                              | Recipe |
| ------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------- | ------ |
| maintenance-window | A `toolCall` hook that refuses writes outside a window from settings, and never a read.       | [maintenance-window.mjs](hooks/maintenance-window.mjs) | [test](hooks/maintenance-window.test.ts)                                           | 1      |
| two-person-rule    | `{ confirm }` for the tools the team names, also under `auto`; a Policy denial stays.         | [two-person-rule.mjs](hooks/two-person-rule.mjs)       | [test](hooks/two-person-rule.test.ts), [home](hooks/two-person-rule.home-test.mjs) | 2      |
| permission-gate    | `{ confirm }` on a dangerous argument of a tool another plugin owns; stand-in tools in tests. | [permission-gate.ts](hooks/permission-gate.ts)         | [test](hooks/permission-gate.test.ts)                                              | 15     |
| rate-limit         | A `toolCall` hook that counts calls of one Ticket, and an `activity` hook that forgets it.    | [rate-limit.mjs](hooks/rate-limit.mjs)                 | [test](hooks/rate-limit.test.ts)                                                   | 3      |
| ticket-webhook     | An `activity` hook that tells another system of opened and ended Tickets, with its own retry. | [ticket-webhook.mjs](hooks/ticket-webhook.mjs)         | [test](hooks/ticket-webhook.test.ts)                                               | 5      |

## Sources

A Source kind is where requests and events come from. The four kinds in [`sources/`](../sources/) at the top of the repository are made the same way.

| Example        | What it teaches                                                                                       | File                                           | Tests                                                              | Recipe |
| -------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------ | ------ |
| pager          | The smallest whole Source: `setup`, a shared secret, `receive`, and `send` with an idempotency key.   | [pager.mjs](sources/pager.mjs)                 | [test](sources/pager.test.ts), [home](sources/pager.home-test.mjs) |        |
| slack-source   | Chat messages of people become Triggers in the Thread of their conversation; replies go to a webhook. | [slack-source.mjs](sources/slack-source.mjs)   | [test](sources/slack-source.test.ts)                               | 10     |
| chatter-source | A chat provider in one file: its own request signature, a URL challenge, a closed thread, buttons.    | [chatter-source.ts](sources/chatter-source.ts) | [test](sources/chatter-source.test.ts)                             |        |
| poll-source    | A provider with no webhook: `poll` asks it each minute, with a cursor that survives a restart.        | [poll-source.mjs](sources/poll-source.mjs)     | [test](sources/poll-source.test.ts)                                | 21     |

[full-source](sources/full-source/README.md) is a Source in the full contract (`defineSource`): a signed custom
route, Inbox admission, delivery and a Thread binding, in three files. Its tests are beside the folder:
[full-source.test.ts](sources/full-source.test.ts), [full-source-inbox.test.ts](sources/full-source-inbox.test.ts)
and [full-source-home.test.ts](sources/full-source-home.test.ts), which loads it from a home's `plugins/` folder.

## Models

A plugin can give a model endpoint, or answer as the model itself. [models/README.md](models/README.md) walks through the config of `private-model`.

| Example        | What it teaches                                                                                                            | File                                            | Tests                                                                      | Recipe |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------- | ------ |
| private-model  | A named OpenAI-compatible endpoint from a resolved key, selected as `plugin:private` in [haumea.json](models/haumea.json). | [private-model.mjs](models/private-model.mjs)   | [test](models/private-model.test.ts)                                       |        |
| echo-model     | A custom model: `generate` takes the request and answers a Stream of pieces: text, or a tool call.                         | [echo-model.ts](models/echo-model.ts)           | [test](models/echo-model.test.ts), [home](models/echo-model.home-test.mjs) |        |
| local-model    | A rule table that answers as both roles with no network, for a drill.                                                      | [local-model.mjs](models/local-model.mjs)       | [test](models/local-model.test.ts)                                         | 14     |
| messages-model | A model behind the anthropic-messages wire format, with `haumea.adapters.anthropicMessages`.                               | [messages-model.mjs](models/messages-model.mjs) | [test](models/messages-model.test.ts)                                      | 18     |

## Panels and status

What a plugin shows on the dashboard: panels of blocks, sandboxed frames and status rows.

| Example       | What it teaches                                                                  | File                                          | Tests                                                                          | Recipe |
| ------------- | -------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------ | ------ |
| queue-panels  | The five plain block kinds in one pinned panel.                                  | [queue-panels.mjs](panels/queue-panels.mjs)   | [test](panels/queue-panels.test.ts), [home](panels/queue-panels.home-test.mjs) |        |
| frame-chart   | A sandboxed frame whose script draws a chart from numbers inside its HTML.       | [frame-chart.mjs](panels/frame-chart.mjs)     | [test](panels/frame-chart.test.ts)                                             |        |
| frame-tickets | A frame that names `data: ["tickets"]` and draws what the dashboard posts to it. | [frame-tickets.mjs](panels/frame-tickets.mjs) | [test](panels/frame-tickets.test.ts)                                           |        |
| status-page   | A `status` row and a pinned panel with a `link`.                                 | [status-page.mjs](panels/status-page.mjs)     | [test](panels/status-page.test.ts)                                             | 12     |

## Commands

A command adds `haumea <name>` to the command line. It runs in the terminal's process.

| Example              | What it teaches                                                                       | File                                                          | Tests                                                                | Recipe |
| -------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------- | ------ |
| hello                | A first command that prints through the service `CurrentCommand`.                     | [hello.mjs](commands/hello.mjs)                               | [test](commands/hello.test.ts), [home](commands/hello.home-test.mjs) |        |
| email-digest-command | A command that reads a Source's `settings` and `secrets` and prints lines for a mail. | [email-digest-command.mjs](commands/email-digest-command.mjs) | [test](commands/email-digest-command.test.ts)                        | 13     |

## State and lifecycle

What a plugin keeps: its store, and a client that starts once and stops with haumea.

| Example       | What it teaches                                                                                       | File                                       | Tests                                                        | Recipe |
| ------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------ | ------ |
| todo          | The store of `PluginData`: a tool writes it, a command and a status row read it from another process. | [todo.ts](state/todo.ts)                   | [test](state/todo.test.ts), [home](state/todo.home-test.mjs) | 16     |
| shared-client | One client for several tool calls, opened once and closed at shutdown: a Layer with a finalizer.      | [shared-client.ts](state/shared-client.ts) | [test](state/shared-client.test.ts)                          | 20     |

## Notes, skills and helper agents

What the worker is told, what it reads on demand, and the helpers it can start. None of these gives permission.

| Example            | What it teaches                                                                                    | File                                                    | Tests                                                              | Recipe |
| ------------------ | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------ | ------ |
| runbook-skill      | `skills` the worker reads on demand, and one line of `notes` that says they exist.                 | [runbook-skill.mjs](agents/runbook-skill.mjs)           | [test](agents/runbook-skill.test.ts)                               | 8      |
| pirate             | `notes` as a function: a command changes what the worker is told with no restart.                  | [pirate.mjs](agents/pirate.mjs)                         | [test](agents/pirate.test.ts), [home](agents/pirate.home-test.mjs) | 17     |
| log-searcher-agent | A helper agent that sees only `logs_*`; the Policy, an Approval and the Journal still hold for it. | [log-searcher-agent.mjs](agents/log-searcher-agent.mjs) | [test](agents/log-searcher-agent.test.ts)                          | 9      |

## Recipes

Plugins of several parts, for problems a maintenance team has.

| Example         | What it teaches                                                                                        | File                                             | Tests                                                                        | Recipe |
| --------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------- | ------ |
| audit-log       | A JSON-lines file of calls and notices: `configure`, a scoped `start` that closes the file, two hooks. | [audit-log.mjs](recipes/audit-log.mjs)           | [test](recipes/audit-log.test.ts)                                            | 4      |
| cost-meter      | A `toolResult` hook that counts, and a panel that shows the counts.                                    | [cost-meter.mjs](recipes/cost-meter.mjs)         | [test](recipes/cost-meter.test.ts), [home](recipes/cost-meter.home-test.mjs) | 11     |
| incident-helper | One whole plugin: typed settings, a client Layer, three tools with typed errors, a hook, a panel.      | [incident-helper.ts](recipes/incident-helper.ts) | [test](recipes/incident-helper.test.ts)                                      | 22     |

## A plugin as a package

[packages/package-example](packages/package-example/) is a plugin as an npm package, as the CLI made it with this
command from the root:

```sh
haumea plugin new package-example --package examples/packages/package-example
```

It contains `src/index.ts`, `test/index.test.ts`, `package.json`, `tsconfig.json`
and a README. It is a standalone package inside the examples directory, not an
extra workspace member. Tests here use the existing workspace dependencies.
Copy the directory outside this repository and follow its README to install,
typecheck, test, build and publish it. No package was installed or published to
make this example.

## Settings and Sources

For `configured-status`, add this entry to your config:

```json
{
    "pluginSettings": {
        "configured-status": {
            "endpoint": "https://status.example/health",
            "token": "env:STATUS_TOKEN"
        }
    }
}
```

Run `haumea secret set STATUS_TOKEN`, then `haumea policy tool configured_status read`.
The host resolves the secret before any part of the plugin runs. The unit test supplies the resolved
value through `loadPlugin`; it does not read real secrets or resolve `env:` itself.

For the pager, run `haumea source add pager oncall` and `haumea secret set ONCALL_SECRET`, and set `endpoint`
to your pager's reply address. Add admission rows, or people on the allowed list, before expecting work.
Send authenticated alerts to `/sources/oncall` with string fields `id`, `room` and `text`, and the secret in the
`x-haumea-token` header. The reply endpoint must accept the example's JSON
message and honor `idempotency-key` to avoid duplicate replies after retries.

The external services in these examples are placeholders. Replace them with your
provider's API. The tests stub them; they make no network requests.

## Test a plugin

Each test is beside its example. It uses `@haumea/core/testing` to load and exercise the plugin. Every helper
of the kit returns an Effect, so a test's body is an Effect: under Vitest with `it.effect` of `@effect/vitest`,
and under Node's runner with `effectTest` of the kit. A custom model is asked with `askModel` of the kit, as the
host asks it ([echo-model.test.ts](models/echo-model.test.ts)). CLI command, role selection of a model endpoint
and dashboard checks also use their host modules; the public kit has no runner for those surfaces. Plugin code
uses only the public plugin API. They need no running host or model.

```js
import assert from "node:assert/strict";
import { callTool, effectTest, loadPlugin } from "@haumea/core/testing";
import { Effect } from "effect";

effectTest(
    "says who is on call",
    Effect.gen(function* () {
        const plugin = yield* loadPlugin(
            new URL("./on-call.mjs", import.meta.url)
        );
        const result = yield* callTool(plugin, "on_call_lookup", {
            team: "payments",
        });

        assert.equal(result.text, "payments: Alice");
    })
);
```

Direct helpers test one part. `callTool` does not check Policy. `guardToolCall`
checks tool rules and hooks but does not grant an Approval or write a Journal.
`postSource` collects Triggers in a fresh Inbox; it does not store or deduplicate
them. `sendSource` makes one send attempt without outbox retries.

`runTicket` uses the real Engine and Journal with scripted model turns and memory
state ([on-call.ticket.test.ts](tools/on-call.ticket.test.ts)). [shared-client.test.ts](state/shared-client.test.ts) checks startup and
shutdown. [idempotent-restart.test.ts](tools/idempotent-restart.test.ts) cuts after the
provider commits but before the Journal records the outcome. Its `restart()`
checks the receipt, preserves the call id and sends no second write. Scope cleanup
still runs at the cut; this is not an OS crash or a SQLite durability test.

[`test/`](test/) holds what is not about one example: [home-tests.test.ts](test/home-tests.test.ts), which runs
the home tests through `haumea plugin test`; [effect-types.test.ts](test/effect-types.test.ts) and
[args-types.test.ts](test/args-types.test.ts), which check with the compiler that a wrong plugin does not compile;
[author-guide.test.ts](test/author-guide.test.ts), [schema-cheat-sheet.test.ts](test/schema-cheat-sheet.test.ts)
and [quick-start.test.ts](test/quick-start.test.ts), which run what the plugin guide says; and
[helpers.test.ts](test/helpers.test.ts) and [plugin-secrets.test.ts](test/plugin-secrets.test.ts), which check the
testing kit itself.

See [012 Write a plugin](../docs/012-plugins.md), section 6, for which helper tests which part, and
[014 Plugin reference](../docs/014-plugin-reference.md), section 12, for every helper and its signature,
including `notifyActivity`, `checkToolCall` and `runCommand`.

From this directory, run:

```sh
pnpm -s tsc --noEmit
pnpm -s vitest run
```

Both commands include the generated package's source and tests. From the root,
`pnpm --filter @haumea/examples typecheck` and `pnpm --filter @haumea/examples test`
do the same work. The workspace's `pnpm check` includes these scripts.

Check all document links, anchors and numbered references with `python3 examples/check-docs.py` from the root.
