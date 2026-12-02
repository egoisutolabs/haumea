// @vitest-environment jsdom
// Owns checks of the Policy page as a person uses it: one draft across four sections with durable addresses, a
// draft that survives a reload and says which revision it began from, a review that lists what the API says
// would change before anything applies, no applying while a field shows an error or while another save is newer,
// and the saved revisions with what each changed.
import "./popup-environment";
import {
    cleanup,
    render,
    screen,
    waitFor,
    within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { PolicyDraftDot } from "@/components/draft-dot";
import type { PolicyConfig } from "@/lib/api";
import type { PolicyReview, Unreadable } from "@/lib/api/policy-review";
import { keepDraft } from "@/lib/policy-draft";
import { Policy } from "@/views/policy";
import { clearClients, mountAt } from "./support/dashboard";
import { type FakeOptions, fakePolicy } from "./support/policy-fake";

afterEach(() => {
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
    sessionStorage.clear();
    location.hash = "";
});

const KEY = "haumea.policy.draft";

const applied: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: {},
    tools: [{ tool: "builds_env", tier: "confirm" }],
};

const open = (hash = "#policy", options: FakeOptions = {}) => {
    const haumea = fakePolicy({ policy: applied, ...options });

    mountAt(hash, (route) => <Policy route={route} />);

    return haumea;
};

const area = () => screen.findByRole("region", { name: "Draft of the Policy" });

const noArea = () =>
    waitFor(() =>
        expect(
            screen.queryByRole("region", { name: "Draft of the Policy" })
        ).toBeNull()
    );

// The error of a field is on the page, and ui-sdk also reads it out: the text can be there two times.
const says = (text: string | RegExp) =>
    waitFor(() => expect(screen.getAllByText(text).length).toBeGreaterThan(0));

const auto = () =>
    screen.findByRole("radio", { name: /^Start work by itself/ });

it("offers the accept mode as three choices, each with what haumea will then do, and the term beside the plain name", async () => {
    open();

    const group = await screen.findByRole("radiogroup", {
        name: "Accept mode",
    });

    expect(within(group).getAllByRole("radio")).toHaveLength(3);
    expect(group.textContent).toContain("Only when asked");
    expect(group.textContent).toContain("Watch, start nothing");
    expect(group.textContent).toContain("observe");
    expect(group.textContent).toContain(
        "haumea starts work by itself when an event matches a work rule that is on."
    );
    expect(
        within(group)
            .getByRole("radio", { name: /^Watch, start nothing/ })
            .getAttribute("aria-checked")
    ).toBe("true");
    // Nothing is changed yet: the page says which revision applies, and shows no draft.
    expect(screen.getByText("Revision 1 applies now")).toBeTruthy();
    expect(
        screen.queryByRole("region", { name: "Draft of the Policy" })
    ).toBeNull();
});

it("brings back the draft that a reload interrupted, says which revision it began from, and forgets it only on Discard", async () => {
    // What the session holds after a person changed the mode and the page was loaded again.
    sessionStorage.setItem(
        KEY,
        JSON.stringify({ base: 1, policy: { ...applied, mode: "auto" } })
    );

    const user = userEvent.setup();

    open();

    const draft = await area();

    expect(await screen.findByText("Draft based on revision 1")).toBeTruthy();
    expect(
        screen.getByText(/The draft was kept while you were away\./)
    ).toBeTruthy();
    await waitFor(() =>
        expect(draft.textContent).toContain("1 change not applied")
    );
    expect(draft.textContent).toContain("1 removes a protection");
    // The first draw of the page, before the Policy was read, must not have thrown the draft away.
    expect(sessionStorage.getItem(KEY)).toContain('"mode":"auto"');

    await user.click(
        within(draft).getByRole("button", { name: "Discard the draft" })
    );

    await noArea();
    await waitFor(() => expect(sessionStorage.getItem(KEY)).toBeNull());
});

it("keeps one draft across the sections, each with its own address, and counts the changes on the section's tab", async () => {
    const user = userEvent.setup();

    open();

    await user.click(await auto());

    const draft = await area();

    await waitFor(() =>
        expect(draft.textContent).toMatch(/1 change not applied/)
    );
    await waitFor(() =>
        expect(sessionStorage.getItem(KEY)).toContain('"mode":"auto"')
    );
    expect(
        await screen.findByRole("tab", { name: /^Automatic work, 1 changed/ })
    ).toBeTruthy();

    for (const [name, hash] of [
        ["People and sources", "#policy/people"],
        ["Tool permissions", "#policy/tools"],
        ["Revisions", "#policy/revisions"],
    ] as const) {
        await user.click(screen.getByRole("tab", { name }));
        await waitFor(() => expect(location.hash).toBe(hash));
        // The draft is one for the whole page: every section shows the same change waiting.
        expect((await area()).textContent).toMatch(/1 change not applied/);
    }
});

