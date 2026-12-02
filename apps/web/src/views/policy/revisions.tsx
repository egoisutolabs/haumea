// Owns the saved revisions of the Policy: each with who applied it, when, and what it changed as the sentences its
// review showed. An older revision can be compared with what applies now, and loaded into the draft; it applies
// only when a person reviews and applies that draft.
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { EmptyLine, FirstRead } from "@/components/list-states";
import { Section } from "@/components/page";
import { State } from "@/components/state";
import { Button } from "@/components/ui/button";
import { Confirm } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/disclosure";
import type { PolicyConfig } from "@/lib/api";
import {
    type RevisionEntry,
    policyApi,
    unreadable,
} from "@/lib/api/policy-review";
import { ago } from "@/lib/format";
import { ChangeList } from "@/views/policy/shared";

/** What loading a revision and applying it again would change against the applied Policy. */
const Compared = ({ entry }: { entry: RevisionEntry }) => {
    const review = useQuery({
        queryKey: ["policy", "compare", entry.revision, entry.version],
        queryFn: () => policyApi.review(entry.policy),
    });

    if (review.data === undefined)
        return (
            <FirstRead
                what={`what revision ${entry.revision} would change`}
                query={review}
            >
                <p className="py-1 text-sm text-ink-3">Comparing…</p>
            </FirstRead>
        );

    if (unreadable(review.data))
        return (
            <State tone="fault" className="whitespace-normal">
                {review.data.invalid}
            </State>
        );

    return review.data.changes.length === 0 ? (
        <p className="py-1 text-sm text-ink-2">
            Nothing: revision {entry.revision} decides everything as the Policy
            that applies now.
        </p>
    ) : (
        <div className="space-y-1.5 py-1">
            <p className="text-sm text-ink-2">
                Applying revision {entry.revision} again would change this:
            </p>
            <ChangeList changes={review.data.changes} />
        </div>
    );
};

/** What one save changed, or why that is not known. */
const Changed = ({ entry }: { entry: RevisionEntry }) => {
    if (entry.changes === undefined)
        return (
            <p className="text-sm text-ink-3">
                {entry.revision === 1
                    ? "The first revision: the Policy of the config file."
                    : "What this save changed cannot be shown: the revision before it is no longer listed."}
            </p>
        );

    return entry.changes.length === 0 ? (
        <p className="text-sm text-ink-3">
            It changed no decision of haumea: only how the Policy is written.
        </p>
    ) : (
        <ChangeList
            changes={entry.changes}
            aria-label={`What revision ${entry.revision} changed`}
        />
    );
};

/** The saved revisions, newest first. */
export const Revisions = ({
    applied,
    pending,
    onLoad,
}: {
    /** The revision that applies now. */
    applied: number;
    /** How many changes the draft holds: loading a revision replaces them. */
    pending: number | undefined;
    onLoad: (policy: PolicyConfig) => void;
}) => {
    const read = useQuery({
        queryKey: ["policy", "revisions"],
        queryFn: policyApi.revisions,
        refetchInterval: 10_000,
    });

    if (read.data === undefined)
        return <FirstRead what="the saved revisions" query={read} />;

    return (
        <Section title="Revisions" aside="newest first">
            {read.data.length === 0 && (
                <EmptyLine>
                    No revision is saved yet. Each time the Policy is applied it
                    shows here with what changed.
                </EmptyLine>
            )}
            <ul aria-label="Revisions of the Policy" className="empty:hidden">
                {read.data.map((entry) => {
                    const load = (
                        <>
                            <History /> Load into a draft
                        </>
                    );

                    return (
                        <li
                            key={entry.revision}
                            className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-line px-2 py-3 last:border-0"
                        >
                            <span className="w-10 shrink-0 text-lg font-medium tabular-nums">
                                {entry.revision}
                            </span>
                            <div className="min-w-0 flex-1 basis-64 space-y-1.5">
                                <div className="flex flex-wrap items-baseline gap-x-3 text-sm">
                                    {entry.revision === applied && (
                                        <State tone="done">applies now</State>
                                    )}
                                    <span className="text-ink-2">
                                        by {entry.by}
                                    </span>
                                    <span className="text-ink-3">
                                        {ago(entry.at)}
                                    </span>
                                </div>
                                <Changed entry={entry} />
                                {entry.revision !== applied && (
                                    <Disclosure summary="Compare with what applies now">
                                        <Compared entry={entry} />
                                    </Disclosure>
                                )}
                            </div>
                            {entry.revision !== applied &&
                                (pending === undefined || pending === 0 ? (
                                    <Button
                                        size="sm"
                                        aria-label={`Load revision ${entry.revision} into a draft`}
                                        onClick={() => onLoad(entry.policy)}
                                    >
                                        {load}
                                    </Button>
                                ) : (
                                    <Confirm
                                        trigger={
                                            <Button
                                                size="sm"
                                                aria-label={`Load revision ${entry.revision} into a draft`}
                                            />
                                        }
                                        extra={load}
                                        title={`Replace your draft with revision ${entry.revision}?`}
                                        confirm="Replace my draft"
                                        cancel="Keep my draft"
                                        onConfirm={() => onLoad(entry.policy)}
                                    >
                                        Your draft has changes that are not
                                        applied. Loading revision{" "}
                                        {entry.revision} puts its Policy in the
                                        draft in their place. Nothing is applied
                                        until you review and apply it.
                                    </Confirm>
                                ))}
                        </li>
                    );
                })}
            </ul>
        </Section>
    );
};
