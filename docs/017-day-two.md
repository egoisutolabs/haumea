<!-- Owns the operations after the first start: backup and restore, upgrade, secrets, past work, health and logs. -->

# 017 Day two

This document is for the person who looks after a haumea that runs: how to back it up, upgrade it, change a
secret, find what it did, and know whether it is healthy. [011 Setup and plugins](011-setup.md) has the first
setup, and [016 Troubleshooting](016-troubleshooting.md) has the messages.

## 1 Back up and restore

`haumea backup [file]` writes one archive of the home. With no file name it writes
`haumea-backup-<date>.tar.gz` into the directory you are in.

```sh
haumea backup /var/backups/haumea-monday.tar.gz
```

| In the archive                                                           | Not in the archive                               |
| ------------------------------------------------------------------------ | ------------------------------------------------ |
| The config (`haumea.json`, its schema, `package.json`, `jsconfig.json`). | The secrets file `.env`.                         |
| The plugin files of `plugins/`, with the data of each plugin.            | The installed plugin packages (`node_modules/`). |
| The state: Tickets, Decisions, the revisions of the Policy, the queues.  | The logs.                                        |

- **It is safe while haumea serves.** The database itself writes the copy of the state, so the archive holds
  the state whole, as it was at that moment. Never copy `state/haumea.db` as a file while haumea runs: such a
  copy can be half written.
- **The secrets are never in an archive.** The command prints the names that it left out. Keep the secrets
  where your team keeps secrets.
- The command prints the `restore` line for the archive that it wrote.
- **Only the owner reads the archive.** It has the mode `0600`: it holds the text of every message, as the state
  does. Keep that mode when you copy it. The directory of the archive must be there; haumea does not make it.

`haumea restore <file>` brings an archive back.

```sh
HAUMEA_HOME=/srv/haumea haumea restore /var/backups/haumea-monday.tar.gz
```

1. Restore into an empty home. For a home that has files, haumea refuses, and names them. `--force` replaces
   the config, the plugins and the state that are there: back that home up first.
2. haumea never restores under a haumea that serves the home, also with `--force`. Stop that one first.
3. Store each secret again: the command prints one `haumea secret set NAME` line for each.
4. If the setup has plugin packages, install them again: the archive has the home's `package.json`, and npm
   installs from it. Then run `haumea plugin check`.
5. Run `haumea doctor`, then start haumea.

A restored home has the file modes of a home that `haumea init` made, also when the directory was there before
with other modes:

| Path                               | Mode   | Who reads it                                   |
| ---------------------------------- | ------ | ---------------------------------------------- |
| The home directory                 | `0700` | The owner alone enters it.                     |
| `haumea.json`, `.env`              | `0600` | The owner.                                     |
| The state directory (`state/`)     | `0700` | The owner.                                     |
| The state file (`state/haumea.db`) | `0600` | The owner. It holds the text of every message. |
| An archive of `haumea backup`      | `0600` | The owner.                                     |

A first `haumea serve` makes a new state directory and a new state file with the same two modes. It does not
change the mode of a state that is there: a person may have opened it to a group on purpose
([018](018-security.md), section 4).

A restored state is the state of the moment of the backup. Work that haumea did after that moment is not in it:
a Ticket that was open then is open again, and the restart rule decides what its agent does
([007](007-execution.md), section 4). haumea does not run a write a second time by itself, but it cannot know
of a write that it made after the backup. So restore an old archive only into a haumea that takes the place of
a lost one.

## 2 Upgrade

1. `haumea backup`.
2. Stop haumea: Ctrl-C in the terminal of `haumea serve`, or `haumea service uninstall` for a service.
3. Install the new haumea in the place of the old one ([011](011-setup.md), section 2).
4. `haumea schema --write`: the JSON Schema of the config for the new version.
5. `haumea plugin check`: each plugin still loads with the new haumea.
6. `haumea doctor`: the config still fits, and what `serve` needs is there.
7. Start haumea: `haumea serve`. For a service, run `haumea service install` again: the service file names the
   Node and the `haumea` that ran the command.

What to know:

- **The state migrates by itself.** haumea applies the migrations of the new version when it opens the state
  file. Nothing is to run by hand.
- **There is no way back.** A migration has no reverse. To go back to the old version, restore the backup of
  step 1 into an empty home, with the old haumea.
- **A plugin names its API version** with `api: 1`. A haumea with another API version refuses the plugin before
  it serves, and names both versions ([014](014-plugin-reference.md), section 3). haumea is before v1.0: read
  the notes of a release before you upgrade.
- Open Tickets go on after the start. A model turn or a tool call that the stop cut is handled by the restart
  rule, as after any stop.

## 3 Secrets

| To                                                          | Do                                                                                                       |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| See which secrets the config names, and which have no value | `haumea secret list`. It never prints a value.                                                           |
| Set or change a secret                                      | `haumea secret set NAME`. Type the value, or pipe it in: `printf '%s' "$KEY" \| haumea secret set NAME`. |
| Remove a secret                                             | `haumea secret remove NAME`. It says when the config still names the secret.                             |

