<!-- Owns the statement of what a plugin is trusted with: process access, the trust lock, package installs and secret redaction. -->

# 015 Plugin trust and secrets

This document tells what a plugin is trusted with, what it cannot do, how the trust lock records the files you
reviewed, and how the host removes secrets from what a plugin, a tool server or a model gives back. It is for
the person who decides whether to install a plugin, and for the person who writes one.
[012 Write a plugin](012-plugins.md) is the guide, and [014 Plugin reference](014-plugin-reference.md) the
reference.

## 1 What a plugin is trusted with

A plugin is your code. It runs in haumea's process with everything haumea can reach: the secrets, the state and the
network. haumea loads only the files of your setup, never a file that a message or a tool names. Read a plugin of
another person before you install it, as you read a script before you run it.

A plugin is not in a sandbox. But the plugin contract gives a plugin no way to give an agent more authority.
The parts are separate so that the Policy stays the one place that gives authority:

| Part                                  | What it cannot do                                                                                                                                                                                                    |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A tool                                | Run without a tool rule of the Policy. Each call passes the tool guard, the same as a call of a tool server. Its `readOnly` is a claim, and gives no permission. Its name cannot start with `haumea_`.               |
| A hook                                | Allow a call. `toolCall` can refuse a call or require an Approval; a call that the Policy denies reaches no hook. A hook that fails refuses the call. A hook gets a copy of the arguments, so it cannot change them. |
| Notes, skills, an agent kind's prompt | Give permission. They are text for the model, and the Policy decides each call as before.                                                                                                                            |
| A helper agent kind                   | Add a tool. Its `tools` only narrows the tools of the session.                                                                                                                                                       |
| A model endpoint, a custom model      | Give a tool tier. The tool calls it answers pass the same host checks.                                                                                                                                               |
| A panel, a status                     | Call a tool or change the Policy. Their text is checked, redacted and cut. A frame runs in a sandboxed frame of its own origin and cannot call the dashboard's API ([014](014-plugin-reference.md), section 7.1).    |
| A command                             | Act for an agent. It runs as the person at the terminal.                                                                                                                                                             |
| A Source kind, simple or full         | Read or change a Ticket, the Policy or the state. It admits events through the Inbox of its own instance, only in its own Source's name; the Policy decides what each event may do (section 1.1).                    |
| `haumea.store`                        | Reach the data of another plugin through this API.                                                                                                                                                                   |

These are rules of the contract, and haumea's tests hold them. They do not bind code that goes around the
contract: a plugin that opens the state file itself, or reads the secrets file, has the authority of the
process. That is why a plugin is the operator's choice, and why the trust lock exists.

### 1.1 What a plugin's Effect can reach

**This is not a sandbox.** A plugin is code that the operator chose to run in haumea's process. It can use
Node's files, network and processes as any module can: read the state file or the secrets file, open a socket,
start a program. Nothing below stops that. What the host does is keep the plugin contract itself from being a
way to haumea's own authority and state: through the API a plugin is given, no part reaches the Engine, the
Policy, the Store or a Ticket. That is why a plugin is the operator's choice, and why the trust lock exists.

