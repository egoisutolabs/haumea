// Owns applying a draft of the Policy: the area that says how many changes wait and what stops them, the review a
// person reads before applying (every change as a sentence, the ones that remove a protection first, and what is
// not affected), and the comparison when another save came while the draft was open.
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, GitMerge } from "lucide-react";
import { FirstRead } from "@/components/list-states";
import { State } from "@/components/state";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogActions,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from "@/components/ui/dialog";
import type { PolicyConfig, PolicyState } from "@/lib/api";
import {
    type PolicyChange,
    type PolicyReview,
    policyApi,
    unreadable,
} from "@/lib/api/policy-review";
import { type Problem, type Rebased, rebase } from "@/lib/policy";
import type { Draft } from "@/views/policy/draft";
import { ChangeList, WIDENS, count } from "@/views/policy/shared";

const WIDE_BOX =
    "top-[8vh] max-h-[84vh] w-[min(42rem,calc(100vw-2rem))] overflow-y-auto";

/** What the area of the draft says, and what a person can do from it. */
export const SaveArea = ({
    draft,
    data,
    review,
    current,
    unread,
    problems,
    stale,
    busy,
    onDiscard,
    onReview,
    onRebase,
    onShowProblem,
}: {
    draft: Draft;
    data: PolicyState;
    review: PolicyReview;
    /** The review is of exactly this draft. */
    current: boolean;
    /** haumea's sentence when it cannot read the draft as a Policy. */
    unread: string | undefined;
    problems: readonly Problem[];
    stale: boolean;
    busy: boolean;
    onDiscard: () => void;
    onReview: () => void;
    onRebase: () => void;
    onShowProblem: () => void;
}) => {
    const [problem] = problems;
    const many = review.changes.length;
    const widening = review.changes.filter((entry) => entry.widening).length;
    const blocked = problem !== undefined || unread !== undefined;

    return (
        <div
            role="region"
            data-slot="draft-bar"
            aria-label="Draft of the Policy"
            className="sticky bottom-4 z-10 flex animate-arrive flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line-strong bg-surface px-4 py-3 shadow-pop"
        >
            <div className="min-w-0 flex-1 basis-full sm:basis-64">
                {problem !== undefined ? (
                    <State tone="fault" className="whitespace-normal">
                        Cannot apply yet. {problem.message}
                        {problems.length > 1 &&
                            ` And ${count(problems.length - 1, "more field")}.`}
                    </State>
                ) : unread !== undefined ? (
                    <State tone="fault" className="whitespace-normal">
                        {unread}
                    </State>
                ) : stale ? (
                    <State tone="act" className="whitespace-normal">
                        Revision {data.revision} was applied while you edited.
                        Your draft is based on revision {draft.base}.
                    </State>
                ) : (
                    <div className="flex min-w-0 items-baseline gap-x-2">
                        <State tone="act" className="font-medium">
                            {!current
                                ? "Checking the changes…"
                                : many === 0
                                  ? "Edits not applied"
                                  : `${count(many, "change")} not applied`}
                        </State>
                        <span className="min-w-0 truncate text-sm text-ink-2">
                            {current && widening > 0
                                ? `${widening} ${widening === 1 ? "removes" : "remove"} a protection`
                                : `Draft based on revision ${draft.base}`}
                        </span>
                    </div>
                )}
            </div>
            <div className="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:justify-end">
                {problem !== undefined && (
                    <Button size="sm" onClick={onShowProblem}>
                        Go to the field
                    </Button>
                )}
                <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={onDiscard}
                >
                    Discard the draft
                </Button>
                {stale && !blocked ? (
                    <Button size="sm" variant="primary" onClick={onRebase}>
                        <GitMerge /> Compare and rebase
                    </Button>
                ) : (
                    <Button
                        size="sm"
                        variant="primary"
                        disabled={blocked || busy || !current}
                        onClick={onReview}
                    >
                        Review{" "}
                        {current && many > 0
                            ? count(many, "change")
                            : "the changes"}
                        <ArrowRight />
                    </Button>
                )}
            </div>
        </div>
    );
};