it("cannot apply while a field shows an error: it names the first one and goes to it, in whatever section", async () => {
    const user = userEvent.setup();
    const haumea = open("#policy/tools");

    await user.click(
        await screen.findByRole("button", { name: "Add a tool rule" })
    );

    const draft = await area();

    expect(draft.textContent).toContain(
        "Cannot apply yet. Tool rule 2: A rule needs a tool name or a pattern, such as builds_*."
    );
    expect(
        within(draft).getByRole("button", { name: /^Review/ })
    ).toHaveProperty("disabled", true);

    const [, name] = screen.getAllByLabelText("Tool or pattern");

    expect(name?.getAttribute("aria-invalid")).toBe("true");

    // From another section, the page goes to the field.
    await user.click(screen.getByRole("tab", { name: "Automatic work" }));
    await waitFor(() => expect(location.hash).toBe("#policy/work"));
    await user.click(
        within(await area()).getByRole("button", { name: "Go to the field" })
    );
    await waitFor(() => expect(location.hash).toBe("#policy/tools"));
    await waitFor(() => expect(document.activeElement).toBe(name));

    if (name === undefined) throw new Error("no field");

    await user.type(name, "builds_*");

    await waitFor(() =>
        expect(
            within(draft).getByRole("button", { name: /^Review 1 change/ })
        ).toHaveProperty("disabled", false)
    );
    expect(haumea.saves()).toEqual([]);
});

it("counts every field in error, and a text with a mistake stops applying while the draft keeps what it had", async () => {
    const user = userEvent.setup();
    const haumea = open("#policy/tools");

    const args = await screen.findByLabelText("Only when the arguments match");

    await user.type(args, "name");
    await user.click(screen.getByRole("button", { name: "Add a tool rule" }));

    const draft = await area();

    // The pattern of rule 2 comes before the conditions of rule 1 in no order of the page: rule 1 is first.
    expect(draft.textContent).toContain(
        "Cannot apply yet. Tool rule 1: the argument conditions are not name=pattern parts. And 1 more field."
    );
    expect(sessionStorage.getItem(KEY)).not.toContain("name");

    await user.clear(args);
    await user.type(args, "name=HOME");
    await user.click(screen.getByRole("button", { name: "Remove rule 2" }));

    await waitFor(() =>
        expect(draft.textContent).toMatch(/1 change not applied/)
    );
    expect(sessionStorage.getItem(KEY)).toContain('"args":{"name":"HOME"}');
    expect(haumea.saves()).toEqual([]);
});

it("reviews before applying: every change as the API's sentence, the ones that remove a protection marked and first, and what is not affected", async () => {
    const user = userEvent.setup();

    const haumea = open("#policy/tools", {
        changes: (draft, from) =>
            JSON.stringify(draft) === JSON.stringify(from)
                ? []
                : [
                      {
                          section: "tools",
                          text: "`builds_env`: asks a person each time → may run.",
                          widening: true,
                      },
                      {
                          section: "work",
                          text: "Work rule `ci` turned off.",
                          widening: false,
                      },
                  ],
    });

    await user.click(
        within(
            await screen.findByRole("radiogroup", { name: "Tier of rule 1" })
        ).getByRole("radio", { name: "May run" })
    );

    const draft = await area();

    await user.click(
        await within(draft).findByRole("button", { name: /^Review 2 changes/ })
    );

    const dialog = await screen.findByRole("dialog", {
        name: "Apply 2 changes?",
    });

    const changes = within(dialog).getByRole("list", {
        name: "What applying changes",
    });

    const lines = within(changes).getAllByRole("listitem");

    expect(lines.map((line) => line.textContent)).toEqual([
        "Removes a protection.builds_env: asks a person each time → may run.",
        "Work rule ci turned off.",
    ]);
    // A name of the Policy is code, never plain text or Markdown.
    expect(within(changes).getByText("builds_env").tagName).toBe("CODE");
    expect(dialog.textContent).toContain(
        '1 change is marked "Removes a protection": haumea may do more than before.'
    );
    expect(dialog.textContent).toContain(
        "Your draft is based on revision 1, which applies now. Applying saves it as revision 2."
    );
    expect(
        within(dialog).getByRole("list", { name: "Not affected" }).textContent
    ).toContain("Work that already runs is not stopped.");
    // Nothing was sent by opening the review.
    expect(haumea.saves()).toEqual([]);

    await user.click(
        within(dialog).getByRole("button", { name: "Apply as revision 2" })
    );

    await waitFor(() => expect(haumea.saves()).toHaveLength(1));
    expect(haumea.saves()[0]?.body).toEqual({
        base: 1,
        policy: { ...applied, tools: [{ tool: "builds_env", tier: "auto" }] },
    });
    await noArea();
    expect(await screen.findByText("Revision 2 applies now")).toBeTruthy();
    await waitFor(() => expect(sessionStorage.getItem(KEY)).toBeNull());
});