**To rotate a secret**, set it again and start haumea again. A haumea that runs keeps the value that it read
at its start: `haumea secret set` says "A haumea that runs reads it at its next start." For a service, run
`haumea service install` again. For the secret of a Source, change it at the sender in the same step: between
the two changes the sender gets `401`.

A secret in the environment of haumea wins over the secrets file. A service reads the secrets file only: a
secret that is only in your shell's environment does not reach it.

`haumea source remove <id>` removes the Source and its part of the Policy. Its secret stays in the secrets file:
remove it with `haumea secret remove`.

## 4 See past work

| You want                                 | Look at                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| What haumea did lately                   | The dashboard's activity list: the newest 60 entries (Decisions, Reports, Tickets that ended).                            |
| A Ticket that ended                      | The dashboard's Work page: the Tickets that ended (the newest 100, and more on request), each with its whole history.     |
| Why a message started no work            | Its Decision in the activity list, with the reason as a sentence ([016](016-troubleshooting.md), section 4).              |
| The record of each tool call of a Ticket | The Ticket's history: each call with its arguments, its result and the evidence of each Report.                           |
| Older work                               | It stays in the state file. The dashboard shows only the newest entries, and haumea has no command that lists older ones. |

The Journal of a Ticket (its transcript and its tool calls with their results) stays in the state until
`state.keepDays` days after the Ticket ended. Without `state.keepDays` nothing is removed. After the removal the
Ticket stays, with its Reports, their evidence quotes and its unknown outcomes
([007](007-execution.md), section 8.1).

To keep a record outside haumea, send the telemetry to a collector (`observability.otlp`), or let a plugin
write each activity entry to a file: the recipe of [013](013-cookbook.md), section 4.

## 5 Health and readiness

Two routes of the Sources' port answer a monitor ([011](011-setup.md), section 3.6):

| Route     | Use it for                                      | Answer                                                                                                                                        |
| --------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `/health` | A liveness probe: restart haumea when it fails. | `200 ok`; `200 degraded: <names>` when something haumea depends on does not work; `503 failed: <names>` when a part of haumea itself stopped. |
| `/ready`  | An alert: can haumea do work now?               | JSON. `503` while a model does not answer, or when a part of haumea itself stopped. `200` in every other case.                                |

```sh
curl -s http://127.0.0.1:3978/ready
```

```json
{
    "ready": false,
    "state": "degraded",
    "failed": [],
    "degraded": ["model: worker", "model: assessor"],
    "see": "The dashboard's Overview shows each part with its cause and what to do."
}
```

- `haumea serve` asks each model once at its start. A model that does not answer does not stop the start: haumea
  comes up, `/ready` answers `503` from the first second, and the start banner says it.
- While a model does not answer, haumea asks it again every 30 seconds. The entry turns `ok` by itself when the
  endpoint is back.
- haumea still stores each event while it is not ready. So do not let a load balancer take haumea out of its
  pool because of `/ready`.
- The dashboard's Overview shows each part with its cause and the one thing to do.

## 6 Logs

| haumea runs as               | Its output                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `haumea serve` in a terminal | The start banner, then each warning and error as one line that starts with `!`, one line that starts with `-` for a message that started no work for a reason a setting of the Policy changes (at most one a minute for each Source and reason), and at its end `haumea stopped. Its work is in the state: the next haumea serve goes on with it.` |
| A service on macOS           | `logs/<name>.log` in the home. `haumea service logs` prints its last 100 lines. The file is not rotated by haumea.                                                                                                                                                                                                                                 |
| A service on Linux           | The journal of the user unit. `haumea service logs` reads it.                                                                                                                                                                                                                                                                                      |
| A container                  | The output of the container.                                                                                                                                                                                                                                                                                                                       |

`HAUMEA_LOG=info` prints every log line in the raw form, and `HAUMEA_LOG=debug` adds the debug lines:

```sh
HAUMEA_LOG=info haumea serve
```

A collector (`observability.otlp`) gets every line in both cases, with the spans of each model request and each
tool call. A cause that haumea keeps out of a conversation, such as why a plugin's tool failed, is in the log,
with the secrets removed ([015](015-plugin-trust.md), section 5).

## 7 A change of the setup

| You changed                                                              | To make it hold                                                                  |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| The Policy (`haumea policy`, or the dashboard's Policy page)             | Nothing. A new revision holds at once, also for a haumea that runs.              |
| A Source, a tool server, a model, a port, any other key of `haumea.json` | Start haumea again. For a service: `haumea service install` again.               |
| A plugin: added, removed, updated, enabled, disabled, its settings       | Start haumea again. While you write a plugin, `haumea dev` does it at each save. |
| A secret                                                                 | Start haumea again (section 3).                                                  |

A restart loses no work: Tickets, Approvals and queues are in the state.
