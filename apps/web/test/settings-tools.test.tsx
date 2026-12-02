// @vitest-environment jsdom
// Owns checks of the Tools tab of Settings: every tool as a row with what the Policy says of it and the rule
// that decides, its arguments and a call to try under an open row, the search, and the filter by permission.
import "./popup-environment";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { SettingsView } from "@/views/settings";
import { fullSettings } from "./settings-fixture";
import {
    clearClients,
    mountAt,
    stubApi,
    visibleText,
} from "./support/dashboard";

afterEach(() => {
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
    location.hash = "";
});

const open = (hash: string) => {
    stubApi({ "/api/settings": fullSettings() });

    return mountAt(hash, (route) => <SettingsView route={route} />);
};

const names = (list: HTMLElement): string[] =>
    Array.from(list.querySelectorAll("[data-slot=accordion-trigger] code")).map(
        (name) => name.textContent ?? ""
    );

it("lists every tool with its permission in words and where it comes from, the ones nobody can call first", async () => {
    open("#settings/tools");

    const tools = await screen.findByRole("list", { name: "Tools" });

    // No rule names `todo`: it is first, and its row says so.
    expect(names(tools)).toEqual([
        "todo",
        "builds_env",
        "builds_echo",
        "on_call_lookup",
    ]);

    const text = visibleText(tools);

    expect(text).toContain("cannot be called");
    expect(text).toContain("asks a person");
    expect(text).toContain("runs, reads only");
    expect(text).toContain("tool server builds");
    expect(text).toContain("plugin on-call");
    // The section counts them, with the ones that cannot be called.
    expect(screen.getByText("4 tools · 1 cannot be called")).toBeTruthy();
});

it("says why a tool server did not connect", async () => {
    open("#settings/tools");

    const servers = await screen.findByRole("list", { name: "Tool servers" });
    const text = visibleText(servers);

    expect(text).toContain("connected");
    expect(text).toContain("not connected");
    expect(text).toContain("connect ECONNREFUSED 10.0.0.7:443");
});

it("opens a tool on its description, the rule that decides with a link to it, its arguments and a call to try", async () => {
    const copied: string[] = [];
    const user = userEvent.setup();

    Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (text: string) => void copied.push(text) },
    });
    open("#settings/tools");

    const tools = await screen.findByRole("list", { name: "Tools" });

    await user.click(
        within(tools).getByRole("button", { name: /builds_echo/ })
    );

    // The open tool is in the address: a reload and a link keep it.
    await waitFor(() =>
        expect(location.hash).toBe("#settings/tools/builds_echo")
    );
    expect(await screen.findByText(/It changes nothing\./)).toBeTruthy();
    expect(
        screen.getByText("Runs without a question. It only reads.")
    ).toBeTruthy();
    expect(
        screen.getByRole("link", { name: "rule 1" }).getAttribute("href")
    ).toBe("#policy/tools?rule=1");

    const table = screen.getByRole("table", {
        name: "Arguments of builds_echo",
    });

    expect(
        within(table)
            .getAllByRole("row")
            .map((row) =>
                Array.from(row.querySelectorAll("th,td")).map(
                    (cell) => cell.textContent
                )
            )
    ).toEqual([
        ["Name", "Type", "Needed", "What it is"],
        ["text", "text", "required", "The text to echo."],
        ["mode", 'one of"plain""loud"', "optional", ""],
    ]);

    await user.click(
        screen.getByRole("button", {
            name: "Copy the example call of builds_echo",
        })
    );
    expect(copied).toEqual(['call builds_echo {"text":"text"}']);
    // Ask opens with the example as the draft of a new conversation: its composer shows it.
    await user.click(screen.getByRole("button", { name: "Try it in Ask" }));
    expect(location.hash).toBe("#ask");
    expect(sessionStorage.getItem("haumea.draft.ask:")).toBe(
        'call builds_echo {"text":"text"}'
    );
    sessionStorage.clear();
});

it("says what happens when no rule fits the arguments, and how to allow a tool no rule names", async () => {
    open("#settings/tools/on_call_lookup");

    expect(
        await screen.findByText(/Only when team is like pay\*\./)
    ).toBeTruthy();
    expect(
        screen.getByText("Else: no rule decides, and the call does not run.")
    ).toBeTruthy();

    cleanup();
    clearClients();
    open("#settings/tools/todo");

    expect(
        await screen.findByText(
            /No rule of the Policy names this tool, so an agent cannot call it\./
        )
    ).toBeTruthy();
    expect(
        screen
            .getByRole("link", { name: "Tool permissions" })
            .getAttribute("href")
    ).toBe("#policy/tools");
});

it("searches the tools, marks what matched and keeps the search and the filter in the address", async () => {
    const user = userEvent.setup();

    open("#settings/tools");

    await user.type(
        await screen.findByRole("textbox", { name: "Search the tools" }),
        "echo"
    );

    const tools = screen.getByRole("list", { name: "Tools" });

    await waitFor(() => expect(names(tools)).toEqual(["builds_echo"]));
    expect(tools.querySelector("mark")?.textContent).toBe("echo");
    expect(location.hash).toBe("#settings/tools?q=echo");

    cleanup();
    clearClients();
    open("#settings/tools?may=blocked");

    expect(names(await screen.findByRole("list", { name: "Tools" }))).toEqual([
        "todo",
    ]);
    expect(
        screen
            .getByRole("radio", { name: "Cannot be called 1" })
            .getAttribute("aria-checked")
    ).toBe("true");
});
