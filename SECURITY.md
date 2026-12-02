# Security policy

haumea acts for a team: it reads monitors and code, and with a rule of the team it writes to other systems.
A fault that lets it act for the wrong person, or without a rule, is a security problem.

## Supported versions

haumea is before v1.0.0. We correct security problems only in the latest release, and on `main`.

## Report a vulnerability

Do not open a public issue for a security problem.

1. Go to the [Security tab](https://github.com/egoisutolabs/haumea/security) of the repository.
2. Select **Report a vulnerability**.
3. Write the report. Include this information:
    - The haumea version or commit, and the output of `node --version`.
    - The config (without secrets), the Policy, and the steps that show the problem.
    - The effect, for example a tool call that ran without a rule or an Approval.

GitHub sends the report only to the maintainers.

## What to expect

- We reply to the report in 7 days or less.
- We tell you if we accept the report, and we tell you about the progress of the correction.
- We publish a GitHub security advisory and a new release when the correction is ready. If you agree, we name
  you in the advisory.

Do not disclose the problem in public before the advisory is published.

## Scope

These are security problems in haumea. [018 Security model](docs/018-security.md) says what haumea guarantees,
which test holds each guarantee, and what haumea does not protect. [002 Policy](docs/002-policy.md) and
[INVARIANTS.md](INVARIANTS.md) have the rules in full.

- A person who is not on a Source's allowed list starts work, answers an Approval, or stops a Ticket.
- A tool call runs that no tool rule of the Policy lets run, or a `confirm` call runs without an Approval.
- Text that haumea reads (a message, an alert, a file, a tool result) changes the Policy, the Mandate of a
  Ticket, or what a tool rule lets run.
- A Source takes an event without its secret or signature, or one Source makes an event of another Source.
- A secret of the config appears in a log, a message, the dashboard, or the environment of a tool server.
- The dashboard, or an action of it, is reachable from another machine than the one haumea runs on.
- A request makes haumea stop answering or use memory without limit.

These are not security problems in haumea:

- What a plugin does. A plugin is code that the operator puts in the setup. It runs inside haumea with
  everything haumea can reach ([015](docs/015-plugin-trust.md), section 1). Report a fault of a plugin to its owner. Faults of the plugins in `sources/` of
  this repository are in scope.
- What a tool server does with a call that the Policy lets run. The Policy is the operator's choice.
- What a person does who can reach the loopback port of the dashboard. That person is the operator.
- An answer of the model that is wrong. Report it as a normal issue, with the Ticket's references.
