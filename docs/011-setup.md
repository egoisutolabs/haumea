<!-- Owns setup, plugin installation and command instructions. -->

# 011 Setup and plugins

This document tells how a person installs haumea, sets it up and adds to it without a change of haumea's code.
When a command prints a message that you do not understand, look it up in
[016 Troubleshooting](016-troubleshooting.md). Backup, upgrade and the rotation of a secret are in
[017 Day two](017-day-two.md).

## 1 The rule

A person who runs haumea does not open a file of haumea. Everything of a team is in one home directory:

| In the home directory                                  | Contents                                                                                                                                                         |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `haumea.json`                                          | The config: Sources, tool servers, models, services, destinations and the first Policy (section 3.7).                                                            |
| `haumea.schema.json`                                   | The JSON Schema of the config, for an editor (section 3.4). `haumea init` and `haumea schema --write` write it.                                                  |
| `.env`                                                 | The secrets. The config names each one as `env:NAME`. Only the owner can read the file.                                                                          |
| `state/haumea.db`                                      | The durable state, and in it the Policy after the first start. A haumea that serves holds `state/haumea.db.lock`: a second one on the same state does not start. |
| `state/plugins/<name>/`                                | The data directory of each plugin ([012](012-plugins.md), section 2.1).                                                                                          |
| `plugins/`                                             | Plugin files, and their tests. Each plugin adds to haumea (section 4).                                                                                           |
| `jsconfig.json`                                        | Lets an editor check the plugin files. `haumea plugin new` and `haumea plugin types` write it.                                                                   |
| `package.json`, `plugin-sources.json`, `node_modules/` | The records of the plugin packages that `haumea plugin add` installed (from a registry; from a folder or git), and the packages.                                 |
| `skills/<name>/SKILL.md`                               | Named guidance with YAML `name` and `description`; no plugin needed ([014](014-plugin-reference.md), section 6).                                                 |
| `plugins.lock.json`                                    | Optional record of reviewed plugin bytes ([015](015-plugin-trust.md), section 2).                                                                                |
| `state/.plugin-snapshots/`                             | Private snapshots for required trust ([015](015-plugin-trust.md), section 4).                                                                                    |
| `prompts/`                                             | Optional: your own `worker.md`, `orchestrator.md` or `assessor.md` in place of haumea's.                                                                         |
| `logs/<name>.log`                                      | What a service wrote, on macOS (section 3.3).                                                                                                                    |

```text
~/.config/haumea/
    haumea.json
    haumea.schema.json
    .env
    plugins/
        pager.mjs
        pager.test.mjs
    state/
        haumea.db
        plugins/pager/
```

The home directory is `~/.config/haumea` (`$XDG_CONFIG_HOME/haumea`). `HAUMEA_HOME` names another one.

haumea reads the config in this order: the file `HAUMEA_CONFIG` names, then `haumea.json` in the directory it
starts in (a checkout or a container), then the one of the home directory. The secrets file is the `.env` next
to the config. A variable that is set in the environment is used before the file's.

A path in the config is relative to the config file, not to the directory haumea starts in.

## 2 Install

- From a release: unpack `haumea-<version>.tgz` and put `haumea/bin/haumea.mjs` on your `PATH` as `haumea` (a link is enough). `pnpm release` in a checkout makes the file in `release/`. It holds the command, the runtime, the Source plugins and their packages.
- From a checkout: `pnpm install`, then `pnpm haumea <command>` (or `node apps/cli/bin/haumea.mjs`). It runs the TypeScript sources; build the dashboard one time with `pnpm build`.
- As a container: `docker build -t haumea .` makes one image from the release: the command, the runtime, the
  Source plugins and the built dashboard (Node 22, as the user `node`). The image sets `HAUMEA_HOME=/data`: mount
  the home directory at `/data`.

```sh
docker run -v ~/.config/haumea:/data -p 3978:3978 haumea
```

About the container:

- `/data` holds the config, the secrets, the plugins and the state (`state/haumea.db`). The container's user
  `node` must be able to write there.
- To set it up, run the commands in the container: `docker run -it -v ~/.config/haumea:/data haumea init`, and the
  same for `secret`, `mcp`, `source`, `policy` and `doctor`.
- The image has Node only. An MCP server that is a child process (`command`) must be in the image too: build your
  own image on this one, or reach the server over HTTP (`url`).
- The dashboard listens on the loopback address inside the container. Do not publish its port: use
  `kubectl port-forward` or `docker exec`.
- Leave `http.host` out of the config of a container: a published port reaches only a listener on every address
  (section 3.5).

haumea needs Node.js 22.19 or later, and a model endpoint that speaks the OpenAI chat completions API (LiteLLM,
or the compatible endpoint of a provider) with its address and its key. The README's "What you need" has the list.

## 3 The commands

