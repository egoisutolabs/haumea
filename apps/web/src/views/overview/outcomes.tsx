// Owns the Overview's recent outcomes: one sentence that says how the recent work went, then one row for each
// piece of work with its real outcome, and one for each message that started no work, with why in haumea's own
// sentence and the place that decides it. What stands in the inbox above is not listed a second time.
import { useQuery } from "@tanstack/react-query";
import { DecisionRow } from "@/components/decision-row";
import { EmptyLine, FirstRead, InlineLink } from "@/components/list-states";
import { Line } from "@/components/markdown";
import { Section } from "@/components/page";
import { State } from "@/components/state";
import {
    Requests,
    Row,
    RowList,
    RowMeta,
    WorkTitle,
} from "@/components/work-row";
import { api, type Outcome } from "@/lib/api";
import { href, hrefOf } from "@/lib/route";
import { activityText } from "@/lib/words/states";
import { REASON_WORDS, reasonTone } from "@/lib/words/reasons";

/** How the rows went, as counts: what completed, what failed, what started nothing. */
export const tally = (outcomes: Outcome[]) => ({
    done: outcomes.filter(
        (outcome) => outcome.family === "ended" && outcome.state === "completed"
    ).length,
    failed: outcomes.filter(
        (outcome) =>
            (outcome.family === "ended" && outcome.state === "failed") ||
            outcome.state === "unavailable" ||
            outcome.reason?.group === "failed"
    ).length,
    ignored: outcomes.filter(
        (outcome) => outcome.kind === "message" && outcome.state === "ignore"
    ).length,
});

/** The sentence over the rows: a person reads how it went before any row. */
const Tally = ({ outcomes }: { outcomes: Outcome[] }) => {
    const { done, failed, ignored } = tally(outcomes);

    return (
        <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2 text-sm">
            <State tone="done">{done} completed</State>
            {failed > 0 && (
                <a
                    href={hrefOf({
                        view: "work",
                        query: { state: "failed" },
                    })}
                    className="rounded-sm"
                >
                    <State tone="fault">{failed} failed</State>
                </a>
            )}
            {ignored > 0 && (
                <a href={href("work", "activity")} className="rounded-sm">
                    <State tone="quiet">{ignored} started nothing</State>
                </a>
            )}
            <span className="text-ink-3">
                of the last {outcomes.length} messages and pieces of work
            </span>
        </p>
    );
};

/** One piece of work with its real outcome. */
const WorkOutcome = ({ outcome }: { outcome: Outcome }) => (
    <Row
        href={href("work", outcome.ticketId ?? outcome.id)}
        state={
            outcome.reason !== undefined && outcome.family !== "ended" ? (
                <State tone={reasonTone(outcome.reason)}>
                    {REASON_WORDS[outcome.reason.kind]}
                </State>
            ) : (
                <State family={outcome.family} state={outcome.state} />
            )
        }
        title={<WorkTitle title={outcome.title} request={outcome.request} />}
        line={
            outcome.text === "" && (outcome.requests ?? 1) < 2 ? undefined : (
                <>
                    <Requests
                        requests={outcome.requests}
                        last={outcome.lastRequest}
                    />
                    <Line
                        text={
                            outcome.reason !== undefined &&
                            outcome.reason.kind !== "question" &&
                            outcome.family !== "ended"
                                ? outcome.reason.said
                                : activityText(outcome.text)
                        }
                    />
                </>
            )
        }
        meta={
            <RowMeta
                actor={outcome.actor}
                source={outcome.source}
                at={outcome.at}
            />
        }
    />
);

/** The recent outcomes, newest first. */
export const Outcomes = ({
    above = [],
}: {
    /** The work and the messages that stand in the inbox above: they are not listed a second time here. */
    above?: readonly string[];
}) => {
    const read = useQuery({
        queryKey: ["outcomes"],
        queryFn: api.outcomes,
        refetchInterval: 4000,
    });

    const outcomes = read.data?.filter(
        (outcome) =>
            !above.includes(outcome.ticketId ?? "") &&
            !above.includes(outcome.triggerId ?? "")
    );

    return (
        <Section
            title="Recent outcomes"
            aside={<InlineLink href={href("work")}>All work</InlineLink>}
        >
            {outcomes === undefined ? (
                <FirstRead what="the recent outcomes" query={read} />
            ) : outcomes.length === 0 ? (
                <EmptyLine>
                    Nothing else yet. Each piece of work shows here with its
                    outcome, and each message that started no work with the
                    reason.{" "}
                    <InlineLink href={href("ask")}>
                        Ask haumea something
                    </InlineLink>
                </EmptyLine>
            ) : (
                <>
                    <Tally outcomes={outcomes} />
                    <RowList aria-label="Recent outcomes">
                        {outcomes.map((outcome) =>
                            outcome.kind === "message" ? (
                                <DecisionRow key={outcome.id} shown={outcome} />
                            ) : (
                                <WorkOutcome
                                    key={outcome.id}
                                    outcome={outcome}
                                />
                            )
                        )}
                    </RowList>
                </>
            )}
        </Section>
    );
};
