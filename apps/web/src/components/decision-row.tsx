// Owns the row of one message that started no work, the same in the Overview and in Activity: what was decided as
// a mark and a word, the message, why in haumea's own sentence, what the model said apart from it, and the way to
// the place of the Policy that decides it. A message that was not judged has "Judge again" in the row.
import { RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { InlineLink } from "@/components/list-states";
import { Line } from "@/components/markdown";
import { State } from "@/components/state";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { useAction } from "@/components/use-action";
import { Row, RowMeta } from "@/components/work-row";
import { api } from "@/lib/api";
import { sectionsOf } from "@/lib/destinations";
import { href } from "@/lib/route";
import { type StateFamily } from "@/lib/words/states";

/** What the row shows of a Decision: an outcome of the Overview and an entry of Activity both fit. */
export interface DecisionShown {
    family: StateFamily;
    state: string;
    title: string;
    text: string;
    actor?: string | undefined;
    source?: string | undefined;
    at: number;
    triggerId?: string | undefined;
    ticketId?: string | undefined;
    /** The section of the Policy page that decides a refusal. */
    policy?: "work" | "people" | undefined;
    /** What the model said, when the Policy decided otherwise. */
    assessed?: string | undefined;
}

/** The link to the section of the Policy page that decides a refusal, by the section's own name. */
export const PolicyLink = ({ section }: { section: "work" | "people" }) => (
    <InlineLink href={href("policy", section)}>
        Review{" "}
        {sectionsOf("policy").find((entry) => entry.path === section)?.label ??
            "the Policy"}
    </InlineLink>
);

/**
 * Sends a message that could not be judged to a new Eval. haumea does not judge it again by itself, so a person
 * does it here once the cause is gone, such as a model endpoint that answers again.
 */
export const JudgeAgain = ({ triggerId }: { triggerId: string }) => {
    const act = useAction();

    return (
        <Button
            size="sm"
            disabled={act.isPending}
            aria-busy={act.isPending}
            onClick={() => {
                // A second press while the first request runs sends nothing.
                if (act.isPending) return;

                act.mutate({
                    run: () => api.reevaluate(triggerId),
                    done: "haumea judges the message again",
                });
            }}
        >
            <RotateCw className={act.isPending ? "animate-spin" : undefined} />{" "}
            Judge again
        </Button>
    );
};

// Where the sentence of a refusal turns from what happened to the commands that change it.
const ADVICE =
    / (?=To see what each rule decides|Add a rule: |To add a rule that matches|See each tool with its tier)/;

/**
 * The sentence of a refusal in two parts: what happened, which a person reads in the row, and the commands of
 * the terminal that change it, which stay one level below. The row's own link leads to the place of the
 * dashboard that does the same.
 */
export const splitAdvice = (text: string): [string, string | undefined] => {
    const [said, ...advice] = text.split(ADVICE);

    return [said ?? text, advice.length === 0 ? undefined : advice.join(" ")];
};

/** One message with what haumea decided about it. The reason is the content, so it shows whole. */
export const DecisionRow = ({
    shown,
    more,
}: {
    shown: DecisionShown;
    /** What stands after the reason, such as the link to the work of an accepted message. */
    more?: ReactNode;
}) => {
    const [said, advice] = splitAdvice(shown.text);

    return (
        <Row
            whole
            state={<State family={shown.family} state={shown.state} />}
            title={<Line text={shown.title} />}
            line={
                <>
                    <Line text={said} />{" "}
                    {shown.policy !== undefined && (
                        <PolicyLink section={shown.policy} />
                    )}
                    {more}
                    {advice !== undefined && (
                        <Disclosure
                            summary="In a terminal"
                            summaryClassName="py-0.5 text-xs"
                        >
                            <span className="block pb-1 pl-5 text-xs text-ink-3">
                                <Line text={advice} />
                            </span>
                        </Disclosure>
                    )}
                    {shown.assessed !== undefined && (
                        <span className="block text-ink-3">
                            What the model said: <Line text={shown.assessed} />
                        </span>
                    )}
                </>
            }
            meta={
                <RowMeta
                    actor={shown.actor}
                    source={shown.source}
                    at={shown.at}
                />
            }
            actions={
                shown.state === "unavailable" &&
                shown.triggerId !== undefined && (
                    <JudgeAgain triggerId={shown.triggerId} />
                )
            }
        />
    );
};