| Command                                                                                                                    | What it does                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `haumea init`                                                                                                              | Makes the home directory with a config that starts. At a terminal it asks for the model.                                                                                    |
| `haumea init --force`                                                                                                      | Starts again over a config that is there.                                                                                                                                   |
| `haumea secret set NAME`                                                                                                   | Stores a secret. You type it or pipe it in; it is never an argument and never printed.                                                                                      |
| `haumea secret list`                                                                                                       | Lists the names the config uses, and which are missing.                                                                                                                     |
| `haumea secret remove NAME`                                                                                                | Takes a secret out of the secrets file, and says when the config still names it.                                                                                            |
| `haumea mcp add <name> <url> [--header K=V]`                                                                               | Adds a tool server reached over HTTP.                                                                                                                                       |
| `haumea mcp add <name> [--env K=V] -- <command>`                                                                           | Adds a tool server that is a child process.                                                                                                                                 |
| `haumea mcp list`, `haumea mcp remove <name>`                                                                              | Lists the tool servers, or removes one.                                                                                                                                     |
| `haumea source add <kind> [id]`                                                                                            | Adds a Source with its secrets as `env:` names and its part of the Policy.                                                                                                  |
| `haumea source list`, `haumea source remove <id>`                                                                          | Lists the Sources with their routes, or removes one.                                                                                                                        |
| `haumea plugin list [--json]`                                                                                              | Lists bundled and setup plugins with the parts each adds.                                                                                                                   |
| `haumea plugin new <name> [--tool] [--hook] [--command] [--source] [--ts]`                                                 | Writes a commented plugin starter, its test and the editor config ([012](012-plugins.md), section 1.2).                                                                     |
| `haumea plugin new <name> --package [directory]`                                                                           | Writes a standalone TypeScript package (section 4.1).                                                                                                                       |
| `haumea plugin new <name> --service [--package [directory]]`                                                               | Writes the larger starter: a service in a Layer, a tagged error, and a test with a fake Layer ([012](012-plugins.md), section 1.2).                                         |
| `haumea plugin disable <name>`, `haumea plugin enable <name>`                                                              | Changes which installed plugins load; restart to apply.                                                                                                                     |
| `haumea plugin types`                                                                                                      | Writes the editor config for plugin files again.                                                                                                                            |
| `haumea plugin test [name] [--trace] [-- <node test options>]`                                                             | Runs the test files next to the plugin files, with nothing to install ([012](012-plugins.md), section 6).                                                                   |
| `haumea plugin add <package>[@version]`                                                                                    | Installs a package and records its exact version in the home’s package.json.                                                                                                |
| `haumea plugin add <folder>`                                                                                               | Installs a copy of a package on this computer, to try it before it is published, and records the folder and a hash of the installed files.                                  |
| `haumea plugin add git:<url>[@ref]`                                                                                        | Installs a package from a git repository through npm, and records the commit.                                                                                               |
| `haumea plugin set <name> key=value ...`                                                                                   | Writes settings of a plugin (`pluginSettings`) after the plugin's own check. A secret is given as `key=env:NAME`, never as a value.                                         |
| `haumea plugin unset <name> <key>`, `haumea plugin settings <name>`                                                        | Removes one setting, or shows the settings with each secret as `env:NAME` and whether the plugin takes them.                                                                |
| `haumea plugin trust [name]`                                                                                               | Records reviewed plugin hashes in plugins.lock.json. Omit the name to trust all setup plugins.                                                                              |
| `haumea plugin trust --list`                                                                                               | Lists trusted, changed, and new plugins without importing them ([015](015-plugin-trust.md), section 2).                                                                     |
| `haumea plugin remove <name>`                                                                                              | Uninstalls a package and removes its config entry.                                                                                                                          |
| `haumea plugin check [--no-layers]`                                                                                        | Checks each plugin and its recorded version, even when another plugin fails. It builds a plugin's Layer once and closes it; `--no-layers` builds none.                      |
| `haumea plugin update [package[@version]]`                                                                                 | Checks a staged update before replacing an installed package.                                                                                                               |
| `haumea <plugin-command> [words]`                                                                                          | Runs a command from a loaded plugin.                                                                                                                                        |
| `haumea help`                                                                                                              | Lists host and plugin commands. Reports plugin load problems without hiding help.                                                                                           |
| `haumea help <command>`, `haumea <command> --help`                                                                         | Prints the usage of one command or sub-command with one example, and does nothing else.                                                                                     |
| `haumea policy`                                                                                                            | Shows the Policy in force and where it is, with the tool rules numbered.                                                                                                    |
| `haumea policy allow <source> <id> [name]`                                                                                 | Lets a person ask for work on a Source.                                                                                                                                     |
| `haumea policy disallow <source> <id>`                                                                                     | Takes a person off the allowed list of a Source.                                                                                                                            |
| `haumea policy bot <source> <id> [name]`                                                                                   | Puts a machine sender on the bots list of a Source, such as a webhook's `sender` ([009](009-sources.md), section 3.3).                                                      |
| `haumea policy unbot <source> <id>`                                                                                        | Takes a machine sender off the bots list of a Source.                                                                                                                       |
| `haumea policy tool <pattern> <tier>`                                                                                      | Sets the tier of the tools a pattern names: `read`, `auto`, `confirm` or `deny`.                                                                                            |
| `haumea policy tool <pattern> --remove`                                                                                    | Removes the rules of a pattern, or one rule by its number in `haumea policy`.                                                                                               |
| `haumea policy mode <mode>`                                                                                                | Sets the accept mode: `off`, `observe` or `auto`.                                                                                                                           |
| `haumea policy rule list`, `haumea policy rule show <id>`                                                                  | Lists the work rules with the `when` of each, or shows one rule in full (section 3.8).                                                                                      |
| `haumea policy rule add <id> [--when <conditions>] [--title <name>] [--instruction <text>] [--tools <globs>] [--disabled]` | Adds a work rule: what haumea may start without a person. `--when` is `key=value` words (`source`, `row`, `signal`, `meta.<key>`) or one JSON object.                       |
| `haumea policy rule enable <id>`, `haumea policy rule disable <id>`, `haumea policy rule remove <id>`                      | Turns a work rule on or off, or removes it.                                                                                                                                 |
| `haumea policy rule test <source> '<event json>'`                                                                          | Says what the gate and each rule would decide for one event, and why. It calls no model, runs no tool and stores nothing.                                                   |
| `haumea policy import [--yes]`                                                                                             | Shows what the `policy` of the config file would change of the Policy in force; with `--yes` it makes the file's Policy a new revision (section 3.1).                       |
| `haumea policy export`                                                                                                     | Writes the Policy in force back to the `policy` of the config file (section 3.1).                                                                                           |
| `haumea tools [pattern] [--json]`                                                                                          | Lists every tool the agents could call, of the tool servers and the plugins: its tier under the Policy, its description and its arguments.                                  |
| `haumea tools <name>`                                                                                                      | Shows one tool in full, with a `call` line to type in `haumea ask --offline`.                                                                                               |
| `haumea doctor [--offline]`                                                                                                | Checks the setup and what `serve` needs (section 3.2). `--offline` calls no URL.                                                                                            |
| `haumea schema [--write]`                                                                                                  | Prints the JSON Schema of the config, or writes it next to the config (section 3.4).                                                                                        |
| `haumea serve`                                                                                                             | Starts haumea in this terminal. It prints a start banner, then warnings, errors and a line for a message the Policy refused; `HAUMEA_LOG=info` prints every log line.       |
| `haumea dev`                                                                                                               | Serves, and starts again when a file under `plugins/` or the config changes. It runs `plugin check` first, and keeps the haumea that runs when the new plugins do not load. |
| `haumea service install`                                                                                                   | Runs haumea in the background, from each login on (section 3.3).                                                                                                            |
| `haumea ask`                                                                                                               | Talks to haumea in the terminal, with the state in memory and no Source.                                                                                                    |
| `haumea ask --offline`                                                                                                     | The same with a built-in rule model: no model endpoint, no key ([012](012-plugins.md), "Start here").                                                                       |
| `haumea ask --logs`, `haumea ask --trace`                                                                                  | Also prints what the plugins' parts log, and at the end the spans of the parts that ran.                                                                                    |
| `haumea ask --offline --plugin <file>`                                                                                     | Loads one more plugin file for this run only. The config does not change.                                                                                                   |
| `haumea backup [file]`                                                                                                     | Writes one archive of the home: config, plugins and a whole copy of the state. Safe while haumea serves. The secrets file is not in it.                                     |
| `haumea restore <file> [--force]`                                                                                          | Brings an archive back into an empty home. `--force` replaces a home that is not empty. It never restores under a haumea that serves the home.                              |
| `haumea paths`                                                                                                             | Prints where the home, the config, its schema, the secrets, the plugins, the state and the service's logs are.                                                              |
| `haumea version`                                                                                                           | Prints the version.                                                                                                                                                         |

