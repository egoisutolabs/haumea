# 009 Sources and tool servers

This document tells how haumea connects to other systems: the Source contract, the kinds that haumea has,
how to add a kind, and the MCP tool servers.
It builds on [003 Architecture](003-architecture.md).
Language: ASD-STE100 (Simplified Technical English).

## 1 Sources

![Source plugins: kinds in a catalog, instances from the config, one registry](images/sources.svg)

A Source is a plugin. The core knows only Triggers, Threads, Channels and the Policy. It knows no provider.

### 1.1 The contract

A Source kind (`packages/core/src/sources/kind.ts`) is one module for one provider: a file such as `datadog.ts`, or a file with a folder beside it when the kind is large (`github.ts` and `github/`: settings, events, signature, route, auth, sender). `defineSource` makes a kind from:

| Part       | Function                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| `kind`     | The name that the config uses, such as `teams`.                                                            |
| `settings` | An Effect Schema. The registry decodes the settings of each instance strictly: an unknown key is an error. |
| `make`     | Builds the parts of one running instance from its id and its decoded settings.                             |

The parts of a running instance:

| Part         | Optional | Function                                                                                                          |
| ------------ | -------- | ----------------------------------------------------------------------------------------------------------------- |
| `routes`     | yes      | HTTP routes that receive events, such as a webhook.                                                               |
| `run`        | yes      | A long-lived intake, such as a socket, a chat gateway or a poll loop. It runs in the background.                  |
| `scope(row)` | no       | Does the instance listen to this receiving scope, and does it receive every message there? Revalidation reads it. |
| `channel`    | yes      | The write side, built one time. `buttons` tells if the channel shows Approve and Deny buttons.                    |
| `notes`      | no       | Facts for agents, such as the form of the instance's Thread keys.                                                 |

Rules for a kind:

- The instance id is opaque. Use it as the `source` of each Trigger, of each actor and of each Channel, and as the start of each Thread key. Then two instances of one kind never mix.
- Translate the provider's words into the domain inside the kind. Put other provider facts, such as a pull request number, in `Trigger.meta`.
- Capture services, such as an HTTP client or signing keys, when the routes are built. A route handler then needs nothing for each request.
- A kind does not call the Engine. It puts Triggers in the Inbox.

## 2 The registry

`packages/core/src/sources/catalog.ts` lists the kinds. `packages/core/src/sources/registry.ts` loads one instance for each entry of `sources` in the config:

1. An unknown kind, or settings that do not decode, stop the start, with the name of the problem.
2. The routes of the enabled instances go into the HTTP server. Their `run` intakes start in the background.
3. The registry implements the `Channels` port:
    - A message goes to the sender of its Source. A Source that is off, or that has no channel, cannot receive it.
    - `listening(source, row)` is true only for an enabled instance whose scope rule accepts the row.
    - On a channel without buttons, an approval message gets the text "Reply `approve <id>` or `deny <id>`". The Engine accepts this text only from an allowed person, as a button.
4. The notes of the enabled instances go into the prompts of the worker agents and of the orchestrator.

## 3 Kinds in haumea

| Kind      | Intake                                                                                               | Channel                                                     | Threads                                                                      |
| --------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `console` | The dashboard's loopback listener only ([010 The operator's dashboard](010-dashboard.md), section 4) | the conversation in the dashboard; Approve and Deny buttons | `<id>:<conversation id>`                                                     |
| `teams`   | `POST` to `path` (default `/sources/<id>`), with Bot Framework JWT verification                      | Bot Connector replies and Adaptive Card approvals           | `<id>:<conversation id>`                                                     |
| `datadog` | `POST /sources/<id>` with `x-haumea-token`                                                           | none; replies go to `notify`, a Channel of another Source   | `<id>:monitor:<monitor id>`                                                  |
| `webhook` | `POST /sources/<id>` with a shared secret                                                            | none; replies go to `notify`                                | `<id>:` + the `thread` template                                              |
| `github`  | `POST /sources/<id>`, signed with `X-Hub-Signature-256`                                              | issue and pull request comments; text approvals             | `<id>:<owner>/<name>#<number>`, `<id>:<owner>/<name>:workflow:<id>@<branch>` |

The `webhook` kind maps any JSON body to a Trigger with templates: `{path.to.field}` reads a field of the body.
Use it for Jenkins, GitHub or any other system that sends JSON. Example settings for Jenkins:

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

