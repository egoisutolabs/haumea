// Owns what a person can do to a piece of work from its page: answer what it waits for, add a note, ask for its
// status, retry it, stop it, and mark a call with an unknown outcome as checked. An action that haumea would
// refuse now is not offered: the page reads from haumea which ones apply.
import { MessageSquare, RefreshCw, Send, Square } from "lucide-react";
import { useState } from "react";
import { State } from "@/components/state";
import { Button } from "@/components/ui/button";
import { Confirm } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Toolbar, ToolbarButton } from "@/components/ui/toolbar";
import { Code } from "@/components/ui/kbd";
import { type useAction } from "@/components/use-action";
import { api, type TicketDetail } from "@/lib/api";
import { ago } from "@/lib/format";

type Act = ReturnType<typeof useAction>;

/** Says that a person looked at the system a call may have changed. */
export const CheckedButton = ({
    ticketId,
    callId,
    act,
    className,
}: {
    ticketId: string;
    callId: string;
    act: Act;
    className?: string;
}) => (
    <Button
        size="sm"
        disabled={act.isPending}
        {...(className === undefined ? {} : { className })}
        onClick={() =>
            act.mutate({
                run: () => api.checked(ticketId, callId),
                done: "Marked as checked",
            })
        }
    >
        I checked it
    </Button>
);

/** Starts a new attempt at the work. Offered only when haumea would take it (`can.retry` of the row). */
export const RetryButton = ({
    id,
    act,
    bar = false,
}: {
    id: string;
    act: Act;
    /** The button stands in a toolbar: the arrow keys reach it. */
    bar?: boolean;
}) => {
    const Part = bar ? ToolbarButton : Button;

    return (
        <Part
            disabled={act.isPending}
            onClick={() =>
                act.mutate({
                    run: () => api.retry(id),
                    done: "A new attempt starts",
                })
            }
        >
            <RefreshCw /> Retry
        </Part>
    );
};

/** Lists the tool calls whose outcome nobody knows, and lets a person mark each as checked. */
export const UncertainCalls = ({
    ticket,
    act,
}: {
    ticket: TicketDetail["ticket"];
    act: Act;
}) => (
    <div className="space-y-2 border-l-2 border-fault pl-3">
        <State tone="fault">Tool calls with an unknown outcome</State>
        <p className="text-sm text-ink-2">
            They were cut while they ran, so they may have taken effect. Check
            each system before anyone repeats them.
        </p>
        <ul className="space-y-1">
            {(ticket.uncertain ?? [])
                .filter((entry) => entry.checkedAt === undefined)
                .map((entry) => (
                    <li
                        key={entry.callId}
                        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
                    >
                        <Code>{entry.tool}</Code>
                        <span className="text-ink-3">{ago(entry.at)}</span>
                        <CheckedButton
                            ticketId={ticket.id}
                            callId={entry.callId}
                            act={act}
                            className="ml-auto"
                        />
                    </li>
                ))}
        </ul>
    </div>
);

/** Adds a note for the agent. A note is a fact: it gives the agent no permission. */
export const AddNote = ({ id, act }: { id: string; act: Act }) => {
    const [note, setNote] = useState("");

    return (
        <form
            className="flex min-w-0 gap-2"
            onSubmit={(event) => {
                event.preventDefault();

                if (note.trim() === "" || act.isPending) return;

                act.mutate({
                    run: () => api.note(id, note.trim()),
                    done: "The agent gets the note",
                });
                setNote("");
            }}
        >
            <Input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                aria-label="A note for the agent"
                placeholder="Add a note: a fact for the agent. It gives no permission."
            />
            <Button
                type="submit"
                disabled={note.trim() === "" || act.isPending}
                aria-label="Send note"
            >
                <Send /> Add
            </Button>
        </form>
    );
};

/**
 * The actions of an open piece of work. Retry and Ask for status show only when haumea would take them (`can` of
 * the row); Stop applies to every open work. The note stands under the trace (`AddNote`).
 */
export const WorkActions = ({
    data,
    act,
    shown = [],
}: {
    data: TicketDetail;
    act: Act;
    /** The actions that the block above already offers (`reason.actions`): they are not offered twice. */
    shown?: readonly string[] | undefined;
}) => {
    const { row } = data;
    const id = row.id;
    const retry = row.can?.retry === true && !shown.includes("retry");
    const stop = !shown.includes("stop");

    if (!retry && !stop && row.can?.status !== true) return null;

    return (
        <div className="space-y-3">
            <Toolbar aria-label="Actions on this work">
                {retry && <RetryButton id={id} act={act} bar />}
                {row.can?.status === true && (
                    <ToolbarButton
                        disabled={act.isPending}
                        onClick={() =>
                            act.mutate({
                                run: () => api.status(id),
                                done: "Asked the agent for its status",
                            })
                        }
                    >
                        <MessageSquare /> Ask for status
                    </ToolbarButton>
                )}
                {stop && (
                    <Confirm
                        trigger={<ToolbarButton variant="danger" />}
                        extra={
                            <>
                                <Square /> Stop work
                            </>
                        }
                        title={`Stop "${row.title}"?`}
                        confirm="Stop the work"
                        cancel="Keep it"
                        onConfirm={() =>
                            act.mutate({
                                run: () => api.stop(id),
                                done: "Stopped",
                            })
                        }
                    >
                        The agent's run ends now and the work ends as stopped by
                        a person. A tool call that runs at this moment may still
                        take effect.
                    </Confirm>
                )}
                {row.can !== undefined &&
                    !row.can.retry &&
                    !row.can.status &&
                    shown.length === 0 && (
                        <span className="text-xs text-ink-3">
                            Retry shows when the work is blocked or failed; Ask
                            for status when the agent waits.
                        </span>
                    )}
            </Toolbar>
        </div>
    );
};