The shortest way to a haumea that runs is two commands. `haumea init` asks for the address of the model endpoint, its
key (not shown as you type) and the two model names; Enter alone keeps a default. It stores the address and the key
in the secrets file. After `haumea service install`, haumea runs, and you talk to it in the dashboard
(`http://127.0.0.1:3979`, Ask). It has no tools and no team yet: add them with the commands below.

```sh
haumea init
haumea service install
```

The two model names are the names that your endpoint knows: one for the agents (`models.worker`) and one for
the judge of each message (`models.assessor`). The defaults, `claude-opus-5-5` and `claude-sonnet-5-5`, are
examples. An endpoint that does not know a name answers 404, and the dashboard's Overview then says
"does not know the model" (section 3.6). Change the names in `models` of `haumea.json`, and start haumea again.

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

To try haumea with no chat and no other system, use the `webhook` kind: [009](009-sources.md), section 3.1, goes
from `haumea source add webhook ci` to a `curl` that sends an event, and says where the event shows next.
The id that `haumea policy allow` needs for each kind of Source is in [009](009-sources.md), section 3.3.

### 3.1 Where a Policy command writes

Before the first start, the Policy is the `policy` of the config file, and a command changes the file.
The first start stores it in the state as revision 1. After that, a command saves a new revision in the state, as
the dashboard does, with `operator (haumea command)` as the person who saved it. The revision holds at once,
also for a haumea that runs; within a minute that haumea gives each open Ticket the note that the Policy changed. The command and the dashboard check a Policy in the same way.

Each command says what it changed, and adds a note for a change that does nothing:

```text
Saved the Policy as revision 4: the tool rule `builds_get_*` is now confirm (it was read). It holds at once, also for a haumea that runs now.
Changed the Policy in /home/you/.config/haumea/haumea.json: added the tool rule `builds_echo` read.
Note: rule 2 (`builds_echo` read) never decides: rule 1 (`builds_e*` confirm) is before it and matches every tool it names, and the first match wins. To let it decide, put the wider rule after it: haumea policy tool 'builds_e*' --remove, then haumea policy tool 'builds_e*' confirm
Note: rule 3 (`bilds_*` read) matches no tool this setup can have. Its tools are named: builds_…. `haumea tools` lists the tools.
```

To undo a change of the Policy, use the command of the opposite sense: `haumea policy disallow <source> <id>`
takes a person off the allowed list, and `haumea policy tool <pattern> --remove` removes a tool rule, such as one
that `haumea doctor` names in "tool rules that match no tool". A tool rule whose tier you change keeps its place
in the list, since the first match wins; only a `deny` goes to the top.

After the first start, an edit of `policy` in the config file changes nothing, and haumea says so at each start,
in `haumea policy` and in `haumea doctor`, until the file and the state agree again. Two commands end that
difference, one for each way:

| Command                      | What it does                                                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `haumea policy import`       | Shows what the file's Policy would change. Nothing changes.                                                            |
| `haumea policy import --yes` | Makes the file's Policy a new revision. It holds at once, and is checked as every saved Policy.                        |
| `haumea policy export`       | Writes the Policy in force into the file, and says what that changed in the file. The Policy in force does not change. |

```text
$ haumea policy import
The `policy` in /home/you/.config/haumea/haumea.json against the Policy in force (revision 1) (+ added, - removed, ~ changed):
  mode: observe → auto
  rules: + failed-build
Nothing was changed. To make the file's Policy revision 2: haumea policy import --yes
```

From then on, change the Policy with the `haumea policy` commands or on the dashboard's Policy page.

The other parts of the config are read at the start only. After `haumea mcp add`, `haumea source add` or an edit
of `haumea.json`, start haumea again:

- A `haumea serve` in a terminal: stop it with Ctrl and C, and run `haumea serve` again.
- A service (section 3.3): run `haumea service install` again. It stops the service that runs and starts it
  with the config of this moment. There is no `haumea service restart`.

`haumea serve` takes no options. The ports and every other setting are in the config (section 3.5).

`haumea ask` starts plugin clients before a tool runs and stops them when the terminal runtime closes, as
`haumea serve` does. Plugin activity hooks run for that lifetime. Source listeners do not start in `ask`.

### 3.2 What `haumea doctor` checks

- The config decodes, and each secret it names has a value. `models.url` is an address that starts with
  `http://` or `https://`: any other value is a mistake that names the setting, what is wrong and an example.
- Each enabled plugin loads, and each Source entry loads with its settings.
  `doctor` resolves `pluginSettings`, runs configured `make` functions, checks their parts and loads their Sources.
  Listing and schema generation can defer these parts; `doctor` does not.
- The worker and assessor model selectors resolve, including plugin endpoints; the report shows each address
  with its path (`https://llm.example/v1`) and the endpoints' keys [redacted](015-plugin-trust.md#secret-redaction).
  It leaves out the keys, the credentials and the query of a URL, and it shows a piece of the path that looks like
  a token (more than 20 letters and digits) as `[hidden: <n> characters]`. It also counts available skills.
- Each tool server connects. It prints how many tools the server gives. The cause of a failed connection is
  redacted for that server's own secrets.
- Which tools no tool rule names. haumea cannot call them: there is no default tier.
- Which tool rules name no tool, such as a rule with a wrong name.
- Which Sources have nobody on the allowed list and no admission row: nothing from them is accepted.
- Whether the `policy` of the config file was edited after the first start. That edit is not in force
  (section 3.1), and the note says where to change the Policy.
