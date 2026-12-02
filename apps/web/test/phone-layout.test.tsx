// @vitest-environment jsdom
// Owns the checks of the layout on a phone (B02 of the dashboard review: the navigation and the pages clipped
// content at 390 px). jsdom has no layout, so the checks read the rules that keep a page inside the screen: the
// shell's column, each page's own column, and that everything that can be wider than a phone (code, a table, a
// row of tabs) scrolls inside itself or wraps, on every destination.
import "./popup-environment";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Row, RowList } from "@/components/work-row";
import { PHONE } from "@/lib/use-media";
import { closeApps, openApp } from "./support/app";
import { bareTicket, mount, workingTicket } from "./support/dashboard";

afterEach(() => {
    cleanup();
    closeApps();
    vi.unstubAllGlobals();
});

/** The width of a phone held upright, in CSS pixels. */
const PHONE_WIDTH = 390;

/** A screen on which only the phone's media query holds. */
const onPhone = () =>
    vi.stubGlobal("matchMedia", (query: string) =>
        Object.assign(new EventTarget(), {
            matches: query === PHONE,
            media: query,
        })
    );

const classesOf = (element: Element): string[] =>
    (element.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

const hasAncestor = (element: Element, rule: RegExp, within: Element) => {
    for (
        let node: Element | null = element;
        node !== null && node !== within.parentElement;
        node = node.parentElement
    )
        if (classesOf(node).some((name) => rule.test(name))) return true;

    return false;
};

// A width that holds on every screen: a class with no breakpoint before it.
const FIXED = /^(?:min-w|w)-(?:\[(\d+)px\]|(\d+))$/;

/** The widths in pixels that the classes of the element fix or demand, on a phone too. */
const fixedWidths = (element: Element): number[] =>
    classesOf(element).flatMap((name) => {
        const [, pixels, steps] = FIXED.exec(name) ?? [];

        if (pixels !== undefined) return [Number(pixels)];

        // Tailwind's scale: one step is 4 px.
        return steps === undefined ? [] : [Number(steps) * 4];
    });

const SCROLLS_SIDEWAYS = /^overflow-(?:x-)?auto$/;

const DESTINATIONS = [
    "#overview",
    "#work",
    "#work/k-1",
    "#work/activity",
    "#ask",
    "#policy/work",
    "#policy/tools",
    "#policy/people",
    "#settings/sources",
    "#settings/tools",
    "#settings/models",
] as const;

it.each(DESTINATIONS)(
    "keeps %s inside the width of a phone: one column, and wide content scrolls inside itself",
    async (hash) => {
        onPhone();
        openApp(hash, {
            "/api/ticket?id=k-1": {
                ...bareTicket(workingTicket()),
                history: [
                    {
                        role: "assistant",
                        parts: [
                            {
                                type: "call",
                                id: "c1",
                                name: "builds_log",
                                text: `{"text":"${"wide".repeat(80)}"}`,
                            },
                        ],
                    },
                ],
            },
        });

        const main = await screen.findByRole("main");

        await waitFor(() =>
            expect(main.querySelector("h1, h2, [role=log]")).not.toBeNull()
        );

        // The shell: the bar of the destinations is under the page, and the page may shrink to the screen.
        const shell = main.closest(".h-dvh");

        expect(classesOf(shell!)).toContain("max-sm:flex-col");
        expect(classesOf(main.parentElement!)).toContain("min-w-0");
        expect(classesOf(main)).toContain("overflow-y-auto");
        expect(
            classesOf(screen.getByRole("navigation", { name: "Destinations" }))
        ).toContain("max-sm:order-last");

        // Nothing demands more width than the phone has.
        for (const element of main.querySelectorAll("*"))
            for (const width of fixedWidths(element))
                expect(
                    width,
                    `${element.tagName} ${element.getAttribute("class")}`
                ).toBeLessThanOrEqual(PHONE_WIDTH - 32);

        // Code wraps or scrolls inside itself; a table and a row of tabs scroll inside themselves.
        for (const code of main.querySelectorAll("pre"))
            expect(
                classesOf(code).some(
                    (name) =>
                        SCROLLS_SIDEWAYS.test(name) ||
                        name === "whitespace-pre-wrap"
                ),
                code.getAttribute("class") ?? ""
            ).toBe(true);

        for (const wide of main.querySelectorAll("table, [role=tablist]"))
            expect(
                hasAncestor(wide, SCROLLS_SIDEWAYS, main),
                `${wide.tagName} ${wide.getAttribute("class")}`
            ).toBe(true);
    }
);

it("puts the controls of a row under its text on a phone", () => {
    mount(
        <RowList aria-label="Paused">
            <Row
                state="paused"
                title="Send a message"
                line="HTTP 503 from the chat. The next try is in 4 minutes, and this line is long."
                actions={<button type="button">Retry</button>}
            />
        </RowList>
    );

    const row = within(screen.getByRole("list", { name: "Paused" })).getByRole(
        "listitem"
    );

    expect(classesOf(row)).toContain("max-sm:flex-col");

    const actions = row.querySelector("[data-slot=row-actions]");

    // Under the text, at its start: not squeezed beside it.
    expect(classesOf(actions!)).toContain("max-sm:self-start");
    expect(within(row).getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(row.lastElementChild).toBe(actions);
});