Every function of a part returns an Effect ([012](012-plugins.md), section 1.1). The host runs it on a fiber of
the plugin's own: a root fiber made with a new context, and no fiber of haumea's. The host waits for it in its
own fiber, so a deadline and a stop interrupt it, and the plugin's finalizers run in the plugin's fiber too. A
plain function of a plugin (the plugin's default export, `make` of its settings, a Source kind's `setup`,
`secret`, `binds` and `scope`, a settings Schema's checks) runs inside a fiber that holds nothing. What a part
answers or fails with is read one time, in the plugin's fiber, into values that the host owns; the host never
reads an object of the plugin again, so a getter, a Proxy or a `toString` of the plugin runs no code on a fiber
of the host. A fiber or a context that a plugin keeps, from any of these places, holds only what this section
lists: it never becomes the host's later.

The parts come from the constructors (`haumea.tool`, `haumea.hooks`, `haumea.command`, `haumea.model`,
`haumea.source`, `haumea.defineSource`, `haumea.plugin`, `haumea.configure`). Each constructor reads the
definition one time, when it is called, and the host keeps its own record of what it made; the record that
`haumea.plugin` answers is frozen all the way down and has no prototype. The loader runs only what that record
holds. A part that no constructor made (an object with the tag of one, a copy, a Proxy, a field on
`Object.prototype`) does not load, and a change of the answered parts after `haumea.plugin` returned throws in
the plugin's own function, so the plugin does not load (`haumea plugin check` prints `failed`).

The context of the plugin's fiber is made new for each run, with only these:

| In the context                                                                       | Which parts                                                                                                                                                                                                                    | Why it is there                                                                                                        |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `PluginData`                                                                         | Every part, the Layer, `start`                                                                                                                                                                                                 | The plugin's own data directory and stores, and no other plugin's.                                                     |
| The services of the plugin's own Layer, and its settings class                       | Every part (a command with `layer: false` gets no Layer)                                                                                                                                                                       | They are the plugin's.                                                                                                 |
| `ToolCall`, `CurrentTicket`                                                          | A tool's `run` and `reconcile`                                                                                                                                                                                                 | Read-only facts of the call: its id, its deadline, the Ticket's id, title and Source.                                  |
| `CurrentTicket`                                                                      | The `toolCall` and `toolResult` hooks, the `notes` function                                                                                                                                                                    | The Ticket's facts. No handle on the Ticket.                                                                           |
| `CurrentCommand`                                                                     | A command                                                                                                                                                                                                                      | The words of the command line, `say`, and what the person at the terminal has.                                         |
| Nothing more                                                                         | The `activity` hook, a model's `generate`, `status`, a panel's `render`, a skill's `text`, the Layer, `start`, a simple Source's `verify`, `receive`, `send` and `poll.run`, a full Source's `channel` and its sender's `send` | They need only the plugin's own services.                                                                              |
| `Inbox`, of its own instance                                                         | A full Source's `routes`, each of its routes, `run` and `poll`                                                                                                                                                                 | To admit events. It admits only events whose `source` is the instance's id; the admission runs on a fiber of the host. |
| `HttpRouter`, of its own routes                                                      | A full Source's `routes`                                                                                                                                                                                                       | A router of the Source's own: the host's router sends only the paths the Source added to it.                           |
| `HttpServerRequest`, with its search and route parameters                            | A route of a full Source                                                                                                                                                                                                       | The request it answers. The response is copied into one of the host's.                                                 |
| `HttpClient`                                                                         | Every part, the Layer, `start`                                                                                                                                                                                                 | The host's client, or `fetch`: a request is a span of the run, and stops with it.                                      |
| The Clock, the scheduler, randomness, the log's and the tracer's settings            | Every part                                                                                                                                                                                                                     | Time and observability, as Effect itself has them. A test's `TestClock` is the time.                                   |
| The loggers, the tracer, the current span and `Console`, behind wrappers that redact | Every part                                                                                                                                                                                                                     | A secret the host handed to the plugin leaves each log line, span and console line (section 5).                        |
| A scope of the run                                                                   | Every part; for `start` and a full Source's `routes`, `run` and `channel`, the plugin's own scope that lives as long as the serving does                                                                                       | What the run acquires is released when it ends.                                                                        |

A full Source (`haumea.defineSource`, or a kind written by hand with `load`) gets so exactly this: the Inbox of
its instance to admit events, the router of its own routes and the request in a route, the HTTP client, the
loggers, the clock, and its plugin's data. Nothing in it can read or change a Ticket, the Policy or the state.
The four Source kinds that ship with haumea (`sources/`) are plugins too, and run with the same list.

The Engine, the Store, the Policy source, the Policy's revisions, the Toolbox, Approvals, the Journal, the
Outbox, the Channels, the Executor and every other service of the runtime are left out. A plugin that imports one
of their tags by a deep path, and asks for it, fails with a missing-service defect: for a tool that is a failed
call, for a `toolCall` hook a refused call. It never gets the host's instance, and it cannot get another
plugin's service either: two plugins that use one key each see only their own.

These are rules of the contract, as the rows of the table in section 1 are, and tests hold them, one for each
kind of part, on a direct call and inside a real Ticket, and one for each way around them that was tried
(`packages/core/test/plugin/confinement-parts.test.ts`, `confinement-attacks.test.ts`,
`full-source-context.test.ts` and `effect-guard-rails.test.ts`). The reason for them is the rule that never
bends: only the Policy gives an agent authority. A part that could ask the Engine or the Policy through Effect
would have a way around that rule inside the contract. Code that goes around the contract (the files, the
network, a change of a global of JavaScript such as `Array.prototype.flatMap`) has the authority of the process,
as the first paragraph says.

Three more rules hold for every part, each with a test:

- A hook's Effect that fails, dies, is interrupted or is late refuses the call.
- A fiber that a run left behind is interrupted when the run ends. One forked with `Effect.forkDetach` is not:
  the host cannot find it.
- A secret that the host handed to the plugin is replaced in a typed error's message, in each line its Effect
  logs (its message, cause, annotations and log span labels), in the name, the attributes, the events and the
  links of each span it makes or writes on, and in what it prints with `Console` of Effect (section 5).

## 2 The trust lock

The optional trust lock records the files you reviewed. Run `haumea plugin trust [name]` to create or update
`plugins.lock.json` next to your config. Omit the name to trust all setup plugins, including disabled ones.
Use a file path, filename, or package name to select one plugin. `haumea plugin trust --list` shows each as
`trusted`, `changed`, or `new`, without importing its code. Bundled plugins need no lock entry.

Set `"pluginTrust": "warn"` in the config to report new or changed entry files at startup and in `haumea doctor`.
Set it to `"required"` to check each setup plugin immediately before its import. A new or changed plugin stops
loading. Review the named files, then run `haumea plugin trust` with the same config to accept them. The default
is `"off"`: dropping a file into `plugins/` still loads it without a lock check. `off` and `warn` import the original
paths. Bundled plugins do not need snapshots.

In `required` mode, haumea reads each entry once for that import, checks the SHA-256 hash of those bytes, and
writes those same bytes into `state/.plugin-snapshots/<hash>/` beside the config. Directories have owner-only
access (`0700`); captured files have owner-only access (`0600`). The directory name is a hash of the approved
files' hashes and the version. A later load reuses that directory only after checking its captured bytes, file list and permissions.
An altered cache stops loading; stop processes that use it and remove that tree before retrying. A single-file
snapshot uses its content hash as its filename and keeps the original extension. Node imports the snapshot,
so `import.meta.url` and module-relative paths point there.

At each configured load, including every serving start, haumea removes snapshot trees that no current lock
entry names and that are older than 24 hours. This includes trees from the earlier random-parent layout.
Process leases protect imported trees while their process is alive, because later imports can still need them.
Cleanup removes stale leases after their process exits; a reused process id may retain a tree longer. Stop all
processes using a setup before manually clearing its snapshot cache.

The loader releases its Node resolution hooks when loading succeeds, fails or is interrupted. If the platform
has no hook deregistration method, haumea emits a warning and the hooks remain until process exit.
Host-created links under each snapshot's `node_modules` keep installed external dependencies available to
deferred imports after hook release. These links and their targets remain outside the lock's approval.

A single plugin file cannot use relative imports in `required` mode. Make it a package or combine it into one
file. For a package, the lock hashes **every file in the package directory, except `node_modules` directories**,
including files not listed by `files` or `exports`. It also records the version. Haumea captures those bytes once,
checks their hashes and full file list, and imports a snapshot copy of that directory. New helpers and changed
helpers need review too. Symlinks and special files in the approved package are refused; its captured files
are regular files. Only the host-created dependency links described above are symlinks.
Package self-imports use the snapshot. Bare dependency imports keep their normal package resolution.

`off` and `warn` keep the earlier fingerprint rule: the entry hash, plus the manifest hash and version for a
package. After switching to `required`, review and trust packages again to record their full file lists. When a
lock exists, `plugin new`, `plugin add`, and each successful `plugin update` record what they wrote or installed.
Creating a standalone package with `plugin new --package` does not add it to the setup; its hash is recorded
when you install it. Unrelated changed plugins keep their old approvals.

The lock does not sandbox a plugin. A package's own dependencies in `node_modules` are **not bound** by its
approval. Neither are external files, URLs, or other code that a plugin loads at run time. Relative imports within
a captured package use its captured files, but arbitrary runtime file access still has the process's authority.
Plugins already have access to the state, secrets and network; owner-only snapshots do not isolate malicious
code running as the same user. A person who can write the lock file can also write a plugin. The lock detects
changes to reviewed bytes; it does not prove that their code is safe.

## 3 Move a multi-file plugin into a package

Suppose `plugins/rota.mjs` imports `./helpers.mjs`. Move both files into a package directory outside
`plugins/`, so discovery cannot import the helper as a separate plugin. Keep runtime dependencies in that
package's `node_modules`; they are outside the lock's approval. A small JavaScript package needs no build:

```text
haumea.json
plugins.lock.json
local/rota/package.json
local/rota/index.mjs       # the former rota.mjs; imports ./helpers.mjs
local/rota/helpers.mjs
local/rota/node_modules/   # dependencies, not approved by the trust lock
```

Use this manifest in `local/rota/package.json`:

```json
{
    "name": "team-rota",
    "version": "1.0.0",
    "type": "module",
    "exports": "./index.mjs",
    "peerDependencies": { "@haumea/core": "^0.1.0", "effect": "4.1.2" }
}
```

From the directory of `haumea.json`, run `haumea plugin add ./local/rota`. haumea installs a copy of the folder
in `node_modules/team-rota/`, records the folder and a hash of the installed files, and adds the package's name
to the config. After a change of the folder, `haumea plugin update team-rota` installs it again, and
`haumea plugin check` says whether the installed files are still the recorded ones. Remove the old file entries
after moving the files. Set `"pluginTrust": "required"`, review the installed package and run
`haumea plugin trust team-rota`, then `haumea plugin check`. The package snapshot keeps `index.mjs` and
`helpers.mjs` together.

To share the package with other homes, publish it (`npm publish ./local/rota`, with a package name you own in
your registry) and install it with `haumea plugin add team-rota@1.0.0`, or install it from a git repository with
`haumea plugin add git:<url>[@ref]`. For a TypeScript package with tests and a build, start with
`haumea plugin new team-rota --package ./team-rota`.

## 4 Snapshot location and cleanup

Current snapshots live in `state/.plugin-snapshots/<hash>/` beside the config. Repeated loads reuse a checked
copy. The automatic pass described above collects old trees that the current lock no longer names, while
keeping trees leased by live processes using the same home. A reused process id can retain an old lease
longer; this delays cleanup rather than deleting a potentially live tree.

For manual cleanup, first stop every serving, terminal and CLI process using this config. Remove only the
snapshot directories under `state/.plugin-snapshots/` and any old `state/.plugin-<random>/` directories.
Keep the state database and `plugins.lock.json`. A subsequent load creates a new checked copy.
Do not delete snapshots while another process can still import a helper from them.

## 5 Secret redaction

<a id="secret-redaction"></a>

**The rule.** The host removes a secret from what a party hands back, when the host handed that secret to that
party. A value that the host gave to someone else is ordinary text: a login that one plugin reads from `env:` is
not replaced in another plugin's texts, in a tool server's answer, or in what a model says.

| Party              | The secrets the host handed to it                                                                                                                                                                                                                                                        | Where the host removes them                                                                                                                                                                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A plugin           | The `env:` values of its `pluginSettings.<plugin name>` entry, and the `env:` values in the `settings` of each Source instance whose kind the plugin provides.                                                                                                                           | Every text of the plugin in the list below.                                                                                                                                                                                                             |
| A plugin's command | All of the above, every other `env:` value of the config and every stored secret: `secrets` of `CurrentCommand` gives a command all of them.                                                                                                                                             | What the command says with `context.say`, and the error it throws.                                                                                                                                                                                      |
| A tool server      | The `env:` values of its own entry in `mcp`: its `headers`, its `env`, and its `url`, `command` or `args` when they come from `env:`.                                                                                                                                                    | Its tools' descriptions, the texts of their argument schemas, their results and failures, and why it did not connect or list its tools (health board and log).                                                                                          |
| A model            | The main endpoint: its `models.apiKey`, when the config reads it from `env:`. An endpoint of a plugin: each `env:` value of that plugin that is in the endpoint's `apiKey` or in one of its header values. A custom model (`generate`) is code of a plugin: every secret of that plugin. | The model's free text (the answer's text, its reasoning text, the live text) and its failures. The host never rewrites a model's tool-call arguments, argument keys or tool names, and never refuses a model call because of what a tool name contains. |

**What is a secret.** A value that the config read from an `env:NAME` reference, or from an `env?:NAME` reference
that is set. Nothing else is a secret. A value needs four or more characters to
count: a shorter one is in too many other words, and no real key is that short. A plain string of the config
is never a secret and is never redacted, whatever its length: the config file is not a secret
store, and a team or channel name is ordinary text. This holds for a model key too: a plain `models.apiKey`
such as `none`, a plain header value such as `x-org: acme`, and a plain setting that a plugin passes on as the
key or a header of its endpoint are ordinary text. A key that a plugin reads by itself, from its own file or from
`process.env`, is not known to the host. Put every secret behind an `env:` reference of the config.

**What the host does with one.** It replaces the secret with a mark that names the variable, such as
`[redacted:env:ROTA_TOKEN]`.
All secrets of one party are replaced in one pass, the longest first: two secrets that overlap become one mark
and no part of either stays. A mark that is in a text already is left as it is, so redacting a text two times
gives the same text.

For example, with `ROTA_TOKEN=tok-4f9a2c` behind `"token": "env:ROTA_TOKEN"` in the settings of the plugin
`rota`, a tool result of that plugin changes like this before the model, the Journal or the dashboard gets it:

```text
before: The rota answered 401 for the token tok-4f9a2c.
after:  The rota answered 401 for the token [redacted:env:ROTA_TOKEN].
```

**The forms it finds.** The value as it is, the value without white space around it, its percent-encoded form
(as `encodeURIComponent` and as a form-encoded query write it) and its form inside a JSON string. It does not find
base64, hex or changed case, and it cannot find a secret that a party transformed, split or hashed.

**A plugin's texts.** The host redacts these for the plugin's own secrets before it stores, shows or sends them:

- Load failures of the plugin, wherever they show: startup, `haumea plugin check` and `haumea doctor`.
- A command's `say` output and the error it fails with (with the command's larger set of secrets).
- Start, stop, status, panel and activity hook failures in the log.
- A tool's result text, its failures and its `reconcile` failures.
- A tool's description, and the descriptions, titles, choices, defaults and examples of its argument schema.
  The names of the tool and of its arguments stay: the model calls the tool by them.
- Hook deny and confirm reasons, and hook failures.
- Notes, skill names, descriptions and text, helper names, descriptions and prompts.
- The names of the plugin and of its tools, commands, Source kinds, panels, models, skills and helpers, where the
  host lists a plugin's parts: `haumea plugin list`, `haumea plugin check`, the plugin lines of `haumea doctor`
  and the dashboard's plugin list. Only the listing shows the mark: the tool keeps its real name, the model is
  offered that name and calls the tool by it.
- Status rows, panels and frames. A link whose URL holds a secret is hidden.
- A Source's notes, load failures and send failures, before receipts, outbox logs and the health board read them.
  Also the failure of its `routes`, and its `route` in the failure that names two instances on one path. The
  `route` itself stays: it is the path the host listens on.
- The text and the failures of a custom model. Its tool calls are not rewritten.

**What is left as it is.** An event that a Source admits is not redacted. An event is text from outside, and
it names logins, ids and Thread keys that the config also gets from `env:` references: a mark in a Thread key or
in a mention would break routing. A Source must not put its own secret into an event.

**A model.** The host never rewrites a model's tool-call arguments, argument keys or tool names, and never
refuses a model call because of what a tool name contains. This holds for the main endpoint, for an endpoint of
a plugin, for a custom model and for a streamed answer. A tool-call id passes as the model gave it too, so a
call and its result pair in the transcript, also after a restart. With `GITHUB_LOGIN=acme` behind `env:`, a call
with the argument `acme/widgets#12` runs with that argument, and the Approval card and the Journal show it; a
tool named `acme_comment` is offered and called by that name. Only the model's free text (the answer's text, its
reasoning text and the live text) and its failures are redacted, for the secrets of the answering model in the
table above.

