// Owns the inbox as a queue a person clears with keys: each thing that needs them one time, what failed first,
// then what waits too long, then the decisions by age. One entry has the focus and shows its whole context with
// its actions; `j` and `k` move, `a` approves, `d` denies, Enter opens the work, `e` its trace. An entry that was
// answered folds away, the next one takes the focus, and the count ticks. Nothing moves under the pointer
// without a short guard: an entry that just arrived cannot be answered by a press that was aimed elsewhere.
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Waits } from "@/components/age";
import { ApprovalBlock, ASK_DENY } from "@/components/approval";
import { InlineLink } from "@/components/list-states";
import { Line } from "@/components/markdown";
import { NeededBlock, useNeeds } from "@/components/needed";
import { ReasonActions, ReasonSaid, ReasonWord } from "@/components/reason";
import { ATTENTION } from "@/components/shell/status-line";
import { State } from "@/components/state";
import { who, WorkTitle } from "@/components/work-row";
import { type InboxCounts, type InboxItem } from "@/lib/api/inbox";
import { go, href, hrefOf, useUrlState } from "@/lib/route";
import { cn } from "@/lib/utils";
import { REASON_WORDS, reasonTone } from "@/lib/words/reasons";

/** How long an answered entry stays, folding away, and how long a list that just changed takes no press. */
const LEAVING = 700;

const SETTLING = 350;

/** The keys of the queue, as the list of shortcuts names them. */
export const QUEUE_KEYS = {
    next: "Next entry of the inbox",
    previous: "Previous entry of the inbox",
    approve: "Approve the focused Approval",
    deny: "Deny the focused Approval, with a reason",
    evidence: "Open the trace of the focused entry",
} as const;

