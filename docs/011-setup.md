# 011 Setup and plugins

This document tells how a person installs haumea, sets it up and adds to it without a change of haumea's code.

## 1 The rule

A person who runs haumea does not open a file of haumea. Everything of a team is in one home directory:

| In the home directory | Contents                                                                                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `haumea.json`         | The config: Sources, tool servers, models, services, destinations and the first Policy.                                                                          |
| `.env`                | The secrets. The config names each one as `env:NAME`. Only the owner can read the file.                                                                          |
| `state/haumea.db`     | The durable state, and in it the Policy after the first start. A haumea that serves holds `state/haumea.db.lock`: a second one on the same state does not start. |
| `plugins/`            | Plugin files. Each one adds Source kinds (section 4).                                                                                                            |
| `prompts/`            | Optional: your own `worker.md`, `orchestrator.md` or `assessor.md` in place of haumea's.                                                                         |

The home directory is `~/.config/haumea` (`$XDG_CONFIG_HOME/haumea`). `HAUMEA_HOME` names another one.

haumea reads the config in this order: the file `HAUMEA_CONFIG` names, then `haumea.json` in the directory it
starts in (a checkout or a container), then the one of the home directory. The secrets file is the `.env` next
to the config. A variable that is set in the environment is used before the file's.

A path in the config is relative to the config file, not to the directory haumea starts in.

## 2 Install

- From a release: unpack `haumea-<version>.tgz` and put `haumea/bin/haumea.mjs` on your `PATH` as `haumea` (a link is enough). `pnpm release` in a checkout makes the file in `release/`. It holds the command, the runtime, the Source plugins and their packages.
- From a checkout: `pnpm install`, then `pnpm haumea <command>` (or `node apps/cli/bin/haumea.mjs`). It runs the TypeScript sources; build the dashboard one time with `pnpm build`.
- As a container: see the README. Mount the home directory and set `HAUMEA_HOME` to it.

haumea needs Node.js 22.19 or later.

## 3 The commands

| Command                                           | What it does                                                                             |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `haumea init`                                     | Makes the home directory with a config that starts. At a terminal it asks for the model. |
| `haumea secret set NAME`                          | Stores a secret. You type it or pipe it in; it is never an argument and never printed.   |
| `haumea secret list`                              | Lists the names the config uses, and which are missing.                                  |
| `haumea mcp add <name> <url> [--header K=V]`      | Adds a tool server reached over HTTP.                                                    |
| `haumea mcp add <name> [--env K=V] -- <command>`  | Adds a tool server that is a child process.                                              |
| `haumea mcp list`, `haumea mcp remove <name>`     | Lists the tool servers, or removes one.                                                  |
| `haumea source add <kind> [id]`                   | Adds a Source with its secrets as `env:` names and its part of the Policy.               |
| `haumea source list`, `haumea source remove <id>` | Lists the Sources with their routes, or removes one.                                     |
| `haumea policy`                                   | Shows the Policy in force and where it is.                                               |
| `haumea policy allow <source> <id> [name]`        | Lets a person ask for work on a Source.                                                  |
| `haumea policy tool <pattern> <tier>`             | Sets the tier of the tools a pattern names: `read`, `auto`, `confirm` or `deny`.         |
| `haumea policy mode <mode>`                       | Sets the accept mode: `off`, `observe` or `auto`.                                        |
| `haumea doctor`                                   | Checks the setup (section 3.2).                                                          |
| `haumea serve`                                    | Starts haumea in this terminal.                                                          |
| `haumea service install`                          | Runs haumea in the background, from each login on (section 3.3).                         |
| `haumea ask`                                      | Talks to haumea in the terminal, with the state in memory and no Source.                 |
| `haumea paths`                                    | Prints where the home, the config, the secrets and the plugins are.                      |

The shortest way to a haumea that runs is two commands. `haumea init` asks for the address of the model endpoint, its
key (not shown as you type) and the two model names; Enter alone keeps a default. It stores the address and the key
in the secrets file. After `haumea service install`, haumea runs, and you talk to it in the dashboard
(`http://127.0.0.1:3979`, Ask). It has no tools and no team yet: add them with the commands below.

```sh
haumea init
haumea service install
```

Without a terminal (a pipe, a script, a container), `haumea init` asks nothing, and the secrets are stored by hand.
A first setup with tools and a team:

```sh
haumea init
haumea secret set LITELLM_URL
haumea secret set LITELLM_API_KEY
haumea mcp add datadog https://mcp.datadoghq.com/api/unstable/mcp-server/mcp --header DD-API-KEY=env:DD_API_KEY
haumea secret set DD_API_KEY
haumea policy tool 'datadog_*' read
haumea source add teams ops
haumea policy allow ops <the person's Teams id> "Oncall lead"
haumea doctor
haumea serve
```

### 3.1 Where a Policy command writes

Before the first start, the Policy is the `policy` of the config file, and a command changes the file.
The first start stores it in the state as revision 1. After that, a command saves a new revision in the state, as
the dashboard does, with `operator (haumea command)` as the person who saved it. The revision holds at once,
also for a haumea that runs; within a minute that haumea gives each open Ticket the note that the Policy changed. The command and the dashboard check a Policy in the same way.