it("does not let a person apply what haumea says it would refuse, and says why in the review", async () => {
    const user = userEvent.setup();

    const haumea = open("#policy", {
        review: () => ({
            problem: 'Schedule "nightly": the Policy has no rule "ci"',
        }),
    });

    await user.click(await auto());
    await user.click(
        await within(await area()).findByRole("button", {
            name: /^Review 1 change/,
        })
    );

    const dialog = await screen.findByRole("dialog");

    expect(dialog.textContent).toContain(
        'haumea would not store this Policy: Schedule "nightly": the Policy has no rule "ci"'
    );
    expect(
        within(dialog).getByRole("button", { name: "Apply as revision 2" })
    ).toHaveProperty("disabled", true);

    await user.click(
        within(dialog).getByRole("button", { name: "Keep editing" })
    );
    expect(haumea.saves()).toEqual([]);
    // The draft is still there.
    expect((await area()).textContent).toMatch(/1 change not applied/);
});

it("says so when haumea cannot read the draft as a Policy, and offers no review", async () => {
    const user = userEvent.setup();

    open("#policy", {
        review: (draft): Partial<PolicyReview> | Unreadable =>
            draft.mode === "auto"
                ? { invalid: "haumea cannot read this as a Policy." }
                : {},
    });

    await user.click(await auto());

    const draft = await area();

    await waitFor(() =>
        expect(draft.textContent).toContain(
            "haumea cannot read this as a Policy."
        )
    );
    expect(
        within(draft).getByRole("button", { name: /^Review/ })
    ).toHaveProperty("disabled", true);
});

it("does not write over a save that came while the draft was open: it compares the two and rebases the draft", async () => {
    // The draft began from revision 1 and changed the tool rule. Meanwhile another person applied revision 2.
    const mine = { ...applied, tools: [{ tool: "builds_env", tier: "auto" }] };

    sessionStorage.setItem(KEY, JSON.stringify({ base: 1, policy: mine }));

    const user = userEvent.setup();
    const haumea = fakePolicy({ policy: applied });

    haumea.apply({ ...applied, mode: "auto" }, "bo");
    mountAt("#policy/tools", (route) => <Policy route={route} />);

    const draft = await area();

    expect(draft.textContent).toContain(
        "Revision 2 was applied while you edited. Your draft is based on revision 1."
    );
    expect(within(draft).queryByRole("button", { name: /^Review/ })).toBeNull();

    await user.click(
        within(draft).getByRole("button", { name: "Compare and rebase" })
    );

    const dialog = await screen.findByRole("dialog", {
        name: "Revision 2 was applied while you edited",
    });

    expect(
        (
            await within(dialog).findByRole("list", {
                name: "what the other save changed",
            })
        ).textContent
    ).toContain("Accept mode observe → auto.");
    expect(
        (
            await within(dialog).findByRole("list", {
                name: "what your draft changes",
            })
        ).textContent
    ).toContain("The tool rules changed: builds_env auto.");
    await waitFor(() =>
        expect(dialog.textContent).toContain(
            "The two changed different parts. Rebasing keeps your changes and takes the rest from revision 2."
        )
    );
    expect(haumea.saves()).toEqual([]);

    await user.click(
        within(dialog).getByRole("button", { name: "Rebase onto revision 2" })
    );

    // The draft now holds the other save's mode and its own tool rule, and can be reviewed.
    expect(
        (await screen.findAllByText("Draft based on revision 2")).length
    ).toBeGreaterThan(0);
    await waitFor(() =>
        expect(JSON.parse(sessionStorage.getItem(KEY) ?? "{}")).toEqual({
            base: 2,
            policy: { ...mine, mode: "auto" },
        })
    );
    expect(
        await within(await area()).findByRole("button", {
            name: /^Review 1 change/,
        })
    ).toHaveProperty("disabled", false);
});