- What `haumea serve` needs at its start: the state directory can be written, no other haumea serves this home,
  the two ports are free, and the model endpoint answers one small request (`GET <models.url>/models`) with
  this key. A plugin's own model (`generate`) has no endpoint: it gets one request of one message, with ten
  seconds to answer. `haumea doctor --offline` calls no URL: it leaves out the models, the ports and each tool
  server of `mcp` that has a `url` (its line says "not asked (offline)"), and says so. A model secret that is
  not set is then a note, since `haumea ask --offline` needs none. It still starts each tool server that is a
  `command`: a child process of this computer is not the network.

A fault that stops the start has the mark `✗`, and the command ends with code 1. A note has the mark `!`.
A model that does not answer is a `!`, not a `✗`: `haumea serve` starts on such a setup, and takes no work until
the model answers (section 3.6). The line says so, and the command still ends with code 1.
`doctor` ends with "Ready: haumea serve" only when no check failed. Some lines of a report:

```text
  ✓ the state directory /home/you/.config/haumea/state can be written
  ✓ no other haumea serves this home
  ✗ port 3978 (the Sources and /health) is in use by another program. Stop that program, or set another port as `http.port` in /home/you/.config/haumea/haumea.json.
  ! tool rules that match no tool: builds_typo_*. Remove one with `haumea policy tool 'builds_typo_*' --remove`.
1 problem to repair before `haumea serve`.
```

With a model endpoint that does not answer, and nothing that stops the start:

```text
  ✓ port 3978 is free (the Sources and /health)
  ✓ port 3979 is free (the dashboard)
  ! the model endpoint http://127.0.0.1:4000/v1 does not answer: the connection is refused: nothing listens there. Check its address (`models.url`, or the plugin that gives this model) and that the endpoint runs. `haumea serve` starts, and takes no work until the model answers.
`haumea serve` starts on this setup, and takes no work until the model line above is repaired.
```

`doctor` also checks what one setting says of another: a `notify` or a destination must name a Source of the
config, a role that names `plugin:<name>` must name a model of a loaded plugin (a `✗`), and an entry of
`pluginSettings` for a plugin that is not loaded is a note.

A mistake in the config is explained in the same words by every command, and by `haumea serve`:

```text
/home/you/.config/haumea/haumea.json has 3 mistakes:
  `http.prot` is not a key of the config. Did you mean `http.port`? The keys of `http` are: port, host, adminPort.
  `policy.mode` must be one of "off", "observe", "auto", and it is the text "watch".
  `sources.ci.settings.sekret` is not a setting of a webhook Source. Did you mean `secret`, which is needed and missing? Its settings are: secret, header, path, id, thread, text, row, sender, meta, notify, signal.
```

The count is the count of mistakes a person made: a needed key that is misspelt is one mistake, not a key that
is unknown and a key that is missing.

The settings of a Source are checked against its kind by the commands that load the plugins: `doctor`, `serve`,
`ask` and `source list`. Any other command checks the part of the config that it reads and says "This was checked
without the Source kinds". `haumea policy`, `haumea tools`, `haumea secret list` and `haumea mcp list` add one last
line when another part of the config has mistakes: "`<file>` has 3 mistakes: `haumea doctor` shows them." A value in the settings is never printed, since it may be a secret. A secret that has no value is
named with the setting that uses it:

```text
The secret CI_SECRET (for `sources.ci.settings.secret`) is not set, or is empty. Store it with `haumea secret set CI_SECRET`, or set it in the environment.
```

A word that is no command gets a hint, and a command line that does not fit gets one line before the usage. The
line names the argument that is missing, as the usage writes it, or the word that is one too many:

```text
Unknown command: srve. Did you mean `haumea serve`? `haumea help` lists the commands.
`haumea mcp` has no sub-command `ad`. Did you mean `haumea mcp add`? Its sub-commands: add, list or remove.
The <tier> is missing: haumea policy tool <pattern> <tier> (read | auto | confirm | deny)
`now` is one word too many: haumea policy mode <mode>
```

```text
/home/you/.config/haumea/haumea.json is not valid JSON at line 3, column 13: the reader expected a value: a text in double quotes, a number, true, false, null, an object or a list, and it found `,`.
  3 |     "mcp": [,]
```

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

What `haumea service install` does, and does not do:

- **Which home it serves.** The home directory of the moment you run the command: the one `HAUMEA_HOME` names in
  that terminal, or `~/.config/haumea`. The service file holds the full path of that home's config
  (`HAUMEA_CONFIG`), so a later change of `HAUMEA_HOME` in your terminal does not move the service. To serve
  another home, run the command with that `HAUMEA_HOME`, and with `--name` when the first service must stay.
- **It does not run `haumea doctor`.** It refuses only when the home has no config. A config with a fault gives a
  service that stops at each start, and the system starts it again every 10 seconds. So run `haumea doctor` first,
  and after the install run `haumea service status` and `haumea service logs`.
- **A `haumea serve` that runs on the same home.** One state has one haumea: the service finds the lock
  `state/haumea.db.lock`, says which process holds it, and stops; the system tries again every 10 seconds. Stop the
  `haumea serve` in the terminal, and the next try of the service starts.
- **After a change of the config.** Run `haumea service install` again. It writes the same file and starts the
  service again. `haumea service uninstall` and then `install` does the same.
- **To see the service file before it is there.** The command has no dry run. It writes one file and changes no
  other: the paths are in the list above, and `haumea paths` prints the home and the config that it will name.
  `haumea service uninstall` removes the file again.
- **Options.** `--name <name>` only.

### 3.4 The config in an editor

`haumea init` puts `haumea.schema.json` next to the config, and the config names it in `$schema`. An editor that
knows JSON Schema completes config keys and the `settings` of each loaded Source kind, and shows one sentence
for each of them: what the key is for, and its default. It marks keys that the kind does not know. String settings can use `env:NAME` or `env?:NAME`, including strings in nested objects and
lists. These references cannot stand for a number or an object. The resolved value is checked at the start.

`haumea schema` prints the schema. `haumea schema --write` writes it next to the config. Run it after an upgrade
or a plugin change. Both commands load the bundled plugins and the enabled plugins of the setup, without requiring
model secrets. They do not run configured `make` functions. A Source returned only by `haumea.configure`
is absent from this schema; its settings stay open until the runtime checks them. If setup plugins cannot load, the command reports that on stderr and writes a schema with the
bundled kinds. Settings stay open for unknown kinds and kinds without a schema, so an editor can check a config
even when a plugin is not installed on that machine.

