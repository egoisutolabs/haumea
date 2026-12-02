// Owns the Activity sub-view of Work: each message that reached haumea and what it decided about it, newest
// first. It opens on what started nothing: what haumea decided NOT to do is what a person comes here for; the
// accepted messages are one choice away. A row is the Overview's row of a Decision: the reason, what the model
// said, and the way to the place of the Policy that decides it. The filters are in the address.
import { useQuery } from "@tanstack/react-query";
import { DecisionRow } from "@/components/decision-row";
import { EmptyLine, FirstRead, InlineLink } from "@/components/list-states";
import { Select } from "@/components/ui/select";
import { Count, Segmented } from "@/components/ui/tabs";
import { RowList } from "@/components/work-row";
import { api, type ActivityEntry } from "@/lib/api";
import { href, oneOf, useUrlState } from "@/lib/route";

/** Which messages the feed shows: what started nothing, what was not judged, what was accepted, or all. */
export const SHOWN = ["nothing", "failed", "accepted", "all"] as const;

type Shown = (typeof SHOWN)[number];

const LABELS: Record<Shown, string> = {
    nothing: "Started nothing",
    failed: "Not judged",
    accepted: "Accepted",
    all: "All",
};

/** Whether an entry is in a choice of the feed. A message that is judged now is in every one: it is news. */
const inChoice = (entry: ActivityEntry, shown: Shown): boolean => {
    if (shown === "all" || entry.kind === "judging") return true;

    if (shown === "accepted")
        return entry.state === "accept" || entry.state === "attach";

    if (shown === "failed") return entry.state === "unavailable";

    return entry.state === "ignore" || entry.state === "stop";
};

/** The words of a reason's code, for the filter: the code is the Policy's own name of a refusal. */
const codeLabel = (code: string): string =>
    code.replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase());

/** The messages haumea judged, and the ones it judges now. */
export const Activity = () => {
    const read = useQuery({
        queryKey: ["activity"],
        queryFn: api.activity,
        refetchInterval: 4000,
    });

    const [chosen, setChosen] = useUrlState("show", "nothing");
    const [source, setSource] = useUrlState("source", "");
    const [reason, setReason] = useUrlState("reason", "");
    const shown = oneOf(SHOWN, chosen, "nothing");

    const all = (read.data ?? []).filter(
        (entry) => entry.kind === "decision" || entry.kind === "judging"
    );

    if (read.data === undefined)
        return <FirstRead what="the activity" query={read} />;

    if (all.length === 0)
        return (
            <EmptyLine>
                No message yet. Each message and event that reaches haumea shows
                here with what haumea decided about it and why.{" "}
                <InlineLink href={href("ask")}>Ask haumea something</InlineLink>{" "}
                to see the first one.
            </EmptyLine>
        );

    const sources = [
        ...new Set(all.flatMap((entry) => entry.source ?? [])),
    ].sort();

    const reasons = [...new Set(all.flatMap((entry) => entry.code ?? []))];

    const entries = all.filter(
        (entry) =>
            inChoice(entry, shown) &&
            (source === "" || entry.source === source) &&
            (reason === "" || entry.code === reason)
    );

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <Segmented
                    aria-label="Which messages"
                    value={shown}
                    onValueChange={(next) => setChosen(next)}
                    options={SHOWN.map((choice) => ({
                        value: choice,
                        label: (
                            <>
                                {LABELS[choice]}
                                <Count>
                                    {
                                        all.filter(
                                            (entry) =>
                                                entry.kind !== "judging" &&
                                                inChoice(entry, choice)
                                        ).length
                                    }
                                </Count>
                            </>
                        ),
                    }))}
                />
                {sources.length > 1 && (
                    <Select
                        aria-label="Source"
                        value={source}
                        onValueChange={setSource}
                        options={[
                            { value: "", label: "Every Source" },
                            ...sources.map((each) => ({
                                value: each,
                                label: each,
                            })),
                        ]}
                    />
                )}
                {reasons.length > 1 && (
                    <Select
                        aria-label="Reason"
                        value={reason}
                        onValueChange={setReason}
                        options={[
                            { value: "", label: "Any reason" },
                            ...reasons.map((each) => ({
                                value: each,
                                label: codeLabel(each),
                            })),
                        ]}
                    />
                )}
            </div>

            {entries.length === 0 ? (
                <EmptyLine>
                    {shown === "nothing"
                        ? "Every message of the last ones started work, or added to work: haumea refused none."
                        : "No message fits these choices."}{" "}
                    {shown !== "all" && (
                        <button
                            type="button"
                            onClick={() => {
                                setChosen("all");
                            }}
                            className="rounded-sm font-medium text-ink underline decoration-line-strong underline-offset-4"
                        >
                            Show all {all.length}
                        </button>
                    )}
                </EmptyLine>
            ) : (
                <RowList aria-label="What reached haumea, and what it decided">
                    {entries.map((entry) => (
                        <DecisionRow
                            key={entry.id}
                            shown={{
                                ...entry,
                                family:
                                    entry.kind === "judging"
                                        ? "judging"
                                        : "decision",
                            }}
                            more={
                                entry.ticketId !== undefined && (
                                    <InlineLink
                                        href={href("work", entry.ticketId)}
                                    >
                                        Open the work
                                    </InlineLink>
                                )
                            }
                        />
                    ))}
                </RowList>
            )}
        </div>
    );
};
