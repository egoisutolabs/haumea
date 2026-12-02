<!-- Owns the security model: what haumea trusts, what it guarantees with which test, and what it does not protect. -->

# 018 Security model

This document is for a person who decides whether to trust haumea with a team's systems. It says what haumea
trusts, what it promises, which test holds each promise, and what it does not protect. It collects facts that
the other documents give in detail; each row names its document.

haumea is version 0.1, and it has no production users yet. Read section 7 before you decide.

## 1 What haumea trusts, and what it does not

| haumea trusts                                                                    | Why                                                                                  |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| The operator: the person who can write the home directory and reach the machine. | The config, the secrets, the plugins and the Policy are the operator's.              |
| A plugin of the setup.                                                           | It is code that the operator installed. It runs in haumea's process (section 3).     |
| A request on the loopback port of the dashboard, with the checks of section 5.   | Access to the machine is the lock. The dashboard has no login.                       |
| The people on the allowed list of a Source, as that Source names them.           | The Policy says so. haumea does not map an identity of one Source to another Source. |

| haumea does not trust                            | So                                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| A message, an alert text, a file, a tool result. | They are data. They cannot change the Policy, a Mandate, or what a tool rule lets run.                                    |
| A model.                                         | It proposes; the host decides. Code checks each assessment against the Policy, and each tool call against the tool rules. |
| A sender on the Sources' port.                   | Each Source checks a secret, a signature or a token before it takes an event (section 6).                                 |
| A tool server.                                   | A call needs a tool rule. What a server says about its own tool, such as "read only", lets nothing run.                   |

## 2 What the Policy guarantees

The Policy is the one place that gives authority ([002 Policy](002-policy.md)). Each row is a promise, and the
test that fails when the promise breaks. The tests are in `packages/core/test/` unless the row says another
place.

| Promise                                                                                       | How                                                                                                                                                         | Test                                                                                                                                                |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Only an allowed person starts work with a request.                                            | The gate, which is code, gives the strength `explicit` only to a person on the allowed list of the Source, or in a row of the admission table that says so. | `policy.test.ts` ("admits an allowed person who mentions the agent as explicit")                                                                    |
| Work that nobody asked for starts only under an enabled work rule, in the mode `auto`.        | The judgement checks the model's `accept` again.                                                                                                            | `judge.test.ts` ("opens an inferred candidate only in auto mode on enabled rules; observe counts it as wouldAccept")                                |
| A tool with no tool rule does not run.                                                        | The tool guard has no default tier.                                                                                                                         | `policy.test.ts` ("has no default: a tool that no rule names does not run, whatever it says about itself")                                          |
| A `confirm` call runs only after an Approval.                                                 | The guard waits for the answer of an allowed person.                                                                                                        | `executor.test.ts` ("makes a confirm-tier call wait for an approval, and runs it after approve")                                                    |
| Only an allowed person answers an Approval, and only from a conversation where it was posted. | The Engine checks the sender and the conversation of each answer. No model can answer.                                                                      | `approval/policy-regressions.test.ts` ("an allowed person ... cannot approve from a different conversation")                                        |
| A person who leaves the allowed list takes the authority of their Tickets with them.          | The guard checks the Mandate before every call, replay and watch poll.                                                                                      | `review/review-boundaries.test.ts` ("runs no tool call for a Ticket whose person is off the allowed list, auto or read")                            |
| A script or a helper has no more authority than its agent.                                    | Each inner call passes the same guard.                                                                                                                      | `code.test.ts` ("runs a script whose inner calls go through the Policy and the Journal ...")                                                        |
| Only a person the Policy obeys stops a Ticket.                                                | The gate gives that strength, not the model.                                                                                                                | `review/review-boundaries.test.ts` ("does not let a person the Policy does not obey stop another person")                                           |
| A message cannot pose as another person's message in a prompt.                                | Each line that a sender wrote starts with `> `.                                                                                                             | `executor.test.ts` ("quotes each line of a message, so a body cannot pose as a message of another person")                                          |
| A write does not run twice after a crash.                                                     | The intent is in the Journal before the call; a cut write is looked up or goes to a person.                                                                 | `crash-matrix.test.ts`; `execution.test.ts` ("an external call that a crash cut stays on the Ticket as an unknown outcome, and does not run again") |

`pnpm golden` asks a real model to judge messages with known answers. It shows how well the model judges; no
promise of this table depends on that.

## 3 What a plugin can and cannot do

A plugin is the operator's code in haumea's process. It can reach everything haumea can reach: the secrets, the
state file and the network. haumea does not sandbox it. So install a plugin as you would run a script: read it
first.

What the plugin contract does not give a plugin is a way to give an agent more authority: a plugin's tool needs
a tool rule as any tool does, and a hook can refuse a call or require an Approval, never allow one.
[015](015-plugin-trust.md), section 1, has the table of each part.

| Promise                                                                                               | Test                               |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------- |
| A hook cannot allow a call; when one plugin asks for a person and another refuses, the refusal holds. | `plugin/gates.test.ts`             |
| A hook that fails refuses the call.                                                                   | `author/guard-plugins.test.ts`     |
| A Source package imports only the plugin entry of the runtime.                                        | `apps/cli/test/boundaries.test.ts` |
| A frame of a panel gets an address of its own and no access to the dashboard's API.                   | `admin/panel-frame.test.ts`        |

**The trust lock** is optional ([015](015-plugin-trust.md), section 2). With `"pluginTrust": "required"`, haumea
imports a plugin only when its bytes are the ones you approved with `haumea plugin trust`. The lock detects a
change of reviewed files (`plugin/trust-boundaries.test.ts`). It does not prove that the code is safe, it does
not cover a package's own dependencies in `node_modules`, and a person who can write the lock file can also
write a plugin. The default is `off`: a file that someone puts into `plugins/` is loaded at the next start.