The schema uses `oneOf` branches with a constant `kind`. This lets editors select the matching settings and
suggest their keys. A separate branch accepts unknown kinds. Each kind keeps its own schema definitions.

### 3.5 The ports

haumea listens on two ports. Both are in the `http` part of `haumea.json`, and a change needs a new start.

| Port            | Setting          | Default | What listens there                                                                           |
| --------------- | ---------------- | ------- | -------------------------------------------------------------------------------------------- |
| The Sources'    | `http.port`      | 3978    | The routes of the Sources (`/sources/<id>`), `/health` and `/ready`. Other systems reach it. |
| The dashboard's | `http.adminPort` | 3979    | The dashboard and its API, on the loopback address only. 0 turns the dashboard off.          |

```json
"http": { "port": 4100, "adminPort": 4101 }
```

The same without an editor: `haumea config set http.port=4100 http.adminPort=4101`. `haumea config set` writes
any value of the config by its dotted key (`models.worker=...`, `http.host=127.0.0.1`), checks the whole config
first, and writes nothing when a value does not fit. `haumea source set <id> key=value` does it for the settings
of one Source, checked by its kind. A secret is never a value: store it with `haumea secret set NAME` and give
`key=env:NAME`. The Policy and a plugin's settings have their own commands (`haumea policy`, `haumea plugin set`).

The Sources' port listens on every address of the machine unless `http.host` names one. That default is what a
container needs: `docker run -p 3978:3978` reaches the port only when it listens on every address. On a computer
with a proxy in front of haumea, let it take requests from that computer only:

```json
"http": { "port": 3978, "host": "127.0.0.1" }
```

