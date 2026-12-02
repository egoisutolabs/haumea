<!-- Owns the project introduction and the first steps. -->

# haumea

haumea is an always-on teammate for a maintenance team: it takes requests from your chat and events from your
monitors and CI, does the routine work with your tools, and answers in the conversation. Your rules decide who it
obeys and what it may touch.

- **Rules give it authority, not prompts.** A tool that no rule names cannot be called. A write can wait until a
  named person approves it. No plugin, prompt or model can give it more.
- **It survives a restart, and does not do a write twice.** haumea records each write before it runs. After a
  crash it asks the tool whether the write happened, or it gives the question to a person.
- **Every answer shows its evidence.** A result quotes the tool output it rests on, and each piece of work keeps
  who asked for it and every call it made.

**Status: version 0.1, new, with no production users yet.** It has run against a real GitHub repository with real
models. Microsoft Teams, Datadog, Jenkins and Jira are tested with recorded data only
([what ran for real](docs/004-roadmap.md)). The plugin API has the version 1 and can still change before v1.0.
Apache 2.0.

## Try it in two minutes, with no model and no account

You need Node.js 22.19 or later and a checkout of this repository. `pnpm install` and `pnpm build` make the
command; the alias gives it its name. The two `export` lines give it a new home directory, so nothing of a real
setup changes.

```sh
pnpm install && pnpm build
alias haumea="node $PWD/apps/cli/bin/haumea.mjs"
export HAUMEA_HOME="$(mktemp -d)"
export HAUMEA_CONFIG="$HAUMEA_HOME/haumea.json"

haumea init </dev/null                         # makes the home directory and a first config
haumea plugin new demo                         # a starter plugin with one tool, plugin_demo_echo
haumea policy tool plugin_demo_echo read       # a tool rule: the tool may run, as a read
haumea ask --offline                           # talk to it in this terminal, with no model
```

Type the first line after `you>`. An empty line quits.

```text
you> call plugin_demo_echo {"text": "hello"}
[engine] accepted

haumea [result]> plugin_demo_echo answered [1]:
hello

**Evidence**

[1] `plugin_demo_echo {"text":"hello"}` (read 2026-12-01 19:54 UTC): `hello`
```

`--offline` puts a small rule model in place of the real model. Everything else is the real thing: the rules,
the approvals, the record of each call. Now remove the rule and ask again:

```sh
haumea policy tool plugin_demo_echo --remove
haumea ask --offline
```

```text
you> call plugin_demo_echo {"text": "hello"}
[engine] accepted

haumea [attention]> plugin_demo_echo did not run. haumea may not call `plugin_demo_echo`: no tool rule covers it. Add one: haumea policy tool plugin_demo_echo <tier>, or the dashboard's Policy › Tool permissions.
```

