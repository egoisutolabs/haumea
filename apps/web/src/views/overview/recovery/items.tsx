// Owns the list of Recovery as haumea answers it now: each thing to recover one time. A message that did not go
// out is one row with where it goes, the cause in a person's words, its tries and when the next one is, the raw
// error one level below, and a Retry that says what came of it: it went out, or it failed one more time.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RotateCw } from "lucide-react";
import { useState } from "react";
import { Hint } from "@/components/hint";
import { InlineLink } from "@/components/list-states";
import { Line } from "@/components/markdown";
import { State } from "@/components/state";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Row, RowList } from "@/components/work-row";
import { api, type Done } from "@/lib/api";
import { type RecoveryItem } from "@/lib/api/recovery";
import { clock, span } from "@/lib/format";
import { href } from "@/lib/route";
import { stateWord } from "@/lib/words/states";

/** What an item is, in a person's words: a message with where it goes, or the kind of the queued work. */
export const itemTitle = (item: RecoveryItem): string =>
    item.kind === "message"
        ? item.to === undefined
            ? "A message"
            : `A message to ${item.to.source}${item.to.address === "" ? "" : ` · ${item.to.address}`}`
        : stateWord("effect", item.kind);

/** When haumea tries an item next, in words, with the time of the clock. */
const nextTry = (item: RecoveryItem, now: number): string => {
    if (item.state === "abandoned")
        return "haumea gave it up: nothing sends it again.";

    if (item.state === "parked")
        return "Paused: haumea does not try it again by itself.";

    if (item.due === undefined) return "";

    const again = item.attempts > 0 ? "Tries again" : "Runs";

    return item.due <= now
        ? `${again} now.`
        : `${again} in ${span(item.due - now)}, at ${clock(item.due)}.`;
};

/** What the page says of a retry, and whether it went wrong. */
export interface Said {
    text: string;
    failed: boolean;
}

/** What a retry answered, as a sentence beside the row. */
export const retrySaid = (done: Done): Said => {
    if (!done.done)
        return { text: done.why ?? done.error ?? "Not done.", failed: true };

    if (done.result === "ran")
        return { text: "It went through.", failed: false };

    if (done.result === "failed")
        return {
            text: `It failed again. ${done.cause ?? ""}`.trim(),
            failed: true,
        };

    return {
        text: "It runs now. The row changes when it ends.",
        failed: false,
    };
};

/** One item, with its Retry and what the last Retry answered. */
const Item = ({ item, now }: { item: RecoveryItem; now: number }) => {
    const client = useQueryClient();
    const [said, setSaid] = useState<ReturnType<typeof retrySaid>>();
    const title = itemTitle(item);

    const retry = useMutation({
        mutationFn: () =>
            api.retryEffect(item.retry?.kind ?? "", item.retry?.key ?? ""),
        onMutate: () => setSaid(undefined),
        onSuccess: (done) => {
            setSaid(retrySaid(done));
            void client.invalidateQueries();
        },
    });

    return (
        <Row
            whole
            state={
                <State
                    family={item.kind === "message" ? "message" : "queued"}
                    state={item.state}
                />
            }
            title={
                item.kind === "message" ? (
                    title
                ) : (
                    <Hint text={`Kind: ${item.kind}`}>{title}</Hint>
                )
            }
            line={
                <span className="block space-y-0.5 whitespace-normal">
                    {item.cause !== "" && (
                        <span className="block text-ink">{item.cause}</span>
                    )}
                    <span className="block">
                        {item.attempts > 0 &&
                            `${item.attempts} failed ${item.attempts === 1 ? "try" : "tries"}. `}
                        {nextTry(item, now)}
                    </span>
                    {item.ticketId !== undefined && (
                        <span className="block">
                            For{" "}
                            <InlineLink
                                href={href("work", item.ticketId)}
                                className="font-normal"
                            >
                                {item.title ?? "its piece of work"}
                            </InlineLink>
                        </span>
                    )}
                    {(item.text !== undefined || item.error !== "") && (
                        <Disclosure
                            summary="What it holds, and the technical error"
                            summaryClassName="py-0.5 text-xs"
                        >
                            <span className="block space-y-1 pb-1 pl-5">
                                {item.text !== undefined && (
                                    <span className="block text-ink-2">
                                        <Line text={item.text} />
                                    </span>
                                )}
                                {item.error !== "" && (
                                    <code className="block font-mono text-xs break-words whitespace-pre-wrap text-ink-2">
                                        {item.error}
                                    </code>
                                )}
                            </span>
                        </Disclosure>
                    )}
                    {said !== undefined && (
                        <span
                            role="status"
                            className="block animate-arrive pt-0.5"
                        >
                            <State
                                tone={said.failed ? "fault" : "done"}
                                className="whitespace-normal"
                            >
                                {said.text}
                            </State>
                        </span>
                    )}
                </span>
            }
            actions={
                item.retry !== undefined && (
                    <Button
                        size="sm"
                        aria-label={`Retry ${title.charAt(0).toLowerCase()}${title.slice(1)}`}
                        disabled={retry.isPending}
                        aria-busy={retry.isPending}
                        onClick={() => retry.mutate()}
                    >
                        <RotateCw
                            className={
                                retry.isPending ? "animate-spin" : undefined
                            }
                        />{" "}
                        {retry.isPending ? "Trying" : "Retry"}
                    </Button>
                )
            }
        />
    );
};

/** Each thing to recover, one time. */
export const Items = ({
    items,
    now,
}: {
    items: RecoveryItem[];
    now: number;
}) => (
    <RowList aria-label="What did not go through">
        {items.map((item) => (
            <Item key={item.id} item={item} now={now} />
        ))}
    </RowList>
);