it("names the part both saves changed when it rebases, and lets a person discard the draft there", async () => {
    sessionStorage.setItem(
        KEY,
        JSON.stringify({ base: 1, policy: { ...applied, mode: "off" } })
    );

    const user = userEvent.setup();
    const haumea = fakePolicy({ policy: applied });

    haumea.apply({ ...applied, mode: "auto" }, "bo");
    mountAt("#policy", (route) => <Policy route={route} />);

    await user.click(
        within(await area()).getByRole("button", { name: "Compare and rebase" })
    );

    const dialog = await screen.findByRole("dialog");

    await waitFor(() =>
        expect(dialog.textContent).toContain(
            "Both changed the accept mode. Rebasing keeps your version there, and the review will list what that undoes in revision 2."
        )
    );

    await user.click(
        within(dialog).getByRole("button", { name: "Discard my draft" })
    );

    await noArea();
    expect(await screen.findByText("Revision 2 applies now")).toBeTruthy();
});

it("lists the revisions with what each changed, compares an older one with what applies, and loads it into a draft", async () => {
    const user = userEvent.setup();
    const haumea = fakePolicy({ policy: applied });

    haumea.apply({ ...applied, mode: "auto" });
    mountAt("#policy/revisions", (route) => <Policy route={route} />);

    const list = await screen.findByRole("list", {
        name: "Revisions of the Policy",
    });

    const [second, first] = within(list)
        .getAllByRole("listitem")
        .filter((row) => row.parentElement === list);

    expect(second?.textContent).toContain("applies now");
    expect(
        within(
            screen.getByRole("list", { name: "What revision 2 changed" })
        ).getByText(/Accept mode observe → auto\./)
    ).toBeTruthy();
    expect(first?.textContent).toContain(
        "The first revision: the Policy of the config file."
    );
    // The revision that applies has nothing to load.
    expect(
        screen.queryByRole("button", { name: "Load revision 2 into a draft" })
    ).toBeNull();

    await user.click(
        screen.getByRole("button", { name: "Compare with what applies now" })
    );
    expect(
        await screen.findByText("Applying revision 1 again would change this:")
    ).toBeTruthy();
    expect(
        await screen.findByText(/Accept mode auto → observe\./)
    ).toBeTruthy();

    await user.click(
        screen.getByRole("button", { name: "Load revision 1 into a draft" })
    );

    // It is a draft: nothing applied, and the review is the way to apply it.
    expect(
        (await screen.findAllByText("Draft based on revision 2")).length
    ).toBeGreaterThan(0);
    const waiting = await area();

    await waitFor(() =>
        expect(waiting.textContent).toMatch(/1 change not applied/)
    );
    expect(haumea.saves()).toEqual([]);
    await waitFor(() =>
        expect(sessionStorage.getItem(KEY)).toContain('"mode":"observe"')
    );
});

it("asks before a loaded revision replaces a draft that has changes", async () => {
    const user = userEvent.setup();
    const haumea = fakePolicy({ policy: applied });

    haumea.apply({ ...applied, mode: "auto" });
    mountAt("#policy/work", (route) => <Policy route={route} />);

    await user.click(
        await screen.findByRole("radio", { name: /^Only when asked/ })
    );
    await area();
    await user.click(screen.getByRole("tab", { name: "Revisions" }));
    await user.click(
        await screen.findByRole("button", {
            name: "Load revision 1 into a draft",
        })
    );

    const question = await screen.findByRole("alertdialog", {
        name: "Replace your draft with revision 1?",
    });

    expect(sessionStorage.getItem(KEY)).toContain('"mode":"off"');

    await user.click(
        within(question).getByRole("button", { name: "Replace my draft" })
    );
    await waitFor(() =>
        expect(sessionStorage.getItem(KEY)).toContain('"mode":"observe"')
    );
});

