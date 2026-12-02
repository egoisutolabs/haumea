// @vitest-environment jsdom
// Owns checks of the Lessons tab: where each Lesson came from, and a removal that a person confirms and can
// take back.
import "./popup-environment";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "@/components/ui/toast";
import { LessonsTab } from "@/views/settings/lessons-tab";
import { clearClients, mount, stubApi } from "./support/dashboard";

afterEach(() => {
    toast.dismiss();
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
});

const lesson = {
    id: "l-1",
    text: "The staging job of checkout is checkout-stg-deploy.",
    source: "teams",
    ticketId: "k-teams:42",
    by: "Ada",
    at: Date.now() - 2 * 60 * 60_000,
};

const done = () => Response.json({ done: true });

it("shows each Lesson with the work it came from as a link, who asked, when, and how full the Lessons are", async () => {
    stubApi({ "/api/lessons": { lessons: [lesson], limit: 60 } });
    mount(<LessonsTab />);

    const row = within(
        await screen.findByRole("list", { name: "Lessons" })
    ).getByRole("listitem");

    expect(
        within(row).getByText(
            "The staging job of checkout is checkout-stg-deploy."
        )
    ).toBeTruthy();
    expect(
        within(row)
            .getByRole("link", { name: "the work Ada asked for on teams" })
            .getAttribute("href")
    ).toBe(`#work/${encodeURIComponent("k-teams:42")}`);
    expect(row.textContent).toContain("kept 2 h ago");
    expect(row.textContent).toContain("every agent reads it, on every Source");

    const kept = screen.getByRole("meter", { name: "Lessons kept" });

    expect(kept.getAttribute("aria-valuenow")).toBe("1");
    expect(kept.getAttribute("aria-valuemax")).toBe("60");
});

it("removes a Lesson only after a confirmation, and brings it back with Undo", async () => {
    const asked = stubApi(
        { "/api/lessons": { lessons: [lesson], limit: 60 } },
        {
            "/api/lesson/set-aside?id=l-1": done,
            "/api/lesson/restore?id=l-1": done,
        }
    );

    const user = userEvent.setup();

    mount(<LessonsTab />);
    await user.click(
        await screen.findByRole("button", { name: "Remove the Lesson l-1" })
    );

    // The question says what the removal does and that it can be taken back; nothing is sent yet.
    const question = await screen.findByRole("alertdialog");

    expect(question.textContent).toContain("You can bring it back with Undo");
    expect(asked.some((entry) => entry.method === "POST")).toBe(false);

    await user.click(
        within(question).getByRole("button", { name: "Remove the Lesson" })
    );
    await waitFor(() =>
        expect(asked.map((entry) => entry.path)).toContain(
            "/api/lesson/set-aside?id=l-1"
        )
    );
    expect(await screen.findByText("The Lesson is removed")).toBeTruthy();

    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() =>
        expect(asked.map((entry) => entry.path)).toContain(
            "/api/lesson/restore?id=l-1"
        )
    );
    expect(await screen.findByText("The Lesson is back")).toBeTruthy();
});

it("keeps the Lesson when the person answers Keep it, and says why when haumea cannot bring one back", async () => {
    const asked = stubApi(
        { "/api/lessons": { lessons: [lesson], limit: 60 } },
        {
            "/api/lesson/set-aside?id=l-1": done,
            "/api/lesson/restore?id=l-1": () =>
                Response.json({
                    done: false,
                    why: "The Lessons are full. Remove one, then bring this one back.",
                }),
        }
    );

    const user = userEvent.setup();

    mount(<LessonsTab />);
    await user.click(
        await screen.findByRole("button", { name: "Remove the Lesson l-1" })
    );
    await user.click(await screen.findByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(asked.some((entry) => entry.method === "POST")).toBe(false);

    await user.click(
        screen.getByRole("button", { name: "Remove the Lesson l-1" })
    );
    await user.click(
        await screen.findByRole("button", { name: "Remove the Lesson" })
    );
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(
        await screen.findByText(
            "The Lessons are full. Remove one, then bring this one back."
        )
    ).toBeTruthy();
});
