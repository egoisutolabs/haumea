// @vitest-environment jsdom
// Owns checks of the first read of every view: a skeleton while it runs, and one quiet line with Retry when it
// fails, never a blank area and never the error of a library.
import "./popup-environment";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkDetail } from "@/components/work/detail";
import { read, act as post } from "@/lib/api/request";
import { parseRoute } from "@/lib/route";
import { Ask } from "@/views/ask";
import { Overview } from "@/views/overview";
import { Outcomes } from "@/views/overview/outcomes";
import { PinnedPanels } from "@/views/overview/panels";
import { ModelUsage } from "@/views/overview/usage";
import { Policy } from "@/views/policy";
import { SettingsView } from "@/views/settings";
import { LessonsTab } from "@/views/settings/lessons-tab";
import { PluginsTab } from "@/views/settings/plugins-tab";
import { Work } from "@/views/work";
import { Activity } from "@/views/work/activity";
import { clearClients, failed, mount, stubApi } from "./support/dashboard";

afterEach(() => {
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
});

/** Each view, the words of its failure line, and the label of its skeleton. A view with two reads has two. */
const VIEWS: [string, ReactNode, string[]][] = [
    [
        "Overview",
        <Overview key="v" route={parseRoute("#overview")} />,
        ["the Overview"],
    ],
    [
        "Overview, recent outcomes",
        <Outcomes key="v" />,
        ["the recent outcomes"],
    ],
    ["Overview, model usage", <ModelUsage key="v" />, ["the model usage"]],
    [
        "Overview, Recovery",
        <Overview key="v" route={parseRoute("#overview/recovery")} />,
        ["the queued work", "the messages that did not go out"],
    ],
    ["Work", <Work key="v" route={parseRoute("#work")} />, ["the work"]],
    ["Work, Activity", <Activity key="v" />, ["the activity"]],
    ["Work, one piece of work", <WorkDetail key="v" id="k-1" />, ["this work"]],
    [
        "Policy",
        <Policy key="v" route={parseRoute("#policy")} />,
        ["the Policy"],
    ],
    [
        "Settings",
        <SettingsView key="v" route={parseRoute("#settings")} />,
        ["the settings"],
    ],
    ["Settings, Plugins", <PluginsTab key="v" />, ["the plugins"]],
    ["Settings, Lessons", <LessonsTab key="v" />, ["the Lessons"]],
    ["Ask, a conversation", <Ask key="v" id="c1" />, ["this conversation"]],
];

describe.each(VIEWS)("%s", (_name, view, reads) => {
    it("shows a skeleton while its first read runs", () => {
        vi.stubGlobal("fetch", () => new Promise(() => undefined));
        mount(view);

        for (const what of reads)
            expect(screen.getByLabelText(`Reading ${what}`)).toBeTruthy();

        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("shows one line with Retry when haumea fails the read", async () => {
        // Ask reads its state and its list first: those answer, so the conversation's own read is the one
        // that fails.
        const asked = stubApi({
            "/api/ask": { enabled: true },
            "/api/ask/conversations": [],
        });

        const user = userEvent.setup();

        mount(view);

        for (const what of reads) {
            const line = await screen.findByText(
                `Could not read ${what}. haumea could not answer this request. The cause is in its log.`
            );

            expect(line.closest("[role=alert]")).toBeTruthy();
        }

        expect(screen.queryByLabelText(/^Reading /)).toBeNull();

        // The page shows a sentence, not the error of the request.
        expect(document.body.textContent).not.toMatch(
            /Error|Unexpected|500|undefined/
        );

        const before = asked.length;
        const retry = screen.getAllByRole("button", { name: "Retry" });

        expect(retry).toHaveLength(reads.length);
        await user.click(retry[0]!);
        await waitFor(() => expect(asked.length).toBeGreaterThan(before));
    });
});

it("says haumea is gone, in Ask, when the server does not answer at all", async () => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
            throw new TypeError("Failed to fetch");
        })
    );
    mount(<Ask id={undefined} />);
    expect((await screen.findByRole("alert")).textContent).toContain(
        "Could not read Ask. haumea does not answer. Check that it still runs."
    );
    expect(document.body.textContent).not.toContain("Failed to fetch");
});

it("shows the failure of the plugin panels' read on the Overview, not an empty place", async () => {
    stubApi({});
    mount(<PinnedPanels />);
    expect((await screen.findByRole("alert")).textContent).toContain(
        "Could not read the plugin panels."
    );
});

it("turns every failed request into a sentence a person can act on", async () => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async (path: string) => {
            if (path === "/gone") throw new TypeError("Failed to fetch");

            if (path === "/proxy") return new Response("", { status: 502 });

            if (path === "/html") return new Response("<html>");

            return failed();
        })
    );

    await expect(read("/gone")).rejects.toThrow(
        "haumea does not answer. Check that it still runs."
    );
    await expect(read("/proxy")).rejects.toThrow(
        "haumea does not answer. Check that it still runs."
    );
    await expect(read("/failed")).rejects.toThrow(
        "haumea could not answer this request. The cause is in its log."
    );
    await expect(read("/html")).rejects.toThrow(
        "haumea could not answer this request. The cause is in its log."
    );

    // An action never rejects: its caller always has a result to show.
    expect(await post("/gone")).toEqual({
        done: false,
        why: "haumea does not answer. Check that it still runs.",
    });
    expect(await post("/failed")).toEqual({
        done: false,
        why: "The request failed. The cause is in haumea's log.",
    });
    expect(await post("/html")).toEqual({
        done: false,
        why: "haumea could not answer this request. The cause is in its log.",
    });
});

it("shows the failure of the conversation list's read in the list, with its own Retry", async () => {
    stubApi({ "/api/ask": { enabled: true } });
    mount(<Ask id={undefined} />);
    expect((await screen.findByRole("alert")).textContent).toContain(
        "Could not read the conversations."
    );
});
