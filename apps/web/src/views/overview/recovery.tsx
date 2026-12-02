// Owns Recovery, the sub-view of the Overview for work that did not go through: each piece of queued work that
// waits, keeps failing or is paused, and each message that did not go out, with the work it is for, what it
// tried, when it tries next and its error, and the retry of one item or of all paused ones.
import { Play, RotateCw } from "lucide-react";
import { type ReactNode } from "react";
import { Hint } from "@/components/hint";
import { EmptyLine, FirstRead, InlineLink } from "@/components/list-states";
import { Line } from "@/components/markdown";
import { Section } from "@/components/page";
import { State } from "@/components/state";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { Row, RowList } from "@/components/work-row";
import { api } from "@/lib/api";
import { type QueuedWork, type StuckMessageView } from "@/lib/api/recovery";
import { clock, span } from "@/lib/format";
import { href } from "@/lib/route";
import { stateWord } from "@/lib/words/states";
import { Items } from "@/views/overview/recovery/items";
import { useRecovery } from "@/views/overview/recovery/use-recovery";

/** When haumea tries an item next, in words, with the time of the clock. */
const nextTry = (
    row: { due?: number; attempts: number },
    paused: boolean,
    now: number
): string => {
    if (paused) return "Paused: haumea does not try it again by itself.";

    if (row.due === undefined) return "";

    const again = row.attempts > 0 ? "Tries again" : "Runs";

    return row.due <= now
        ? `${again} now.`
        : `${again} in ${span(row.due - now)}, at ${clock(row.due)}.`;
};

const tries = (attempts: number): string =>
    `${attempts} failed ${attempts === 1 ? "try" : "tries"}`;

/** The last error of an item, whole and as code. A person reads it to know what to repair. */
const Fault = ({ text }: { text: string }) =>
    text === "" ? null : (
        <code className="block font-mono text-xs break-words whitespace-pre-wrap text-fault">
            {text}
        </code>
    );

/** The work an item is for, as a link to it. */
const ForWork = ({
    ticketId,
    title,
}: {
    ticketId: string | undefined;
    title: string | undefined;
}) =>
    ticketId === undefined ? null : (
        <span className="block">
            For{" "}
            <InlineLink href={href("work", ticketId)} className="font-normal">
                {title ?? "its piece of work"}
            </InlineLink>
        </span>
    );

/** The lines under the title of an item. Each is a line of its own, so a phone shows them stacked. */
const Lines = ({ children }: { children: ReactNode }) => (
    <span className="block space-y-0.5 whitespace-normal">{children}</span>
);

/** The button that runs one item again. */
const RetryOne = ({
    name,
    act,
    run,
}: {
    /** What the item is, for the button's name: "the message to ci". */
    name: string;
    act: ReturnType<typeof useAction>;
    run: () => ReturnType<typeof api.retryEffect>;
}) => (
    <Button
        size="sm"
        aria-label={`Retry ${name}`}
        disabled={act.isPending}
        onClick={() => act.mutate({ run, done: "It runs again now" })}
    >
        <RotateCw /> Retry
    </Button>
);

const Queued = ({
    rows,
    now,
    act,
}: {
    rows: QueuedWork[];
    now: number;
    act: ReturnType<typeof useAction>;
}) => (
    <RowList aria-label="Queued work">
        {rows.map((row) => {
            const what = stateWord("effect", row.kind);

            return (
                <Row
                    key={`${row.kind}:${row.key}`}
                    whole
                    state={<State family="queued" state={row.state} />}
                    title={
                        <>
                            <Hint text={`Kind: ${row.kind}`}>{what}</Hint>
                            {row.to !== undefined && (
                                <span className="text-ink-2"> to {row.to}</span>
                            )}
                        </>
                    }
                    line={
                        <Lines>
                            <ForWork
                                ticketId={row.ticketId}
                                title={row.title}
                            />
                            {row.text !== undefined && (
                                <span className="block text-ink">
                                    <Line text={row.text} />
                                </span>
                            )}
                            <span className="block">
                                {row.attempts > 0 && `${tries(row.attempts)}. `}
                                {nextTry(row, row.state === "parked", now)}
                            </span>
                            <Fault text={row.error} />
                        </Lines>
                    }
                    actions={
                        row.canRetry && (
                            <RetryOne
                                name={`${what.toLowerCase()}${row.to === undefined ? "" : ` to ${row.to}`}`}
                                act={act}
                                run={() => api.retryEffect(row.kind, row.key)}
                            />
                        )
                    }
                />
            );
        })}
    </RowList>
);

