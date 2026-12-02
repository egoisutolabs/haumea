<!-- Owns the Source contract and provider connections. -->

# 009 Sources and tool servers

This document tells how haumea connects to other systems: the Source contract, the kinds that haumea has,
how to add a kind, and the MCP tool servers.
It builds on [003 Architecture](003-architecture.md).

## 1 Sources

![Source plugins: kinds in a catalog, instances from the config, one registry](images/sources.svg)

A Source is an instance of a kind that a plugin supplies. The core knows only Triggers, Threads, Channels and the Policy. It knows no provider.

### 1.1 The contract

A Source kind (`packages/core/src/sources/kind.ts`) describes one provider. Its package owns settings,
events, authentication, routes and delivery. `defineSource` makes a kind from:

| Part          | Function                                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------------------- |
| `kind`        | The name that the config uses, such as `teams`.                                                            |
| `description` | Text that describes the kind.                                                                              |
| `settings`    | An Effect Schema. The registry decodes the settings of each instance strictly: an unknown key is an error. |
| `make`        | Builds the parts of one running instance from its id and its decoded settings.                             |
| `setup`       | Optional: how `haumea source add` starts an instance ([012](012-plugins.md), section 5).                   |

The parts of a running instance:

| Part             | Optional | Function                                                                                                          |
| ---------------- | -------- | ----------------------------------------------------------------------------------------------------------------- |
| `routes`         | yes      | HTTP routes that receive events, such as a webhook.                                                               |
| `route`          | yes      | The path the instance receives on. With routes and no `route`, it is `/sources/<id>`.                             |
| `run`            | yes      | A long-lived intake, such as a socket, a chat gateway or a poll loop. It runs in the background.                  |
| `scope(row)`     | no       | Does the instance listen to this receiving scope, and does it receive every message there? Revalidation reads it. |
| `channel`        | yes      | The write side, built one time. `buttons` tells if the channel shows Approve and Deny buttons.                    |
| `binds(trigger)` | yes      | Names a Thread that a Ticket owns when opened by this Trigger.                                                    |
| `notes`          | no       | Facts for agents, such as the form of the instance's Thread keys.                                                 |

`make({ id, settings })` is synchronous. It returns the parts above or a `SourceError`.
`defineSource` also exposes `settingsSchema`, including its local definitions. The config JSON Schema uses
it to complete and check `sources.<id>.settings` for that kind ([011](011-setup.md), section 3.4).
A sender has `send(message)`, `buttons` and `maxChars`. The full contract uses Effect. Most kinds do not need
it: section 1.2 is the simple Source, and section 1.7 tells when the full contract is the right one.
`make` is a field of the definition only. The kind that `defineSource` answers has `load`; a test reads an
instance with `sourceInstance` (section 1.3).
The [signed case Source](../examples/sources/full-source/README.md) is a worked `defineSource` composition: its custom
route checks an HMAC over the raw body, awaits the Inbox, and supplies a sender and `binds`. Its tests use
`@haumea/core/testing`; the collecting Inbox does not prove durable storage or deduplication.

Rules for a kind:

- The instance id is opaque. Use it as the `source` of each Trigger, of each actor and of each Channel, and as the start of each Thread key. Then two instances of one kind never mix.
- Translate the provider's words into the domain inside the kind. Put other provider facts, such as a pull request number, in `Trigger.meta`.
- Capture services, such as an HTTP client or signing keys, when the routes are built. A route handler then needs nothing for each request.
- A kind does not call the Engine. It puts Triggers in the Inbox, which is all of the runtime that its parts get
  ([015](015-plugin-trust.md), section 1.1).

### 1.2 A simple Source

<a id="12-a-source-from-plain-functions"></a>

Most providers need no more than `haumea.source({ ... })`: plain values and a few functions, in a file of your
`plugins/` folder. The functions that do work (`verify`, `receive`, `send`, `poll.run`) return Effects, as every
function of a plugin does ([012](012-plugins.md), section 1.1); `setup`, `secret` and `binds` only pick a value
and return it. haumea checks the definition when the plugin loads: a misspelled field stops the start with its
name and the fields that exist, and an `async` function with the sentence that says what to write.

| Field         | Needed | What it is                                                                                                                  |
| ------------- | ------ | --------------------------------------------------------------------------------------------------------------------------- |
| `kind`        | yes    | The name that the config uses.                                                                                              |
| `description` | yes    | One sentence for `haumea source list`.                                                                                      |
| `settings`    | yes    | The Schema of an instance's settings, or `haumea.anySettings`. An unknown key is an error.                                  |
| `setup`       | no     | What `haumea source add` writes for a new instance, with its `next` and `example` lines ([012](012-plugins.md), section 5). |
| `secret`      | no     | `(settings) => string`: the shared secret that a request sends in the header `x-haumea-token`.                              |
| `verify`      | no     | `(request, settings)`: the provider's own authentication, in place of `secret`. See below.                                  |
| `receive`     | no     | `(body, settings, request)`: what haumea does with one request. See the answers below.                                      |
| `send`        | no     | `(message, settings)`: deliver one message. See section 1.6.                                                                |
| `poll`        | no     | `{ every, run }`: ask a provider that sends no webhook, at an interval. See "A poll" below.                                 |
| `buttons`     | no     | `true` when `send` draws Approve and Deny (section 1.4). The default is `false`.                                            |
| `maxChars`    | no     | The most characters of one message. The default is 4000 (section 1.6).                                                      |
| `rows`        | no     | The rows of the admission table that the kind produces (section 1.5).                                                       |
| `binds`       | no     | `(event) => thread`: the thread that a Ticket owns (section 1.5).                                                           |
| `notes`       | no     | Facts for the agents, such as the form of a thread.                                                                         |
| `route`       | no     | `{ path, methods }`. `<id>` in the path is the instance id. The default is `POST /sources/<id>`.                            |

A kind with `receive` needs `secret` or `verify`. Without one of them an instance does not start. A kind with
only `poll` needs neither: it has no route.

**The request.** `verify` and `receive` get the request as plain values:

| Field        | Value                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `method`     | `"POST"`, or another method of `route.methods`.                                                 |
| `path`       | The path without the query.                                                                     |
| `query`      | The query as a record: `{ challenge: "abc" }` for `?challenge=abc`.                             |
| `headers`    | The headers, with lower-case names.                                                             |
| `rawBody`    | The body exactly as it came, as text. Check a signature against this, never against `body`.     |
| `body`       | The body as JSON. `undefined` for an empty body, and for a body whose content type is not JSON. |
| `receivedAt` | When haumea got the request, as an ISO time.                                                    |