The names of skills and helpers that held a secret of their plugin get an alias in place of the mark: the
name keeps its other text and gets a suffix. The suffix is keyed with a random value that the process makes at
its start, so it is no hash a person could compare with guesses, and it changes with each start.

A plugin must still keep secrets out of what it writes past the host: `console` and `process.stdout` of Node,
files and the network. The host redacts what crosses into it, and what a plugin's Effect writes through Effect's
own log, tracer and `Console` (section 1.1).

**What this does not do.**

- It does not find a secret that a party transformed: base64, hex, changed case, a split or a hash.
- It does not redact an event that a Source admits.
- It does not stop a model from repeating in a tool argument a secret that some text gave it. The other
  crossings exist so that no text gives it one.

## 6 How a package is installed, updated and removed

[011](011-setup.md), section 4, has the commands. This section tells what each one does to the home.

`haumea plugin add a-package@1.2.3` installs that version. Without a version, npm selects the current release.
The command uses `npm install --legacy-peer-deps --save-exact --prefix <config directory> <package>[@version]` and
reads the installed version from `node_modules/<package>/package.json`. `--legacy-peer-deps` is on every npm call
of a home (`add`, `update`, `remove`): npm installs no peer dependency into the home and asks no registry for one.
A plugin package names `@haumea/core` and `effect` as peers because the running haumea provides both: a plugin's
import of either resolves to haumea's own copy, so a copy in the home would never run, and `@haumea/core` need not
be in any registry. Name any other package a plugin needs in `dependencies`, not as a peer. The home’s `package.json` records the exact version in
`dependencies`. The config's `plugins` list keeps the package name alone so the loader can resolve it.

