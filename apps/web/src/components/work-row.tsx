// Owns the row of one piece of work in every list: its state as a dot and a word, a title a person reads, the
// latest thing known about it, who asked and when. The row is a link to the work.
import type { ReactNode } from "react";
import { Line } from "@/components/markdown";
import { Option } from "@/components/option-list";
import { State } from "@/components/state";
import { type TicketRow } from "@/lib/api";
import { ago, elapsed } from "@/lib/format";
import { cn } from "@/lib/utils";
import { REASON_WORDS, reasonTone } from "@/lib/words/reasons";
import { type StateFamily, waitingLine } from "@/lib/words/states";

/**
 * The title of a piece of work as a person reads it. A title that is the person's own message, such as a typed
 * command, is code: it is raw input, not a sentence haumea wrote.
 */
export const WorkTitle = ({
    title,
    request,
    className,
}: {
    title: string;
    request?: string | undefined;
    className?: string;
}) =>
    request !== undefined && request.trim() === title.trim() ? (
        <code className={cn("font-mono text-[0.93em]", className)}>
            {title}
        </code>
    ) : (
        <span className={className}>
            <Line text={title} />
        </span>
    );

/**
 * The mark and the word of a piece of work in a list: what failed and what asks read as that, from haumea's own
 * fact of why the work waits (`row.reason`); else its end, or who acts next.
 */
export const WorkState = ({
    row,
}: {
    row: Pick<TicketRow, "reason" | "ended" | "waiting">;
}) =>
    row.reason !== undefined && row.ended === undefined ? (
        <State tone={reasonTone(row.reason)}>
            {REASON_WORDS[row.reason.kind]}
        </State>
    ) : (
        <State
            {...(row.ended === undefined
                ? { family: "waits" as const, state: row.waiting.on }
                : { family: "ended" as const, state: row.ended.outcome })}
        />
    );

/** The state of a Ticket as one family and state: its end, or else who acts next. */
export const ticketState = (
    row: TicketRow
): { family: StateFamily; state: string } =>
    row.ended === undefined
        ? { family: "waits", state: row.waiting.on }
        : { family: "ended", state: row.ended.outcome };

/** What is known last about a Ticket, in one line: the tool that runs, what it waits for, or its latest Report. */
export const ticketLine = (row: TicketRow): string => {
    if (row.activity?.tool !== undefined)
        return `Running ${row.activity.tool.name} for ${elapsed(row.activity.tool.since)}`;

    // haumea's own sentence of why the work waits says more than the first words of the agent's Report.
    if (row.reason !== undefined && row.ended === undefined)
        return row.reason.kind === "question" && row.latest !== undefined
            ? row.latest.text
            : row.reason.said;

    if (row.open && row.waiting.on !== "worker")
        return waitingLine(row.waiting.action);

    return (
        row.latest?.text ?? (row.open ? waitingLine(row.waiting.action) : "")
    );
};

/**
 * The frame of a row: a state column, a title with one line under it, and a meta column. Lists of other things
 * than Tickets use it too, so every list of the dashboard reads the same way.
 */
export const Row = ({
    href,
    state,
    title,
    line,
    meta,
    selected = false,
    whole = false,
    actions,
    name,
    className,
}: {
    /** What the row is of, such as a Ticket's id: the keys of a list find the row by it. */
    name?: string | undefined;
    /** Where the row goes. Without one the row is text. */
    href?: string | undefined;
    state: ReactNode;
    title: ReactNode;
    line?: ReactNode;
    /** Who and when, at the right. */
    meta?: ReactNode;
    selected?: boolean;
    /** Shows the line under the title whole. A reason or an error is the content: it is not cut. */
    whole?: boolean;
    /** Controls of the row. They are outside the link. */
    actions?: ReactNode;
    className?: string;
}) => {
    const body = (
        <>
            <span className="w-40 shrink-0 pt-0.5 max-sm:w-full">{state}</span>
            <span className="min-w-0 flex-1">
                <span className="block truncate text-md font-medium text-ink">
                    {title}
                </span>
                {line !== undefined && line !== "" && (
                    <span
                        className={cn(
                            "block text-sm text-ink-2",
                            whole ? "break-words" : "truncate"
                        )}
                    >
                        {line}
                    </span>
                )}
            </span>
            {meta !== undefined && (
                <span className="shrink-0 pt-0.5 text-right text-xs whitespace-nowrap text-ink-3 max-sm:hidden">
                    {meta}
                </span>
            )}
        </>
    );

    const frame =
        "flex min-w-0 flex-1 items-start gap-x-3 gap-y-0.5 py-2.5 max-sm:flex-wrap";

    // A row is as wide as its list and never wider: a long line is cut, it does not push the page sideways.

    return (
        <li
            data-slot="row"
            data-work={name}
            data-selected={selected ? "" : undefined}
            className={cn(
                // On a phone the controls of a row stand under its text: beside it they would squeeze the text.
                "group/row relative flex max-w-full min-w-0 animate-arrive items-start gap-2 overflow-hidden border-b border-line px-2 transition-colors last:border-0 hover:bg-hover data-selected:bg-hover max-sm:flex-col max-sm:gap-0",
                className
            )}
        >
            {selected && (
                <span
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 w-0.5 bg-signal"
                />
            )}
            {href === undefined ? (
                <div className={frame}>{body}</div>
            ) : (
                <a
                    href={href}
                    aria-current={selected ? "true" : undefined}
                    className={cn(frame, "rounded-sm outline-offset-0")}
                >
                    {body}
                </a>
            )}
            {actions !== undefined && actions !== false && actions !== null && (
                <div
                    data-slot="row-actions"
                    className="flex shrink-0 items-center gap-1.5 self-center py-1.5 max-sm:self-start max-sm:pt-0 max-sm:pb-2.5"
                >
                    {actions}
                </div>
            )}
        </li>
    );
};