/** The whole context of one entry with its actions. */
const Open = ({ item }: { item: InboxItem }) => {
    const { reason, need, row } = item;

    if (need?.kind === "approval")
        return (
            <ApprovalBlock
                approval={{ ...need.approval, ticketId: need.ticketId }}
                conversation={need.approval.conversation}
                elsewhere={need.approval.elsewhere}
            />
        );

    if (reason.kind === "unknown-outcome" || need === undefined)
        return (
            <div className="space-y-3">
                <ReasonSaid reason={reason} />
                {reason.detail !== undefined && (
                    <p className="max-w-measure text-base text-ink-2">
                        <Line text={reason.detail} />
                    </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                    <ReasonActions
                        reason={reason}
                        ticketId={row?.id}
                        title={item.title}
                        triggerId={item.triggerId}
                        decisionId={item.decisionId}
                    />
                    {reason.actions.includes("check") && (
                        <InlineLink href={href("work", item.id)}>
                            Review the call
                        </InlineLink>
                    )}
                </div>
            </div>
        );

    return <NeededBlock need={need} />;
};

/** One entry: closed it is two lines, open it is the whole question with its answer. */
const Entry = ({
    item,
    open,
    place,
    total,
    onFocus,
    onOpenWork,
    leaving,
}: {
    item: InboxItem;
    open: boolean;
    place: number;
    total: number;
    onFocus: () => void;
    onOpenWork: () => void;
    leaving: boolean;
}) => {
    const { reason } = item;
    const tone = reasonTone(reason);

    const onKey = (event: KeyboardEvent<HTMLLIElement>) => {
        // Enter on the entry itself opens its work. Enter on a button inside it presses that button.
        if (event.key === "Enter" && event.target === event.currentTarget) {
            event.preventDefault();
            onOpenWork();
        }
    };

    return (
        <li
            data-slot="inbox-entry"
            data-item={item.id}
            data-kind={reason.kind}
            data-group={reason.group}
            data-open={open ? "" : undefined}
            data-leaving={leaving ? "" : undefined}
            aria-current={open ? "true" : undefined}
            aria-label={`${REASON_WORDS[reason.kind]}: ${item.title}`}
            tabIndex={open ? 0 : -1}
            onKeyDown={onKey}
            onFocus={(event) => {
                if (event.target === event.currentTarget) onFocus();
            }}
            onClick={() => !open && onFocus()}
            className={cn(
                "group/entry relative scroll-mt-4 overflow-hidden border-b border-line outline-none last:border-0",
                leaving
                    ? "animate-leave"
                    : "animate-arrive transition-colors duration-(--base)",
                open ? "bg-surface" : "cursor-pointer hover:bg-hover",
                "focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-inset"
            )}
        >
            {/* The rail says which entry the keys act on, in the tone of what it is. */}
            <span
                aria-hidden="true"
                className={cn(
                    "absolute inset-y-0 left-0 w-0.5 transition-opacity",
                    tone === "fault" || tone === "late"
                        ? "bg-fault"
                        : "bg-signal",
                    open ? "opacity-100" : "opacity-0"
                )}
            />
            <div
                className={cn(
                    "min-w-0 px-4",
                    open ? "space-y-3 py-4" : "space-y-0.5 py-2.5"
                )}
            >
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    {open ? (
                        <ReasonWord reason={reason} />
                    ) : (
                        <State tone={tone} className="w-44 max-sm:w-auto">
                            {REASON_WORDS[reason.kind]}
                        </State>
                    )}
                    {!open && (
                        <span className="min-w-0 flex-1 truncate text-md font-medium">
                            <WorkTitle
                                title={item.title}
                                request={item.request}
                            />
                        </span>
                    )}
                    <span className="ml-auto flex shrink-0 items-baseline gap-2 text-xs text-ink-3">
                        {!open && (
                            <Waits since={reason.since} late={reason.late} />
                        )}
                        {open && (
                            <span>
                                {place} of {total}
                            </span>
                        )}
                    </span>
                </div>

                {open ? (
                    <>
                        <div className="min-w-0 space-y-0.5">
                            <h3 className="text-lg font-semibold break-words">
                                {item.type === "work" ? (
                                    <a
                                        href={href("work", item.id)}
                                        className="rounded-sm decoration-line-strong underline-offset-4 hover:underline"
                                    >
                                        <WorkTitle
                                            title={item.title}
                                            request={item.request}
                                        />
                                    </a>
                                ) : (
                                    <Line text={item.title} />
                                )}
                            </h3>
                            {item.request !== undefined &&
                                item.request.trim() !== item.title.trim() && (
                                    <p className="truncate font-mono text-sm text-ink-2">
                                        {item.request}
                                    </p>
                                )}
                            <p className="text-sm text-ink-3">
                                {item.type === "work"
                                    ? "Asked by "
                                    : "A message of "}
                                {who(item.actor, item.source)}
                                {item.type === "work" && (
                                    <>
                                        {" · "}
                                        <InlineLink
                                            href={href("work", item.id)}
                                            className="font-normal text-ink-2"
                                        >
                                            Open the work
                                        </InlineLink>
                                    </>
                                )}
                            </p>
                        </div>
                        <Open item={item} />
                    </>
                ) : (
                    <p className="truncate text-sm text-ink-2 sm:pl-[11.75rem]">
                        <Line text={reason.said} />
                    </p>
                )}
            </div>
        </li>
    );
};

/** The headline of the queue: what waits, in the words every screen uses, with a count that ticks. */
const Headline = ({ counts }: { counts: InboxCounts }) => (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="text-md font-medium">
            <span key={counts.total} className="inline-block animate-tick">
                {counts.total}
            </span>{" "}
            {counts.total === 1 ? "thing needs" : "things need"} you
        </h2>
        <p className="flex flex-wrap items-baseline gap-x-3 text-sm text-ink-2">
            {counts.failed > 0 && (
                <State tone="fault">{counts.failed} failed</State>
            )}
            {counts.late > 0 && <State tone="late">{counts.late} late</State>}
            {counts.decisions - counts.late > 0 && (
                <State tone="act">
                    {counts.decisions - counts.late} to decide
                </State>
            )}
        </p>
    </div>
);

/** The keys, one quiet line under the queue. A phone has no keys and no line. */
const Keys = () => (
    <p className="flex flex-wrap gap-x-4 gap-y-1 px-4 pt-2 text-xs text-ink-3 max-sm:hidden">
        {[
            ["j k", "move"],
            ["a", "approve"],
            ["d", "deny"],
            ["Enter", "open"],
            ["e", "trace"],
        ].map(([key, does]) => (
            <span key={key}>
                <kbd className="font-mono text-ink-2">{key}</kbd> {does}
            </span>
        ))}
    </p>
);

/** What needs a person, as a queue. With nothing in it, one calm line. */
export const Queue = ({
    items,
    counts,
}: {
    items: InboxItem[];
    counts: InboxCounts;
}) => {
    const [chosen, setChosen] = useUrlState("item", "", true);
    // What each piece of work needs, for an older haumea that does not send it with the entry.
    const needs = useNeeds();
    const list = useRef<HTMLOListElement>(null);
    // The entries that were answered and still fold away, by id.
    const [gone, setGone] = useState<InboxItem[]>([]);
    const [settling, setSettling] = useState(false);
    const before = useRef<InboxItem[]>(items);

    const focused = items.find((item) => item.id === chosen) ?? items[0];
    const index = focused === undefined ? -1 : items.indexOf(focused);

    useEffect(() => {
        const ids = new Set(items.map((item) => item.id));
        const known = new Set(before.current.map((item) => item.id));
        const left = before.current.filter((item) => !ids.has(item.id));
        const arrived = items.some((item) => !known.has(item.id));

        before.current = items;

        if (left.length > 0) {
            setGone((old) => [...old, ...left]);

            const timer = setTimeout(
                () =>
                    setGone((old) =>
                        old.filter(
                            (item) => !left.some((each) => each.id === item.id)
                        )
                    ),
                LEAVING
            );

            return () => clearTimeout(timer);
        }

        // An entry that arrived moved the others: for a moment no press counts, so a click aimed at the
        // entry that stood there before does not answer another one.
        if (arrived && known.size > 0) {
            setSettling(true);

            const timer = setTimeout(() => setSettling(false), SETTLING);

            return () => clearTimeout(timer);
        }

        return undefined;
    }, [items]);

    const focusAt = (next: number) => {
        const item = items[Math.min(Math.max(next, 0), items.length - 1)];

        if (item === undefined) return;

        setChosen(item.id);
        // The entry takes the focus when it is drawn open.
        requestAnimationFrame(() =>
            list.current
                ?.querySelector<HTMLElement>(
                    `[data-item="${CSS.escape(item.id)}"]`
                )
                ?.focus()
        );
    };

    const press = (action: "approve" | "deny") => {
        if (focused === undefined || settling) return;

        const button = list.current?.querySelector<HTMLButtonElement>(
            `[data-item="${CSS.escape(focused.id)}"] [data-action="${action}"]`
        );

        if (button === null || button === undefined || button.disabled) return;

        // Approve is the press of its button. Deny asks first: its button opens the question.
        if (action === "approve") button.click();
        else button.dispatchEvent(new Event(ASK_DENY, { bubbles: true }));
    };

    const active = items.length > 0;

    useShortcut(active ? "j" : null, () => focusAt(index + 1), {
        description: QUEUE_KEYS.next,
        repeat: true,
    });
    useShortcut(active ? "k" : null, () => focusAt(index - 1), {
        description: QUEUE_KEYS.previous,
        repeat: true,
    });
    useShortcut(active ? "a" : null, () => press("approve"), {
        description: QUEUE_KEYS.approve,
    });
    useShortcut(active ? "d" : null, () => press("deny"), {
        description: QUEUE_KEYS.deny,
    });
    useShortcut(
        active ? "e" : null,
        () =>
            focused?.type === "work" &&
            (location.hash = hrefOf({
                view: "work",
                path: [focused.id],
                query:
                    focused.reason.callId === undefined
                        ? {}
                        : { step: focused.reason.callId },
            })),
        { description: QUEUE_KEYS.evidence }
    );

    return (
        <section
            id={ATTENTION}
            tabIndex={-1}
            aria-label="Needs your decision"
            className="scroll-mt-6 space-y-2 outline-none"
        >
            {items.length + gone.length === 0 ? (
                <div className="flex items-baseline gap-3 border-y border-line px-4 py-3">
                    <State tone="done">Nothing needs you now.</State>
                    <span className="text-sm text-ink-3">
                        A tool call that wants an Approval, a question of an
                        agent and work that failed show here, with their answer.
                    </span>
                </div>
            ) : (
                <>
                    <Headline counts={counts} />
                    <ol
                        ref={list}
                        aria-label="Work that needs a decision"
                        data-settling={settling ? "" : undefined}
                        className="rounded-lg border border-line data-settling:[&_[data-action]]:pointer-events-none"
                    >
                        {[...items, ...gone].map((item) => (
                            <Entry
                                key={item.id}
                                item={
                                    item.need === undefined &&
                                    needs.get(item.id) !== undefined
                                        ? { ...item, need: needs.get(item.id) }
                                        : item
                                }
                                open={
                                    focused?.id === item.id &&
                                    !gone.includes(item)
                                }
                                leaving={gone.includes(item)}
                                place={items.indexOf(item) + 1}
                                total={items.length}
                                onFocus={() => setChosen(item.id)}
                                onOpenWork={() =>
                                    item.type === "work" && go("work", item.id)
                                }
                            />
                        ))}
                    </ol>
                    <Keys />
                </>
            )}
        </section>
    );
};
