<!-- Owns the dashboard views, access rules and operator actions. -->

# 010 The operator's dashboard

This document tells what the operator's dashboard shows, who can reach it, and what a person can do there.
It builds on [002 Policy](002-policy.md) and [003 Architecture](003-architecture.md).

A person who looks after haumea opens the dashboard (dsh's panel and its loopback API, `docs/005-panel.md` there). It answers three questions, in this order:

1. Does anything need a person now?
2. Is the system healthy?
3. What is the history of one piece of work?

It also lets that person talk to haumea (Ask, section 4), and change the Policy (Policy, section 2).

## 1 Who can reach it

The dashboard has its own listener (`packages/core/src/admin/server.ts`), apart from the Sources' port. It binds `127.0.0.1` and no other address, so no other machine can connect: not from the internet, and not from the same network or cluster. `http.adminPort` sets its port (default 3979); 0 turns it off.

A person opens it through access they have already:

- Kubernetes: `kubectl port-forward pod/<pod> 3979:3979`, then `http://localhost:3979`.
- A virtual machine: `ssh -L 3979:127.0.0.1:3979 <host>`, then the same address.

So the access to the pod or the machine is the lock; haumea has no login of its own. Three checks stop a web page in a browser on the same machine (`packages/core/src/admin/guard.ts`): the `Host` header must be the loopback address with the dashboard's port, an `Origin` header must be the dashboard's own, and an action needs the header `x-haumea-admin: 1`. The page puts every value into the page as text, never as HTML, and its content security policy loads nothing from another site.

## 2 What it shows

The dashboard has five destinations. The first is the page a person lands on. A line at the top of every page
answers the first two questions in a few words: what needs a person, with what failed told apart from what waits for
a decision ("2 failed · 3 need your decision (1 late)", "Nothing needs you"), and how haumea is ("Healthy and idle",
"haumea itself is healthy", "1 agent working", "Needs attention", "Not reachable"). The two never contradict each
other: "idle" shows only while nothing needs a person. The counts are haumea's own (`overview.inbox.counts`, section
2.7), so the line, the navigation, the Overview and the title of the browser tab ("(2) Overview · haumea") agree.
Section 2.7 says how the Overview, Work, the page of one Ticket, Activity, Recovery and Ask show what is described in
the table below since the inbox became a queue.

| Destination | Address                                                                      | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview    | `#overview`                                                                  | The operator's inbox, in this order. **Needs your decision**: each Ticket that waits for a person or has a tool call with an unknown outcome, one time, with what it waits for; an Approval that was asked in Ask has Approve and Deny in place. **Failed or stuck**: each part of the health board that does not work, with its cause and what it means (section 2.3), and one line for queued work that is paused or keeps failing and for messages that did not go out, with **Retry paused items**. **Working now**: the Tickets an agent works on, with the tool each one runs. **Recent outcomes**: one row for each piece of work with its latest state (who acts next, then its latest Report, then its end), and one row for each message that started no work with the reason; a refusal of the Policy shows its sentence, what the model said apart from it, and a link to the section of Policy that decides it. **System**: the health of each part under its plain label (section 2.5), the model requests and tokens since the start (`packages/core/src/llm/usage.ts`: kept in memory, so a restart sets it to zero; the budget stays LiteLLM's), the accept mode and the Policy version. Last, the panels that plugins pinned (section 2.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Recovery    | `#overview/recovery`                                                         | A sub-view of the Overview (`apps/web/src/views/overview/recovery.tsx`, `packages/core/src/admin/recovery.ts`): each piece of queued work that waits, keeps failing or is paused, as a row with its state in words, the work it is for as a link to that Ticket, what it tries (the message to send, the Report to tell), its failed tries, when it tries next with the time of the clock, and its last error as code. An item that failed or is paused has a **Retry** of its own beside **Retry paused items**: it runs that item now, with its failed tries still counted. The messages that did not go out show the same way; one that haumea gave up says so and has no Retry. A phone shows the parts of a row stacked. With nothing stuck, each part says what would show there                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Work        | `#work`                                                                      | Every Ticket, the open ones first by who must act, then the ended ones, newest first: its state, its title, the latest thing known about it, who asked and from which Source. haumea itself searches (`GET /api/tickets/find`), so work older than the newest ended Tickets is found: the search reads every Ticket (title, the person's request, person, id, Source, every Report), with filters by state, outcome of ended work, Source, who asked and time, 50 rows a page with **Older** and **Newer** as links. Every filter and the page are in the address (`#work?state=ended&outcome=failed&since=7d&q=build`), which is the one state of the list. **Views** holds named filters: "Needs me" and "Failed this week" come with the page, and a person saves the filters of the list under a name of their own, kept in the browser. On a phone the state filter is one select. `j` and `k`, or the arrow keys, go through the rows: beside the list the work of the row shows at once and Enter opens it as a full page; where the list stands alone the row takes the focus                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| One Ticket  | `#work/<ticket id>`                                                          | One story. A title a person reads (the API's title; when that is still the raw message, a plain heading of what ran) with the request one time as code under it, the state in a sentence, who asked and how long it took. Then the **outcome** or the latest Report with its evidence: the number of a piece of evidence leads to the call it cites in the trace and opens it (`?step=<call id>`). Then **Needed now**: the Approval, the agent's question or the confirmation with its answer in place, and only the actions haumea would take (Retry, Ask for status, Stop); on a phone this is the action area at the bottom edge of the screen. Then **What happened**, the trace: what the agent read, each tool call and each Report in order. Calls that have a start and an end are a waterfall on one time axis (the wait for a person's Approval is drawn apart from the time the tool ran); calls without times are rows on a line. A row has the tool's name as code, what came of it (ran, failed, refused, denied, waits for approval, arguments did not fit, unknown outcome) and how long it took, and opens to the input beside the output, the structured data of the result, the tool permission that decides such a call now (a link to `#policy/tools?rule=<n>`) and the Approval that covered it with who answered and when. A call of `haumea_report` is the Report it made. A call with an unknown outcome says that nobody knows whether it had its effect, with **I checked it** and, when haumea would take it, **Retry**. Under the trace, a note for the agent of open work. Then **Why this was allowed**: the reason in a sentence, the Policy version it was accepted under and whether that is still in force, what the model said (labeled as the model's), the Decisions about this work, and the other Decisions of its conversation as related, one line below. Last, the **Record** behind one line: the messages, the attempts, and each raw id with a copy button (`apps/web/src/components/work/`, `apps/web/src/components/trace/`, `packages/core/src/admin/tickets/`) |
| Activity    | `#work/activity`                                                             | A sub-view of Work: each message haumea judged with the Decision and its reason, and the messages it judges now, newest first (`packages/core/src/admin/activity.ts`, the last 60)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Ask         | `#ask`, `#ask/<conversation>`                                                | A person's conversation with haumea (section 4): their messages, haumea's answers, an Approval with Approve and Deny, and what the agent does at this moment. A phone has the conversations as a select above the messages                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Policy      | `#policy/work`, `/people`, `/tools`, `/revisions`                            | The Policy is edited here (`packages/core/src/admin/policy.ts`, `apps/web/src/views/policy.tsx` and `apps/web/src/views/policy/`), in four sections over one draft; section 2.6 says how. **Automatic work**: the accept mode as one choice of three, each with what haumea then does, and the work rules. **People and sources**: per Source who may ask, the machine senders, and what a message becomes in each place (the admission rows). **Tool permissions**: the tool rules in the order haumea tries them, each with the connected tools it matches, and the connected tools that no rule covers. **Revisions**: each saved revision with what it changed. Nothing applies before a person has read the review of the draft, and a draft cannot be applied while a field shows an error or while another save is newer than it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Settings    | `#settings/sources`, `/tools`, `/plugins`, `/models`, `/prompts`, `/lessons` | What haumea is configured to do, as it runs now (`packages/core/src/admin/settings.ts`, `apps/web/src/views/settings/`). It is read only, and every list is rows that open in place, with the open row in the address (`#settings/tools/builds_echo`). **Sources**: each Source with what it does, the path it receives on and that address on this computer with a copy button, how many people and machines the Policy lets use it (a link to Policy), when haumea last judged a message of it, the error of its newest message that did not go out, and its settings. **Tools**: the tool servers, each with why it did not connect; every tool an agent could call with what the Policy does with a call in words, the tools nobody can call first, a search and a filter by permission; an open tool has its description, each rule that can decide a call as a link to it (`#policy/tools?rule=<number>`), its arguments from its JSON Schema as a table, and one example call to copy, or to open in Ask as the draft of a new conversation. This is the view of `haumea tools` (`packages/core/src/admin/tools.ts`). **Plugins**: section 2.1. **Models and limits**: each model with its health and its failed requests since the start, the limits of the agents with how many work now, and for every value its key in the config file, whether the file sets it, a secret gives it or it is the default, and the command that changes a secret. **Prompts**: each prompt with its file and its key, its text behind one line with a copy button. **Lessons**: section 3. A secret is shown as `env:NAME`, never as its value: not a key, not an MCP server's environment or headers, and a setting whose name says it is a secret and that the file has as plain text is not shown                                                                                                                                                                                                                                                                                                                    |