`haumea plugin add <folder>` installs a copy of a package on this computer, as its files are now, and records
the folder and a hash of the installed files. A folder whose `package.json` names an entry file that is not
there, most often because it was not built, is refused with one sentence that says to build it first; npm does
not run. `haumea plugin add git:<url>[@ref]` installs from a git repository
through npm, at a branch, a tag or a commit, and records the commit. Both records are in `plugin-sources.json`
in the home. `haumea plugin check` compares against the record: the version for a registry package, the hash of
the installed files for a package of a folder, the commit for a package of a git repository. `haumea plugin
update` installs each package again from where it came.

`haumea plugin check` loads each bundled, configured, local and disabled plugin separately. It prints `ok` and
the parts, or the failure and its cause. It does not start serving hooks or change activation. For a package it
compares the installed package with its record, as above. A missing record or a difference is a failure.
It resolves `pluginSettings`, including `env:` references from the secrets file and environment, and builds
configured parts before checking them. Model secrets are not needed. It also checks the complete enabled set
for name conflicts. It checks the remaining plugins after a failure, then ends with code 1 if any check failed.

`haumea plugin update a-package` installs `a-package@latest` with `--save-exact`. Give `a-package@1.2.3` to select
another version. With no name, it updates all configured packages, including disabled ones; local files stay in
place. Each update copies the home's npm manifests into a temporary directory inside the config directory,
then runs `npm install --legacy-peer-deps --save-exact --prefix <temporary directory> <package>@<version>` there. It resolves
`pluginSettings` and checks the new code and its `api` in a fresh worker, then checks all enabled plugins together
for name conflicts. It does not start plugin clients during these checks.

haumea replaces the installed packages only after the check passes. It replaces them by renaming directories,
so the change is all or nothing.
When the setup has a trust lock, the candidate's hashes are written in staging and the lock joins the same
switch. A failed lock write or publication restores the earlier files without a second npm call.
Before the first rename, staging gets a publication record. The next `haumea plugin check` or
`haumea plugin update` uses it to undo an interrupted switch, or finish cleanup if the switch committed.
If rollback also fails, staging and the remaining earlier files stay on disk. The error gives the backup
path and the `HAUMEA_CONFIG='...' haumea plugin check` command to retry restoration. Fix the reported
filesystem error, then run that command. Cleanup removes staging only after restoration or committed cleanup
succeeds. An update cannot start if the earlier installed version is missing after recovery.

`haumea plugin remove a-package` runs `npm uninstall --prefix <config directory> a-package`, then removes its
config and disabled entries. Removing a configured file entry leaves the file on disk. A file under `plugins/`
is still discovered there; move it out or disable it to stop loading it.

Restart a running haumea after adding, removing or updating a plugin ([012](012-plugins.md), section 8).