/** Who a row is from: the person or the sender, and the Source when it says more than the sender's name. */
export const who = (
    actor: string | undefined,
    source: string | undefined
): string =>
    [actor, source === actor ? undefined : source]
        .filter((part) => part !== undefined && part !== "")
        .join(" · ");

/** The meta column of a row: who, and when. */
export const RowMeta = ({
    actor,
    source,
    at,
}: {
    actor?: string | undefined;
    source?: string | undefined;
    at: string | number | undefined;
}) => (
    <>
        <span className="block">{who(actor, source)}</span>
        <span className="block tabular-nums">{ago(at)}</span>
    </>
);

/** The list that rows stand in. */
export const RowList = ({
    children,
    className,
    "aria-label": label,
}: {
    children: ReactNode;
    className?: string;
    "aria-label"?: string;
}) => (
    <ul aria-label={label} className={cn("min-w-0", className)}>
        {children}
    </ul>
);

/**
 * For work that took more than one request: how many, and the newest one. The title of such work is its first
 * request, and the line under it tells of the newest: without this a row reads as one request with a wrong result.
 */
export const Requests = ({
    requests,
    last,
}: {
    requests: number | undefined;
    last: string | undefined;
}) =>
    requests === undefined || requests < 2 ? null : (
        <span className="text-ink-3">
            {requests} requests
            {last !== undefined && (
                <>
                    {" · last: "}
                    <code className="font-mono text-[0.93em]">
                        {last.length > 60 ? `${last.slice(0, 60)}…` : last}
                    </code>
                </>
            )}
            {" → "}
        </span>
    );

/** What one Ticket's row holds: its state, its title, its latest line, who and when. */
const workParts = (row: TicketRow) => {
    const line = ticketLine(row);

    return {
        state: (
            <span className="flex flex-col gap-0.5">
                <WorkState row={row} />
                {row.uncertain > 0 &&
                    row.reason?.kind !== "unknown-outcome" && (
                        <State tone="fault">
                            {row.uncertain} unchecked call
                            {row.uncertain === 1 ? "" : "s"}
                        </State>
                    )}
            </span>
        ),
        title: <WorkTitle title={row.title} request={row.request} />,
        line:
            line === "" && (row.requests ?? 1) < 2 ? undefined : (
                <>
                    <Requests requests={row.requests} last={row.lastRequest} />
                    <Line text={line} />
                </>
            ),
        meta: (
            <RowMeta
                actor={row.actor}
                source={row.source}
                at={row.ended?.at ?? row.latest?.at ?? row.started}
            />
        ),
    };
};

/** One Ticket as a row. */
export const WorkRow = ({
    row,
    href,
    selected,
}: {
    row: TicketRow;
    href: string;
    selected?: boolean;
}) => (
    <Row
        href={href}
        name={row.id}
        selected={selected ?? false}
        {...workParts(row)}
    />
);

/**
 * One Ticket as an option of a list that is one tab stop (`OptionList`, ui-sdk's listbox): the arrow keys move
 * between the rows, and Enter or a press follows the row's link. It reads as `WorkRow` does.
 */
export const WorkOption = ({
    row,
    href,
    selected = false,
    preview,
}: {
    row: TicketRow;
    href: string;
    selected?: boolean;
    /** What shows beside the title on a pause of the pointer: the story of the work. */
    preview?: (title: ReactNode) => ReactNode;
}) => {
    const parts = workParts(row);

    return (
        <Option
            value={row.id}
            text={row.title}
            href={href}
            className={cn(
                "group/row relative flex max-w-full min-w-0 items-start gap-x-3 gap-y-0.5 overflow-hidden rounded-none border-b border-line px-2 py-2.5 last:border-0 max-sm:flex-wrap",
                selected && "bg-hover"
            )}
        >
            <span
                data-slot="row"
                data-work={row.id}
                data-selected={selected ? "" : undefined}
                className="contents"
            >
                {selected && (
                    <span
                        aria-hidden="true"
                        className="absolute inset-y-0 left-0 w-0.5 bg-signal"
                    />
                )}
                <span className="w-40 shrink-0 pt-0.5 max-sm:w-full">
                    {parts.state}
                </span>
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-md font-medium text-ink">
                        {preview === undefined
                            ? parts.title
                            : preview(parts.title)}
                    </span>
                    {parts.line !== undefined && (
                        <span className="block truncate text-sm text-ink-2">
                            {parts.line}
                        </span>
                    )}
                </span>
                <span className="shrink-0 pt-0.5 text-right text-xs whitespace-nowrap text-ink-3 max-sm:hidden">
                    {parts.meta}
                </span>
            </span>
        </Option>
    );
};