A body of at most 5 MiB is read. A body that says it is JSON and is not gets 400.

**`verify`** returns an Effect that succeeds with `true` to accept. `false`, or a short reason, refuses: the sender gets 401 with the JSON body
`{ "error": "<reason>" }`. haumea removes the plugin's secrets from the reason. Two ready checks cover the common
schemes, so most kinds write one line:

```js
// A provider that signs its requests. Chatter signs "<timestamp>:<raw body>" and sends "v1=<hex digest>".
verify: haumea.hmac({
    algorithm: "sha256", // or "sha1", "sha512"
    secret: (settings) => settings.signingSecret,
    payload: (request) => `${request.headers["x-chatter-timestamp"]}:${request.rawBody}`,
    signature: (request) => request.headers["x-chatter-signature"],
    prefix: "v1=", // optional; GitHub uses "sha256="
    encoding: "hex", // or "base64"; the default is "hex"
    // Optional. With it, a request older than `maxAgeSeconds` (default 300) is refused, so a copy sent later fails.
    timestamp: (request) => request.headers["x-chatter-timestamp"],
}),

// A sender that puts a shared secret in a header of its own name.
verify: haumea.sharedSecret({ header: "x-relay-token", secret: (settings) => settings.secret }),
```

`haumea.hmac` compares in constant time, refuses an empty secret, and says only `The signature does not match.`,
`The request has no signature.` or that the timestamp is too old. `secret` can also be a plain text. The
readers (`secret`, `payload`, `signature`, `timestamp`) return values; the `verify` that `haumea.hmac` makes
returns an Effect, and reads the host's Clock.

**What `receive` succeeds with.** `body` is the JSON body, `settings` the instance's settings (use them to drop the
bot's own messages), `request` the table above.

| Answer                                         | What haumea does                                                                                         | Sender gets         |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------- |
| nothing (`undefined`)                          | Drops the request: it is not for haumea.                                                                 | 202                 |
| an event: `{ thread, text, ... }`              | Stores it as a Trigger. The Policy then decides.                                                         | 202                 |
| `{ respond: { status, body?, headers? } }`     | Stores nothing and sends this answer, such as a provider's URL-verification challenge.                   | what `respond` says |
| `{ closed: thread }`                           | Records that the thread ended (`outcome: "merged"` for work that was taken). See `binds` in section 1.5. | 202                 |
| `{ reopened: thread }`                         | Records that a closed thread is open again.                                                              | 202                 |
| `{ approval: { id, verdict }, actor, thread }` | Stores a person's click on Approve or Deny (section 1.4).                                                | 202                 |
| a list of these                                | Does each in order, for a provider that sends events in batches.                                         | 202                 |
| something else, a failure, or a throw          | Stores nothing, and writes the fault to the log.                                                         | 400 with the fault  |

A text `body` of `respond` is sent as text; any other value is sent as JSON. The 202 is sent only after
everything is stored.

The fields of an event:

| Field       | Needed | Value                                                                                                            |
| ----------- | ------ | ---------------------------------------------------------------------------------------------------------------- |
| `thread`    | yes    | The conversation or object, such as `<channel>/<thread id>`. haumea puts the instance id in front.               |
| `text`      | yes    | What was said.                                                                                                   |
| `id`        | no     | The provider's id of the event. A second copy with the same id does nothing. The default is a hash of the body.  |
| `actor`     | no     | `{ id, name?, human? }`. `id` is what `haumea policy allow` names. Without an actor the event is from a machine. |
| `addressed` | no     | `"mention"` when a person named the bot, `"direct"` for a one-to-one chat. Leave it out for any other message.   |
| `row`       | no     | The row of the admission table (section 1.5). The default is `events`.                                           |
| `observed`  | no     | Overrides what `rows` says for this one event (section 1.5).                                                     |
| `replyTo`   | no     | The address that `send` gets for answers. The default is the thread.                                             |
| `signal`    | no     | `"failing"` or `"recovered"`, for an alert or a build.                                                           |
| `meta`      | no     | Provider facts as text, such as a build URL. The core does not read them.                                        |

**A poll.** A provider that cannot call haumea is asked: `poll: { every, run }`.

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

| Part                    | What it is                                                                                                                                    |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `every`                 | The wait between two turns, as a duration: `"30 seconds"`, `"1 minute"`. The first turn runs when the instance starts.                        |
| `run(cursor, settings)` | Returns an Effect of `{ events, cursor? }`. `cursor` is any JSON value: `undefined` on the first turn, then what the last turn answered.      |
| `events`                | Events as `receive` answers them (the table below). Give each its provider's `id`.                                                            |
| The cursor              | Kept in the plugin's data (`state/plugins/<plugin>/poll-cursors.json`), one entry for each instance. Without `cursor` in the answer it stays. |

haumea stores every event of a turn first, and the cursor after. A turn that a crash cut between the two runs
again from the old cursor, and an event whose `id` haumea has already is dropped, so nothing is lost and nothing
is doubled. A turn that fails, throws or takes more than 60 seconds is logged with the plugin's name and tried
again at the next interval, from the same cursor. A kind can have `receive` and `poll` both. In a test,
`pollSource(kind, settings, cursor?)` runs one turn and answers `{ admitted, cursor }`. See the tested
[poll-source.mjs](../examples/sources/poll-source.mjs).

### 1.3 A signed webhook, worked

[chatter-source.ts](../examples/sources/chatter-source.ts) is a whole chat provider in one file: its own request
signature with the host's Clock, the URL challenge, channels and direct chats, a closed thread, and a failure
that is not retried. These are the parts that are not settings:

```ts
haumea.source({
    kind: "chatter",
    // ... description, settings
    route: { path: "/chatter/<id>/events" },
    // Chatter signs "<timestamp>:<raw body>" and sends "v1=<hex>". An old request is refused.
    verify: (request, settings) =>
        Effect.gen(function* () {
            const timestamp = request.headers["x-chatter-timestamp"] ?? "";
            const signature = request.headers["x-chatter-signature"];
            const now = (yield* Clock.currentTimeMillis) / 1000;

            if (signature === undefined) return "The request has no signature.";

            if (!(Math.abs(now - Number(timestamp)) <= MAX_AGE))
                return `The timestamp of the request is more than ${MAX_AGE} seconds from now.`;

            return (
                signatureMatches({
                    algorithm: "sha256",
                    secret: settings.signingSecret,
                    payload: `${timestamp}:${request.rawBody}`,
                    signature,
                    prefix: "v1=",
                }) || "The signature does not match."
            );
        }),
    // The bot gets every message of a channel, and a direct chat is always for it.
    rows: { channels: { observed: true }, direct: { observed: false } },
    receive: (body, settings) =>
        Effect.gen(function* () {
            // A body that is no Chatter event is dropped: the Effect answers nothing.
            const event = yield* Schema.decodeUnknownEffect(Event)(body);

            if (event.type === "url_verification")
                return {
                    respond: {
                        status: 200,
                        body: { challenge: event.challenge ?? "" },
                    },
                };

            // The bot's own messages come back too: drop them.
            if (
                event.channel === undefined ||
                event.user === undefined ||
                event.user.id === settings.botUserId
            )
                return undefined;

            const thread = `${event.channel}/${event.thread_ts ?? event.event_id}`;

            if (event.type === "thread_archived") return { closed: thread };

            const direct = event.channel.startsWith("D");

            return {
                id: event.event_id,
                thread,
                text: event.text ?? "",
                actor: { ...event.user, human: true },
                row: direct ? "direct" : "channels",
                addressed: direct
                    ? ("direct" as const)
                    : event.mentions_bot === true
                      ? ("mention" as const)
                      : undefined,
            };
        }).pipe(
            Effect.catchTag("SchemaError", () => Effect.succeed(undefined))
        ),
    maxChars: 3000,
    send: (message, settings) =>
        Effect.gen(function* () {
            const http = yield* HttpClient.HttpClient;
            const [channel, thread_ts] = message.address.split("/");

            const response = yield* http.execute(
                HttpClientRequest.post(
                    `${settings.apiUrl ?? "https://chatter.example"}/api/chat.post`
                ).pipe(
                    HttpClientRequest.bearerToken(settings.token),
                    HttpClientRequest.setHeader(
                        "idempotency-key",
                        message.idempotencyKey
                    ),
                    HttpClientRequest.bodyJsonUnsafe({
                        channel,
                        thread_ts,
                        text: message.text,
                    })
                )
            );

            // A deleted channel never works again: the message parks with this reason.
            if (response.status === 404 || response.status === 410)
                return {
                    retry: false as const,
                    reason: `Chatter has no channel ${channel} (${response.status}).`,
                };

            // Any other failure is tried again later.
            if (response.status >= 400)
                return yield* new ChatterRefused({
                    message: `Chatter answered ${response.status}.`,
                });

            return undefined;
        }),
});
```

The file also draws Approve and Deny and admits the click (`buttons: true`, section 1.4); the listing leaves
that out. The same check in one line is `verify: haumea.hmac({ ... })` of section 1.2; the example writes it out to show a
`verify` of its own. The request of `send` goes through the host's HTTP client: it is a span under the
delivery, and is interrupted with it.

| The function | Its Effect succeeds with                                               | A failure of its Effect                                  |
| ------------ | ---------------------------------------------------------------------- | -------------------------------------------------------- |
| `verify`     | `true`, or `false` or a short reason to refuse with 401.               | The request is refused, and the cause is in the log.     |
| `receive`    | An event, a list, another answer of section 1.2, or nothing.           | The sender gets an error status, and nothing was stored. |
| `send`       | Nothing, or `{ retry: false, reason }` for a failure that never works. | The message is tried again later (section 1.6).          |
| `poll.run`   | `{ events, cursor? }`.                                                 | Logged; the next turn starts from the same cursor.       |

The functions get the plugin's services, `PluginData`, `HttpClient`, and Effect's Clock and log
([014](014-plugin-reference.md), section 16.2); the settings of the instance are their argument.

Its [test](../examples/sources/chatter-source.test.ts) uses only `@haumea/core/testing`. `postSource` sends the exact
text that was signed, and answers the status, the answer's body, and what the route stored:

```ts
import { createHmac } from "node:crypto";
import { loadPlugin, postSource, sourceInstance } from "@haumea/core/testing";

const settings = { signingSecret: "sign-key", token: "tok", botUserId: "UBOT" };

const post = (kind, event, secret = settings.signingSecret) => {
    const rawBody = JSON.stringify(event);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const digest = createHmac("sha256", secret)
        .update(`${timestamp}:${rawBody}`)
        .digest("hex");

    return postSource(kind, settings, undefined, {
        id: "team",
        rawBody,
        headers: {
            "x-chatter-timestamp": timestamp,
            "x-chatter-signature": `v1=${digest}`,
        },
    });
};

Effect.gen(function* () {
    const [kind] = (yield* loadPlugin(
        new URL("./chatter-source.ts", import.meta.url)
    )).sources;

    const refused = yield* post(kind, { type: "message" }, "other-key");
    // refused.status === 401, refused.body.error === "The signature does not match."

    const challenge = yield* post(kind, {
        type: "url_verification",
        challenge: "abc",
    });
    // challenge.status === 200, challenge.body.challenge === "abc", challenge.admitted.length === 0

    const archived = yield* post(kind, {
        type: "thread_archived",
        channel: "C1",
        thread_ts: "17.1",
        user: { id: "U1" },
    });
    // archived.closed[0].threadKey === "team:C1/17.1"

    const instance = yield* sourceInstance(kind, settings, "team");
    // instance.route === "/chatter/team/events", instance.scope("direct") is { listened: true, observed: false }
});
```

`sourceInstance(kind, settings, id?)` loads one instance as haumea does at its start and answers `route`, `notes`,
`buttons`, `maxChars`, `scope(row)` and `binds(trigger)`. The kind that `haumea.source` and `defineSource` answer
has `load`, and no `make`: a test does not call it itself. All of the kit is in [012](012-plugins.md), section 6.

### 1.4 Approvals in a Source

A tool call of the `confirm` tier waits for a person. haumea sends one message with `purpose: "approval"` to each
conversation of the Ticket, and waits for Approve or Deny. The message `send` gets:

| Field of `message` | Value                                                                                                                            |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `purpose`          | `"approval"`.                                                                                                                    |
| `text`             | What is asked, such as "Approval needed for **Restart checkout**: `restart` with service=checkout.".                             |
| `approval.id`      | The id of this approval. A button carries it, and the click gives it back.                                                       |
| `approval.tool`    | The tool that waits, such as `restart`: a title for a card the kind draws itself. Absent on a message stored by an older haumea. |
| `approval.summary` | The arguments in one line, such as `service=checkout`. Absent as `tool` is.                                                      |
| `address`          | The conversation. The click must name the same one.                                                                              |

**With buttons.** Say `buttons: true`, and draw Approve and Deny in `send` when `message.approval` is there, each
with `approval.id` as its value. When the provider reports the click, answer it from `receive`:

```js
return {
    approval: { id: event.value, verdict: "approve" },
    actor: { id: event.user.id },
    thread,
};
```

