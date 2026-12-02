// @vitest-environment jsdom
// Owns keyboard and focus regression checks for dashboard popups.
import "./popup-environment";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogTrigger,
    DialogContent,
    DialogTitle,
} from "@/components/ui/dialog";
import { Palette } from "./palette-fixture";

afterEach(cleanup);

describe("dashboard popup keyboard behavior", () => {
    it("opens a dialog, traps focus, closes on Escape, and returns focus", async () => {
        const user = userEvent.setup();
        render(
            <Dialog>
                <DialogTrigger render={<Button />}>Edit</DialogTrigger>
                <DialogContent>
                    <DialogTitle>Edit a note</DialogTitle>
                    <input aria-label="Note" />
                </DialogContent>
            </Dialog>
        );
        const trigger = screen.getByRole("button", { name: "Edit" });
        await user.click(trigger);
        await screen.findByRole("dialog", { name: "Edit a note" });
        await waitFor(() =>
            expect(document.activeElement).toBe(
                screen.getByRole("textbox", { name: "Note" })
            )
        );
        await user.tab();
        expect(document.activeElement).toBe(
            screen.getByRole("button", { name: "Close" })
        );
        await user.tab();
        expect(document.activeElement).toBe(
            screen.getByRole("textbox", { name: "Note" })
        );
        await user.keyboard("{Escape}");
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(document.activeElement).toBe(trigger);
        await user.click(trigger);
        await user.click(await screen.findByRole("button", { name: "Close" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(document.activeElement).toBe(trigger);
    });

    it("picks a command with arrows and Enter while focus stays in search", async () => {
        const user = userEvent.setup();
        const pick = vi.fn();
        render(<Palette pick={pick} />);
        const trigger = screen.getByRole("button", { name: "Go to" });
        await user.click(trigger);
        const search = await screen.findByRole("combobox");
        await waitFor(() => expect(document.activeElement).toBe(search));
        await user.keyboard("{ArrowDown}");
        const selected = screen.getByRole("option", { name: "Tickets" });
        expect(search.getAttribute("aria-activedescendant")).toBe(selected.id);
        expect(document.activeElement).toBe(search);
        await user.keyboard("{Enter}");
        expect(pick).toHaveBeenCalledExactlyOnceWith("tickets");
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(document.activeElement).toBe(trigger);
    });

    it("searches command values, clears the query with Escape, then closes", async () => {
        const user = userEvent.setup();
        render(<Palette pick={vi.fn()} />);
        const trigger = screen.getByRole("button", { name: "Go to" });
        await user.click(trigger);
        const search = await screen.findByRole("combobox");
        await user.type(search, "work");
        expect(screen.getByRole("option", { name: "Tickets" })).toBeTruthy();
        expect(screen.queryByRole("option", { name: "Overview" })).toBeNull();
        await user.keyboard("{Escape}");
        expect(screen.getByRole("dialog")).toBeTruthy();
        expect(screen.getByRole("option", { name: "Overview" })).toBeTruthy();
        await user.keyboard("{Escape}");
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(document.activeElement).toBe(trigger);
    });
});