That is the whole idea: the model asks, and your rules decide. Next, [set it up with a model and a chat](#start),
or [decide whether it is for you](#when-to-use-haumea-and-when-not).

## What you need

- **Node.js 22.19 or later.**
- **A model endpoint that speaks the OpenAI chat completions API**, with its address and its key. LiteLLM is one;
  the compatible endpoint of a model provider is another. The endpoint must know the two model names that you give
  haumea: one for the agents that do the work, and one for the model that judges each message. `haumea init` asks
  for both names. Its defaults, `claude-opus-5-5` and `claude-sonnet-5-5`, are only examples, because `init`
  cannot know the names of your endpoint: use names that your endpoint has.
- **Optional: tool servers.** haumea reads and changes other systems, such as Datadog or Jira, through MCP servers.
  Without one it can answer, and it cannot look anything up.
- **Optional: a Source.** A Source is one place that requests and events come from, such as a Teams bot or a
  webhook of your CI. Without one you talk to haumea in its dashboard.

The model endpoint costs money for each request: haumea asks the judging model once for each message it takes
in, and the working model many times for each piece of work. The dashboard counts the requests and the tokens.

## When to use haumea, and when not

Use haumea when an agent must work for a team with nobody watching each step:

- **It runs all the time and takes work from many places.** A chat, alerts and builds come in as Sources, and haumea
  decides which ones to act on.
- **Who may ask, and what it may do, are rules.** The Policy is the team's set of rules: it says who haumea obeys,
  and it gives each tool a tier (`read`, `auto`, `confirm` or `deny`). A tool with no tool rule cannot be called,
  and a write can need the approval of a named person. No plugin, hook, skill or model can give the agent more
  than the Policy gives.
- **Work must survive a stop.** The intent of each write is stored before it runs. After a restart haumea does not
  run a write a second time: it asks the tool whether the write happened, or it gives the call to a person.
- **You must be able to show what happened.** haumea calls one piece of authorized work a Ticket. Each Ticket
  keeps who asked, each tool call, and the evidence for each statement of its result.

Do not use haumea to write code with a person at the keyboard. A coding agent such as
[pi](https://github.com/earendil-works/pi) or Claude Code is made for that: a terminal interface, an editor, sessions
that a person steers. They also have many more extensions and users. haumea is new, and it does one thing: routine
work of a team, under rules, with a record.

Also know these limits before you start:

- **One haumea serves one team.** It has one Policy and one state. Two teams need two haumeas, each with its own
  home directory.
- **Do not put it on the internet as it is.** The Sources' port takes events from other systems, so it needs a
  proxy with TLS in front of it. It listens on every address of the machine unless `http.host` names one, such as
  `127.0.0.1` behind a proxy on the same computer. The dashboard listens on the loopback address only, and has no login.
  [018 Security model](docs/018-security.md) says what is protected and what is not.
- **It does nothing without a model.** When the model endpoint is down, haumea records each message as not judged
  and says so on the dashboard.

## Start

You do not change a file of haumea to run it. A team's setup is in one home directory, `~/.config/haumea`:
the config, the secrets, the state and your plugins. [011 Setup and plugins](docs/011-setup.md) has every command.

1. Install it. In a checkout, run `pnpm install && pnpm build` and use `pnpm haumea` for `haumea`. To install it
   on another computer, `pnpm release` makes `release/haumea-<version>.tgz`: unpack it there and put its
   `haumea/bin/haumea.mjs` on your `PATH` as `haumea`.
2. `haumea init` makes the home directory and a first config. At a terminal it asks for the model endpoint, its
   key and the two model names. Without a terminal, store the first two with `haumea secret set LITELLM_URL` and
   `haumea secret set LITELLM_API_KEY`.
3. `haumea ask --offline` is the first thing to try: it needs no model, as above.
4. `haumea mcp add <name> <url>` gives it a tool server. `haumea tools` lists the tools with their arguments, and
   `haumea policy tool '<name>_get_*' read` lets haumea call some of them.
5. `haumea source add webhook ci` adds a Source that takes any JSON, and prints a `curl` line that sends a test
   event. For a chat, `haumea source add teams ops` adds a Teams bot
   ([019 Teams setup](docs/019-teams-setup.md)), and `haumea policy allow ops <id>` lets a person ask for work
   there. For GitHub, see [005 GitHub Source](docs/005-github-source.md).
6. `haumea doctor` checks all of it and says what is missing.
7. `haumea serve` starts it in this terminal, and prints where its dashboard is. `haumea service install` runs it
   in the background, from each login on (macOS and Linux).
8. Point each Source at its route. The default route of a Source is `https://<host>/sources/<id>`:
    - the messaging endpoint of the Azure Bot, for a Teams Source;
    - the webhook URL in Datadog or Jenkins, with the header `x-haumea-token`;
    - the webhook URL of a GitHub repository or App, with its secret ([005](docs/005-github-source.md), section 5).

The accept mode says whether haumea starts work by itself. A new setup has the mode `observe`: haumea answers
people who address it, and for an alert or a build it only records what it would do. Keep `observe` until the
recorded Decisions are correct, then run `haumea policy mode auto`.

`haumea.example.json` shows every part of a config. The file's `policy` is the Policy of the first start only:
after that the Policy is in the state, and you change it with `haumea policy` or in the dashboard's Settings.

When something does not work, look up the message in [016 Troubleshooting](docs/016-troubleshooting.md). Backup,
upgrade and the rotation of a secret are in [017 Day two](docs/017-day-two.md). A container is in
[011](docs/011-setup.md), section 2.

## Watch it work

haumea serves a dashboard for the person who looks after it, on `http://127.0.0.1:3979`: **Ask** (talk to haumea,
approve its calls, see what it does while it does it), what needs a person now, whether the background work is
healthy, and the full history of each Ticket. It listens on the loopback address only, so open it from the
machine itself, or through `ssh -L 3979:127.0.0.1:3979 <host>` or `kubectl port-forward pod/<pod> 3979:3979`.
See [010 The operator's dashboard](docs/010-dashboard.md).

![haumea at a glance: people and events in; the Engine, the orchestrator, the Ticket agents, the tool guard and the durable state inside; the model endpoint, the tool servers and the operator outside](docs/images/overview.svg)

## Sources and plugins

A Source is one place that requests and events come from. haumea has four kinds: Microsoft Teams, GitHub, Datadog,
and a webhook that takes any JSON (for Jenkins and others).

A plugin is a file or a package that you add to your own setup: it gives haumea something new, and haumea's code
does not change. A plugin can add a Source kind for a provider that haumea does not have, such as Slack. It can also
add tools, checks that run before a tool call, terminal commands and cards of the dashboard. Every call of a plugin's
tool passes the Policy, as a call of a tool server does: a plugin cannot give the agent more than the Policy gives.

There is one plugin system, and its code is in `packages/core/src/plugins`. The four Source kinds that ship with
haumea are plugins in [`sources/`](sources/), loaded as any other plugin; examples of plugins are in
[`examples/`](examples/README.md); your own plugins go in the `plugins/` folder of your home directory.

To write a plugin, start with the [tested examples](examples/README.md) and the
[plugin guide](docs/012-plugins.md).

## Documents

The [index of the documents](docs/README.md) has one reading path for each reader: to decide whether to use
haumea, to run it, to write a plugin, and to change its code. [001 Concepts](docs/001-concepts.md) explains the
words (Source, Policy, Ticket) with one request from start to end.

## Contribute

[CONTRIBUTING.md](CONTRIBUTING.md) has the setup of a checkout, the checks, and what haumea is built on.
To report a security problem, read [SECURITY.md](SECURITY.md).

## License

haumea is licensed under the [Apache License 2.0](LICENSE). [NOTICE](NOTICE) names the projects it builds on.