`verdict` is `"approve"` or `"deny"`. `actor` is who clicked. `thread` is the `address` of the message that
showed the buttons: an answer counts only in a conversation where the approval was asked.

**Without buttons.** Leave `buttons` out. haumea then adds this line to the text, and the kind does nothing more:

```text
Reply `approve <id>` or `deny <id>`.
```

The person's reply comes in as an ordinary event. The Engine reads `approve <id>` or `deny <id>` from the text
of every admitted event: the Source does not parse it.

**Who may answer.** With buttons and without, the Engine accepts the answer only from a person on the allowed list of the
Source (`haumea policy allow <source> <id>`), with `actor.human` true, in a conversation of the request. A click
for an approval that no longer waits runs nothing. An answer of anybody else, a click or the text
`approve <id>`, is refused and ends there: the call still waits, the Decision of the event says
`approval_not_allowed` with the command that adds the person, and the answer is never read as a message, so no
model sees it and no work starts from it. The approval expires by itself when nobody answers
([002](002-policy.md), section 5).

**Who may start work on a conversation that has a Ticket.** Where a whole company can comment, a comment of a
person who is not on the allowed list reaches the open Ticket's agent as context only. It opens no new work and
adds no request to the Ticket, whatever the model answers, unless an admission row of the Policy admits such
messages; then it opens work only under a rule whose `when` holds for that comment, as any other event does
([002](002-policy.md), section 2).

To test it: `sendSource` with `purpose: "approval"` and `approvalId` shows what `send` posts, and `postSource`
with the click answers it in `approvals` as `{ id, verdict, actor }`. `runTicket` runs a whole Ticket with an
approval, on a test conversation in place of your Source ([012](012-plugins.md), section 6.1).

### 1.5 Rows, `observed`, and the thread a Ticket owns

**Rows.** The Policy has an admission table for each Source ([002](002-policy.md), section 2.3). Its rows are
the kinds of place the Source receives from. A chat kind names them, and says for each whether the bot receives
every message there (`observed: true`) or only what is sent to it:

```js
rows: { channels: { observed: true }, direct: { observed: false } },
```

Each event then says its `row`. haumea refuses an event of a row that is not listed. An event takes `observed`
from its row, and can override it (`observed: false` for a channel where the provider sends only mentions).
Without `rows`, a kind has the one row `events`, listens to every row, and every unaddressed event counts as
observed: this fits a webhook of alerts.

| Provider situation                                    | `row` of the event | `observed` | `addressed` | Admitted when                                                                     |
| ----------------------------------------------------- | ------------------ | ---------- | ----------- | --------------------------------------------------------------------------------- |
| A person names the bot in a channel                   | `channels`         | either     | `"mention"` | The person is on the allowed list, or the row's `unlistedAddressed` cell says so. |
| A person writes to the bot one-to-one                 | `direct`           | `false`    | `"direct"`  | The same.                                                                         |
| Any other message of a channel where the bot sees all | `channels`         | `true`     | left out    | The row's `listedUnaddressed` or `unlistedUnaddressed` cell is not `ignore`.      |
| A message that only reached the bot by accident       | `channels`         | `false`    | left out    | Never: an unaddressed message counts only where the Source observes.              |
| An alert with no sender                               | `events`           | `true`     | left out    | The row's `unlistedUnaddressed` cell is `inferred`, and the mode is not `off`.    |
| A message from another bot                            | any                | `true`     | left out    | The bot is on the bot list (`haumea policy bot`), and the mode is not `off`.      |

What the operator then does, for an instance `team`:

```sh
haumea policy allow team U1 "Ana"        # Ana may ask for work, by mention or direct chat
haumea policy bot team UJENKINS "CI"     # messages of this bot count as events
haumea policy mode observe               # or auto: anything but off, for inferred work
haumea policy                            # show the Policy in force, and the file it is in
```

A row of the admission table has no command: add it to `policy.sources.team.admission` in the config, such as
`"channels": { "listedUnaddressed": "inferred" }` to let haumea take up work from what allowed people say in
channels without a mention. A kind's `setup` can write the starting rows. The row `*` holds for every row that
has none of its own. A kind with the full contract can have a row for each place: Teams has the row `direct`
and one row for each channel, named by the channel's id, and its setting `observedRows` lists the channels where
the bot gets every message (section 3.2).

**`binds`.** `binds: (event) => thread` names the thread that a Ticket opened on this event owns. It changes the
life of the Ticket: when its work is done, the Ticket does not end. It stays open and waits for the thread to
close, and ends when `receive` answers `{ closed: thread }`. The person reads "The work ends when <thread>
closes." Use it when the thread is an object with an end of its own that the work is about: a pull request, a
case, an incident. Do not use it for a chat conversation: a chat thread rarely closes, so every Ticket would
stay open. A kind that binds must also report the close.

`binds` gets the event as `receive` answered it, not the Trigger:
`{ id, thread, text, actor: { id, human, name }, addressed, row, observed, signal, meta, replyTo }`, with the
kind's own `thread` (no instance id in front). It answers the thread, or nothing: an event it answers nothing
for opens a Ticket that ends with its own work. So an incident kind binds the event that opens the incident,
and not every comment on it:

```js
import { Effect } from "effect";

export default (haumea) =>
    haumea.source({
        kind: "beacon",
        description: "Incidents of Beacon",
        settings: haumea.anySettings,
        secret: (settings) => settings.secret,
        receive: ({ body }) =>
            Effect.sync(() => {
                if (body.type === "incident.resolved")
                    return { closed: body.incident };

                return {
                    thread: body.incident,
                    text: body.title,
                    // What the event says of the state: a rule's `when: { signal: "failing" }` reads it.
                    signal:
                        body.type === "incident.opened" ? "failing" : undefined,
                    // Facts of the provider: a rule's `when: { meta: { severity: "sev1" } }` reads them.
                    meta: {
                        type: body.type,
                        severity: body.severity,
                        service: body.service,
                    },
                };
            }),
        // Only the work the incident started waits for its close. A question on the incident does not.
        binds: (event) =>
            event.meta?.type === "incident.opened" ? event.thread : undefined,
    });
```

`binds: (event) => event.thread` binds every event of the thread. A Ticket opened by a message that came after
the thread closed is not bound: haumea has the close already, and no `{ reopened: thread }` since, so the Ticket
ends with its own work and does not wait for a close that will not come.

### 1.6 What `send` gets, message length, and a failure that never works

`send(message, settings)` gets one message:

| Field            | Value                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------- |
| `id`             | The id of the message.                                                                                            |
| `address`        | The conversation: the `replyTo` of the event that started the work, or its `thread`.                              |
| `text`           | The text, already within `maxChars`.                                                                              |
| `purpose`        | `"acknowledgement"` (work started), `"result"` (the answer), `"attention"` (a person must look) or `"approval"`.  |
| `approval`       | `{ id, tool, summary }`, only for an approval (section 1.4). `tool` and `summary` are absent on an older message. |
| `idempotencyKey` | The same for every attempt of this message. Give it to a provider that removes duplicates by a key.               |

**Length is the host's work.** The kind names `maxChars`, and never cuts a text itself. A longer text goes out as
several messages, each within the limit and marked `(part 1 of 3)`; a cut is made at a paragraph, a line or a
word, and a code block is closed and opened again. An approval is one message and is never divided: when it is
too long, the end of its text is replaced by `…`, and the `approve <id>` line stays whole.

**Failures.** A `send` that throws, or whose promise rejects, failed: the outbox tries it again, after 5 seconds
and then with longer waits up to 10 minutes, and gives the message up after 12 attempts. For a failure that no
later attempt can repair, such as a deleted channel, answer in place of the throw:

```js
return { retry: false, reason: "Chatter has no channel C404 (404)." };
```

The message then parks with the reason: the outbox does not try it again by itself, and later messages of the
Ticket are not held back by it. It runs once more after a restart of haumea, in case the cause was repaired. The
reason is on the dashboard's health board, with the plugin's secrets removed.

**Where a message that did not go out shows.** While one is parked, given up, or failed and waits for another
try, the health board has the part `outbound messages` as `degraded`: `/health` answers
`degraded: outbound messages`, `/ready` lists it under `degraded` (haumea still takes work), and `haumea doctor`
prints `N messages did not go out: ...` with the oldest cause. The dashboard's Recovery page lists each message
with a Retry. Two things follow from the retries: a parked message that goes out after a restart is as old as its
cause, so it can post an answer on a thread that has moved on; and while one message is retried, a later message
of another Ticket, or of the same Ticket after three failures, can go out before it.

### 1.7 When to use the full contract

Use `defineSource` (section 1.1) only when the provider does not send HTTP requests to haumea, or needs a
service of the runtime: a socket or a chat gateway that haumea opens, a loop of its own that `poll` cannot
express (`run`), several routes for one
instance, or a sender that keeps a connection or a token cache for the life of the process. A signature, a
challenge, a closed thread, buttons, rows and `binds` do not need it.

A full Source is still one file of the home, with nothing to install. haumea resolves `@haumea/core/plugin`,
`@haumea/core/testing`, `effect` and `effect/*` to its own copies for every file of the home, at `haumea serve`,
`haumea plugin check` and `haumea plugin test`. So a `.ts` file with these imports loads as it is, and the
plugin shares one `Inbox` with the host. A plugin package installed in the home resolves its own dependencies,
and gets the host's copy only for one that is not installed.

The same parts are on the API object, for a file with no import at all: `haumea.defineSource`, `haumea.Inbox`,
`haumea.http` (`HttpRouter`, `HttpServerRequest`, `HttpServerResponse`), `haumea.bodyLimited`,
`haumea.routePath`, `haumea.sameSecret`, `haumea.ChannelError`, `haumea.webhookRoutes`, `haumea.UnusableEvent`,
and `haumea.Effect`, `haumea.Layer`, `haumea.Schema`. The [signed case Source](../examples/sources/full-source/README.md)
is the worked example. In a route, `Effect.gen(function* () { ... })` with `yield*` reads as `async` and
`await`; `yield* request.text` is the raw body; `HttpServerResponse.empty({ status })` and
`yield* HttpServerResponse.json(value)` are the two answers a route needs.

### 1.8 How the simple Source and the full contract relate

<a id="18-a-simple-source-written-with-effect"></a>

There are two ways to write a Source kind. `haumea.source` (sections 1.2 to 1.6) is the simple Source: the host
owns the route, the Inbox, the poll loop and the sender, and the plugin writes a few functions that return
Effects. `defineSource` (sections 1.1 and 1.7) is the full contract: the plugin owns its routes as an
`HttpRouter` Layer, admits Triggers through the `Inbox` itself, and may run a socket or a loop. Use it when a
simple Source cannot express the provider. A full Source is confined as every other part of a plugin is
([015](015-plugin-trust.md), section 1.1): its `routes`, each route, `run` and `poll` get the `Inbox` of their own
instance (it admits only Triggers whose `source` is the instance's id), `routes` gets a router of its own routes,
a route gets its request, and every part gets the HTTP client, the log, the clock and the plugin's data. None of
them gets the Engine, the Store, the Policy, the Toolbox, Approvals or the Journal. The kinds that ship
(`sources/`) run under the same rule.

## 2 The registry

`packages/core/src/sources/catalog.ts` holds the core kinds. The registry adds kinds from loaded plugins;
`apps/cli/src/bundled.ts` selects the bundled packages. `packages/core/src/sources/registry.ts` loads the
`sources` entries in the config:

1. An unknown kind, or settings that do not decode, stop the start, with the name of the problem.
   This check includes disabled Source entries. Two enabled instances with the same declared route also stop startup.
2. The routes of the enabled instances go into the HTTP server. Their `run` intakes start in the background.
3. The registry implements the `Channels` port:
    - A message goes to the sender of its Source. A Source that is off, or that has no channel, cannot receive it.
    - `listening(source, row)` is true only for an enabled instance whose scope rule accepts the row.
    - On a channel without buttons, an approval message gets the text "Reply `approve <id>` or `deny <id>`". The Engine accepts this text only from an allowed person, the same as a click on a button.
4. The notes of the enabled instances go into the prompts of the worker agents and of the orchestrator.

## 3 Kinds in haumea

| Kind      | Intake                                                                                               | Channel                                                     | Threads                                                                      |
| --------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `console` | The dashboard's loopback listener only ([010 The operator's dashboard](010-dashboard.md), section 4) | the conversation in the dashboard; Approve and Deny buttons | `<id>:<conversation id>`                                                     |
| `teams`   | `POST` to `path` (default `/sources/<id>`), with Bot Framework JWT verification                      | Bot Connector replies and Adaptive Card approvals           | `<id>:<conversation id>`                                                     |
| `datadog` | `POST /sources/<id>` with `x-haumea-token`                                                           | none; replies go to `notify`, a Channel of another Source   | `<id>:monitor:<monitor id>`                                                  |
| `webhook` | `POST /sources/<id>` with a shared secret                                                            | none; replies go to `notify`                                | `<id>:` + the `thread` template                                              |
| `github`  | `POST /sources/<id>`, signed with `X-Hub-Signature-256`                                              | issue and pull request comments; text approvals             | `<id>:<owner>/<name>#<number>`, `<id>:<owner>/<name>:workflow:<id>@<branch>` |