## 4 Secrets and redaction

- **Where a secret is.** In the secrets file `.env` of the home, which only the owner can read, or in the
  environment. The config names a secret as `env:NAME` and never holds its value. `haumea secret set` takes the
  value from the terminal or a pipe, never as an argument, and no command prints a value.
- **A backup has no secret.** `haumea backup` leaves the secrets file out.
- **Who reads the files.** The home is `0700`, and the config, the secrets file, a new state file and an archive
  of `haumea backup` are `0600`: the owner alone. `haumea restore` gives a home these modes again
  ([017](017-day-two.md), section 1). Tests: `operator/backup.test.ts`, `state-lock.test.ts`.
- **A tool server that is a child process** gets only the basics of haumea's environment, not its secrets. It
  gets the variables that its own `env` names. Test: `tool/servers.test.ts`.
- **Redaction.** The host removes a secret from what a party hands back, when the host handed that secret to
  that party: a plugin's texts, a tool server's results, a model's free text
  ([015](015-plugin-trust.md), section 5). Tests: `plugin/redactor-forms.test.ts`, `tool/server-secrets.test.ts`,
  `admin/panel-redact.test.ts`.
- **The limits of redaction.** It finds the value as it is, percent-encoded, and inside a JSON string. It does
  not find base64, hex, a changed case, a split or a hash. It does not redact an event that a Source admits. It
  does not know a key that a plugin reads by itself. A plain string of the config is never a secret.

The state file holds what haumea read and wrote: messages, tool arguments and tool results. It is not
encrypted. Protect the home directory as you protect the systems that haumea can reach.

## 5 The reach of the dashboard

- The dashboard listens on `127.0.0.1` only. No other machine can connect ([010](010-dashboard.md), section 1).
- It has no login. Anyone who can reach the loopback port of the machine can act as `operator`: read every
  Ticket, save a Policy, approve a call, stop a Ticket. In the Policy, give `operator` only what you would
  give to every such person.
- Three checks stop a web page in a browser on the same machine: the `Host` header must be the loopback
  address with the dashboard's port, an `Origin` header must be the dashboard's own, and an action needs the
  header `x-haumea-admin: 1`. Tests: `apps/cli/test/admin.test.ts` ("refuses a request that a page of another
  site made"), `admin/plugins.test.ts` ("refuses foreign hosts, ports and origins before calling status").
- `http.adminPort: 0` turns the dashboard off.

## 6 The Sources' port

The Sources' port (`http.port`, default 3978) is the one that other systems reach. By default it listens on every
address of the machine, which a container needs; `http.host` sets one address, such as `127.0.0.1` behind a proxy
on the same computer ([011](011-setup.md), section 3.5). The start banner and `haumea doctor` say which it is. It serves the route of each enabled Source, `/health` and `/ready`.

- **Each Source proves its sender before it stores an event.** A `webhook` or `datadog` Source compares a
  shared secret in constant time. The `github` Source checks the HMAC signature of the delivery. The `teams`
  Source verifies the Bot Framework token, its audience and its service URL, before it reads the body. A request
  that fails gets `401` and one general sentence. Tests: `sources/webhook/test/webhook-route.test.ts`,
  `sources/github/test/github.test.ts`, `sources/verify.test.ts`.
- **An empty secret matches nothing**, and a config with an empty secret does not start.
- **One Source cannot make an event of another Source.** haumea puts the instance's id on each event of a
  simple Source.
- **A body is at most 5 MiB.**
- **`/health` and `/ready` need no secret**, and they name parts only: no cause, no address, no Ticket.
- **haumea speaks plain HTTP.** Put a proxy with TLS in front of the port, and let only the routes of your
  Sources through. haumea has no rate limit of its own.

## 7 What is not protected

Know these before you give haumea a write tool:

1. **The operator and the operator's code.** A plugin, or anyone who can write the home directory or reach the
   loopback port, has all the authority haumea has.
2. **What a tool does with a call that the Policy lets run.** A tool rule of the tier `auto` lets the model
   choose the arguments, within the argument patterns of the rule. Text that haumea reads, such as an alert or a
   file, can try to steer the model. So give `auto` only to a call whose most harmful use you accept, and use
   `confirm` for the rest.
3. **A wrong answer of the model.** Evidence quotes make an answer checkable; they do not make it right.
4. **A write that a crash cut, when the tool cannot tell whether it happened.** haumea does not run it again. It
   records the call as one with an unknown outcome, and a person checks it. A tool with `reconcile` can settle
   it.
5. **Exactly-once delivery of an answer.** haumea sends a stored message again until the Source takes it, with
   the same message id. A provider that does not deduplicate by that id can show an answer twice.
6. **The state file and the logs.** They hold message text and tool results in plain form.
7. **What did not yet run for real.** haumea ran against a real GitHub repository with real models. Teams,
   Datadog, Jenkins and Jira are tested with recorded data only. Two of the GitHub cases, a comment and an
   Approval answer from a person who is not allowed, did not run for real because they need a third account;
   they are covered by tests. A write that a crash cut did not run against a real system
   ([004](004-roadmap.md), section 2).
8. **Two teams in one haumea.** One haumea has one Policy and one state. It does not keep two teams apart.

To report a security problem, read [SECURITY.md](../SECURITY.md). Its "Scope" lists what counts as one.

## 8 The invariants

[INVARIANTS.md](../INVARIANTS.md) states ten guarantees of durable work, which every change of the code must
keep. Its first table says for each one whether it holds today and which tests prove it.