/** The review before applying: each change, what is not affected, and the one button that applies. */
export const ReviewDialog = ({
    open,
    onOpenChange,
    draft,
    review,
    canApply,
    onApply,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    draft: Draft;
    review: PolicyReview;
    /** The review is of this draft, no field shows an error, and no other save came. */
    canApply: boolean;
    onApply: () => void;
}) => {
    const widening = review.changes.filter((entry) => entry.widening).length;
    const next = draft.base + 1;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className={WIDE_BOX}>
                <DialogTitle>
                    {review.changes.length === 0
                        ? "Apply the draft?"
                        : `Apply ${count(review.changes.length, "change")}?`}
                </DialogTitle>
                <DialogDescription>
                    Your draft is based on revision {draft.base}, which applies
                    now. Applying saves it as revision {next}. It applies at
                    once, to every new message and every tool call.
                </DialogDescription>
                {review.changes.length === 0 ? (
                    <p className="mt-4 text-sm text-ink-2">
                        These edits change no decision of haumea: only how the
                        Policy is written, such as the order of the work rules.
                    </p>
                ) : (
                    <>
                        {widening > 0 && (
                            <p className="mt-4 text-sm font-medium text-ink">
                                {widening === 1
                                    ? `1 change is marked "${WIDENS}"`
                                    : `${widening} changes are marked "${WIDENS}"`}
                                : haumea may do more than before. Check{" "}
                                {widening === 1 ? "it" : "them"} first.
                            </p>
                        )}
                        <ChangeList
                            aria-label="What applying changes"
                            changes={review.changes}
                            className="mt-3"
                        />
                    </>
                )}
                <h3 className="mt-5 text-xs font-medium tracking-wide text-ink-3 uppercase">
                    Not affected
                </h3>
                <ul
                    aria-label="Not affected"
                    className="mt-1.5 space-y-1 text-sm text-ink-2"
                >
                    {review.unaffected.map((line) => (
                        <li key={line}>{line}</li>
                    ))}
                </ul>
                {review.problem !== undefined && (
                    <State tone="fault" className="mt-4 whitespace-normal">
                        haumea would not store this Policy: {review.problem}
                    </State>
                )}
                <DialogActions>
                    <DialogClose render={<Button />}>Keep editing</DialogClose>
                    <Button
                        variant="primary"
                        disabled={!canApply || review.problem !== undefined}
                        onClick={onApply}
                    >
                        Apply as revision {next}
                    </Button>
                </DialogActions>
            </DialogContent>
        </Dialog>
    );
};

/** The changes of one comparison, or what stands in while it is read. */
const Compared = ({
    what,
    policy,
    against,
    empty,
}: {
    what: string;
    policy: PolicyConfig;
    against: number;
    empty: string;
}) => {
    const read = useQuery({
        queryKey: ["policy", "against", against, JSON.stringify(policy)],
        queryFn: () => policyApi.review(policy, against),
    });

    if (read.data === undefined)
        return (
            <FirstRead what={what} query={read}>
                <p className="text-sm text-ink-3">Comparing…</p>
            </FirstRead>
        );

    const changes: PolicyChange[] = unreadable(read.data)
        ? []
        : read.data.changes;

    return changes.length === 0 ? (
        <p className="text-sm text-ink-3">{empty}</p>
    ) : (
        <ChangeList changes={changes} aria-label={what} />
    );
};

/**
 * The comparison when another save came while the draft was open: what that save changed, what the draft changes,
 * and the draft moved onto the newer revision. Nothing is applied here: the review comes after.
 */
export const RebaseDialog = ({
    open,
    onOpenChange,
    draft,
    data,
    base,
    onRebase,
    onDiscard,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    draft: Draft;
    data: PolicyState;
    /** The Policy of the revision the draft began from, when it is still listed. */
    base: PolicyConfig | undefined;
    onRebase: (policy: PolicyConfig) => void;
    onDiscard: () => void;
}) => {
    const merged: Rebased =
        base === undefined
            ? { policy: draft.policy, both: [] }
            : rebase(base, data.policy, draft.policy);

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className={WIDE_BOX}>
                <DialogTitle>
                    Revision {data.revision} was applied while you edited
                </DialogTitle>
                <DialogDescription>
                    Your draft began from revision {draft.base}. Applying it as
                    it is would write over the other save, so it is not
                    possible. Compare the two, then move your draft onto
                    revision {data.revision}.
                </DialogDescription>
                <h3 className="mt-5 mb-1.5 text-xs font-medium tracking-wide text-ink-3 uppercase">
                    What changed since revision {draft.base}, by {data.by}
                </h3>
                <Compared
                    what="what the other save changed"
                    policy={data.policy}
                    against={draft.base}
                    empty="It changed no decision of haumea."
                />
                <h3 className="mt-5 mb-1.5 text-xs font-medium tracking-wide text-ink-3 uppercase">
                    What your draft changes
                </h3>
                <Compared
                    what="what your draft changes"
                    policy={draft.policy}
                    against={draft.base}
                    empty="It changes no decision of haumea."
                />
                <p className="mt-5 text-sm text-ink-2">
                    {base === undefined
                        ? `Revision ${draft.base} is no longer listed, so the two cannot be joined part by part. Your draft is kept whole: the review will list everything it changes in revision ${data.revision}, also what it undoes there.`
                        : merged.both.length === 0
                          ? `The two changed different parts. Rebasing keeps your changes and takes the rest from revision ${data.revision}.`
                          : `Both changed ${merged.both.join(" and ")}. Rebasing keeps your version there, and the review will list what that undoes in revision ${data.revision}. Every other part comes from revision ${data.revision}.`}
                </p>
                <DialogActions>
                    <Button variant="ghost" onClick={onDiscard}>
                        Discard my draft
                    </Button>
                    <DialogClose render={<Button />}>Not now</DialogClose>
                    <Button
                        variant="primary"
                        onClick={() => onRebase(merged.policy)}
                    >
                        Rebase onto revision {data.revision}
                    </Button>
                </DialogActions>
            </DialogContent>
        </Dialog>
    );
};