The rest of this section is for the person who sets a Source up: one complete example, every setting of each
kind, and the id that `haumea policy allow` needs. The JSON Schema of the config holds the same descriptions, so an
editor shows them ([011](011-setup.md), section 3.4).

### 3.1 The `webhook` kind, from the first command to an event

The `webhook` kind maps any JSON body to a Trigger with templates. A template is text with `{path.to.field}` parts:
each part reads a field of the body, and a field that is not there reads as empty text.
Use it for Jenkins or any other system that sends JSON.

1. Add the Source. The id is `ci` here.

    ```sh
    haumea source add webhook ci
    ```

    It writes the Source into the config with `"secret": "env:CI_SECRET"`, `"thread": "{thread}"` and
    `"text": "{text}"`, and it writes the Source's part of the Policy: the row `events` admits events without a
    sender as `inferred`.

2. Store the shared secret. Choose a long random text. It is the value that each request sends.

    ```sh
    printf '%s' 'a-long-random-text' | haumea secret set CI_SECRET
    ```

3. Start haumea, or start it again: `haumea serve`. A haumea that runs reads a new Source at its next start only.

4. Send an event. The header `x-haumea-token` carries the secret. The body has the two fields that the default
   templates read, `thread` and `text`.

    ```sh
    curl -i -X POST http://127.0.0.1:3978/sources/ci \
        -H 'content-type: application/json' \
        -H 'x-haumea-token: a-long-random-text' \
        -d '{"thread": "build-main", "text": "The build of main failed at the step test."}'
    ```

5. haumea answers `202` with no body. The event is stored before the answer. A request that haumea refuses gets one sentence as JSON, `{"error": "..."}`.

    | Answer | Meaning                                                                  |
    | ------ | ------------------------------------------------------------------------ |
    | `202`  | The event is stored. A second copy of the same body is the same event.   |
    | `401`  | The header is missing, or its value is not the secret.                   |
    | `400`  | The body is not JSON.                                                    |
    | `413`  | The body is larger than 5 MiB. It is not read.                           |
    | `422`  | The body has none of the fields of the `thread` or the `text` template.  |
    | `404`  | No Source has this path: the id is wrong, or haumea did not start again. |

6. See the event. Open the dashboard (`http://127.0.0.1:3979`). The list "What haumea did" on the Overview shows
   the text of the event and the Decision, some seconds later. The Thread of this event is `ci:build-main`.
   With a new setup the Decision is `ignore`: the Policy has no work rule yet, so haumea has no reason to act.
   The assessor model is asked once for the event; when the model endpoint does not answer, the Decision is
   `unavailable` ([011](011-setup.md), section 3.6). To serve with no model at all, use the rule model of
   [013](013-cookbook.md), section 14. To let haumea act on such events, add a work rule to the Policy in the
   dashboard's Settings
   ([002](002-policy.md), section 2.4), and keep the accept mode `observe` until the Decisions are right.
   Before the first start you can put the work rule into `policy.rules` of the config instead:

    ```json
    {
        "id": "failed-build",
        "name": "Failed build triage",
        "enabled": true,
        "when": { "source": "ci" },
        "instruction": "A build failed. Read its log, find the probable cause, and post a short triage. Do not start builds."
    }
    ```

    With this rule and the mode `observe`, the Decision of a test event is `ignore` with `wouldAccept` when the
    model judges that the event fits the rule.

A body that has none of the fields of the `thread` template, or none of the fields of the `text` template, such as
`{"other": "x"}`, gets `422`, and nothing is stored. The answer is JSON and names the template:

```json
{
    "error": "The template `thread` (\"{thread}\") found none of its fields in the body. The template `text` (\"{text}\") found none of its fields in the body. The event was not stored. Send a body with these fields, or change the template in the config: sources.ci.settings.thread."
}
```

The names in your `thread` and `text` templates are then not the names of the fields that your system sends. A
body that has some of the fields of a template is stored, with empty text for the others. This is a rule of the
`webhook` kind: another kind built on the same route decides for itself what an event needs.

`haumea source add webhook <id>` prints one `curl` line for such a test event, with the address of this computer
and the name of the secret.

Change the templates in the config to the fields of your system. Example settings for Jenkins:

```json
{
    "secret": "env:JENKINS_WEBHOOK_SECRET",
    "id": "{name}-{build.number}",
    "thread": "{name}",
    "text": "{name} #{build.number}: {build.status}",
    "meta": { "pr": "{build.parameters.PR_NUMBER}", "url": "{build.full_url}" },
    "notify": { "source": "ops", "address": "<a Teams conversation address>" },
    "signal": {
        "value": "{build.status}",
        "recovered": ["SUCCESS"],
        "failing": ["FAILURE", "UNSTABLE"]
    }
}
```

`signal` is optional. It tells a verifying Ticket ([008 Agents at work](008-agents.md), section 3) that the build is green again or still fails. A value in neither list gives no signal.

### 3.2 The settings of each kind

A setting that holds a secret takes `env:NAME`, which reads the secret `NAME` (`haumea secret set NAME`).
`<id>` is the id of the Source.

`webhook` (`sources/webhook/src/index.ts`):

| Setting  | What it is for                                                                                                  | Default            | Example                                                               |
| -------- | --------------------------------------------------------------------------------------------------------------- | ------------------ | --------------------------------------------------------------------- |
| `secret` | The shared secret. Each request sends it as the value of the header. Required.                                  | none               | `env:CI_SECRET`                                                       |
| `thread` | Template of the Thread an event belongs to. Events of one Thread are one conversation. Required.                | none               | `{job.name}`                                                          |
| `text`   | Template of the event's text, which haumea judges. Required.                                                    | none               | `{job.name} #{build.number}: {build.status}`                          |
| `header` | The name of the header that carries the secret.                                                                 | `x-haumea-token`   | `x-jenkins-token`                                                     |
| `path`   | The route path.                                                                                                 | `/sources/<id>`    | `/hooks/jenkins`                                                      |
| `id`     | Template of the event's id. A second event with the same id has no effect.                                      | a hash of the body | `{job.name}-{build.number}`                                           |
| `row`    | The admission-table row of every event of this Source.                                                          | `events`           | `builds`                                                              |
| `sender` | Template of the sender's id. Without it each event has no sender, as an alert (section 3.3).                    | no sender          | `{user.login}`                                                        |
| `meta`   | Templates of facts for rule filters and agents, by key.                                                         | none               | `{ "pr": "{pull_request.number}" }`                                   |
| `notify` | Where replies about these events go: a conversation of another Source. Without it haumea has nowhere to answer. | none               | `{ "source": "ops", "address": "<a Teams conversation address>" }`    |
| `signal` | How an event says that the state it reports is good or bad: `value` (a template), `recovered` and `failing`.    | no signal          | `{ "value": "{status}", "recovered": ["ok"], "failing": ["failed"] }` |