it("adds a person with an id and a name, refuses one that is on the list, and sets what a message becomes in a place", async () => {
    const user = userEvent.setup();

    open("#policy/people", {
        sources: ["team"],
        policy: {
            ...applied,
            sources: {
                team: {
                    allowed: [{ id: "U0", name: "Bo" }],
                    bots: [],
                    admission: {},
                },
            },
        },
    });

    const id = await screen.findByLabelText("Id of a person to add");

    await user.type(id, "U0");
    await says("U0 is on this list already.");
    expect(id.getAttribute("aria-invalid")).toBe("true");

    await user.clear(id);
    await user.type(id, "U1");
    await user.type(screen.getByLabelText("Name of the person"), "Ana{Enter}");

    const people = screen.getByRole("list", { name: "Who may ask" });

    expect(
        within(people)
            .getAllByRole("listitem")
            .map((row) => row.textContent)
    ).toEqual(["BoU0", "AnaU1"]);
    await waitFor(() =>
        expect(sessionStorage.getItem(KEY)).toContain(
            '{"id":"U1","name":"Ana"}'
        )
    );

    // The row of every place is on the page with the defaults, as sentences with one choice each.
    const places = screen.getByRole("list", { name: "Places" });

    expect(places.textContent).toContain(
        "a message that mentions haumea from someone not on the list"
    );

    await user.click(
        within(places).getByRole("combobox", {
            name: "Every place: a message that mentions haumea from someone not on the list",
        })
    );
    await user.click(
        await screen.findByRole("option", {
            name: "treated as a request · explicit",
        })
    );
    await waitFor(() =>
        expect(sessionStorage.getItem(KEY)).toContain(
            '"admission":{"*":{"unlistedAddressed":"explicit"}}'
        )
    );

    await user.click(within(people).getByRole("button", { name: "Remove Bo" }));
    expect(within(people).getAllByRole("listitem")).toHaveLength(1);
});

it("adds a place with answers of its own, takes a Source out of the Policy and puts one in", async () => {
    const user = userEvent.setup();

    open("#policy/people", {
        sources: ["team", "ci"],
        policy: {
            ...applied,
            sources: { team: { allowed: [], bots: [], admission: {} } },
        },
    });

    await user.type(
        await screen.findByLabelText("A place to add"),
        "ops{Enter}"
    );
    await waitFor(() =>
        expect(sessionStorage.getItem(KEY)).toContain('"admission":{"ops":{}}')
    );
    await user.type(screen.getByLabelText("A place to add"), "ops");
    await says("The place ops has a row already.");

    await user.click(
        screen.getByRole("button", { name: "Remove the place ops" })
    );
    await user.click(
        screen.getByRole("button", { name: "Add ci to the Policy" })
    );
    await user.click(
        screen.getByRole("button", { name: "Take team out of the Policy" })
    );

    await waitFor(() =>
        expect(
            JSON.parse(sessionStorage.getItem(KEY) ?? "{}").policy.sources
        ).toEqual({
            ci: { allowed: [], bots: [], admission: {} },
        })
    );
    expect(
        screen.getByText(/^Not in the Policy: haumea ignores every message/)
    ).toBeTruthy();
});

it("adds a work rule that is off and open, wants its instruction, and keeps its condition while the JSON has a mistake", async () => {
    const user = userEvent.setup();

    open("#policy/work");

    const id = await screen.findByLabelText("Id of a new work rule");

    await user.type(id, "Failed Build");
    await says(/^An id has lower-case letters/);
    await user.clear(id);
    await user.type(id, "failed-build{Enter}");

    await waitFor(() =>
        expect(location.hash).toBe("#policy/work?rule=failed-build")
    );
    expect((await area()).textContent).toContain(
        "Cannot apply yet. Work rule failed-build needs an instruction: what the agent does for this work."
    );

    await user.type(
        screen.getByLabelText("What the agent does for this work"),
        "Find why."
    );

    const when = screen.getByLabelText("Only for events with");

    await user.click(when);
    await user.paste('{"source":"ci"}');
    await waitFor(() =>
        expect(sessionStorage.getItem(KEY)).toContain('"when":{"source":"ci"}')
    );
    await user.type(when, "x");

    await says(/^Not applied: this is not a JSON object/);
    expect((await area()).textContent).toContain(
        "Cannot apply yet. Work rule failed-build: the condition is not a JSON object."
    );
    // The draft keeps the last condition that was right.
    expect(sessionStorage.getItem(KEY)).toContain('"when":{"source":"ci"}');

    await user.type(when, "{Backspace}");
    await user.type(
        screen.getByLabelText("Tools this work runs without asking a person"),
        "jira_create, records_*"
    );
    await user.click(
        screen.getByRole("switch", { name: "Work rule failed-build on" })
    );

    await waitFor(() =>
        expect(
            JSON.parse(sessionStorage.getItem(KEY) ?? "{}").policy.rules
        ).toEqual([
            {
                id: "failed-build",
                name: "failed-build",
                enabled: true,
                instruction: "Find why.",
                when: { source: "ci" },
                tools: ["jira_create", "records_*"],
            },
        ])
    );

    await user.click(
        screen.getByRole("button", {
            name: "Remove the work rule failed-build",
        })
    );
    await noArea();
});

