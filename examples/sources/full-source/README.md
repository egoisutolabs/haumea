<!-- Owns the full Source walkthrough and its test and setup instructions. -->

# A signed case Source

Use `defineSource` when a provider needs more than plain functions: a socket, a poll loop, several routes or a
sender with a service of its own. A signature, a challenge, a closed thread, buttons and a Thread binding fit
`haumea.source` ([chatter-source.ts](../chatter-source.ts)); this example shows the same in the full
contract, so you can see what each part is built from.
This example receives machine events for cases and replies to the same case. It has three parts:

| File                   | Responsibility                                                                  |
| ---------------------- | ------------------------------------------------------------------------------- |
| [index.ts](index.ts)   | Decode settings; compose the route, sender, receiving scope, notes and `binds`. |
| [routes.ts](routes.ts) | Check the raw-body HMAC and await Inbox admission before answering `202`.       |
| [sender.ts](sender.ts) | Send one reply with the original receipt id as its idempotency key.             |

The only haumea import is `@haumea/core/plugin`. Effect and its HTTP modules supply the full Source
contract. A request flows through these steps:

1. `POST /hooks/ops/cases` receives `{"id":"event-7","case":"42","text":"Investigate the failure."}`.
2. The route checks `x-case-signature`: the lowercase hex HMAC-SHA256 of the exact body bytes with
   the instance's `secret`. It checks before decoding JSON. A changed body or absent signature gets `401`.
3. Valid JSON becomes Trigger `ops:event-7`, Thread `ops:case:42`, a machine actor and reply Channel `ops/42`.
4. The route awaits `Inbox.admit(trigger)`, then answers `202`. Serving supplies the durable Inbox;
   admission still passes the Policy, and an accepted event does not itself authorize work.
5. `binds` names `ops:case:42` when a Ticket opens from that Trigger. It rejects another Source's identity.
6. The outbox later calls the sender. The receipt id becomes `idempotency-key`; the provider must honor it
   across retries. A failed request returns a `ChannelError`, never a false success.

`binds` makes the case a Follow that can keep a ready Ticket open. Send the same signed payload with
`"action": "closed"` to call `Inbox.threadClosed`, or `"action": "reopened"` to call `threadReopened`.
These return `204` after the Inbox finishes, without admitting new work. Omit `action` or use `"opened"`
for a new message. The [Inbox tests](../full-source-inbox.test.ts) check both changes and hold admission
open to prove that the route waits before acknowledging it.

From the checkout root:

```sh
pnpm --dir examples exec vitest run test/full-source.test.ts test/full-source-inbox.test.ts
pnpm --dir examples exec tsc --noEmit
```

The [tests](../full-source.test.ts) use `loadPlugin`, `postSource` and `sendSource` from
`@haumea/core/testing`. They check signature refusal, tampering, route selection, invalid payloads and
settings, identity, binding, the receipt key and failed sends. `postSource` collects Triggers without
durable storage or deduplication; `sendSource` tests one attempt, not the outbox retry loop.

For a local trial, keep the three files together in `local/signed-cases/` next to your config, and add
`"plugins": ["./local/signed-cases/index.ts"]`. Nothing is installed there: for the files of your setup, haumea
resolves `@haumea/core/plugin`, `effect` and `effect/http` to its own copies, so the Source shares one `Inbox`
with the host ([a test](../full-source-home.test.ts) loads it from such a folder). In the default trust
mode, local TypeScript loads without a build. Then run:

```sh
haumea source add signed-cases ops
haumea secret set OPS_SECRET
haumea doctor
```

Replace `sources.ops.settings.endpoint` with your reply service. The setup starts with empty admission:
add the intended machine-event admission row and an acceptance rule before expecting a Ticket.
For `pluginTrust: "required"`, build and install a package so its relative imports are captured together;
follow the [package migration](../../../docs/015-plugin-trust.md#3-move-a-multi-file-plugin-into-a-package).
See [the Source contract](../../../docs/009-sources.md#11-the-contract) for all optional parts and services.