`teams` (`sources/teams/src/settings.ts`):

| Setting        | What it is for                                                                                     | Default         | Example                      |
| -------------- | -------------------------------------------------------------------------------------------------- | --------------- | ---------------------------- |
| `appId`        | The Microsoft App ID of the bot, from its Azure Bot resource. Required.                            | none            | `env:OPS_APP_ID`             |
| `appPassword`  | The client secret of the bot's app registration. Required.                                         | none            | `env:OPS_APP_PASSWORD`       |
| `tenantId`     | The id of your Microsoft Entra tenant. haumea drops messages of another tenant. Required.          | none            | `env:OPS_TENANT_ID`          |
| `observedRows` | The channels where the bot gets every message, not only the ones that mention it (RSC permission). | none            | `["19:abc...@thread.tacv2"]` |
| `path`         | The path of the bot's messaging endpoint.                                                          | `/sources/<id>` | `/api/messages`              |

`github` (`sources/github/src/settings.ts`; the setup is in [005 GitHub Source](005-github-source.md)):

| Setting         | What it is for                                                                                   | Default                  | Example                                        |
| --------------- | ------------------------------------------------------------------------------------------------ | ------------------------ | ---------------------------------------------- |
| `webhookSecret` | The secret of the GitHub webhook. GitHub signs each delivery with it. Required.                  | none                     | `env:GITHUB_WEBHOOK_SECRET`                    |
| `auth`          | How haumea writes to GitHub: with a token or as an App (the table in section 5). Required.       | none                     | `{ "type": "token", "token": "env:GH_TOKEN" }` |
| `login`         | haumea's own GitHub login. haumea drops its own comments, and `@<login>` addresses it. Required. | none                     | `haumea-bot`                                   |
| `repos`         | The repositories (`owner/name`) haumea takes events from.                                        | every one that sends     | `["acme/checkout"]`                            |
| `notify`        | Where replies about a workflow run without a pull request go: a conversation of any Source.      | none                     | `{ "source": "ops", "address": "<address>" }`  |
| `apiUrl`        | The API URL, for GitHub Enterprise Server.                                                       | `https://api.github.com` | `https://github.example.com/api/v3`            |
| `path`          | The webhook path.                                                                                | `/sources/<id>`          | `/hooks/github`                                |

`datadog` (`sources/datadog/src/index.ts`):

| Setting  | What it is for                                                                              | Default         | Example                                       |
| -------- | ------------------------------------------------------------------------------------------- | --------------- | --------------------------------------------- |
| `secret` | The shared secret. The Datadog webhook sends it in the header `x-haumea-token`. Required.   | none            | `env:ALERTS_SECRET`                           |
| `notify` | Where replies about an alert go: a conversation of another Source, such as a Teams channel. | none            | `{ "source": "ops", "address": "<address>" }` |
| `path`   | The webhook path.                                                                           | `/sources/<id>` | `/hooks/datadog`                              |

The payload of the Datadog webhook must be this JSON:

```json
{
    "id": "$ID",
    "monitor": "$ALERT_ID",
    "title": "$EVENT_TITLE",
    "transition": "$ALERT_TRANSITION",
    "body": "$EVENT_MSG",
    "url": "$LINK"
}
```

`console` has one setting: `name`, the name that the conversation shows for the person. It has no default.

### 3.3 The id that `haumea policy allow <source> <id>` needs

The allowed list holds people. Its ids are the ids that the Source gives a person, so each kind has its own.

| Kind      | The id                                            | Where to find it                                                                                                                           |
| --------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `teams`   | The person's Microsoft Entra object id (a GUID)   | The Microsoft Entra admin center: Users, the person, "Object ID". It is not the e-mail address.                                            |
| `github`  | The person's GitHub login, without `@`            | The name in the address of their profile, `github.com/<login>`.                                                                            |
| `console` | `operator`                                        | It is always this word: the person at the dashboard.                                                                                       |
| `datadog` | none                                              | An alert has no sender. The row `monitors` of the admission table admits alerts, and a rule of the Policy says what haumea does with them. |
| `webhook` | none: a webhook event is never a person's request | See below.                                                                                                                                 |

An event of a `webhook` Source comes from a machine, also when its `sender` template names a person. So
`haumea policy allow` does nothing for a `webhook` Source. What admits its events:

- Without `sender`, an event has no sender. The row `events` of the admission table admits it
  (`unlistedUnaddressed: inferred`); `haumea source add webhook` writes that row.
- With `sender`, the value that the template gives is the id of a bot. haumea refuses the event (`bot_not_listed`)
  until that id is on the **bots** list of the Source. Put it there with `haumea policy bot <source> <id> [name]`,
  such as `haumea policy bot ci jenkins "The build server"`, or in the dashboard's Settings, the Policy, the
  Source, "Bots". `haumea policy unbot <source> <id>` takes it off again, and `haumea policy` shows the list.

`haumea policy allow` on a `webhook` Source still stores the entry, and prints a note that names `policy bot`.

In both cases the event is `inferred`: haumea acts on it only when a rule of the Policy matches it and the accept
mode is `auto` ([002](002-policy.md), sections 2 and 3).

## 4 Teams

1. The route reads the `Authorization` bearer token.
2. It verifies the token with the Bot Framework keys. The issuer must be `https://api.botframework.com`. The audience must be the `appId` of the instance.
3. The `serviceUrl` claim must be equal to the `serviceUrl` of the activity.
4. The route decodes the activity with a Schema. It drops other tenants and the bot's own messages.
5. It puts the Trigger in the Inbox, and it answers `202` at once.

If a step fails, the route answers `401` or `400`. It does not read the body before the token check.

| Activity data                           | Trigger field                                                          |
| --------------------------------------- | ---------------------------------------------------------------------- |
| `conversation.id`                       | Thread `<id>:<conversation id>`. A channel reply chain has its own id. |
| `from.aadObjectId`                      | `actor.id`. Put this id in the allowed list of the instance.           |
| A mention of the bot                    | `addressed: "mention"`                                                 |
| `conversationType: "personal"`          | `addressed: "direct"`, row `direct`                                    |
| `channelData.channel.id`                | The admission row                                                      |
| `value.haumeaApproval`, `value.verdict` | `approval`                                                             |

## 5 GitHub