The other parts of the config are read at the start only. After `haumea mcp add` or `haumea source add`, start
haumea again.

### 3.2 What `haumea doctor` checks

- The config decodes, and each secret it names has a value.
- Each plugin loads, and each Source loads with its settings.
- Each tool server connects. It prints how many tools the server gives.
- Which tools no tool rule names. haumea cannot call them: there is no default tier.
- Which tool rules name no tool, such as a rule with a wrong name.
- Which Sources have nobody on the allowed list.

A fault that stops the start has the mark `✗`, and the command ends with code 1. A note has the mark `!`.

### 3.3 haumea as a service

`haumea serve` runs as long as its terminal. `haumea service install` makes haumea a background service of your
user: it starts at each login, and starts again when it stops.

| Command                    | What it does                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `haumea service install`   | Writes the service file and starts the service. Run it again after you move haumea. |
| `haumea service status`    | Says whether the service runs.                                                      |
| `haumea service logs`      | Prints the last 100 lines of what haumea wrote.                                     |
| `haumea service uninstall` | Stops the service and removes its file. The home directory stays.                   |

- On macOS the service is a launchd agent, `~/Library/LaunchAgents/dev.haumea.<name>.plist`. Its output goes to
  `logs/<name>.log` in the home directory.
- On Linux it is a systemd user unit, `~/.config/systemd/user/<name>.service`. Its output is in the journal. A user
  unit stops when you log out, unless you run `loginctl enable-linger` one time.
- On other systems, run the container (see the README).
- `--name <name>` gives the service another name than `haumea`, for a second home directory on one computer.
- The service file names the config file by its full path, and the Node and the `haumea` that ran the command. It
  holds no secret: the service reads the secrets file as `haumea serve` does.

## 4 Plugins

A plugin adds Source kinds. A Source kind can receive events, send messages, or both. A kind that only sends is
how you add a new place for haumea to write to: name an instance of it in a `notify` or in a destination.

A plugin is one file in `plugins/` of the home directory (`.mjs`, `.js` or `.ts`). haumea loads each file there.
The config can also name plugins: `"plugins": ["./path/file.mjs", "a-package"]`. A package is one that is
installed in the home directory (`npm install --prefix ~/.config/haumea a-package`).

The default export of the file is a function. haumea calls it with one object, and the function answers a kind,
or a list of kinds. The file imports nothing from haumea.

```js
// ~/.config/haumea/plugins/pager.mjs
export default (haumea) =>
    haumea.source({
        kind: "pager",
        description: "Pages of the on-call pager.",
        settings: haumea.Schema.Struct({
            secret: haumea.Schema.String,
            url: haumea.Schema.String,
        }),
        // A request must send this value in the header `x-haumea-token`.
        secret: (settings) => settings.secret,
        // The JSON body of a POST to /sources/<id>. Answer nothing to drop the event.
        receive: (body) => ({
            id: body.id,
            thread: body.room,
            text: body.text,
            actor: { id: body.from, human: true },
            addressed: "direct",
        }),
        // A message of haumea for `message.address`. A promise that rejects is tried again later.
        send: async (message, settings) => {
            const response = await fetch(settings.url, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                    room: message.address,
                    text: message.text,
                }),
            });

            if (!response.ok)
                throw new Error(`the pager answered ${response.status}`);
        },
    });
```

Then: `haumea source add pager oncall`, put the settings in the config, and run `haumea doctor`.

| What the plugin gets                             | Use                                                                                           |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `haumea.source`                                  | A kind from plain functions: `receive` and `send`, as above. Each of the two is optional.     |
| `haumea.anySettings`                             | For `settings`, when the kind checks its settings itself or has none.                         |
| `haumea.defineSource`                            | A kind with the full contract of [009 Sources](009-sources.md): own routes, a socket, a poll. |
| `haumea.Schema`, `haumea.Effect`, `haumea.Layer` | The same Effect that haumea runs on, for the full contract.                                   |

Rules of an event that `receive` answers:

- haumea puts the instance's id on the event: the Trigger id is `<id>:<event id>`, the Thread is `<id>:<thread>`,
  and the actor is an identity of that Source. A kind of `haumea.source` cannot make an event of another Source.
- No `id`: the id is a hash of the body, so a second copy of the same body has no effect.
- `actor.id` of a person is what `haumea policy allow <source> <id>` names. No `actor`: the sender is a machine.
- `addressed` tells that a person wrote to haumea. Without it, the event is one that haumea observes.
- `row` is the row of the admission table (the default is `events`). `signal` is `failing` or `recovered`.

A plugin is your code, and it runs in haumea's process with everything haumea can reach: the secrets, the
state and the network. haumea loads only files of your setup, never a file that a message or a tool names.
A plugin that does not load stops the start, with the cause.

### 4.1 A plugin as a package

The Sources that haumea brings are plugin packages too: `@haumea/teams`, `@haumea/github`, `@haumea/datadog` and
`@haumea/webhook`, in `plugins/` of the repository. A package imports its tools from `@haumea/core/plugin`
(`defineSource`, the webhook route with a shared secret, the Inbox, the Trigger) instead of the `haumea` argument,
and its default export is the same kind of function. To write one for your team, copy `plugins/datadog`: it is one
file. Install it into the home directory and name it in `plugins` of the config.