`http.host` is an IP address of the machine, not a name. The start banner says which it is ("on every address of
this machine, port 3978" or "on 127.0.0.1:3978"), and `haumea doctor` has a note while it is every address. The
dashboard's port is always on `127.0.0.1`.

### 3.6 Is it healthy

Two routes of the Sources' port answer a monitor. Neither needs a secret, and neither gives a detail: they name
the parts only.

| Route     | For                | Answer                                                                                                                                        |
| --------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `/health` | A liveness probe   | `200 ok`; `200 degraded: <names>` when something haumea depends on does not work; `503 failed: <names>` when a part of haumea itself stopped. |
| `/ready`  | A monitor or alert | JSON. `200` when haumea can do work. `503` when a model does not answer, or a part of haumea itself stopped.                                  |

```sh
curl -i http://127.0.0.1:3978/ready
```

```json
{
    "ready": false,
    "state": "degraded",
    "failed": [],
    "degraded": ["model: assessor"],
    "see": "The dashboard's Overview shows each part with its cause and what to do."
}
```

Let a liveness probe restart haumea on `/health` only: a restart does not repair a model endpoint that is down. Do not let a load
balancer take haumea out of its pool because of `/ready`: haumea still stores each event while a model is down.

The parts have names. `model: worker` and `model: assessor` are the model of each role. `tools: <server>` is a tool
server. The others are haumea's own background loops and queues. The cause and the one thing to do are on the
dashboard's Overview, under what needs a person:

| The Overview says                                     | Do this                                                                                        |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| The model endpoint `<address>` did not answer.        | Check that the endpoint runs, and that `models.url` (the secret `LITELLM_URL`) is its address. |
| The model endpoint `<address>` refused the key (401). | Store the right key: `haumea secret set LITELLM_API_KEY`. Then start haumea again.             |
| ... does not know the model `<name>` (404).           | Set `models.worker` and `models.assessor` to names the endpoint has. Then start haumea again.  |

`haumea serve` asks each role's model one time at its start, with the small request that `haumea doctor` uses,
before it opens the Sources' port. A model that does not answer does not stop the start: haumea comes up, its entry
is `degraded` from the first second, `/ready` answers 503, and the start banner says it:

```text
haumea 0.1.0 serves the home /home/you/.config/haumea.
  Sources and /health on every address of this machine, port 3978, the dashboard on http://127.0.0.1:3979.
  The Policy's mode is observe: it says what it would do, and starts no work by itself.
  2 Sources, 4 tools, 1 plugin of this setup.
! The model that does the work and the model that judges requests do not work: the model endpoint http://127.0.0.1:4000 does not answer: the connection is refused: nothing listens there. Check its address (`models.url`, or the plugin that gives this model) and that the endpoint runs.
  haumea runs and takes each message. The dashboard's Overview shows each problem; `haumea doctor` checks the setup.
Stop with Ctrl-C. From here on it prints warnings, errors, and a line for a message the Policy did not let start work; HAUMEA_LOG=info prints every log line.
```

While such a model does not answer, haumea asks it again every half minute, and the entry turns `ok` by itself
when the endpoint is back. After the start, a model's entry turns to `degraded` with a request that fails, and
back to `ok` with the next request that gets an answer. By default `haumea serve` prints the banner, then each
warning and error as one plain line that starts with `!`, a line that starts with `-` for a message the Policy did
not let start work for a reason a setting changes (the sender is on no list, no rule, the accept mode; at most one
line a minute for each Source and reason), and "haumea stopped." at its end. Set `HAUMEA_LOG=info`
for every log line in the raw form (`HAUMEA_LOG=debug` adds the debug lines); a collector (`observability.otlp`)
gets every line in both cases.

While the judge's model is down, haumea cannot judge a message. It records the Decision `unavailable` with the
cause, and a person who wrote to haumea gets the answer "I could not process this message just now. Please send it
again in a minute." haumea does not judge that message again by itself when the model is back: send it again, or
choose **Judge again** on its entry in the dashboard ([010](010-dashboard.md), section 2.3).

A model that takes a request and never answers turns its entry to `degraded` too, with "gave no answer in time",
when the time limit of the request passes.

### 3.7 The config keys

haumea reads one config file (section 1). `haumea.example.json` in the repository shows every key of this table
in one config that passes `haumea doctor`. `haumea schema` prints the JSON Schema with one sentence for each key.
`models`, `sources` and `policy` are required; every other key can be left out.

| Key                           | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `$schema`                     | The path of the JSON Schema, for an editor (section 3.4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `http.port`, `http.adminPort` | The port of the Sources, `/health` and `/ready` (default 3978), and the port of the dashboard on the loopback address (default 3979; 0 turns the dashboard off). `http.host`: the one address the Sources' port listens on; left out, every address. Section 3.5.                                                                                                                                                                                                                                                              |
| `state.path`                  | The SQLite file of the state, relative to the config file. Default `state/haumea.db`.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `state.keepDays`              | Remove the Journal of a Ticket this many days after it ended ([007 Durable execution](007-execution.md), section 8.1). Not set: nothing is removed.                                                                                                                                                                                                                                                                                                                                                                            |
| `models`                      | `url` and `apiKey` of the main OpenAI-compatible endpoint. `worker` and `assessor` take a model id of it, or `plugin:<name>` for a model of a plugin ([014](014-plugin-reference.md), section 8).                                                                                                                                                                                                                                                                                                                              |
| `assessment`                  | `implementation` (`orchestrator`, the default, or `model`: one call for each Eval with no memory), `model` (the same selector as `models.assessor`, and it wins over it), `prompt`, `timeoutSeconds` (30 to 600, default 120), `retries` (of an answer that is not valid; 0 turns them off), and the orchestrator limits `maxTurns`, `maxMessages` and `keepMessages` ([006](006-routing.md), sections 1 and 2).                                                                                                               |
| `agents`                      | `maxWorkers` (1 to 16, default 3), `maxTurns` (default 30), `maxResultChars` (the most characters of one tool result in a history, default 40000), `compactAtTokens` and `keepTokens` ([008 Agents at work](008-agents.md), section 2.3), `prompt` of the worker agents; `code` (`timeoutSeconds`, `maxTimeoutSeconds`, `maxCalls`, `maxOutputChars`): the limits of `haumea_code` scripts (section 7 of the same document); `delegate` (`maxTurns`, `timeoutSeconds`, `maxOutputChars`): the limits of a helper (section 10). |
| `sources`                     | The Source instances, by an id you choose: `kind`, `enabled` and `settings` for each ([009](009-sources.md), section 3.2). `haumea source add` writes an entry.                                                                                                                                                                                                                                                                                                                                                                |
| `policy`                      | The Policy of the first start: the accept mode, the work rules, the part of each Source (allowed list, bots list, admission table) and the tool rules. Each part in `policy.sources` must name a configured Source. After the first start the Policy is in the state (section 3.1; [002 Policy](002-policy.md), section 1).                                                                                                                                                                                                    |
| `mcp`                         | The tool servers: `name`, and `url` with `headers`, or `command` with `args` and `env` ([009 Sources and tool servers](009-sources.md), section 7). `haumea mcp add` writes an entry.                                                                                                                                                                                                                                                                                                                                          |
| `plugins`                     | Plugin files (a path that starts with `.` or is absolute) and plugin packages (a name), beside the files of `plugins/` (section 4). `haumea plugin add` writes a package's name.                                                                                                                                                                                                                                                                                                                                               |
| `pluginSettings`              | Settings by plugin name. `haumea plugin set` writes them ([012](012-plugins.md), section 1.4).                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `disabledPlugins`             | The plugins that are installed and switched off, each as `{ name, origin }`. `haumea plugin disable` writes the list.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `pluginTrust`                 | `off` (the default), `warn` or `required`: whether haumea checks each plugin against `plugins.lock.json` ([015](015-plugin-trust.md), section 2).                                                                                                                                                                                                                                                                                                                                                                              |
| `services`                    | The service catalog: for each service its `name`, `description`, `repo` (GitHub `owner/name`), `datadogService`, `jenkinsJobs`, `owners` and `channel`. The worker prompt lists it, so an agent reads the right code and knows whom a service belongs to.                                                                                                                                                                                                                                                                      |
| `destinations`                | Where an agent may ask for help outside its Ticket's conversations ([008 Agents at work](008-agents.md), section 9): `id`, `description`, `channel` (`source` and `address`), and `thread` when the answers should reach the Ticket. Each one needs a tool rule for `outreach:<id>`.                                                                                                                                                                                                                                           |
| `schedules`                   | The crons that make Triggers of the `schedule` Source ([008 Agents at work](008-agents.md), section 6): `id`, `cron`, `tz`, `text`, `post` and `rule`.                                                                                                                                                                                                                                                                                                                                                                         |
| `scripts`                     | `path`: the directory of the stored scripts ([008 Agents at work](008-agents.md), section 8).                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `observability.otlp`          | `url` (the base URL of an OpenTelemetry collector) and `headers`. When set, the spans of each model request and tool call, the log lines and the metrics go there, under the service name `haumea`. Not set: nothing leaves the process.                                                                                                                                                                                                                                                                                       |

Rules:

- A key that the schema does not know is an error. A mistake in the config stops the start, and every command
  explains it in the same words (section 3.2).
- A path in the config is relative to the config file.
- A string `env:NAME` reads the secret `NAME`: from the environment, or from the secrets file `.env` next to the
  config. Keep secrets out of the config file. A secret that is not set stops the start, with its name.
- A string `env?:NAME` is the same for a setting that can be left out: when the secret is not set, the key (or
  the list item) is taken out of the config, as if the file did not have it. So a setting that the config needs
  is still refused, and a secret is never an empty text. Use it for the optional variables of a tool server, such
  as `"env": { "CRM": "env?:CRM" }`.
- A secret that is set to nothing counts as not set: an empty secret would let anyone sign a request, and the
  secret checks of the Sources refuse an empty secret too.
- A tool server started as a command gets only the basics of haumea's environment (`PATH`, `HOME`, the locale, the
  proxy and certificate variables), not haumea's secrets. Give a server the variables it needs in its `env`, such
  as `"env": { "DD_API_KEY": "env:DD_API_KEY" }`.

### 3.8 Rules that start work without a person

A person who is allowed and addresses haumea needs no rule. Work that nobody asked for, such as the triage of a
failed build, starts only when three things hold ([002](002-policy.md), sections 2 and 3):

1. The gate admits the event. A machine sender is on the bots list of its Source (`haumea policy bot`); an event
   without a sender comes in on an admission row that says `inferred`.
2. A work rule is on, and its `when` holds for the event. A rule without a `when` leaves that to the assessor.
3. The mode is `auto`. In `observe` haumea records what it would start, and starts nothing.

The assessor (the model) still decides whether the event is the rule's work: `when` says which events a rule can
match, not which it must. When one rule can match and the assessor accepts without a rule's name, the Ticket
opens under that rule.

`haumea policy rule` changes the work rules where the Policy is: in the config file before the first start, as a
new revision after it. The dashboard's Policy page does the same. `haumea policy rule test` says what the gate
and each rule decide for one event, with no model call, no tool run and nothing stored. The event is JSON with
the facts that the gate and the rules read, all optional: `sender` (the id the Source gives the sender), `person`
(`true` for a person), `addressed` (`true` when the message addresses haumea), `row`, `signal` (`"failing"` or
`"recovered"`), `meta` and `text`.

One worked example, from an alert to a Ticket, in a drill with no model endpoint: the home has a `webhook` Source
`ci` whose settings have `"sender": "{sender}"`, and both model roles are `plugin:rules` of
[013](013-cookbook.md), section 14. Each line is the real output.

```console
$ haumea policy rule list
No work rule, so haumea starts no work by itself (the Policy in ~/.config/haumea/haumea.json).
Add one: haumea policy rule add <id> --when source=<source> --instruction '<what the agent does>'
$ haumea policy rule add failed-build --when source=ci --title "Failed build triage" --instruction "A build failed. Read its log, find the probable cause, and post a short triage. Do not start builds."
Changed the Policy in ~/.config/haumea/haumea.json: added the rule failed-build (on): when source=ci.
Note: the mode is observe, so a rule starts no work: haumea records what it would start. To let the rules start work: haumea policy mode auto
$ haumea policy rule test ci '{"sender": "jenkins"}'
Event on ci: row events, sender jenkins (a machine), not addressed to haumea, no signal.
Mode: observe.
Gate: This sender is a machine that is not on the bots list of ci. Add it: haumea policy bot ci jenkins
Rules:
  failed-build: matches: every condition of its `when` holds. It starts no work: the gate refuses the event before any rule.
Result: No work would start. This sender is a machine that is not on the bots list of ci. Add it: haumea policy bot ci jenkins
Nothing was run and nothing was stored.
$ haumea policy bot ci jenkins "The build server"
Changed the Policy in ~/.config/haumea/haumea.json: jenkins is now on the bots list of ci: its events are admitted as events of a machine.
$ haumea policy mode auto
Changed the Policy in ~/.config/haumea/haumea.json: the mode is now auto (it was observe).
$ haumea policy rule test ci '{"sender": "jenkins"}'
Event on ci: row events, sender jenkins (a machine), not addressed to haumea, no signal.
Mode: auto.
Gate: admitted as an event nobody asked for (inferred): its sender is on the bots list.
Rules:
  failed-build: matches: every condition of its `when` holds. An accept of the assessor under it opens a Ticket.
Result: An accept of the assessor (the model) would open a Ticket under the rule failed-build.
Nothing was run and nothing was stored.
```

Then `haumea serve`, and the event from another terminal. The answer `202` means that the event is stored; the
Decision and the Ticket follow a moment later.

```console
$ curl -X POST http://127.0.0.1:5378/sources/ci -H "x-haumea-token: $CI_SECRET" -H "content-type: application/json" -d '{"thread":"build-main","sender":"jenkins","text":"Build 42 of main failed: no space left on device."}'
HTTP 202
$ curl 'http://127.0.0.1:5379/api/thread?key=ci:build-main'        # its "decisions"
[
 {
  "id": "d-ci:body-41fb23ec592f0d25367869868e569366",
  "threadKey": "ci:build-main",
  "triggerId": "ci:body-41fb23ec592f0d25367869868e569366",
  "kind": "accept",
  "reason": "The rule table accepts every message.",
  "policyVersion": "pc1fb15f1",
  "ticketId": "k-ci:body-41fb23ec592f0d25367869868e569366",
  "at": "2026-12-01T23:13:40.890Z",
  "said": "The rule table accepts every message."
 }
]
$ curl 'http://127.0.0.1:5379/api/ticket?id=k-ci:body-41fb23ec592f0d25367869868e569366'        # its "ticket", in part
{
 "id": "k-ci:body-41fb23ec592f0d25367869868e569366",
 "title": "Build 42 of main failed: no space left on device.",
 "mandate": {
  "policyVersion": "pc1fb15f1",
  "strength": "inferred",
  "actor": { "source": "ci", "id": "jenkins", "human": false, "name": "jenkins" },
  "basis": { "via": "bot", "source": "ci", "row": "events" },
  "rules": ["failed-build"],
  "scope": "Build 42 of main failed: no space left on device."
 },
 "ended": { "by": "executor", "outcome": "completed", "at": "2026-12-01T23:13:40.914Z" },
 "reports": [
  { "state": "ready", "text": "Check the largest directories first. Delete nothing without an Approval.", "at": "2026-12-01T23:13:40.913Z" }
 ]
}
```

The Ticket's Mandate names the rule it opened under, and its Report is the answer of the drill model's rule table.
The ports 5378 and 5379 are the ones of this drill home (`http.port`, `http.adminPort`).

When an event starts no work, its Decision says which of the three it was, with the command:

| Sentence starts with                                                | What is missing                                                                               |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `No rule of the Policy is enabled, ...`                             | A work rule that is on: `haumea policy rule add`, or `haumea policy rule enable <id>`.        |
| `Rules of the Policy are enabled, and none matches this event. ...` | A rule whose `when` holds. The sentence names each rule with the first condition that failed. |
| `The accept mode of the Policy is observe, ...` (or `off`)          | The mode `auto`: `haumea policy mode auto`.                                                   |

## 4 Plugins

A plugin can add Source kinds, tools, hooks, commands, notes, skills, helper agent kinds, model endpoints,
status rows and dashboard panels. It can decode settings and start shared clients. This section tells where a
plugin goes, what the plugin commands do, and shows a Source kind.

| To                                                                                              | Read                                                |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Write a plugin and test it                                                                      | [012 Write a plugin](012-plugins.md)                |
| Look up a field, a limit or a message                                                           | [014 Plugin reference](014-plugin-reference.md)     |
| Know what a plugin is trusted with, and what `plugin add`, `update` and `remove` do to the home | [015 Plugin trust and secrets](015-plugin-trust.md) |
| Copy a recipe                                                                                   | [013 Plugin cookbook](013-cookbook.md)              |

**Where a plugin goes.** A local plugin is a file in `plugins/` next to the selected config (`.mjs`, `.js` or
`.ts`). A file there whose name ends in `.test.mjs`, `.test.js` or `.test.ts` is a test of a plugin: haumea does
not pick it up as a plugin. haumea loads the enabled files directly in that directory; it does not scan
subdirectories. The config can also name plugins: `"plugins": ["./path/file.mjs", "a-package"]`. A path starts
with `.` or is absolute; another entry is the name of a package that is installed next to the selected config.
The load order is bundled plugins, configured entries, then local files in filename order. An entry reached by
the same resolved path is loaded once.

**The plugin commands.** The table of section 3 has each of them. What a person must know:

- `haumea plugin add` installs a package from an npm registry (`a-package@1.2.3`), from a folder on this computer
  (`./haumea-plugin-pager`, to try it before you publish it), or from a git repository (`git:<url>[@ref]`). It
  records exactly what it installed, and adds the package's name to `plugins` of the config.
- `haumea plugin check` loads each bundled, configured, local and disabled plugin separately, with its settings.
  It prints `ok` and the parts, or the failure and its cause, and it says whether an installed package is still
  the recorded one. It checks the remaining plugins after a failure, then ends with code 1 if any check failed.
- `haumea plugin update` installs a new version into a temporary directory, checks it there, and only then
  replaces the installed one. A check that fails changes nothing.
- `haumea plugin remove` uninstalls a package and removes its config entry. A file under `plugins/` stays: move
  it out, or disable it.
- `haumea plugin disable <name>` keeps the file or package in place and stops it from loading;
  `haumea plugin enable <name>` loads it again. A bundled plugin cannot be disabled this way: set
  `enabled: false` on its Source instances. If the plugin supplies a Source kind that the config uses, remove
  those Source entries before you disable it.
- `haumea plugin set`, `unset` and `settings` write and show `pluginSettings` ([012](012-plugins.md), section 1.4).
- `haumea plugin list` shows each plugin's parts and its origin: a file's full path, a package's installed
  version, or `bundled`. Listing and help need no secrets: when a plugin needs settings to build its parts, they
  say so. `--json` prints `{ apiVersion, plugins }`; each entry has `id`, `name`, `disabled`, `origin`, `sources`,
  `tools`, `skills`, `hooks`, `commands`, `models`, `agents` and `partsLine`.

After you add, remove, update, enable or disable a plugin, start haumea again: a haumea that serves does not swap
its plugins. While you write a plugin, `haumea dev` does this for you ([012](012-plugins.md), section 8).
[015](015-plugin-trust.md), section 6, tells what each command does to the files of the home, and how an update
that was interrupted is undone.

The plugin lines of `plugin check` and `doctor` replace the `env:` secrets that the config gives to that plugin
with their marks; a plugin command's output replaces every `env:` secret of the config and every stored secret
([redaction](015-plugin-trust.md#secret-redaction)). A plain string of the config is never replaced.

**A Source kind in one file.** The default export of a plugin is a function. haumea calls it with its API
object. It can answer a Source kind, `haumea.plugin({ ... })`, a list of these, or `haumea.configure({ ... })`.
A simple file needs no import from haumea.

```js
// ~/.config/haumea/plugins/pager.mjs
import { Effect } from "effect";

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
        receive: (body) =>
            Effect.sync(() => {
                const event = haumea.Schema.decodeUnknownOption(
                    haumea.Schema.Struct({
                        id: haumea.Schema.String,
                        room: haumea.Schema.String,
                        text: haumea.Schema.String,
                        from: haumea.Schema.String,
                    })
                )(body);
                if (event._tag === "None") return undefined;
                return {
                    id: event.value.id,
                    thread: event.value.room,
                    text: event.value.text,
                    actor: { id: event.value.from, human: true },
                    addressed: "direct",
                };
            }),
        // A message of haumea for `message.address`. A send that fails is tried again later.
        send: (message, settings) =>
            Effect.tryPromise(async () => {
                const response = await fetch(settings.url, {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        "idempotency-key": message.id,
                    },
                    body: JSON.stringify({
                        room: message.address,
                        text: message.text,
                    }),
                });

                if (!response.ok)
                    throw new Error(`the pager answered ${response.status}`);
            }),
    });
```

Then run `haumea source add pager oncall`, put the settings in the config, and run `haumea doctor`.
The reply endpoint must honor `idempotency-key`; a retry keeps the same message id.
For a copyable simple Source with tests, see [pager.mjs](../examples/sources/pager.mjs). For a full Source with
a signed custom route, Inbox admission, delivery and Thread binding, see [signed cases](../examples/sources/full-source/README.md).

`haumea.source` takes a few functions: `secret` or `verify` (who may send), `receive` (what an event is), `poll`
(for a provider that must be asked) and `send` (how haumea answers). `verify`, `receive`, `poll.run` and `send`
return Effects. Each of them is optional, so a kind can only receive or only send. A kind that only
sends is how you add a new place for haumea to write to: name an instance of it in a `notify` or in a
destination. [009](009-sources.md), section 1.2, has every field of `haumea.source`, the answers of `receive`,
and the fields of an event; sections 1.3 to 1.6 there have a signed webhook, Approvals with buttons, the rows of
the admission table, and message length. `haumea.defineSource` is the full contract, for a socket or a poll
loop ([009](009-sources.md), section 1.7).

A plugin is your code, and it runs in haumea's process with everything haumea can reach: the secrets, the
state and the network. haumea loads only files of your setup, never a file that a message or a tool names.
A plugin that does not load stops the start, with the cause ([015](015-plugin-trust.md), section 1).

### 4.1 A plugin as a package

`haumea plugin new <name> --package [directory]` writes a package with a Source, a tool, tests, and build settings.
The default directory is `<name>` under the current directory. An existing directory is never replaced.
Run `npm install`, `npm run typecheck`, `npm test`, and `npm run build` there. To try the package in a home
before you publish it, run `haumea plugin add <directory>`: haumea installs a copy of the folder as it is now, and
`haumea plugin update <name>` installs it again after a change. The README tells how to publish it; a published
package is installed with `haumea plugin add <name>`.

The Sources that haumea brings are plugin packages too: `@haumea/teams`, `@haumea/github`, `@haumea/datadog` and
`@haumea/webhook`. A package uses `@haumea/core/plugin`, with `@haumea/core` and the runtime's version of `effect`
as peer dependencies. Its default export is the same function as a single-file plugin.

For required trust with relative imports, use the worked package migration of [015](015-plugin-trust.md), section 3.