A repository or App webhook gives the events: completed GitHub Actions runs and checks, and comments on issues and pull requests as a second conversation next to Teams.
The setup, and a test with only GitHub available, are in [005 GitHub Source](005-github-source.md).

1. The route reads the raw body. It checks `X-Hub-Signature-256`, the HMAC-SHA256 of the body with `webhookSecret`, before it decodes anything.
2. It reads `X-GitHub-Event`, and decodes only the events in the table. Any other event, or another action, gets `204`.
3. It drops haumea's own comments (`login`) and repositories that are not in `repos`.
4. It puts the Trigger in the Inbox, and it answers `202`.

| Event                                                        | Trigger                                                                                                                                                                     |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `issue_comment` `created` or `edited`                        | A message on `<id>:<owner>/<name>#<number>`. Id `comment:<comment id>`. `@<login>` gives `addressed: "mention"`, and is removed from the text                               |
| `issues` `opened`                                            | The issue's first message: the title and the body                                                                                                                           |
| `issues` `assigned` to `login`                               | The same, with `addressed: "direct"`                                                                                                                                        |
| `pull_request` `opened`                                      | The pull request's first message                                                                                                                                            |
| `pull_request_review_comment` `created`                      | A message on the pull request's Thread. Its text starts with the file and the line                                                                                          |
| `pull_request` `closed`                                      | No Trigger. The Source reports the close of the Thread (`Engine.threadClosed`), which can end a Ticket that is bound to it ([008 Agents at work](008-agents.md), section 5) |
| `pull_request` `reopened`                                    | No Trigger. The Source reports that the Thread is open again                                                                                                                |
| `pull_request_review` `submitted`                            | A message with the review's result (approved, or changes requested) and its words. A plain review without words is no message                                               |
| `check_run` `completed`, of an app other than GitHub Actions | A senderless event as a workflow run, on `<id>:<owner>/<name>:check:<name>@<branch>` and on the Thread of each pull request it checked, with `meta.check`                   |
| `workflow_run` `completed`                                   | A senderless event, row `ci`, on `<id>:<owner>/<name>:workflow:<workflow id>@<branch>` and on the Thread of each pull request of the run. Id `run:<run id>:<attempt>`       |

- The row of a comment is the repository, `owner/name`. GitHub sends every comment, so each row is observed. The admission table decides about comments that do not address haumea.
- `actor.id` is the GitHub login. Put logins in the allowed list. An account of type `Bot`, or a login that ends with `[bot]`, is not human.
- The ids come from the event, not from the delivery. A redelivery is the same Trigger.
- A run's conclusion is its signal: `success` recovers; `failure`, `timed_out` and `startup_failure` fail; any other gives none.
- A run of one pull request answers on the pull request. Any other run answers on `notify`, a Channel of any Source (such as a Teams conversation, or an issue `owner/name#number` of this Source), if it is set.
- The channel has no buttons. An approval asks for the reply `approve <id>` or `deny <id>` (section 2).
- Each comment that haumea posts ends with the hidden marker `<!-- haumea:<message id> -->`.
- GitHub's answers 401, 403, 404, 408 and 429 to a comment are tried again: a token, an installation or a permission can be put right while the message waits. Only an answer that the request itself is wrong, or that the target is gone (400, 410, 422), parks the message ([005](005-github-source.md), section 8).

`auth` sets how haumea writes:

| `auth.type` | Settings                                | haumea comments as | Token                                                                                              |
| ----------- | --------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------- |
| `token`     | `token`                                 | the token's user   | the personal access token                                                                          |
| `app`       | `appId`, `privateKey`, `installationId` | `<app slug>[bot]`  | an installation token, from a JWT signed with the private key; renewed 5 minutes before it expires |

Set `login` to the token's user, or to `<app slug>[bot]`. People address an App as `@<app slug>`.
The MCP server for GitHub tools takes its own token. See [005 GitHub Source](005-github-source.md).

## 6 Add a Source kind

In your own setup, a kind is one plugin file, with no change of haumea's code and nothing to install:

1. `haumea plugin new <name> --source` writes `plugins/<name>.mjs` and its test next to your config
   ([011 Setup and plugins](011-setup.md), section 4).
2. Write the kind with `haumea.source` (section 1.2). [chatter-source.ts](../examples/sources/chatter-source.ts)
   is a chat provider to copy from; [pager.mjs](../examples/sources/pager.mjs) is the smallest webhook, and
   [poll-source.mjs](../examples/sources/poll-source.mjs) a provider that is asked.
3. `haumea plugin test <name>` runs its tests; `haumea plugin check` loads it as `haumea serve` will.
4. `haumea source add <kind> <id>` writes the instance and its Policy part, and prints what to do next. Then
   `haumea doctor`.

Use `haumea plugin new <name> --package [directory]` for a separate package ([011](011-setup.md), section 4.1).

A kind that haumea itself brings is a package in `sources/`, such as `sources/datadog`: it imports only
`@haumea/core/plugin`, its default export is the plugin, it is listed in `apps/cli/package.json` and
`apps/cli/src/bundled.ts`, and its tests are in its own `test/`, as `sources/github/test/github.test.ts`.

Do not change the core. If the new kind needs something the core does not have, write down why first.

## 7 MCP servers

The `mcp` list of the config names the servers. A server has a `url` (HTTP) or a `command` (a child process).
The `protocol` field selects the MCP revision: `2025-11-25` (the default) or `2026-07-28`.
The tool names have the form `<server>_<tool>`.
Effect's MCP client does not do OAuth. Use a token in a header.
What a server says passes a redactor of that server's own secrets before a model, the Journal, the health board or the log gets it: the `env:` values of its entry (its `headers`, its `env`) are replaced by a mark in its tools' descriptions, in the texts of their argument schemas (descriptions, titles, choices, defaults and examples), in their results and failures, and in the cause when it does not connect or does not list its tools ([the rule](015-plugin-trust.md#secret-redaction)). The names of a tool and of its arguments are not changed: the model calls the tool by them. A value that the config gives to another server or to a plugin is not replaced there.
A server that does not connect at the start does not stop the start: haumea runs without that server's tools, and the health board and `/health` name it (`degraded`). A loop keeps trying every 30 seconds; when the server connects, its tools join the list with no restart. Every part reads `Toolbox.tools` at each use for that reason. The tool list of a server is read one time, when it first connects.
A connection that breaks later, such as a child process that ended, is opened again by the next call that needs it (`packages/core/src/tools/connection.ts`). The call that the break cut is not run again, because its effect is unknown: the agent reads that, and when the call was a write (any tier but `read`) the Ticket records it as an unknown outcome (`uncertain`), as it does for a call that a crash cut. After a failed try to connect, calls fail at once for 10 seconds.