Every selection, tab, filter and search is in the address, so a reload, Back and a copied link show the same page. An
address that cannot be read, such as a cut link, shows a block that says so with the navigation still there, and a
view that fails is kept inside its own area (`apps/web/src/lib/route.ts`,
`apps/web/src/components/shell/error-boundary.tsx`). The navigation and the status line stand also when the
Overview's answer is not one the page can read; if the frame itself fails, a plain page with the five destinations
takes its place.

The page is a React app (`apps/web`: Vite, Tailwind, the unstyled parts of `@ui-sdk/react`); its design system, its
components and the patterns of a view are in [apps/web/DESIGN.md](../apps/web/DESIGN.md). `pnpm build` writes
`apps/web/dist`; the listener reads those files one time at start and serves them (`/` and `/assets/<name>`: a request
names an asset, never a path). Without a build, the page says how to make one, and the API still answers.
`pnpm --dir apps/web dev` serves the app with hot reload and sends `/api` to a running haumea. The app asks the API
again every 1 to 5 seconds.

The keyboard: Cmd or Ctrl and K opens a palette that finds every destination, every section of each, each Ticket and
each conversation, every tool, plugin and Source by name (each opens its row in Settings and shows its place, such
as `Settings › Tools`), and runs the main actions, such as copying the address a Source receives on; the letters a
search matched are marked; the digits 1 to 5 go to the destinations; `/` puts the cursor in the
search of a list; `?` lists the shortcuts that exist (`apps/web/src/components/shortcuts.tsx`, read from the
shortcut registry); Escape closes the palette, a dialog or an open Ticket, and the focus returns to the control that
opened it. The navigation is a rail with names from 1024 pixels, a rail of icons below that, and a bar at the bottom
of a phone. The theme follows the system or the person's choice, kept in the browser. A person who asked the system
for less motion gets no animation that repeats.

### 2.1 Loaded plugins

Settings has a **Plugins** tab beside Sources and Tools (`#settings/plugins`). Its first part is the inventory: one
row for each loaded plugin with its name, its file or package, what it adds in one line (`2 tools, 1 hook, 1 panel`)
and its trust (`trusted`: the lock has a record of its files; `not checked`: it has none; `comes with haumea`;
`has faults`: its settings do not fit its Schema). The setup's own plugins come first. The plugins that come with
haumea are one line that opens (`4 Source plugins that come with haumea: teams, datadog, webhook, github`). A file's
path shows short, with the whole path as a hint and a copy button: a file of the config directory as
`…/plugins/x.mjs`, another file of the home directory from `~` (`packages/core/src/admin/short-path.ts`).

