// @vitest-environment jsdom
// Owns notification hosting and alert cancellation regression checks.
import "./popup-environment";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { Button } from "@/components/ui/button";
import { Confirm } from "@/components/ui/dialog";
import { Toaster, toast } from "@/components/ui/toast";

afterEach(() => {
    act(() => toast.dismiss());
    cleanup();
});

it("hosts the notices and their descriptions while a question is open", async () => {
    render(
        <>
            <Toaster />
            <Confirm
                open
                title="Review"
                confirm="Save"
                onConfirm={() => undefined}
            >
                It applies at once.
            </Confirm>
        </>
    );

    act(() => {
        toast.success("Saved", { description: "Revision 2" });
    });

    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(screen.getByText("Revision 2")).toBeTruthy();
    expect(screen.getByRole("region", { name: /Notifications/ })).toBeTruthy();

    act(() => toast.dismiss());

    await waitFor(() => expect(screen.queryByText("Saved")).toBeNull());
    expect(screen.getByRole("alertdialog", { name: "Review" })).toBeTruthy();
});

it("focuses the safe answer and cancels a question without confirming it", async () => {
    const user = userEvent.setup();
    let confirmed = 0;

    render(
        <Confirm
            trigger={<Button variant="danger" />}
            extra="Stop"
            title="Stop this work?"
            confirm="Stop the work"
            cancel="Keep it"
            onConfirm={() => {
                confirmed += 1;
            }}
        >
            The agent's run ends now.
        </Confirm>
    );

    const trigger = screen.getByRole("button", { name: "Stop" });

    await user.click(trigger);

    const cancel = await screen.findByRole("button", { name: "Keep it" });

    await waitFor(() => expect(document.activeElement).toBe(cancel));
    await user.click(cancel);

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
    expect(confirmed).toBe(0);
});
