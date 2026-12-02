// Owns the one way a person answers what a piece of work needs: the block of the need's kind (an Approval, a
// question, a confirmation), and the read of the needs that the Overview, the page of the work and Ask share.
import { useQuery } from "@tanstack/react-query";
import { ApprovalBlock } from "@/components/approval";
import { ConfirmBlock, QuestionBlock } from "@/components/question";
import { answers, type Need, NEEDS_KEY } from "@/lib/api/answers";

/**
 * What each piece of work needs from a person now, by Ticket id. Empty while the read runs, and with an older
 * haumea that does not answer it: a view then shows what it showed before.
 */
export const useNeeds = (): ReadonlyMap<string, Need> => {
    const read = useQuery({
        queryKey: NEEDS_KEY,
        queryFn: answers.needs,
        refetchInterval: 4000,
        retry: false,
    });

    return new Map((read.data ?? []).map((need) => [need.ticketId, need]));
};

/**
 * The block that answers one need. `field="below"` is for Ask, where the composer is the answer field of a
 * question; an Approval has its buttons in every place.
 */
export const NeededBlock = ({
    need,
    field = "here",
    told = false,
    className,
}: {
    need: Need;
    field?: "here" | "below";
    /** The place already says why the agent stopped: a question is then one line, its words one level below. */
    told?: boolean;
    className?: string;
}) => {
    if (need.kind === "approval")
        return (
            <ApprovalBlock
                approval={need.approval}
                conversation={need.approval.conversation}
                elsewhere={need.approval.elsewhere}
                {...(className === undefined ? {} : { className })}
            />
        );

    if (need.kind === "confirm")
        return (
            <ConfirmBlock
                need={need}
                field={field}
                {...(className === undefined ? {} : { className })}
            />
        );

    return (
        <QuestionBlock
            need={need}
            field={field}
            told={told}
            {...(className === undefined ? {} : { className })}
        />
    );
};
