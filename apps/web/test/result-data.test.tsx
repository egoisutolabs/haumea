// @vitest-environment jsdom
// Owns the checks of a tool result's structured data in a trace: it stands in the opened call, closed by
// default, a list of flat objects is a table, one flat object a list of keys and values, anything else JSON
// text, each within its bound, and one button copies the whole value.
import "./popup-environment";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Trace } from "@/components/trace";
import { stepsOf } from "@/components/trace/steps";
import { Toaster } from "@/components/ui/toast";
import type { HistoryMessage } from "@/lib/api";
import { DATA_BOUNDS, dataView, type Json } from "@/lib/result-data";

afterEach(() => {
    cleanup();
    location.hash = "";
});

const message: HistoryMessage = {
    role: "tool",
    parts: [
        { type: "result", id: "call-1", name: "builds_list", text: "2 builds" },
        { type: "result", id: "call-2", name: "builds_log", text: "no data" },
    ],
};

const builds: Json = [
    { id: 12, branch: "main", passed: false },
    { id: 13, branch: "main", passed: true, by: null },
];

/** The trace with the call `open` opened, as the address `?step=<call id>` opens it. */
const shown = (resultData: Record<string, Json>, open = "call-1") => {
    location.hash = `#work/k-1?step=${open}`;

    return render(
        <>
            <Trace steps={stepsOf([message])} facts={{ resultData }} />
            <Toaster />
        </>
    );
};

it("shows the data under its own result only, closed until a person opens it", async () => {
    const user = userEvent.setup();

    shown({ "call-1": builds, "call-9": { other: "ticket" } });

    const toggles = screen.getAllByRole("button", { name: /^Data of / });

    // One result has data; the other, and a call id that is not in this history, show nothing.
    expect(toggles).toHaveLength(1);

    const [toggle] = toggles;

    if (toggle === undefined) throw new Error("no toggle");

    expect(toggle.getAttribute("aria-label")).toBe(
        "Data of builds_list: 2 rows"
    );
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("table")).toBeNull();

    await user.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    const table = screen.getByRole("table");

    expect(
        within(table)
            .getAllByRole("columnheader")
            .map((cell) => cell.textContent)
    ).toEqual(["id", "branch", "passed", "by"]);
    expect(
        within(table)
            .getAllByRole("row")
            .slice(1)
            .map((row) =>
                within(row)
                    .getAllByRole("cell")
                    .map((cell) => cell.textContent)
            )
    ).toEqual([
        ["12", "main", "false", ""],
        ["13", "main", "true", "null"],
    ]);

    await user.click(toggle);
    expect(screen.queryByRole("table")).toBeNull();
});

it("draws one flat object as keys and values, and anything else as JSON text", async () => {
    const user = userEvent.setup();

    const data = {
        "call-1": { status: "green", took: 41 },
        "call-2": { build: { id: 12, steps: ["lint", "test"] } },
    };

    shown(data);

    const fields = screen.getByRole("button", { name: /^Data of / });

    expect(fields.getAttribute("aria-label")).toBe(
        "Data of builds_list: 2 fields"
    );
    await user.click(fields);
    expect(
        screen.getAllByRole("rowheader").map((cell) => cell.textContent)
    ).toEqual(["status", "took"]);
    expect(screen.getByText("green")).toBeTruthy();

    cleanup();
    shown(data, "call-2");

    const json = screen.getByRole("button", { name: /^Data of / });

    expect(json.getAttribute("aria-label")).toBe("Data of builds_log: JSON");
    await user.click(json);
    expect(
        screen.getByText(/"steps": \[\s+"lint",\s+"test"\s+\]/).tagName
    ).toBe("PRE");
});

it("keeps every form within its bound, and says what it leaves out", async () => {
    const user = userEvent.setup();

    const wide = Object.fromEntries(
        Array.from({ length: 12 }, (_unused, index) => [`k${index}`, index])
    );

    const many: Json = Array.from({ length: 120 }, () => wide);

    expect(dataView(many)).toMatchObject({
        form: "table",
        total: 120,
        keys: 12,
    });

    const long = dataView({ nested: { text: "x".repeat(50_000) } });

    expect(long.form === "json" && long.text.length).toBe(DATA_BOUNDS.text);
    expect(long).toMatchObject({ cut: true });

    const cell = dataView([{ text: "y".repeat(1000) }]);

    expect(cell.form === "table" && cell.rows[0]?.[0]?.length).toBe(
        DATA_BOUNDS.cell + 1
    );

    // An empty list and a text are JSON text: there is no row and no key to draw.
    expect(dataView([])).toEqual({ form: "json", text: "[]", cut: false });
    expect(dataView("plain")).toMatchObject({ form: "json" });

    shown({ "call-1": many });
    await user.click(screen.getByRole("button", { name: /^Data of / }));

    expect(screen.getAllByRole("row")).toHaveLength(DATA_BOUNDS.rows + 1);
    expect(screen.getAllByRole("columnheader")).toHaveLength(
        DATA_BOUNDS.columns
    );
    expect(
        screen.getByText(
            "The first 50 of 120 rows. The first 8 of 12 columns. Copy has all of it."
        )
    ).toBeTruthy();
});

it("copies the whole value as JSON, also what the view leaves out", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());

    Object.defineProperty(navigator, "clipboard", {
        value: { writeText },
        configurable: true,
    });

    const many: Json = Array.from({ length: 120 }, (_unused, id) => ({ id }));

    shown({ "call-1": many });
    await user.click(
        screen.getByRole("button", {
            name: "Copy the data of builds_list as JSON",
        })
    );

    expect(writeText).toHaveBeenCalledWith(JSON.stringify(many, null, 2));
    expect(await screen.findByText("The data is copied")).toBeTruthy();
    // Copying does not open the data.
    expect(screen.queryByRole("table")).toBeNull();
});
