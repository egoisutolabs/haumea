# The dashboard's design system

How the dashboard (`apps/web`) looks and is built, for whoever adds to it. What it shows and the API it reads are in
[docs/010-dashboard.md](../../docs/010-dashboard.md). The parts are [ui-sdk](https://ui-sdk.dev)'s unstyled behaviors
(`@ui-sdk/react`); read `node_modules/@ui-sdk/react/docs/llms.txt` and the page of a part before you use it.

## 1 The rules

1. **One job and one column for each page.** A page a person reads or decides on is `Page` (48 rem); a list is
   `Page width="list"` (64 rem). Two columns exist in one place: Work on a wide screen, the list beside the work.
2. **Neutrals, one accent, one red.** The accent (`signal`) means "this needs you, or this is alive": the mark of work
   that waits for a person or runs, the one primary action of a page, the focus ring, the selected row. Red (`fault`)
   means wrong, or a decision that waits too long, and nothing else. Nothing else has a hue: done is the ink,
   nothing-to-do is a hollow ring.
3. **A state is a mark and a word, and the three meanings differ in shape.** Always `<State>`; never a colored pill,
   never the technical state. What needs you is a dot in a ring (`act`; red when it is late, `late`). What is wrong is
   a diamond (`fault`). What is fine or done is a plain dot (`done`), what needs nothing a hollow ring (`quiet`), what
   runs now a dot that pulses (`live`). A person who sees little color still tells the three apart, and the word is
   always beside the mark.
4. **Three levels of text and three weights.** `text-ink` to read, `text-ink-2` for what explains, `text-ink-3` for a
   detail (who, when). Weight 400 reads; 500 names a thing (the title of a row, the label of a section, a control);
   600 states a fact or a title (the page, the headline of a decision). Running text is never wider than 68 characters
   (`max-w-measure`). Every number is tabular, so a count that changes and a column of times do not move.
5. **No surface inside a surface, and no grid of tiles.** Rows are divided by lines. A count is a word in a sentence.
6. **A tool's name, a command, an id and a raw answer are code.** `<Code>`, `<Line>`, `<pre>`: never Markdown.
7. **Raw ids are one level below.** `<RawRecord>` behind a line; a title a person reads is never an id.
8. **Dense where a person scans, generous where a person decides.** A row is a 15 px name in weight 500 with one 13 px
   line under it, about 52 px high. The open entry of the inbox has a 17 px headline in weight 600, its facts as
   labeled lines, and its actions directly under them, on a surface of its own with a rail in the tone of what it is.
9. **Motion says that something arrived or changed.** `animate-arrive` on a new row or block, a pulse on a `live` dot,
   a slide of a tab marker. Nothing moves to decorate. `prefers-reduced-motion` stops all of it (`index.css`).
10. **Words of a person at the point of action.** "Applies now", "Retry 1 paused item", "Add a note". The sentences
    of the API (`said`, `text`) and the mappings in `src/lib/words/` are the one source: do not write a second wording.

## 2 Tokens (`src/index.css`)

Every value is named once there; use the Tailwind name, never a raw color, size or duration.

| Kind       | Names                                                                                                                         | Use                                                                                                                                                              |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Background | `bg-canvas`, `bg-surface`, `bg-sunken`, `bg-hover`                                                                            | the page; a raised block or a popup; a well (code, a bubble); a row under the pointer                                                                            |
| Text       | `text-ink`, `text-ink-2`, `text-ink-3`                                                                                        | the three levels; each keeps 4.5:1 on every background                                                                                                           |
| Line       | `border-line`, `border-line-strong`, `border-edge`                                                                            | between rows and sections; around a quiet block; around a field or a select (3:1)                                                                                |
| Accent     | `bg-signal`, `text-signal`, `text-signal-ink`, `bg-signal-soft`                                                               | needs you, alive, primary action, focus; the text on it; a tint                                                                                                  |
| Red        | `text-fault`, `bg-fault`, `bg-fault-soft`                                                                                     | what is wrong                                                                                                                                                    |
| Type       | `text-xs` 12, `text-sm` 13, `text-base` 14, `text-md` 15, `text-lg` 17, `text-xl` 26                                          | a detail; the second line of a row; reading; the name of a thing; a decision; a page                                                                             |
| Measure    | `max-w-measure` 68 ch                                                                                                         | the width of running text inside a wider page                                                                                                                    |
| Font       | `font-sans` Geist, `font-mono` Geist Mono                                                                                     | Geist Mono only for code, ids, tool names                                                                                                                        |
| Radius     | `rounded-sm` 4, `rounded-md` 6, `rounded-lg` 10                                                                               | code; a control; a surface or a popup                                                                                                                            |
| Motion     | `duration-(--fast)` 120 ms, `duration-(--base)` 200 ms, `duration-(--slow)` 320 ms, `ease-out`                                | feedback of a control; a panel or a row; a page or a bar                                                                                                         |
| Animation  | `animate-arrive`, `animate-leave`, `animate-tick`, `animate-changed`, `animate-pulse-ring`, `animate-shimmer`, `animate-spin` | a row that arrived; an entry that was answered and folds away; a count that changed; a row a save changed, one time; a live dot; a skeleton; a request that runs |
| Shadow     | `shadow-pop`                                                                                                                  | a popup, a dialog, the save bar: what floats over the page                                                                                                       |

The colors are OKLCH, with a light set under `:root` and a dark one under `.dark`. The accent is an ice teal (hue 195):
it is the farthest hue from the red, in hue and in lightness, so the two cannot be confused, also with red-green color
blindness. `test/theme-contrast.test.ts` measures every pair and fails on a third hue: the three levels of text, the
accent and the red on the canvas, a surface and a well; the text on a primary button; the ink on both tints; the red on
its tint; the edge of a field at 3:1; and each mark of a state at 3:1 against the page.

**The mark.** `Mark` (`components/shell/brand.tsx`) is the long, tilted body of the dwarf planet with its ring, in the
color of the text, and one moon in the accent: the one spot of color of the frame. `Orbit` is the same drawing, large
and quiet, as the sign of an empty page (`EmptyState`): an empty page shows what haumea is, not a paragraph about
nothing.

Spacing is Tailwind's 4 px scale. The steps in use: 2 (8 px) inside a control, 3 (12 px) between a row's parts, 4
(16 px) inside a block, 8 (32 px) between the sections of a page.

## 3 Primitives (`src/components/ui`)

Thin parts over ui-sdk. Each takes `className`; none takes a color.

| Part                                                                           | ui-sdk              | Use                                                                                                                                                                              |
| ------------------------------------------------------------------------------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`, `buttonClass`                                                        | `button`            | `<Button variant="primary">` once a page; `secondary` (default), `ghost`, `danger`; `size="sm"`, `"icon"`. A link that looks like a button: `className={buttonClass("primary")}` |
| `Input`, `Textarea`                                                            | `input`, `textarea` | a field; `aria-invalid` turns it red                                                                                                                                             |
| `Select`                                                                       | `select`            | `<Select aria-label="Time" value onValueChange options />`                                                                                                                       |
| `Segmented`                                                                    | `segmented-control` | two to five choices of one value: a filter, a sub-view                                                                                                                           |
| `Tabs`, `TabsList`, `Tab`, `TabPanel`, `Count`                                 | `tabs`              | the sections of a page; the row scrolls sideways alone on a phone. `<Count>{2}</Count>` is how many a tab or a choice holds: small quiet digits beside the name, never brackets  |
| `Dialog`, `DialogContent`, `DialogTitle`, `DialogDescription`, `DialogActions` | `dialog`            | a task over the page                                                                                                                                                             |
| `Confirm`                                                                      | `alert-dialog`      | a question before an action that cannot be taken back; the safe answer has the focus                                                                                             |
| `Disclosure`                                                                   | `collapsible`       | one line that opens the detail under it                                                                                                                                          |
| `Menu`, `MenuItem`, `MenuGroup`, `MenuLabel`, `MenuSeparator`                  | `menu`              | a short list of actions and places behind one button; an item with `href` is a link                                                                                              |
| `Tooltip`                                                                      | `tooltip`           | use `Hint` (below), not this                                                                                                                                                     |
| `toast`, `Toaster`                                                             | `toast`, `overlays` | `toast.success("Approved")`, `toast.error(why)`                                                                                                                                  |
| `Command…`                                                                     | `command`           | the parts of a command list (the palette)                                                                                                                                        |
| `Meter`                                                                        | `meter`             | a measurement in a known range                                                                                                                                                   |
| `Popover`, `PopoverClose`                                                      | `popover`           | a small task beside its trigger: the reason of a denial, the name of this browser. The focus goes in and comes back                                                              |
| `Toolbar`, `ToolbarButton`, `ToolbarLink`, `ToolbarSeparator`                  | `toolbar`           | a group of actions that is one tab stop, with the arrow keys between them: the actions of a piece of work                                                                        |
| `Skeleton`                                                                     | —                   | the place of content that is being read                                                                                                                                          |
| `Code`, `Kbd`                                                                  | —                   | code in a line; a key                                                                                                                                                            |
| `Surface`, `Tag`                                                               | —                   | one bordered block; the name of a kind (a tier, a plugin's part). A `Tag` is not a state                                                                                         |
| `Table…`                                                                       | —                   | a plain table that scrolls inside itself                                                                                                                                         |

## 4 Product components (`src/components`)

| Component                                                                                                   | Use                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Waits`, `Elapsed`, `useNow` (`age.tsx`)                                                                    | `<Waits since late />`: "waits 2 min", red and "late" for a decision that waits too long; `<Elapsed since />` for a time that runs. One clock ticks for the whole page                                                                                                                                                                                                                                                                                                                                                                          |
| `ReasonWord`, `ReasonSaid`, `ReasonActions` (`reason.tsx`)                                                  | what a person reads and does about something that waits and is no Approval: the word and the age of haumea's `WaitReason`, its sentence, and the actions it names (run it again, the tool permissions, stop, judge again, dismiss). The words are in `lib/words/reasons.ts`                                                                                                                                                                                                                                                                     |
| `Story` (`story.tsx`)                                                                                       | `<Story stops={detail.story} />`: the work in one line (asked, judged, called, waited, result), each stop a mark and a word; on the page of the work and in the preview of a row (`work/preview.tsx`, ui-sdk's `hover-card`)                                                                                                                                                                                                                                                                                                                    |
| `DecisionRow`, `JudgeAgain`, `PolicyLink` (`decision-row.tsx`)                                              | the row of a message that started no work, the same in the Overview and in Activity: the reason, what the model said, the way to the Policy, the terminal's commands one level below                                                                                                                                                                                                                                                                                                                                                            |
| `NameLine` (`identity.tsx`)                                                                                 | the line that says who an answer of this page is recorded as, with the popover that gives this browser a name (`lib/identity.ts`). A name is a claim, never a person haumea knows                                                                                                                                                                                                                                                                                                                                                               |
| `State`, `Dot` (`state.tsx`)                                                                                | `<State family="ended" state="completed" />`: the mark and the word of a recorded state. `<State tone="act">2 paused</State>` for a line that is no recorded state                                                                                                                                                                                                                                                                                                                                                                              |
| `ApprovalBlock` (`approval.tsx`)                                                                            | `<ApprovalBlock approval={…} conversation={…} elsewhere={…} />`. The one place with Approve and Deny: the Overview, the Work detail and Ask all render it, and one Approval sends one answer however many blocks show it                                                                                                                                                                                                                                                                                                                        |
| `NeededBlock`, `useNeeds` (`needed.tsx`), `QuestionBlock`, `ConfirmBlock` (`question.tsx`)                  | `<NeededBlock need={…} />`: the one way a person answers what a piece of work needs: an Approval, a question of the agent (whole, with its answer field), a confirmation. The Overview, the Work detail and Ask render it; one need takes one answer. `field="below"` in Ask, where the composer is the field                                                                                                                                                                                                                                   |
| `Sheet` (`sheet.tsx`), `OptionList`, `Option` (`option-list.tsx`)                                           | ui-sdk's `drawer` and `listbox`: a list or a short task from the bottom edge of a phone; a list of choices with one tab stop, arrow keys and typeahead                                                                                                                                                                                                                                                                                                                                                                                          |
| `WorkRow`, `WorkOption`, `WorkState`, `Requests`, `Row`, `RowList`, `RowMeta`, `WorkTitle` (`work-row.tsx`) | every list is `RowList` of `Row`: a state column, a title with one line, who and when. `WorkRow` is a Ticket's row; `WorkOption` is the same row as an option of a list that is one tab stop (`OptionList`, ui-sdk's `listbox`). `WorkState` reads what failed and what asks from haumea's `row.reason`. `Requests` says that work took more than one request. `WorkTitle` shows a typed command as code                                                                                                                                        |
| `TraceTree` (`trace/tree.tsx`)                                                                              | `<TraceTree spans={detail.trace} steps facts now />`: the trace as a tree on one time axis (ui-sdk's `waterfall` with nested spans, `expanded`, `value` and `range`): request, turn, call, and the wait for a person hatched and apart from the run of the tool. One span is selected and shows beside the tree; the axis zooms; a turn's time is marked "about"                                                                                                                                                                                |
| `Trace` (`trace.tsx`, `trace/`)                                                                             | `<Trace steps={stepsOf(history, calls, reports)} facts={…} />`: what the agent read, called and reported, as one view. Calls with a start and an end are ui-sdk's `waterfall` on one time axis (`trace/waterfall.tsx`); calls without times are ui-sdk's `timeline` (`trace/timeline.tsx`). Both draw the same row (`trace/row.tsx`): the tool as code, its state from the `call` family, how long it took, and opened the input beside the output, the rule (`RuleLink`) and the Approval. The open step is in the address (`?step=<call id>`) |
| `CopyValue` (`raw-record.tsx`), `CopyButton`, `CopyBlock`, `copyText` (`copy.tsx`)                          | a raw id as code with a button that copies all of it; the button that copies a value a person takes elsewhere (a path, a command), alone or beside a block of code. The copy says in place that it worked                                                                                                                                                                                                                                                                                                                                       |
| `References` (`references.tsx`)                                                                             | the numbered evidence of a Report; a reference opens the raw result with the quote marked, and its number is a link to the call in the trace (`callHref`)                                                                                                                                                                                                                                                                                                                                                                                       |
| `FirstRead`, `ReadFailed`, `EmptyLine`, `EmptyState`, `Rows`, `InlineLink` (`list-states.tsx`)              | the three states of a read: `FirstRead` (skeleton, or the failure with Retry), `EmptyLine` or `EmptyState` (what will show here, and the action that fills it)                                                                                                                                                                                                                                                                                                                                                                                  |
| `Page`, `PageHeader`, `Section` (`page.tsx`)                                                                | the frame of a view: `PageHeader title description action` (one primary action), then `Section title aside`                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `FilterBar`, `SearchFilter` (`filter-bar.tsx`)                                                              | the search of a list (`/` focuses it, Escape clears it), kept in the address                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `TextField` (`field.tsx`), `Toggle` (`toggle.tsx`), `Pick` (`pick.tsx`)                                     | the parts of a form: a labeled text field with its help and its error tied to the control (ui-sdk's `field`); a switch for a setting that is on or off (`switch`); a field that finds one name in a list by typing and marks what matched (`combobox`)                                                                                                                                                                                                                                                                                          |
| `PolicyDraftDot` (`draft-dot.tsx`)                                                                          | the dot that says the Policy has changes that are not applied, beside its name in the navigation                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `Marked` (`marked.tsx`)                                                                                     | `<Marked text={name} words={search} />`: a name with the letters the search matched marked, whole and with its underscores (ui-sdk's `text-match`)                                                                                                                                                                                                                                                                                                                                                                                              |
| `OpenRows`, `OpenRow`, `Detail`, `Facts`, `Fact` (`open-rows.tsx`)                                          | a list whose rows open in place to their detail, one at a time, with the open row in the address (ui-sdk's `accordion`): the tools, the plugins, the Sources of Settings                                                                                                                                                                                                                                                                                                                                                                        |
| `RuleLink`, `ruleHref` (`rule-link.tsx`)                                                                    | the link from a tool or a call to the tool permission that decides it (`#policy/tools?rule=<n>`), with the rule as its preview on a pause (ui-sdk's `hover-card`)                                                                                                                                                                                                                                                                                                                                                                               |
| `Hint` (`hint.tsx`)                                                                                         | the technical name or the whole sentence behind a plain label, on hover and focus                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Prose`, `Line` (`markdown.tsx`)                                                                            | `Prose` for a Report or a message of haumea (Markdown, tool names kept as code); `Line` for one line of plain text                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `useAction` (`use-action.ts`)                                                                               | `act.mutate({ run: () => api.retry(id), done: "A new attempt starts" })`: one request at a time, a notice with the result, the reads asked again                                                                                                                                                                                                                                                                                                                                                                                                |
| `CommandPalette`, `ShortcutsDialog`                                                                         | the palette and the list of the keys; both read `src/lib/destinations.ts` and ui-sdk's shortcut registry                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `shell/*`                                                                                                   | the navigation, the status line, the theme switch, the boundary of a view                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## 5 Patterns

**Where state lives.**

- What haumea knows: TanStack Query, read again on an interval (`useQuery({ queryKey, queryFn: api.x, refetchInterval })`).
  The key of a read is the same in every view that makes it (`["overview"]`, `["tickets", "open"]`), so they share it.
- What the page shows of it (a selection, a tab, a filter, a search, the page of a list, the open step of a
  trace): the address. Never `useState`.
- What a person is typing: `useState`, and the session (`sessionStorage`) when losing it would hurt (the Policy draft).
- A preference of this browser (the theme, the saved views of a list): `localStorage` (`src/lib/theme.ts`,
  `src/lib/saved-views.ts`). A saved view is only a name for filters of the address.

**The address** (`src/lib/route.ts`) is `#<destination>/<part>…?<filter>=<value>`. A destination or a section that is
new gets a line in `src/lib/destinations.ts`: the navigation, the palette and the tabs read it.

```tsx
// A filter of a list. The fallback is not written into the address; `true` replaces the history entry (typing).
const [state, setState] = useUrlState("state", "all");
const [words, setWords] = useUrlState("q", "", true);

// A tab or a selection is a part of the path.
<Tabs value={oneOf(TABS, route.path[0] ?? "", "sources")} onValueChange={(tab) => tab && go("settings", tab)}>
<a href={hrefOf({ view: "work", path: [row.id], query: route.query })}>   // a row keeps the list's filters
```

**How a view reads data.**

```tsx
const read = useQuery({ queryKey: ["outcomes"], queryFn: api.outcomes, refetchInterval: 4000 });

if (read.data === undefined) return <FirstRead what="the recent outcomes" query={read} />;
if (read.data.length === 0) return <EmptyLine>Nothing yet. Each piece of work shows here …</EmptyLine>;
return <RowList aria-label="Recent outcomes">{read.data.map(…)}</RowList>;
```

**A fact comes from the API.** The page does not compute who must act, which action applies or why something was
refused: `packages/core/src/admin/**` answers it (`row.can`, `overview.decisions`, `outcome.policy`), with a core test.
The words for a recorded state are in `src/lib/words/states.ts` and its tone in `src/lib/words/tones.ts`.

**A list that haumea searches.** A list too long to read whole asks haumea for one page of what the address
names (`api.findTickets(findQueryOf(filters, now))`), with `placeholderData: keepPreviousData` so the rows stay
while the next page is read. The cursors of the pages a person went through are in the address, so each page is a
link (`views/work/pages.tsx`, over ui-sdk's `pagination`). The counts beside the filters are haumea's.

**A request haumea refused** answers status 400 or 404 with a sentence. `read` rejects with a `ReadError` whose
message is that sentence, and `act` answers it as `why`: `FirstRead` and the notice of `useAction` show it as it is.

**An action** is a button that is off while its request runs, and a notice with the result (`useAction`). An action
that haumea would refuse now is not on the page; where its absence could puzzle, one line says when it shows.

**What needs a person is one fact.** `row.reason`, `need.reason` and an entry of `overview.inbox` hold haumea's
`WaitReason` (`lib/api/inbox.ts`): the kind, the sentence, the age, whether it is late, the group and the actions. A
view shows the word of the kind (`REASON_WORDS`), the tone of the group (`reasonTone`), the sentence as it is, and a
button for each action haumea names. No view decides that something failed, counts what waits, or sorts the inbox.

**The inbox is a queue** (`views/overview/queue.tsx`). One entry is open; the address holds which (`?item=`). The keys
are ui-sdk shortcuts registered while the queue has entries. A key presses the same button a pointer does
(`data-action="approve"`), and Deny asks first, from the key as from the button. An entry that left the answer stays
for a moment with `animate-leave`. While `data-settling` is on the list (an entry just arrived), a press on an action
does nothing.

**A prompt is a token input** (`views/ask/composer.tsx`): ui-sdk's `token-input` with a `trigger-menu`. A trigger's
items come from haumea (`capability.tools`, the open work); a chosen tool is a token whose value holds the call, and
`messageOf` writes the message the model reads. The draft is the editor's own text form, so it survives a reload.

**A time that passes** reads the one clock of `age.tsx` (`useNow`), never a timer of its own.

**Tests** (`test/`, Vitest and Testing Library) document behavior by what a person reads and does. A view that takes a
route is mounted with `mountAt("#policy/tools", (route) => <Policy route={route} />)`; the whole app with
`openApp("#work")` (`test/support/`). The stub of the API answers the search of Work from the two lists of rows a
test gives (`findOver`), and a test that needs a wide screen or a phone stubs `matchMedia` for `WIDE` or `PHONE`.

## 6 Do not

- Do not add a color, a font size, a radius or a duration outside the tokens. Do not use `text-red-*`, `bg-blue-*`.
- Do not make a badge or a pill for a state. Do not color a state by hand: `<State>` and the two mappings do it.
- Do not put a `Surface` in a `Surface`, or lay facts out as a grid of tiles with big numbers.
- Do not render a tool name, a command or an id through Markdown, or strip its underscores.
- Do not keep a tab, a filter, a selection or a search in `useState`.
- Do not add a second Approve button, a second wording for a state, or a second place that decides eligibility.
- Do not add an animation that repeats, except the pulse of a `live` dot, the skeleton and the spinner of a request.
- Do not write "nothing failed", or any empty section that only says so: an empty section is not on the page.
- Do not take a character out of a text a person may have to type. `Line` shows one line as written; a span between
  backticks and a tool's name are code.
- Do not show a name as a person haumea knows when the dashboard only heard it: an answer of the dashboard reads
  "at the dashboard on this machine".
- Do not write a second wording for a tier. `lib/words/tiers.ts` has the label of a control ("May read", "May run",
  "Asks a person", "Never") and the sentence; the recorded name is a hint.
- Do not import from `@ui-sdk/react` in a view when `src/components/ui` has the part; add the part there first.
- Do not show the host's framing (`[person …, message …]`), a Thread key or a call id where a person reads.