An open row (`#settings/plugins/<name>`) lists each part by name: Source kinds, tools, hooks, commands, skills,
helper agents, models and panels, and whether it has notes for the agents, status rows and a step at start. A tool
is a link to its row in Tools, a pinned panel a link to the Overview, and a command the line to run with a copy
button. A part that a plugin does not have is not listed; a plugin without a part says that it adds nothing. Under
the parts: where the plugin comes from, its data directory, what its trust means under the setup's `pluginTrust`,
its settings (each one the config gives it, a secret as `env:NAME`; each one its Schema takes that the config does
not give, as missing or as the plugin's default; every fault of the settings, whole), and its own status rows.

The inventory refreshes every 20 seconds while the tab is open. The read route is `GET /api/plugins`, with the same
loopback and origin checks as other dashboard reads. The names in the list pass the
[plugin's redactor](015-plugin-trust.md#secret-redaction): a secret of that plugin in a name shows as its mark.
Status text gives no permission and adds no tool. A failed status shows `Status: Failed`; its
[redacted cause](015-plugin-trust.md#secret-redaction) goes to the log. This holds for a status that throws, that
rejects, and for a row that throws when the host reads it. A haumea that serves has loaded every plugin: a plugin
whose file is not trusted or cannot be imported stops the start, and `haumea plugin check` shows its faults.
A dashboard request that fails inside haumea answers status 500 with the fixed text `The request failed. The cause is in haumea's log.`; the cause is in the log only.

### 2.2 Plugin panels

A plugin can add its own panels with `panels: [{ id, title, render }]`. Settings → Plugins shows all
of them in a part of its own, **Panels**, after the inventory. A panel with `pin: true` also appears on Overview, in a section of its own at the end of the page.
A panel never looks like a fact of haumea: it stands beside a rule, and a line names its plugin and how long ago it was read (`from the plugin queue-panels · read 4 s ago`), with a hint that its numbers are the plugin's own. While its first read runs it shows a skeleton; a plugin that gave no block says so; a failure has **Read it again**. Status is the short form
of one rows block and keeps its existing limits. See [the panel contract](014-plugin-reference.md#7-dashboard-panels)
and the [queue example](../examples/panels/queue-panels.mjs).

The plugin list includes each panel's heading and host-generated read path.
`GET /api/plugin-panel?plugin=<index>&panel=<index>` reads one panel through the same loopback and
origin guard. Separate requests let fast panels answer while another waits. A render returns an
Effect, which has five seconds to answer. A failure shows `Panel failed.` with where the cause is, and logs its [redacted cause](015-plugin-trust.md#secret-redaction).
Panels refresh every 20 seconds in Plugins and every 5 seconds on Overview, like model usage.

The host checks a closed Schema: text, labeled rows, tables, meters and HTTP or HTTPS links only.
It allows at most 12 blocks, 50 rows and 8 table columns. It redacts every text field for [the plugin's own secrets](015-plugin-trust.md#secret-redaction) before cutting
each displayed string to 200 characters; links containing registered secrets in literal or decoded URL components are hidden. Invalid blocks are refused,
with their place in the log. Text is plain, without markdown or HTML. Links open in a new tab with
`rel="noopener noreferrer"`. No block runs browser code in the dashboard's page, calls a tool or changes the Policy.

A sixth block, `frame`, holds a plugin's own HTML document (at most 200,000 characters, 80 to 800 pixels high).
The page never holds that HTML. The panel's answer gives an address, and
`GET /api/plugin-frame?plugin=<index>&panel=<index>&block=<index>` serves the document through the same guard
(`packages/core/src/admin/panel.ts`). Every answer of a guarded route carries
`Content-Security-Policy: sandbox; default-src 'none'`, `X-Content-Type-Options: nosniff` and
`Cache-Control: no-store` (`packages/core/src/admin/route.ts`); a handler that serves a document, as this one,
sets its own policy, and that one holds. Every route answers JSON, except the route that serves a frame's document. The page loads it in an `<iframe>` with `sandbox="allow-scripts"`
and nothing else, `referrerpolicy="no-referrer"` and `loading="lazy"` (`apps/web/src/components/panel-frame.tsx`).
The sandbox gives the document an origin of its own: it cannot read the page's DOM, cookies or storage, and the
guard refuses its `null` origin, so it cannot call the API as the operator. The host puts a
Content-Security-Policy first in the document's `<head>` and sends it as a header too
(`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:`), so the document
loads and sends nothing on a network. The HTML passes the plugin's redactor first. The document has its own
address because an inline `srcdoc` document would inherit the page's policy (`default-src 'self'`, in
`packages/core/src/admin/server.ts`), which allows no inline script. The full contract is in
[014, section 7.1](014-plugin-reference.md#71-a-frame-the-plugins-own-component).

A frame block may name dashboard views in `data`: `overview`, `tickets` and `health`. The page then posts one
message to that frame, after it loads and at each refresh of its own reads of `/api/overview` and
`/api/tickets?state=open` (every three seconds): `{ type: "haumea:data", version: 1, data }`
(`useFrameFeed` in `apps/web/src/components/panel-frame.tsx`). The values are a copy of what those two guarded reads answered,
cut field by field to the type `FrameMessage` (`apps/web/src/lib/api/frame-message.ts`):

| View       | Fields                                                              | Read            |
| ---------- | ------------------------------------------------------------------- | --------------- |
| `overview` | `open`, `person`, `worker`, `event`, `ended`: the counts            | `/api/overview` |
| `tickets`  | For each open Ticket: `id`, `title`, `state`, `source`, `updatedAt` | `/api/tickets`  |
| `health`   | For each background loop: `name`, `state`                           | `/api/overview` |

No message text, Report text, tool argument or Policy field crosses. The host sends the page only the view
names; the page makes no new request kind for a frame. The channel has one direction: the page registers no
`message` listener, so a frame cannot ask the dashboard to do anything
(`apps/web/test/panel-frame-silent.test.tsx`). Every message also carries `theme`: whether the page is light or
dark (`scheme`) and the values of its colors and fonts as CSS texts (`canvas`, `surface`, `sunken`, `ink`, `ink2`,
`ink3`, `line`, `signal`, `fault`, `fontSans`, `fontMono`), posted again when the theme changes, so a frame can
look like the page around it. A frame without `data` gets the theme and an empty `data`, and the page makes no read
for it. The target origin is
`*`, because the sandbox gives the frame an opaque origin that no target can name; the page's policy
(`default-src 'self'`) keeps the frame on documents of this host. A frame that received values can send them
away only by navigating itself. The plugin already runs in the server process with the same state, so the
feed gives it nothing new. The contract for authors is in
[014](014-plugin-reference.md#72-what-a-frame-can-read-from-the-dashboard).

### 2.3 A model that does not answer

The health board has one entry for each model role, `model: worker` and `model: assessor`
(`packages/core/src/llm/health.ts`). The page shows them as "Model for the work" and "Model that judges requests"
(section 2.5). A request that the endpoint fails turns the entry to `degraded`, and the
Overview shows an entry under **Failed or stuck**:

> **The model that judges requests does not answer (since 2 min ago)**
> The model endpoint http://127.0.0.1:4000 did not answer. Check that it runs and that `models.url` in haumea.json
> is its address (the secret LITELLM_URL in a new setup).

The entry names one of these causes: the endpoint did not answer, it refused the key (401), it does not know the
model (404), its rate limit or its budget stopped the request, or it failed (a 5xx status). The next request that
gets an answer removes the entry. The technical error is in haumea's log, not on the page.
`/ready` on the Sources' port answers 503 for as long ([011](011-setup.md), section 3.6).

A message that haumea could not judge has the Decision `unavailable`. The recent outcomes show it with the state
"not judged" and the cause as a sentence. haumea does not judge it again by itself when the model is back. The sender sends it again; or a person
chooses **Judge again** on that entry, when the cause is gone. The button asks for a new Eval of the stored
message (`POST /api/trigger/reevaluate?id=<trigger id>`). It is off while the request runs, so a second click sends
nothing, and a note on the page says whether it was done. The
new Decision is a new row of the list. Only the row of a message that was not judged has the button.

A model that takes a request and gives no answer turns its entry to `degraded` as well, when the time limit of the
request passes: 10 minutes for a request of the worker, and the time of one assessment (`assessment.timeoutSeconds`)
for the judge. The entry then says "gave no answer in time".

### 2.4 The routes of the API

The page reads and acts through these routes of the dashboard's port. They are for the page and for a person at
the machine: the checks of section 1 hold for each, and a `POST` needs the header `x-haumea-admin: 1`.
They are not a stable interface: a new version can change them.

| Read (`GET`)                                                                                   | Answers                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/overview`                                                                                | The health entries, what needs a person (`decisions`: each Ticket one time, with its Approval), the counts, the queue.                                                                                                                                                                                                                                                                                      |
| `/api/outcomes`                                                                                | The recent outcomes: one row for each piece of work, and one for each message that started no work (`packages/core/src/admin/inbox.ts`).                                                                                                                                                                                                                                                                    |
| `/api/activity`, `/api/usage`                                                                  | What haumea judged and reported, newest first; the model requests and tokens.                                                                                                                                                                                                                                                                                                                               |
| `/api/tickets?state=open` or `ended` (`&limit=<n>`, at most 1000 ended), `/api/ticket?id=<id>` | The Tickets, each with the actions haumea would take now (`can`); one Ticket with its history, each tool call (`calls`: its state, its start and end, the tool permission that decides it, its Approval and who answered), why it was allowed (`authorization`), the Approval it waits for and its conversation of Ask. A Ticket nobody has answers `404`.                                                  |
| `/api/tickets/find?q=&state=&outcome=&source=&person=&since=&until=&cursor=&limit=`            | The search of Work, one page: `rows`, `next` (the cursor of the next page, absent on the last) and `counts` by state. `state` is `all`, `person`, `worker`, `event` or `ended`; `since` and `until` are epoch milliseconds or ISO times of the last change; `limit` is 1 to 200 (50 without one). It reads every Ticket, also those older than the newest 1000 (`packages/core/src/admin/tickets/find.ts`). |
| `/api/tickets/facets`                                                                          | What the filters of the search offer: the Sources and the people of every Ticket.                                                                                                                                                                                                                                                                                                                           |
| `/api/thread?key=<key>`                                                                        | One Thread with its Triggers and Decisions.                                                                                                                                                                                                                                                                                                                                                                 |
| `/api/effects`, `/api/messages`                                                                | The stored effects; the messages that did not go out.                                                                                                                                                                                                                                                                                                                                                       |
| `/api/recovery`                                                                                | The queued work and the messages that did not go out, each with its Ticket, what it tries and its next try; and `items`: each thing one time (section 2.7).                                                                                                                                                                                                                                                 |
| `/api/settings`, `/api/policy`, `/api/lessons`                                                 | The config as it runs, without secrets; the Policy; the Lessons.                                                                                                                                                                                                                                                                                                                                            |
| `/api/policy/revisions`                                                                        | The saved revisions, newest first, each with what its save changed as sentences (section 2.6).                                                                                                                                                                                                                                                                                                              |
| `/api/plugins`, `/api/plugin-panel`, `/api/plugin-frame`                                       | The loaded plugins and their cards (sections 2.1 and 2.2).                                                                                                                                                                                                                                                                                                                                                  |
| `/api/ask`, `/api/ask/conversations`, `/api/ask/conversation`                                  | The conversations of Ask (section 4).                                                                                                                                                                                                                                                                                                                                                                       |
| `/api/ask/capability`, `/api/ask/steps?id=<conversation>`                                      | Who reads a message in Ask and the messages that work here; the tool calls of a conversation's work as steps (section 4).                                                                                                                                                                                                                                                                                   |
| `/api/needs`                                                                                   | What each open Ticket needs from a person, whole: an Approval, a question, a confirmation, each with why as a typed fact (sections 2.7 and 4.1).                                                                                                                                                                                                                                                            |

The actions (`POST`) are the ones of section 3. Each needs the header `x-haumea-admin: 1`. A route names its
Ticket, Trigger, Decision, Lesson or conversation in the query (`?id=<id>`), and takes a JSON body only where
the table shows one.

| Act (`POST`)                                            | Body                                                         | Does                                                                                                                                    |
| ------------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/ask/send?id=<conversation>`                       | `{"text": "<the message>"}`                                  | Sends a message in Ask. The conversation id is 1 to 64 letters, digits, `_` or `-`; a new id starts a conversation.                     |
| `/api/ask/approval?id=<conversation>`                   | `{"approvalId": "<id>", "verdict": "approve"}` (or `"deny"`) | Answers an Approval of that conversation. It may hold `reason` and `name` (section 2.7).                                                |
| `/api/ticket/stop?id=<ticket>`                          | none, or `{"reason": "<why>"}`                               | Stops an open Ticket.                                                                                                                   |
| `/api/ticket/note?id=<ticket>`                          | `{"text": "<the note>"}`                                     | Sends a note to the agent of an open Ticket.                                                                                            |
| `/api/ticket/retry?id=<ticket>`                         | none                                                         | Runs a blocked or failed Ticket again.                                                                                                  |
| `/api/ticket/status?id=<ticket>`                        | none                                                         | Asks the Ticket's agent for its status.                                                                                                 |
| `/api/ticket/uncertain/checked?id=<ticket>&call=<call>` | none                                                         | Acknowledges a call with an unknown outcome.                                                                                            |
| `/api/trigger/reevaluate?id=<trigger>`                  | none                                                         | Judges a message again.                                                                                                                 |
| `/api/decision/dismiss?id=<decision>`                   | none                                                         | Dismisses an `unavailable` Decision.                                                                                                    |
| `/api/effects/unpark`                                   | none                                                         | Runs parked work again.                                                                                                                 |
| `/api/lesson/remove?id=<lesson>`                        | none                                                         | Removes a Lesson.                                                                                                                       |
| `/api/lesson/set-aside?id=<lesson>`                     | none                                                         | Removes a Lesson and keeps it for `restore`, until a restart.                                                                           |
| `/api/lesson/restore?id=<lesson>`                       | none                                                         | Brings back a Lesson that `set-aside` removed.                                                                                          |
| `/api/effect/retry?kind=<kind>&key=<key>`               | none                                                         | Runs one failed or paused piece of queued work now, and answers what came of it (section 2.7).                                          |
| `/api/policy`                                           | `{"base": <revision>, "policy": {...}}`                      | Saves a Policy revision. `base` is the `revision` that `GET /api/policy` answers, and `policy` the whole Policy, as that answer has it. |
| `/api/policy/review`                                    | `{"policy": {...}, "against": <revision>}`                   | Reads only: what the Policy would change against the one in force, or against the revision `against` (section 2.6).                     |
| `/api/policy/try`                                       | `{"policy": {...}, "call": {...}}` or `"event": {...}`       | Reads only: what that Policy and the one in force each decide for a sample tool call or event. Nothing runs.                            |

An action answers `{"done": true}`, or `{"done": false, "why": "<one sentence>"}` when it did nothing: the
status is `200` in both cases, because the request was read and the answer is about the record (a Ticket that is
not open, a Policy that did not change). A request that haumea cannot read is another thing, and answers a status
of its own with `{"error": "<one sentence>"}` (`Refused` in `packages/core/src/admin/route.ts`):

| Status | When                                                                                                          | The sentence                                                                                                                                                                                                                                   |
| ------ | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | The body is no JSON, lacks a field or has a wrong value; the query lacks a value or has one that does not fit | It names the field and what it must be: `The body needs "text": a string.`, `The query needs id: the conversation, 1 to 64 letters, digits, _ or -.` For a Policy that does not fit, each mistake as a plain line, as the config check says it |
| `404`  | The request names a record nobody has: an `approvalId` of no Approval, a Ticket id of no Ticket               | It names what was not found                                                                                                                                                                                                                    |
| `403`  | The guard of section 1 refused: no header on an action, another Host or Origin                                | Which check failed                                                                                                                                                                                                                             |
| `500`  | haumea failed inside                                                                                          | The fixed text `The request failed. The cause is in haumea's log.`                                                                                                                                                                             |

Every body is decoded by one function (`bodyOf`), so no route reads a bad body as an empty one. The page shows
these sentences as they are, in its notices and in the place of a list that could not be read.

These requests ran against a haumea of a drill home (the dashboard on port 5379), with the answer under each. A
Ticket id is `k-<trigger id>`, and a Decision id `d-<trigger id>`: `GET /api/tickets` and `GET /api/thread?key=<key>`
answer them.

```console
$ curl -X POST 'http://127.0.0.1:5379/api/ask/send?id=c1' -H 'x-haumea-admin: 1' -H 'content-type: application/json' -d '{"text":"The disk is full on build-3"}'
{"done":true,"id":"console:89e2f0dc-b48d-419a-894e-8fbd4a9258fe"}
$ curl 'http://127.0.0.1:5379/api/ask/conversation?id=c1'      # the last of its messages, a moment later
{ "role": "haumea", "text": "Check the largest directories first. Delete nothing without an Approval.", "purpose": "result", "ticketId": "k-console:89e2f0dc-b48d-419a-894e-8fbd4a9258fe" }
$ curl -X POST 'http://127.0.0.1:5379/api/ask/send?id=c1' -H 'x-haumea-admin: 1' -H 'content-type: application/json' -d '{"message":"wrong field"}' # HTTP 400
{"error":"The body needs \"text\": a string."}
$ curl -X POST 'http://127.0.0.1:5379/api/ask/send' -H 'x-haumea-admin: 1' -H 'content-type: application/json' -d '{"text":"no conversation id"}' # HTTP 400
{"error":"The query needs id: the conversation, 1 to 64 letters, digits, _ or -."}
$ curl -X POST 'http://127.0.0.1:5379/api/ask/approval?id=c1' -H 'x-haumea-admin: 1' -H 'content-type: application/json' -d '{"approvalId":"a-none","verdict":"approve"}' # HTTP 404
{"error":"No Approval has the id a-none. The open ones are in the Overview."}
$ curl -X POST 'http://127.0.0.1:5379/api/ticket/note?id=k-ci:body-f8262f240ac72afcfd64f101365e5d61' -H 'x-haumea-admin: 1' -H 'content-type: application/json' -d '{"text":"Checked by hand."}'
{"done":false,"why":"The Ticket is not open."}
$ curl -X POST 'http://127.0.0.1:5379/api/ticket/stop?id=k-ci:body-f8262f240ac72afcfd64f101365e5d61' -H 'x-haumea-admin: 1' -H 'content-type: application/json' -d '{"reason":"not needed"}'
{"done":false,"why":"The Ticket is not open."}
$ curl -X POST 'http://127.0.0.1:5379/api/ticket/retry?id=k-ci:body-f8262f240ac72afcfd64f101365e5d61' -H 'x-haumea-admin: 1'
{"done":false,"why":"The Ticket is not blocked or failed."}
$ curl -X POST 'http://127.0.0.1:5379/api/ticket/status?id=k-ci:body-f8262f240ac72afcfd64f101365e5d61' -H 'x-haumea-admin: 1'
{"done":false,"why":"The Ticket's agent does not wait."}
$ curl -X POST 'http://127.0.0.1:5379/api/ticket/uncertain/checked?id=k-ci:body-f8262f240ac72afcfd64f101365e5d61&call=call-1' -H 'x-haumea-admin: 1'
{"done":false,"why":"The Ticket has no such unchecked call."}
$ curl -X POST 'http://127.0.0.1:5379/api/trigger/reevaluate?id=ci:body-f8262f240ac72afcfd64f101365e5d61' -H 'x-haumea-admin: 1'
{"done":true}
$ curl -X POST 'http://127.0.0.1:5379/api/decision/dismiss?id=d-ci:body-f8262f240ac72afcfd64f101365e5d61' -H 'x-haumea-admin: 1'
{"done":false,"why":"Only an unavailable Decision can be dismissed."}
$ curl -X POST 'http://127.0.0.1:5379/api/effects/unpark' -H 'x-haumea-admin: 1'
{"done":true}
$ curl -X POST 'http://127.0.0.1:5379/api/lesson/remove?id=l-none' -H 'x-haumea-admin: 1'
{"done":false,"why":"No such Lesson."}
$ curl -X POST 'http://127.0.0.1:5379/api/policy' -H 'x-haumea-admin: 1' -H 'content-type: application/json' -d '{"base": 1, "policy": <the "policy" of GET /api/policy, unchanged>}'
{"done":false,"why":"Nothing changed."}
$ curl -X POST 'http://127.0.0.1:5379/api/policy' -H 'x-haumea-admin: 1' -H 'content-type: application/json' -d '{"revision": 1, "policy": {}}' # HTTP 400
{"error":"The body needs \"policy\": the Policy to save, and \"base\": the number of the revision that was changed."}
$ curl -X POST 'http://127.0.0.1:5379/api/policy' -H 'x-haumea-admin: 1' -H 'content-type: application/json' -d '{"base": 1, "policy": {"mode": "sometimes", "rules": [], "sources": {}, "tools": [{"tool": "builds_echo", "teir": "read"}]}}' # HTTP 400
{"error":"The Policy has 2 mistakes:\n  `mode` must be one of \"off\", \"observe\", \"auto\", and it is the text \"sometimes\".\n  `tools[0].teir` is not a key of the Policy. Did you mean `tools[0].tier`, which is needed and missing? The keys of `tools[0]` are: tool, args, tier."}
$ curl 'http://127.0.0.1:5379/api/tickets/find?state=done' # HTTP 400
{"error":"The query's state must be one of: all, person, worker, event, ended."}
$ curl 'http://127.0.0.1:5379/api/ticket?id=k-none' # HTTP 404
{"error":"No Ticket k-none."}
$ curl -X POST 'http://127.0.0.1:5379/api/effects/unpark'      # without the header: HTTP 403
{"error":"An action needs the header x-haumea-admin: 1."}
```

The Ticket of these requests had ended, so its actions answered why they did nothing. A message in Ask that
names no conversation (`?id=`) and an answer to an Approval that does not exist are refused with their own status,
as the last requests show: before 2026-12-01 both answered `200`. To change the
Policy from a terminal, the `haumea policy` commands are the shorter way ([011](011-setup.md), section 3.1).

### 2.5 The words on the page

The page shows a person's words, never the technical name of a part or of a state. Each mapping is in one file. A
name without a word shows as it is.

A state is always a dot and a word (`apps/web/src/components/state.tsx`). The dot has one of five tones
(`apps/web/src/lib/words/tones.ts`): it needs a person, it runs now, it went well, it needs nothing, or it is wrong.
Only the last one is red.

The Overview's System section has the health as one line ("All 10 parts work"); a click lists each part. A part
that does not work is always listed, there and under **Failed or stuck**, with what it means for the team's work. The technical name and the detail of a part are in its hint
(`apps/web/src/lib/words/health.ts`):

| Name on the health board | Label on the page           | While it does not work                                                                    |
| ------------------------ | --------------------------- | ----------------------------------------------------------------------------------------- |
| `passes`                 | Self-repair and stall watch | Work that stalls is not found or repaired until this works.                               |
| `effect retries`         | Retries of queued work      | A piece of queued work keeps failing. Recovery, on the Overview, shows which one and why. |
| `timers`                 | Timers                      | Schedules, reminders and waits do not fire until this works.                              |
| `timer handlers`         | Timer handlers              | A scheduled step keeps failing. haumea keeps it and tries it again.                       |
| `effects`                | Queued work                 | Agents do not start and messages do not go out until this works.                          |
| `retention`              | Clean-up of old records     | Old records are not removed until this works. The team's work goes on.                    |
| `evals`                  | Judging of new messages     | New messages are not judged until this works.                                             |
| `model: worker`          | Model for the work          | Agents cannot work on Tickets until this model answers.                                   |
| `model: assessor`        | Model that judges requests  | New messages are not judged until this model answers.                                     |
| `tools: <server>`        | Tool server `<server>`      | Agents cannot use the tools of this server until it connects.                             |

The line under the title says how the whole is: "Needs attention: the model that judges requests does not answer."
or "Healthy. Running for 3 h.". The status line at the top of every page shows the same in two or three words
("Needs attention", "Healthy and idle", "1 agent working", "Not reachable"), with the full sentence as a hint, beside
the count of what needs a decision, which is a link to that section of the Overview.

The states (`apps/web/src/lib/words/states.ts`):

| What                    | State → word on the page                                                                                                                                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decision                | `accept` → accepted, `attach` → added to a Ticket, `ignore` → ignored, `stop` → asked to stop, `unavailable` → not judged                                                                                                                                   |
| Report                  | `progress` → in progress, `waiting` → waiting, `ready` → result, `blocked` → blocked, `failed` → failed, `dropped` → not needed                                                                                                                             |
| End of a Ticket         | `completed` → completed, `dropped` → not needed, `stopped` → stopped, `revoked` → permission withdrawn, `failed` → failed                                                                                                                                   |
| Who ended it            | `executor` → the agent, `person` → a person, `policy` → the Policy                                                                                                                                                                                          |
| Who acts next           | `person` → Needs a person, `worker` → Agent works, `event` → Waits for an event, `none` → Ended                                                                                                                                                             |
| Attempt                 | `pending` → waits to start, `running` → running, `ended` → ended                                                                                                                                                                                            |
| Message that waits      | `pending` → tries again, `parked` → paused, `delivered` → sent, `abandoned` → given up, `withdrawn` → withdrawn                                                                                                                                             |
| Approval                | `pending` → waits for an answer, `approve` → approved, `deny` → denied, `expired` → expired                                                                                                                                                                 |
| Queued work, by kind    | `reply` → Send a message, `launch` → Start an agent, `delivery` → Give an agent its messages, `halt` → Stop an agent, `notice` → Tell the orchestrator of a Report, `poll` → Check a watched item, `approval-expiry` → End an Approval that nobody answered |
| Queued work, by retries | no failed attempt → waits, a failed attempt → tries again, parked → paused                                                                                                                                                                                  |

A tool's name, a command a person typed, an id and a raw answer of a tool show as code, never as Markdown: an
underscore of a name stays an underscore. The header that the host writes above a message for the agent
(`[person Ada, message …]`) is not on the page: the trace shows who wrote the message, and the words
(`inputParts` in `packages/core/src/admin/views.ts`).

Each list says in one line what will show in it when it is empty and, where there is one, the action that fills it
(a link to Ask, or the command). While the first read of a view runs, the view shows a skeleton. When a read fails,
the view shows one line with a **Retry** button: "haumea could not answer this request. The cause is in its log."
for a failure inside haumea, and "haumea does not answer. Check that it still runs." when the listener is gone
(`apps/web/src/components/list-states.tsx`, `apps/web/src/lib/api/request.ts`). An action that fails says the same
in a note. The buttons of an action are off while its request runs, and a second press sends nothing.

### 2.6 Changing the Policy

A person edits a draft. The draft is one for the four sections, the browser's session keeps it
(`apps/web/src/lib/policy-draft.ts`), and it records the revision it began from: after a reload, or a visit to
another page, the page says "Draft based on revision N". The Policy in force does not change before a person
applies the draft.

What a change means is haumea's answer, not the page's. Three routes of `packages/core/src/admin/policy-review.ts`
answer it, and they only read: no tool runs, no model is asked, nothing is stored.

| Route                       | Answers                                                                                                                                                                                                                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/policy/review`   | `changes`: each change of the draft as a sentence, with the section it is about and `widening` when it removes a protection (those come first). `unaffected`: what a save leaves alone. `tools`: what each tool rule covers. `terms`: the plain words of each tier, mode and admission answer. `problem`: why a save would be refused |
| `POST /api/policy/try`      | `draft` and `applied`: what the draft and the Policy in force decide for one tool call (the tool guard's `toolRule`) or one event (`sampleCheck`, the check of `haumea policy rule test`, with the same event fields), each with the reason, and `same`                                                                               |
| `GET /api/policy/revisions` | The revisions, each with the `changes` of its save against the revision before it. They are made from the two stored Policies by the code that makes the review, so a revision says what its review said                                                                                                                              |

The sentences (`packages/core/src/admin/policy-review/changes.ts`, `tool-changes.ts`) name the thing that changes:
a tier with the plain words of both tiers, a moved rule with both positions and the rules it is now tried before
or after, a person with name and id, an admission answer with the answer before. A change is `widening` when more
can start, more people can ask, or a call needs no person any more. For a tool rule that is new, gone or moved, the
mark depends on what decided the same calls before and what decides them after.

For each tool rule the page shows the connected tools it matches (`policy-review/coverage.ts`). It warns in place
of a rule that matches no connected tool, and of a rule that never applies because an earlier rule decides every
call it could match, with that rule's number. The connected tools that no rule covers are listed as tools that
cannot be called, each with a button that adds a rule for it; the new rule asks a person each time. A rule moves
by a drag of its handle, by the arrow keys, Home and End on the handle, or by its two buttons.

"What would happen?" takes a sample: a tool and its arguments as JSON in Tool permissions, an event of a Source as
JSON in the two other sections. It shows the answer of the draft beside the answer of the Policy in force.

Applying has three guards:

1. **A field that shows an error.** The area of the draft names the first such field and goes to it. A text that
   is not valid yet (argument conditions, a rule's condition) is not put into the draft: the draft keeps the last
   valid value, and the error stops applying.
2. **The review.** It lists every change, what is not affected, and haumea's reason when it would refuse the
   Policy. Only its button applies, as the next revision (002 section 1.1).
3. **A newer save.** When another save came since the draft began, the page offers no review. "Compare and
   rebase" shows what the other save changed and what the draft changes, and moves the draft onto the newer
   revision part by part (the accept mode, the work rules, each Source, the tool rules): a part the draft did not
   change takes the newer revision's, and a part both changed keeps the draft's and is named.

Revisions lists each revision with its changes. An older one can be compared with the Policy in force, and loaded
into the draft; it applies only through the review.

### 2.7 What needs a person, as a typed fact

The page computes none of this: `packages/core/src/admin` answers it, and every screen shows the same answer.

**Why work waits (`admin/person/reason.ts`).** A row (`row.reason`), a need (`need.reason`) and an entry of the
inbox hold one `WaitReason`: its `kind`, the sentence a person reads (`said`), what the agent or the tool said itself
(`detail`), since when it waits (`since`), whether it is `late`, its `group`, and the `actions` that apply.

| `kind`              | When                                                                                          | `group`              | `actions`                      |
| ------------------- | --------------------------------------------------------------------------------------------- | -------------------- | ------------------------------ |
| `approval`          | A tool call waits for a person's Approval.                                                    | `decision` or `late` | `approve`, `deny`              |
| `question`          | The agent stopped and asks. Also a stop after a later message: the call before it is not it.  | `decision` or `late` | `answer`, `retry`, `stop`      |
| `confirm-result`    | No event confirmed a result in time.                                                          | `decision` or `late` | `answer`, `stop`               |
| `failed-tool`       | The last call of the newest message ran and failed, or its arguments did not fit.             | `failed`             | `retry`, `answer`, `stop`      |
| `failed-run`        | The agent reported `failed`, and no call says why.                                            | `failed`             | `retry`, `answer`, `stop`      |
| `refused-by-policy` | No tool permission names the tool, or one denies the call.                                    | `failed`             | `open-policy`, `retry`, `stop` |
| `denied-by-person`  | A person denied the call, or nobody answered in time. `since` is when the Approval was asked. | `decision` or `late` | `retry`, `answer`, `stop`      |
| `approval-lost`     | haumea restarted, or the run ended, while the call waited for its Approval.                   | `failed`             | `retry`, `answer`, `stop`      |
| `unknown-outcome`   | A call was cut while it ran. It asks for a person also after the work ended.                  | `failed`             | `check`                        |
| `not-judged`        | A message's newest Decision is `unavailable`, nobody dismissed it, and it does not wait now.  | `failed`             | `judge-again`, `dismiss`       |

A decision is `late` when it waits longer than ten minutes (`LATE_AFTER`). `retry` is offered only when the Engine
would take it. A call belongs to the message it followed (`step.messageId`: the newest Input in the agent's transcript
before the call; a note of the host is no message), so a failure is the reason of a stop only when the stop came after
it and before any later message.

**The inbox (`admin/attention.ts`, `GET /api/overview` → `inbox`).** `items` are the entries in their order: what
failed, then what is late, then the decisions, and in each group the one that waits longest first. `counts` are
`failed`, `decisions` (the late ones included), `late` and `total`. `decisions` of the same answer stays for an older
page. Beside it the Overview answers `judging` (the state of the judging of new messages: `ok`, `slow` when a message
waits longer than thirty seconds, `failing` when the newest judgement ended as `unavailable` or the model that judges
does not answer), `toRecover` (the things to recover, each one time) and `setup` (the three steps of a first setup with
their state: a model answers, a Source receives, a tool may run; each with one command and one place). While the
judging is not `ok`, the health entry `evals` in the same answer is `degraded`: "Judging of new messages · works" never
stands beside a judgement that failed.

**On the Overview** the order is: the parts of haumea that do not work (one red block, above everything; a model that
judges and the judging itself are one line), the steps of a setup that is not done, the inbox as a queue, the work
agents do now with a time that ticks, the recent outcomes under one sentence that counts them, and one line about the
system. An empty section is not there: the page says "nothing failed" nowhere. The queue has one open entry with its
whole context and its actions; the others are two lines. The keys: `j` and `k` move, `a` approves the open Approval,
`d` asks for the reason of a denial, Enter opens the work, `e` opens its trace. An entry that was answered folds away
and the count changes; for a moment after an entry arrives no press on an action counts, so a click aimed at the entry
that stood there before answers nothing else.

**An Approval** (`components/approval.tsx`, one component in the Overview, the page of the work and Ask) shows what
`admin/person/known.ts` answers with the request: the first line of the tool's description, the tool's own claim that
it only reads (`readOnly`; haumea does not check it), the arguments in full with a long value collapsed, what the agent
wrote before the call (`why`), who the work is for and through which Source, and the tool permission that makes it ask.
Under the buttons it says what each does before the press: "Approve runs this one call. It cannot be taken back. Deny:
the call does not run. The agent is told and may propose something else or stop." Deny opens a small question for a
reason. The reason goes with the answer (`reason`), and haumea gives it to the work as a note before the verdict, so
the agent reads it with the result of the call that did not run; "Deny and stop the work" ends the work after the
denial. The Policy has no mark for a dangerous write, so no call has a longer guard than another.

**Who answered.** The dashboard has no sign-in. An answer given there is recorded as given at the dashboard on this
machine. A person can give their browser a name (kept in the browser's `localStorage`, sent with each answer as
`name`): haumea stores it as the sender's name of the answer and marks the answer `claimed` in the message's `meta`.
The page of the work then reads "Approved at the dashboard on this machine, by "Dana" (a name given there, not
checked)". The name proves nothing: whoever reaches the loopback port can type any name. An answer that came through
another Source reads "Approved by Dana on teams", which is that Source's own identity.

**The page of one Ticket** opens with the story in one line (`story` of `GET /api/ticket`): asked, judged, the calls
(red when one failed), the wait for a person with who answered, and the result or, while an Approval waits, only the
wait. Under it, `trace` is the tree of spans (`admin/tickets/trace.ts`): each request, the model turns that followed
it, the calls of a turn, and under a call that asked the time it waited for a person apart from the time its tool ran.
The page draws it with ui-sdk's `waterfall` (`components/trace/tree.tsx`): the wait is hatched, a failure red, one span
is selected and shows its input, output, rule and Approval beside the tree, and the axis zooms. A model turn has no
recorded time: its span runs from what came before it to what came after, is marked `inferred`, and its figure reads
"about". The axis runs from the first request to the last recorded time, so one call of 2 ms is a sliver where it
happened. A Report that is only the answer of one call shows that answer one time, with its call, and no second copy
as a sentence, a claim, a quote and "the whole result". A Ticket that took more than one request says so in every
list ("2 requests · last: …"), so its title, which is its first request, is not read with the outcome of its last.

**Work** has a sixth view, Failed (`state=failed` of `/api/tickets/find`): open work whose reason is in the group
`failed`, and ended work whose outcome is `failed`. The list is one tab stop (ui-sdk's `listbox`): the arrows and `j`
and `k` move, Enter opens the work and puts the focus on its title, Escape closes it and puts the focus back on its
row. A link that is opened directly brings its row into sight. A pause of the pointer on a title shows the story.

**Activity** opens on what started nothing (`?show=nothing`); "Not judged", "Accepted" and "All" are one choice away,
with filters by Source and by the Policy's reason, all in the address. A row is the Overview's row of a Decision
(`components/decision-row.tsx`): the reason, what the model said, the link to the section of the Policy that decides
it, and the commands of the terminal one level below. A message that is judged again shows one time, as being judged:
its earlier "not judged" line gives way (`newestOfEach`, also in the recent outcomes and in the conversation of Ask).

**Recovery** lists `items` of `GET /api/recovery`: each thing one time. A message that did not go out and the queued
work that sends it are one row with where it goes (the Source and the address), the cause in a person's words
(`plainCause`: "The destination did not answer: the connection failed. …"), its tries, its next try, and the raw error
one level below. `POST /api/effect/retry` waits up to five seconds (`wait=<ms>`, 0 does not wait) and answers
`result`: `ran` (the item left the queue), `failed` with the `cause` (it failed one more time) or `running`.

**Ask** reads the same health facts as the Overview. While the model that does the work does not answer, the line
under the field says so with since when, and that a message is stored and judged and its work starts when the model
answers. While the judging fails, it says that a message is stored and not judged until a person chooses Judge again,
the header reads "Not judged: the judging does not work" and never "haumea is working", and a message whose Decision
is `unavailable` says so with why and has Judge again. A call stands under the message it followed. A question gives
way the moment the person writes again on that work. A link to a conversation haumea never had says so
(`known: false` of `GET /api/ask/conversation`) and offers a new one. The field is ui-sdk's prompt input
(`token-input` with a `trigger-menu`): `/` at the start lists the tools under what the Policy does with each, asks for
the arguments of the chosen one from its schema, and puts the call in the line as a token; the line under the field
then says what the Policy does with it. A number, a boolean and JSON are checked before the message is sent. `@`
lists the open work that was asked for in Ask: the message goes to the conversation of that work.

## 3 What a person can do

The actions are the Engine's commands for people (`EngineForPeople`, [007 Durable execution](007-execution.md), section 7); the dashboard adds no power of its own.

| Action                                         | Command                                | When it does nothing                                        |
| ---------------------------------------------- | -------------------------------------- | ----------------------------------------------------------- |
| Stop a Ticket (two clicks)                     | `Engine.stop`                          | The Ticket is not open                                      |
| Retry                                          | `Engine.retry`                         | The Ticket is not blocked or failed                         |
| Ask for status                                 | `Engine.requestStatus`                 | The agent does not wait                                     |
| Add a note                                     | `Engine.note`                          | The Ticket is not open. A note is a fact; it grants nothing |
| Mark a call with an unknown outcome as checked | `Engine.checkUncertain`                | The Ticket has no such unchecked call                       |
| Judge a message again                          | `Engine.reevaluate`                    | No such Trigger                                             |
| Retry the paused work                          | `EffectQueue.unpark`                   | Nothing is paused                                           |
| Approve or deny a tool call                    | A Trigger with the verdict (section 4) | The Approval was not asked in a conversation of Ask         |

The page offers an action only where haumea would take it. Each Ticket's row says whether Retry and Ask for status
apply now (`can` in `packages/core/src/admin/views.ts`, by the Engine's own rules); a Ticket's page shows only those,
and one line says when the others show. Stop and a note apply to every open Ticket.

One component shows an Approval with Approve and Deny (`apps/web/src/components/approval.tsx`), on the Overview, on
the Ticket's page and in Ask. An Approval has one answer: while an answer is sent, and after haumea took it, no
place sends a second. The dashboard answers an Approval only for a request that was posted to a conversation of Ask,
as the operator the Policy lists (section 4); for a request that was asked elsewhere, the block names the Sources
where a person answers it.

The dashboard changes the Policy only in Policy, as a new revision that a person confirms (section 2). Settings lists the Lessons with a link to the Ticket each came from, and a person removes one there after a confirmation; the notice of the removal has **Undo**, which brings the same Lesson back until haumea starts again (`packages/core/src/admin/lessons.ts`, `packages/core/src/admin/lesson-undo.ts`, [008 Agents at work](008-agents.md), section 11). A person does not write one: only a Lesson that an agent saved and this process removed can come back. It cannot change the rest of the config: that is the config file, and needs a restart.

## 4 Ask: the console Source

A person at the dashboard talks to haumea as a person in the team chat does. Ask is not a side door: it is one more Source kind, `console` (`packages/core/src/sources/console.ts`), and its intake is the dashboard's loopback listener (`packages/core/src/admin/ask.ts`) instead of a public route.

```json
"sources": { "console": { "kind": "console" } },
"policy": { "sources": { "console": { "allowed": [{ "id": "operator" }], "bots": [], "admission": {} } } }
```

1. A message becomes a Trigger: Source `console`, Thread `console:<conversation id>`, actor `operator` (a person), addressed `direct`, with the conversation as its Channel. It goes to the Inbox, so the gate, the Eval, the judgement and the tool guard treat it as any message. Without the operator on the allowed list, the gate refuses it, and Ask says which line the Policy needs.
2. haumea's answers are the outbox's messages for that Channel (`Receipts.sentTo`). The console's sender has no transport: the stored message is what the page shows. Each receipt records when it was stored (migration `0010_outbox_time`), so a conversation is in the order of time.
3. An Approval that a Ticket of the conversation asks for is posted there as a block with Approve and Deny. They send a Trigger with the verdict, as a card click in Teams does; the Engine checks that an allowed person answers, in a conversation of the request.
4. The page shows what haumea does for the conversation now: an Eval that runs, or the tool an agent runs and for how long (`Activities`).
5. While the agent's model writes, the page shows the text so far in a bubble marked "writing…" ([008](008-agents.md), section 1.1). The text comes with the conversation read that the page already polls (`live` of each Ticket in `GET /api/ask/conversation`). It is a preview: the real message replaces it when the outbox stores the answer.
6. Ask says who reads a message (`GET /api/ask/capability`, `packages/core/src/admin/person/capability.ts`): the worker model of the config, or the offline rule model with its one syntax. With the rule model the first screen offers up to three messages that the Policy lets run now, made from the tools' argument schemas, each with what happens (it runs, or it asks for an Approval first). With a model it offers plain questions. The page promises nothing that this answer does not hold.
7. The tool calls of a piece of work stand under the message that started it, each one step that opens to its input and output (`GET /api/ask/steps?id=<conversation>`, `person/steps.ts`). A call that did not answer says why, in haumea's sentence: `refused` (no tool permission names the tool, or one denies it: the step links to the Policy's tool permissions), `denied` (a person said no, or nobody answered in time), `invalid` (an argument did not fit: the step names it), `failed` (the tool ran: its own message shows as code). `waiting` is a call whose Approval is pending. A denied call is said two times in a conversation and no more: in its step ("A person denied this call.") and in the answered Approval ("denied"). The press on Approve or Deny is no message of the conversation, and the agent's question after a denial is one line ("The agent stopped. Say what it should do instead, below") with its words one level below. A failed step shows the first line of the tool's error, and all of it one time when it is open. A conversation in the list is a link, so a middle click opens it in a new tab.
8. The header says whose turn it is: "haumea is working", or "Waits for you" when work of the conversation waits for an Approval, an answer or a confirmation. Then the composer is the answer field.
9. The composer keeps one draft for each conversation in the browser's session, so a reload does not lose it. Enter sends, Shift and Enter makes a new line, Up in the first line brings back the messages sent before, `/` puts the cursor in it and Escape takes it out. A person who scrolled up to read is not moved when a message arrives: a button counts the new messages and jumps to them. On a phone the conversation's name in the header opens the list of conversations in a sheet, and New stands beside it.

### 4.1 What a person answers

A piece of work can wait for a person in three ways, and the page has one block for each (`apps/web/src/components/approval.tsx`, `question.tsx`, chosen by `needed.tsx`). The Overview's inbox, "Needed now" on the page of the work and Ask show the same block.

| The work waits for | The block shows                                                                  | The answer                                                                      |
| ------------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| An Approval        | The tool and its arguments as code.                                              | Approve or Deny: `POST /api/ask/approval`.                                      |
| A question         | The agent's `blocked` or `failed` Report, whole; a long one opens with Show all. | A text: `POST /api/ticket/answer?id=<ticket>`.                                  |
| A confirmation     | What haumea asks, and the result that no event confirmed in time.                | "Yes, it is fixed", "No, not fixed", or a text: the same route sends the words. |

`GET /api/needs` answers one entry for each open Ticket that waits for a person (`person/needs.ts`): the kind, the whole text, a `key` that names this one need, and the conversation of Ask where the dashboard may answer. An answer is a message of the operator in that conversation, so it takes the gate and the Eval as any message does. Work that was asked for elsewhere has no conversation: the block has no field and says where to answer, and the route refuses. One need takes one answer: while an answer is sent, and after haumea took one, every block of that need is off, and the answer shows in place of the field. A draft of an answer is kept in the session under the need's key.

The buttons and the answer field carry ui-sdk's `data-agent-confirm` mark: an agent that drives the page through ui-sdk's bridge cannot approve, deny or send an answer for the person.

A person who can reach the dashboard is the operator: the lock is the access to the pod or the machine (section 1). Anyone who can reach the machine can act as `operator`. In the Policy, give `operator` only the tool tiers that you would give to every such person; the tool tiers apply to their Tickets as to any explicit Ticket.
