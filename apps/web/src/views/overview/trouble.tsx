// Owns what the Overview says first when haumea itself is in trouble: each part that does not work as one red
// line with its cause and what it means for the team, above everything else, and one line for what waits in
// Recovery. Nothing shows while nothing is wrong: an empty section would say "nothing failed" beside work that did.
import { InlineLink } from "@/components/list-states";
import { State } from "@/components/state";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { api, type Health, type Overview } from "@/lib/api";
import { ago } from "@/lib/format";
import { href } from "@/lib/route";
import { cn } from "@/lib/utils";
import { broken, partWords } from "@/lib/words/health";

/**
 * What a part of the health board that is not `ok` says to a person, in the plain words of the part
 * (`lib/words/health.ts`): "The model that judges requests does not answer (since 2 min ago)".
 */
export const healthTitle = (name: string, entry: Health): string => {
    const { trouble } = partWords(name);

    return `${trouble.charAt(0).toUpperCase()}${trouble.slice(1)} (since ${ago(entry.since)})`;
};

/**
 * The cause of a part that does not work, as a person reads it. A model and a tool server report a sentence
 * with the one thing to do. A background part that stopped reports the raw failure: that one stays in the log.
 */
export const healthCause = (entry: Health): string =>
    entry.state === "error"
        ? "haumea starts this part again by itself. If it stays stopped, the cause is in haumea's log."
        : entry.detail;

/** How much queued work is paused or keeps failing, and how many messages did not go out. */
export const stuckCounts = (overview: Overview) => {
    const queues = Object.values(overview.effects);

    return {
        paused: queues.reduce((sum, queue) => sum + queue.parked, 0),
        failing: queues.reduce((sum, queue) => sum + queue.failing, 0),
        messages: overview.stuckMessages.length,
    };
};

/**
 * How many things there are to recover, each one time. haumea counts them (`toRecover`): a message that did not
 * go out and the queued work that sends it are one thing. An older haumea gives the sums of the queues.
 */
export const toRecover = (overview: Overview): number => {
    if (overview.toRecover !== undefined) return overview.toRecover;

    const { paused, failing: retrying, messages } = stuckCounts(overview);

    return paused + retrying + messages;
};

/**
 * The parts that do not work, as a person must read them: a model that judges and the judging itself are one
 * broken thing, said by the model's line, which names the cause.
 */
export const partsDown = (overview: Overview): [string, Health][] => {
    const failed = broken(overview.health);
    const model = failed.some(([name]) => name === "model: assessor");

    return failed.filter(([name]) => !(model && name === "evals"));
};

/** Runs every paused item one more time: what haumea stopped trying after it failed several times. */
const RetryPaused = ({ paused }: { paused: number }) => {
    const act = useAction();

    return (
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
            <Play /> Retry {paused} paused item{paused === 1 ? "" : "s"}
        </Button>
    );
};

/** The parts of haumea that do not work, and what waits in Recovery: above everything else on the page. */
export const Trouble = ({ overview }: { overview: Overview }) => {
    const failed = partsDown(overview);
    const waiting = toRecover(overview);

    if (failed.length + waiting === 0) return null;

    return (
        <section
            aria-label="Failed or stuck"
            className={cn(
                "rounded-lg border",
                failed.length > 0
                    ? "border-fault/40 bg-fault-soft/40"
                    : "border-line"
            )}
        >
            <ul aria-label="What failed or is stuck">
                {failed.map(([name, entry]) => (
                    <li
                        key={name}
                        className="min-w-0 space-y-1 border-b border-fault/20 px-4 py-3 last:border-0"
                    >
                        <State
                            tone="fault"
                            className="text-md whitespace-normal"
                        >
                            {healthTitle(name, entry)}
                        </State>
                        <p className="max-w-measure text-base break-words">
                            {healthCause(entry)}
                        </p>
                        {partWords(name).impact !== undefined && (
                            <p className="max-w-measure text-sm text-ink-2">
                                {partWords(name).impact}
                            </p>
                        )}
                    </li>
                ))}
                {waiting > 0 && (
                    <li className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3">
                        <State tone="act" className="whitespace-normal">
                            {waiting} to recover
                        </State>
                        <span className="min-w-0 flex-1 text-sm text-ink-2 max-sm:basis-full">
                            {stuckCounts(overview).messages > 0
                                ? "A message did not go out. Recovery says where it goes, why it failed and when haumea tries again."
                                : "A queued step did not go through. Recovery says which one, why, and when haumea tries again."}
                        </span>
                        {stuckCounts(overview).paused > 0 && (
                            <RetryPaused
                                paused={stuckCounts(overview).paused}
                            />
                        )}
                        <InlineLink href={href("overview", "recovery")}>
                            Open Recovery
                        </InlineLink>
                    </li>
                )}
            </ul>
        </section>
    );
};