const Messages = ({
    messages,
    now,
    act,
}: {
    messages: StuckMessageView[];
    now: number;
    act: ReturnType<typeof useAction>;
}) => (
    <RowList aria-label="Messages that did not go out">
        {messages.map((entry) => (
            <Row
                key={entry.message.id}
                whole
                state={<State family="message" state={entry.state} />}
                title={<Line text={entry.message.text} />}
                line={
                    <Lines>
                        <span className="block">
                            To {entry.message.channel.source}
                        </span>
                        <ForWork
                            ticketId={entry.message.ticketId}
                            title={entry.title}
                        />
                        <span className="block">
                            {entry.attempts}{" "}
                            {entry.attempts === 1 ? "try" : "tries"}.{" "}
                            {entry.state === "abandoned"
                                ? "haumea gave it up: nothing sends it again."
                                : nextTry(entry, entry.state === "parked", now)}
                        </span>
                        <Fault text={entry.error} />
                    </Lines>
                }
                actions={
                    entry.canRetry && (
                        <RetryOne
                            name={`the message to ${entry.message.channel.source}`}
                            act={act}
                            run={() =>
                                api.retryEffect("reply", entry.message.id)
                            }
                        />
                    )
                }
            />
        ))}
    </RowList>
);

/** Shows the queued work and the messages that did not go out. */
export const Recovery = () => {
    const act = useAction();
    const { data, query } = useRecovery();

    if (data === undefined)
        return (
            <>
                <Section title="Queued work">
                    <FirstRead what="the queued work" query={query} />
                </Section>
                <Section title="Messages that did not go out">
                    <FirstRead
                        what="the messages that did not go out"
                        query={query}
                    />
                </Section>
            </>
        );

    const paused = data.queued.filter((row) => row.state === "parked").length;

    // haumea answers each thing one time: a message and the queued work that sends it are one row.
    if (data.items !== undefined)
        return (
            <Section
                title="To recover"
                aside={
                    paused > 0 && (
                        <Button
                            size="sm"
                            disabled={act.isPending}
                            onClick={() =>
                                act.mutate({
                                    run: api.unpark,
                                    done: "The paused work runs again",
                                })
                            }
                        >
                            <Play /> Retry {paused} paused item
                            {paused === 1 ? "" : "s"}
                        </Button>
                    )
                }
            >
                {data.items.length === 0 ? (
                    <EmptyLine>
                        Nothing to recover. A message that did not go out and a
                        queued step that failed show here, one row each, with
                        the cause, the next try and a Retry.
                    </EmptyLine>
                ) : (
                    <>
                        <Items items={data.items} now={data.now} />
                        <p className="max-w-measure pt-2 text-sm text-ink-2">
                            Retry runs an item one more time, now, and says what
                            came of it. It does not start an agent's work over.
                        </p>
                    </>
                )}
            </Section>
        );

    return (
        <>
            <Section
                title="Queued work"
                aside={
                    paused > 0 && (
                        <Button
                            size="sm"
                            disabled={act.isPending}
                            onClick={() =>
                                act.mutate({
                                    run: api.unpark,
                                    done: "The paused work runs again",
                                })
                            }
                        >
                            <Play /> Retry {paused} paused item
                            {paused === 1 ? "" : "s"}
                        </Button>
                    )
                }
            >
                {data.queued.length === 0 ? (
                    <EmptyLine>
                        Nothing waits. Work that haumea still owes, such as a
                        message to send or an agent to start, shows here with
                        the work it is for, its failed tries, its error and when
                        it runs next. A paused item gets a Retry.
                    </EmptyLine>
                ) : (
                    <>
                        <Queued rows={data.queued} now={data.now} act={act} />
                        {paused > 0 && (
                            <p className="pt-2 text-sm text-ink-2">
                                Retry runs an item one more time, with the tries
                                haumea normally makes. It does not start an
                                agent's work over.
                            </p>
                        )}
                    </>
                )}
            </Section>

            <Section title="Messages that did not go out">
                {data.messages.length === 0 ? (
                    <EmptyLine>
                        Every message went out. A message that a Source could
                        not send shows here with the work it is for, the error
                        and its next try.{" "}
                        <InlineLink href={href("settings", "sources")}>
                            The Sources
                        </InlineLink>{" "}
                        are in Settings.
                    </EmptyLine>
                ) : (
                    <Messages
                        messages={data.messages}
                        now={data.now}
                        act={act}
                    />
                )}
            </Section>
        </>
    );
};