it("shows what a sample call would get under the draft and under the applied Policy, side by side, and runs nothing", async () => {
    const user = userEvent.setup();

    const verdict = (answer: string, passes: boolean) => ({
        answer,
        passes,
        said: `Rule 1, \`builds_env\`, is the first that matches: ${answer}.`,
        steps: [],
    });

    const haumea = open("#policy/tools", {
        known: ["builds_env", "builds_echo"],
        trial: (body) =>
            body.policy?.tools[0]?.tier === "auto"
                ? {
                      draft: verdict("may run", true),
                      applied: verdict("asks a person each time", true),
                      same: false,
                  }
                : {
                      draft: verdict("asks a person each time", true),
                      applied: verdict("asks a person each time", true),
                      same: true,
                  },
    });

    const tool = await screen.findByRole("combobox", { name: "Tool" });

    await user.type(tool, "builds_e");
    await user.click(await screen.findByRole("option", { name: "builds_env" }));

    const args = screen.getByLabelText("Arguments, as JSON");

    await user.click(args);
    await user.paste("{name}");
    await says(/^Write the arguments as a JSON object/);
    await user.clear(args);
    await user.click(args);
    await user.paste('{"name": "HOME"}');

    // With nothing changed there is one answer: what applies now.
    const now = await screen.findByRole("group", {
        name: "With what applies now (revision 1)",
    });

    expect(now.textContent).toContain("asks a person each time");
    expect(screen.queryByRole("group", { name: "With your draft" })).toBeNull();

    await user.click(
        within(
            screen.getByRole("radiogroup", { name: "Tier of rule 1" })
        ).getByRole("radio", { name: "May run" })
    );

    const mine = await screen.findByRole("group", { name: "With your draft" });

    expect(mine.textContent).toContain("may run");
    expect(
        screen.getByText("Your draft decides this differently.")
    ).toBeTruthy();
    expect(
        screen.getByText("Nothing ran: haumea only asked its rules.")
    ).toBeTruthy();

    const tries = haumea.sent.filter(
        (request) => request.path === "/api/policy/try"
    );

    expect(tries.at(-1)?.body.call).toEqual({
        tool: "builds_env",
        args: { name: "HOME" },
    });
    expect(haumea.saves()).toEqual([]);
});

it("shows what a sample event of a Source would become, with the reason", async () => {
    const user = userEvent.setup();

    const haumea = open("#policy/people", {
        sources: ["team"],
        policy: {
            ...applied,
            sources: { team: { allowed: [], bots: [], admission: {} } },
        },
        trial: () => ({
            draft: {
                answer: "no work would start",
                passes: false,
                said: "This person is not on the allowed list of team.",
                steps: [],
            },
            applied: {
                answer: "no work would start",
                passes: false,
                said: "This person is not on the allowed list of team.",
                steps: [],
            },
            same: true,
        }),
    });

    const [event] = await screen.findAllByLabelText(
        "The message or event, as JSON"
    );

    // The same check is in two sections: the one on the page is the one a person types in.
    const shown = screen
        .getAllByLabelText("The message or event, as JSON")
        .find((field) => field.closest("[hidden]") === null);

    if (shown === undefined || event === undefined) throw new Error("no field");

    await user.click(shown);
    await user.paste('{"sender": "U9", "person": true, "addressed": true}');

    expect(
        (await screen.findByRole("group", { name: /^With what applies now/ }))
            .textContent
    ).toContain("This person is not on the allowed list of team.");
    expect(
        haumea.sent.find((request) => request.path === "/api/policy/try")?.body
            .event
    ).toEqual({ sender: "U9", person: true, addressed: true, source: "team" });
});

it("shows a dot for a waiting draft on any page, and none once it is applied or discarded", async () => {
    render(<PolicyDraftDot />);

    expect(screen.queryByRole("img")).toBeNull();

    keepDraft({ base: 1, policy: applied });
    expect(
        await screen.findByRole("img", {
            name: "A draft of the Policy is not applied",
        })
    ).toBeTruthy();

    keepDraft(undefined);
    await waitFor(() => expect(screen.queryByRole("img")).toBeNull());
});