| Event                                                        | Trigger                                                                                                                                                                 |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `issue_comment` `created`                                    | A message on `<id>:<owner>/<name>#<number>`. Id `comment:<comment id>`. `@<login>` gives `addressed: "mention"`, and is removed from the text                           |
| `issues` `opened`                                            | The issue's first message: the title and the body                                                                                                                       |
| `issues` `assigned` to `login`                               | The same, with `addressed: "direct"`                                                                                                                                    |
| `pull_request` `opened`                                      | The pull request's first message                                                                                                                                        |
| `pull_request_review_comment` `created`                      | A message on the pull request's Thread. Its text starts with the file and the line                                                                                      |
| `pull_request` `closed`                                      | No Trigger. The Source reports the close of the Thread (`Engine.threadClosed`), which can end a Ticket that follows it ([008 Agents at work](008-agents.md), section 5) |
| `check_run` `completed`, of an app other than GitHub Actions | A senderless event as a workflow run, on `<id>:<owner>/<name>:check:<name>@<branch>` and on the Thread of each pull request it checked, with `meta.check`               |
| `workflow_run` `completed`                                   | A senderless event, row `ci`, on `<id>:<owner>/<name>:workflow:<workflow id>@<branch>` and on the Thread of each pull request of the run. Id `run:<run id>:<attempt>`   |

- The row of a comment is the repository, `owner/name`. GitHub sends every comment, so each row is observed. The admission table decides about comments that do not address haumea.
- `actor.id` is the GitHub login. Put logins in the allowed list. An account of type `Bot`, or a login that ends with `[bot]`, is not human.
- The ids come from the event, not from the delivery. A redelivery is the same Trigger.
- A run's conclusion is its signal: `success` recovers; `failure`, `timed_out` and `startup_failure` fail; any other gives none.
- A run of one pull request answers on the pull request. Any other run answers on `notify`, a Channel of any Source (such as a Teams conversation, or an issue `owner/name#number` of this Source), if it is set.
- The channel has no buttons. An approval asks for the reply `approve <id>` or `deny <id>` (section 2).
- Each comment that haumea posts ends with the hidden marker `<!-- haumea:<message id> -->`.
- GitHub refuses a comment with a 4xx answer: the message parks. A timeout, `429`, or a `403` with a rate-limit header retries.

`auth` sets how haumea writes:

| `auth.type` | Settings                                | haumea comments as | Token                                                                                              |
| ----------- | --------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------- |
| `token`     | `token`                                 | the token's user   | the personal access token                                                                          |
| `app`       | `appId`, `privateKey`, `installationId` | `<app slug>[bot]`  | an installation token, from a JWT signed with the private key; renewed 5 minutes before it expires |

Set `login` to the token's user, or to `<app slug>[bot]`. People address an App as `@<app slug>`.
The MCP server for GitHub tools takes its own token. See [005 GitHub Source](005-github-source.md).

## 6 Add a Source kind

In your own setup, a kind is a plugin file: no change of haumea's code ([011 Setup and plugins](011-setup.md), section 4). The steps below are for a kind that becomes part of haumea itself.

1. Make a package in `plugins/`, such as `plugins/slack` with the name `@haumea/slack`, as `plugins/datadog` is. Define the settings Schema and the `make` function with `defineSource`, from `@haumea/core/plugin`. The default export is the plugin.
2. Add the package to `apps/cli/package.json` and to the list in `apps/cli/src/bundled.ts`.
3. Add an instance to `sources` in the config, and its part to `policy.sources`.
4. Write tests for the translation from the provider's payload to a Trigger, in the package's own `test/`, as `plugins/github/test/github.test.ts` does.

Do not change the core. If the new kind needs something the core does not have, write down why first.

## 7 MCP servers

The `mcp` list of the config names the servers. A server has a `url` (HTTP) or a `command` (a child process).
The `protocol` field selects the MCP revision: `2025-11-25` (the default) or `2026-07-28`.
The tool names have the form `<server>_<tool>`.
Effect's MCP client does not do OAuth. Use a token in a header.
A server that does not connect at the start does not stop the start: haumea runs without that server's tools, and the health board and `/health` name it (`degraded`). A loop keeps trying every 30 seconds; when the server connects, its tools join the list with no restart. Every part reads `Toolbox.tools` at each use for that reason. The tool list of a server is read one time, when it first connects.
A connection that breaks later, such as a child process that ended, is opened again by the next call that needs it (`packages/core/src/tools/connection.ts`). The call that the break cut is not run again, because its effect is unknown: the agent reads that, and when the call was a write (any tier but `read`) the Ticket records it as an unknown outcome (`uncertain`), as it does for a call that a crash cut. After a failed try to connect, calls fail at once for 10 seconds.
