// Owns what a person reads and does about something that waits and is no Approval: the word and the age of the
// reason, haumea's sentence for it, and the actions that apply (run it again, stop, the tool permissions, judge a
// message again). Which actions apply is haumea's fact (`reason.actions`); this file only draws them.
import { RefreshCw, RotateCw, Scale, Square, X } from "lucide-react";
import { Waits } from "@/components/age";
import { Line } from "@/components/markdown";
import { State } from "@/components/state";
import { Button, buttonClass } from "@/components/ui/button";
import { Confirm } from "@/components/ui/dialog";
import { useAction } from "@/components/use-action";
import { api } from "@/lib/api";
import { type WaitAction, type WaitReason } from "@/lib/api/inbox";
import { href } from "@/lib/route";
import { cn } from "@/lib/utils";
import { ACTION_WORDS, REASON_WORDS, reasonTone } from "@/lib/words/reasons";

/** The word of a reason with its mark, and how long it waits: "Failed · waits 2 min". */
export const ReasonWord = ({
    reason,
    className,
}: {
    reason: WaitReason;
    className?: string;
}) => (
    <span
        className={cn(
            "flex flex-wrap items-baseline gap-x-2 gap-y-0.5",
            className
        )}
    >
        <State tone={reasonTone(reason)}>{REASON_WORDS[reason.kind]}</State>
        <Waits since={reason.since} late={reason.late} className="text-xs" />
    </span>
);

/** haumea's sentence for a reason. What is wrong reads in ink: the mark carries the red. */
export const ReasonSaid = ({
    reason,
    className,
}: {
    reason: WaitReason;
    className?: string;
}) => (
    <p className={cn("max-w-measure text-lg break-words", className)}>
        <Line text={reason.said} />
    </p>
);

/** What Stop does, said before the press. */
export const STOP_DOES =
    "The agent's run ends now and the work ends as stopped by a person. A tool call that runs at this moment may still take effect.";

/**
 * The actions of a reason that are one press: run the work again, open the tool permissions, stop the work, judge
 * a message again, dismiss it. `answer`, `approve`, `deny` and `check` have their own blocks. The first action is
 * the one haumea names first, unless `quiet` is set (a place with a primary action of its own).
 */
export const ReasonActions = ({
    reason,
    ticketId,
    title,
    triggerId,
    decisionId,
    quiet = false,
    className,
}: {
    reason: WaitReason;
    ticketId?: string | undefined;
    /** The title of the work, for the question before a stop. */
    title?: string | undefined;
    triggerId?: string | undefined;
    decisionId?: string | undefined;
    quiet?: boolean;
    className?: string;
}) => {
    const act = useAction();

    const shown = reason.actions.filter(
        (action) =>
            action !== "answer" &&
            action !== "approve" &&
            action !== "deny" &&
            action !== "check"
    );

    if (shown.length === 0) return null;

    const first = shown[0];

    const variant = (action: WaitAction) =>
        !quiet && action === first && action !== "stop"
            ? ("primary" as const)
            : ("secondary" as const);

    return (
        <div className={cn("flex flex-wrap items-center gap-2", className)}>
            {shown.map((action) => {
                if (action === "retry" && ticketId !== undefined)
                    return (
                        <Button
                            key={action}
                            variant={variant(action)}
                            disabled={act.isPending}
                            data-action="retry"
                            onClick={() =>
                                act.mutate({
                                    run: () => api.retry(ticketId),
                                    done: "A new attempt starts",
                                })
                            }
                        >
                            <RefreshCw /> {ACTION_WORDS.retry}
                        </Button>
                    );

                if (action === "open-policy")
                    return (
                        <a
                            key={action}
                            href={href("policy", "tools")}
                            className={buttonClass(variant(action))}
                        >
                            <Scale /> {ACTION_WORDS["open-policy"]}
                        </a>
                    );

                if (action === "stop" && ticketId !== undefined)
                    return (
                        <Confirm
                            key={action}
                            trigger={
                                <Button variant="danger" data-action="stop" />
                            }
                            extra={
                                <>
                                    <Square /> {ACTION_WORDS.stop}
                                </>
                            }
                            title={
                                title === undefined
                                    ? "Stop this work?"
                                    : `Stop "${title}"?`
                            }
                            confirm="Stop the work"
                            cancel="Keep it"
                            onConfirm={() =>
                                act.mutate({
                                    run: () => api.stop(ticketId),
                                    done: "Stopped",
                                })
                            }
                        >
                            {STOP_DOES}
                        </Confirm>
                    );

                if (action === "judge-again" && triggerId !== undefined)
                    return (
                        <Button
                            key={action}
                            variant={variant(action)}
                            disabled={act.isPending}
                            aria-busy={act.isPending}
                            data-action="retry"
                            onClick={() =>
                                act.mutate({
                                    run: () => api.reevaluate(triggerId),
                                    done: "haumea judges the message again",
                                })
                            }
                        >
                            <RotateCw
                                className={
                                    act.isPending ? "animate-spin" : undefined
                                }
                            />{" "}
                            {ACTION_WORDS["judge-again"]}
                        </Button>
                    );

                if (action === "dismiss" && decisionId !== undefined)
                    return (
                        <Button
                            key={action}
                            variant="ghost"
                            disabled={act.isPending}
                            onClick={() =>
                                act.mutate({
                                    run: () => api.dismiss(decisionId),
                                    done: "Dismissed. The message stays in Activity.",
                                })
                            }
                        >
                            <X /> {ACTION_WORDS.dismiss}
                        </Button>
                    );

                return null;
            })}
        </div>
    );
};
