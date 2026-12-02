// Owns the one Approval block of the dashboard: what a tool call asks with what a person needs to judge it (what
// the tool is, whether it says that it only reads, its arguments in full, who the work is for, why the agent wants
// it, which rule makes it ask), what Approve and Deny do, said before the press, and the two answers. The
// Overview, the Work detail and Ask all show this component, so one request has one pair of buttons however many
// places show it. With the blocks of `reason.tsx` it is the family of what a person answers.
import {
    useMutation,
    useMutationState,
    useQueryClient,
} from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { NameLine } from "@/components/identity";
import { RuleLink } from "@/components/rule-link";
import { State } from "@/components/state";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Code } from "@/components/ui/kbd";
import { Popover } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { api, type ApprovalView, type Done } from "@/lib/api";
import { type Json } from "@/lib/result-data";
import { cn } from "@/lib/utils";
import { tierWords } from "@/lib/words/tiers";

/** What the block shows of an Approval: the request, and what haumea knows around it when the place reads it. */
export type ApprovalAsk = Pick<ApprovalView, "id" | "tool" | "summary"> &
    Partial<
        Pick<
            ApprovalView,
            | "ticketId"
            | "description"
            | "readOnly"
            | "args"
            | "why"
            | "rule"
            | "askedBy"
        >
    > & {
        /** `pending` while it waits. Absent means it waits. */
        state?: string;
    };

type Verdict = "approve" | "deny";

interface Sent {
    verdict: Verdict;
    reason: string;
    /** Stop the work after the denial. */
    stop: boolean;
}

/** The event that opens the question of a denial on its button, for the key of the inbox. */
export const ASK_DENY = "haumea:ask-deny";

/** What Approve and Deny do, said before the press. One wording for every place. */
export const APPROVE_DOES =
    "Approve runs this one call. It cannot be taken back.";

export const DENY_DOES =
    "Deny: the call does not run. The agent is told and may propose something else or stop.";

// The Approvals whose answer is on its way. Two presses in one moment, in one block or in two, come before the
// page is drawn again: this holds from the first one.
const sending = new Set<string>();

/**
 * The answer of a person to one Approval. Every block of the same Approval shares it: while an answer is sent, and
 * after haumea took one, no block sends a second.
 */
const useAnswer = (approval: ApprovalAsk, conversation: string | undefined) => {
    const client = useQueryClient();
    const { id } = approval;
    const key = ["approval", id];

    const sent = useMutationState<{
        status: string;
        taken: boolean;
        verdict: Verdict | undefined;
    }>({
        filters: { mutationKey: key },
        select: (mutation) => ({
            status: mutation.state.status,
            // SAFETY: every mutation under this key is the one below, whose data is the action's answer.
            taken: (mutation.state.data as Done | undefined)?.done === true,
            // SAFETY: and whose variables are the answer that was sent.
            verdict: (mutation.state.variables as Sent | undefined)?.verdict,
        }),
    });

    const busy = sent.some((entry) => entry.status === "pending");
    const taken = sent.find((entry) => entry.taken);

    const answer = useMutation({
        mutationKey: key,
        mutationFn: async ({ verdict, reason, stop }: Sent) => {
            const done = await api.answer(
                conversation ?? "",
                id,
                verdict,
                reason
            );

            // The work ends after the denial reached haumea: the agent then never asks a second time.
            if (done.done && stop && approval.ticketId !== undefined)
                await api.stop(approval.ticketId);

            return done;
        },
        onSuccess: (done, { verdict, stop }) => {
            if (done.done)
                toast.success(
                    verdict === "approve"
                        ? `Approved: ${approval.tool} runs`
                        : stop
                          ? `Denied, and the work is stopped`
                          : `Denied: ${approval.tool} does not run`
                );
            else toast.error(done.why ?? done.error ?? "Not done");

            void client.invalidateQueries();
        },
        onSettled: () => {
            sending.delete(id);
        },
    });

    return {
        off: busy || taken !== undefined,
        taken: taken?.verdict,
        send: (verdict: Verdict, reason = "", stop = false) => {
            if (busy || taken !== undefined || sending.has(id)) return;

            sending.add(id);
            answer.mutate({ verdict, reason, stop });
        },
    };
};

/** How many characters of one argument show before "Show all". */
const VALUE_CHARS = 160;

/** One argument: its name, and its value as code. A long value shows its start and opens on a press. */
const Argument = ({ name, value }: { name: string; value: string }) => {
    const [open, setOpen] = useState(false);
    const long = value.length > VALUE_CHARS;

    return (
        <div className="flex min-w-0 items-baseline gap-2">
            <dt className="shrink-0 font-mono text-sm text-ink-2">{name}</dt>
            <dd className="min-w-0 font-mono text-sm break-all text-ink">
                {long && !open ? `${value.slice(0, VALUE_CHARS)}…` : value}
                {long && (
                    <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setOpen(!open)}
                        className="ml-2 rounded-sm font-sans text-xs font-medium text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink"
                    >
                        {open
                            ? "Show less"
                            : `Show all ${value.length} characters`}
                    </button>
                )}
            </dd>
        </div>
    );
};

/** The arguments of a call, each on its line. `args` is their JSON; without it the summary stands for them. */
export const Arguments = ({
    args,
    summary,
}: {
    args: string | undefined;
    summary: string;
}) => {
    let entries: [string, string][] | undefined;

    try {
        // SAFETY: the arguments of a call are one JSON object; anything else falls back to the summary.
        const parsed = JSON.parse(args ?? "") as Readonly<Record<string, Json>>;

        if (parsed !== null && typeof parsed === "object")
            entries = Object.entries(parsed).map(([name, value]) => [
                name,
                typeof value === "string" ? value : JSON.stringify(value),
            ]);
    } catch {
        entries = undefined;
    }

    if (entries === undefined)
        return summary === "" ? (
            <p className="text-sm text-ink-3">No arguments.</p>
        ) : (
            <Code>{summary}</Code>
        );

    if (entries.length === 0)
        return <p className="text-sm text-ink-3">No arguments.</p>;

    return (
        <dl aria-label="Arguments" className="min-w-0 space-y-0.5">
            {entries.map(([name, value]) => (
                <Argument key={name} name={name} value={value} />
            ))}
        </dl>
    );
};

/** One fact about the call: a quiet label, and what it says. */
const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
    <div className="grid grid-cols-[5.5rem_1fr] items-baseline gap-x-3 max-sm:grid-cols-1">
        <dt className="text-xs text-ink-3">{label}</dt>
        <dd className="min-w-0 text-base">{children}</dd>
    </div>
);

/** The reason of a denial, in a popover: the agent reads it. Enter sends; a second button also ends the work. */
const DenyWithReason = ({
    approval,
    off,
    onDeny,
}: {
    approval: ApprovalAsk;
    off: boolean;
    onDeny: (reason: string, stop: boolean) => void;
}) => {
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState("");
    const frame = useRef<HTMLSpanElement>(null);

    // The key of the inbox (`d`) asks for the same question as a press of the button.
    useEffect(() => {
        // The event comes from the button and is heard on the frame around it.
        const heard = frame.current;
        const ask = () => setOpen(true);

        heard?.addEventListener(ASK_DENY, ask);

        return () => heard?.removeEventListener(ASK_DENY, ask);
    }, []);

    const deny = (stop: boolean) => {
        setOpen(false);
        onDeny(reason, stop);
    };

    return (
        <span ref={frame} className="contents">
            <Popover
                open={open}
                onOpenChange={setOpen}
                title={`Deny ${approval.tool}?`}
                trigger={
                    <Button
                        disabled={off}
                        data-action="deny"
                        aria-label="Deny"
                    />
                }
                label={
                    <>
                        <X /> Deny…
                    </>
                }
            >
                <p className="text-sm text-ink-2">{DENY_DOES}</p>
                <Textarea
                    autoFocus
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    onKeyDown={(event) => {
                        if (
                            event.key === "Enter" &&
                            !event.shiftKey &&
                            !event.nativeEvent.isComposing
                        ) {
                            event.preventDefault();
                            deny(false);
                        }
                    }}
                    rows={2}
                    aria-label="Why you deny it. The agent reads this."
                    placeholder="Why? The agent reads this. (optional)"
                    className="min-h-14"
                />
                <div className="flex flex-wrap items-center gap-2">
                    <Button variant="primary" onClick={() => deny(false)}>
                        Deny the call
                    </Button>
                    {approval.ticketId !== undefined && (
                        <Button variant="danger" onClick={() => deny(true)}>
                            Deny and stop the work
                        </Button>
                    )}
                </div>
            </Popover>
        </span>
    );
};

/**
 * One Approval. `conversation` is the conversation of Ask where the dashboard may answer; without one the block
 * says where the request was asked and has no button. An Approval that is answered shows its answer in place of
 * the buttons. `brief` is for a place that already tells the story around the call, such as a conversation: the
 * facts then stay one level below.
 */
export const ApprovalBlock = ({
    approval,
    conversation,
    elsewhere = [],
    brief = false,
    className,
}: {
    approval: ApprovalAsk;
    conversation?: string | undefined;
    elsewhere?: readonly string[];
    brief?: boolean;
    className?: string;
}) => {
    const answer = useAnswer(approval, conversation);
    const waits = (approval.state ?? "pending") === "pending";
    const { rule, askedBy } = approval;

    if (!waits)
        return (
            // An Approval that is answered is one line: what was asked, and the answer beside it.
            <div
                data-slot="approval"
                role="group"
                aria-label={`Approval for ${approval.tool}`}
                className={cn(
                    "flex flex-wrap items-baseline gap-x-3 gap-y-1",
                    className
                )}
            >
                <span className="flex flex-wrap items-baseline gap-x-2 text-base">
                    <span className="text-ink-2">Asked to run</span>
                    <Code className="font-medium">{approval.tool}</Code>
                    {approval.summary !== "" && (
                        <>
                            <span className="text-ink-2">with</span>
                            <Code>{approval.summary}</Code>
                        </>
                    )}
                </span>
                <State
                    family="approval"
                    state={approval.state ?? ""}
                    className="animate-arrive"
                />
            </div>
        );

    return (
        <div
            data-slot="approval"
            role="group"
            aria-label={`Approval for ${approval.tool}`}
            className={cn("space-y-3", className)}
        >
            <div className="space-y-1">
                <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-lg">
                    <span className="text-ink-2">Wants to run</span>
                    <Code className="font-semibold">{approval.tool}</Code>
                    {brief && approval.summary !== "" && (
                        <>
                            <span className="text-ink-2">with</span>
                            <Code className="text-[0.8em]">
                                {approval.summary}
                            </Code>
                        </>
                    )}
                </p>
                {approval.description !== undefined &&
                    approval.description !== "" && (
                        <p className="max-w-measure text-base text-ink-2">
                            {approval.description}
                        </p>
                    )}
            </div>

            {!brief && (
                <dl className="space-y-1.5">
                    <Fact label="Arguments">
                        <Arguments
                            args={approval.args}
                            summary={approval.summary}
                        />
                    </Fact>
                    {approval.readOnly !== undefined && (
                        <Fact label="Effect">
                            {approval.readOnly
                                ? "The tool says that it only reads. haumea does not check that."
                                : "It may change something: the tool does not say that it only reads."}
                        </Fact>
                    )}
                    {approval.why !== undefined && approval.why !== "" && (
                        <Fact label="The agent says">
                            <span className="whitespace-pre-wrap">
                                {approval.why}
                            </span>
                        </Fact>
                    )}
                    {askedBy !== undefined && (
                        <Fact label="For">
                            {askedBy.explicit
                                ? `${askedBy.name}, who asked through ${askedBy.source}`
                                : `work haumea started itself from an event of ${askedBy.name} on ${askedBy.source}`}
                        </Fact>
                    )}
                    {rule !== undefined && (
                        <Fact label="Asks because">
                            <RuleLink rule={rule}>
                                tool permission {rule.number}
                            </RuleLink>{" "}
                            says: {tierWords(rule.tier).sentence}
                        </Fact>
                    )}
                </dl>
            )}

            {answer.taken !== undefined ? (
                <State
                    tone={answer.taken === "approve" ? "live" : "quiet"}
                    className="animate-arrive"
                >
                    {answer.taken === "approve"
                        ? `Approved · ${approval.tool} runs`
                        : `Denied · ${approval.tool} does not run`}
                </State>
            ) : conversation === undefined ? (
                <p className="text-sm text-ink-2">
                    Answer it where it was asked
                    {elsewhere.length > 0 && `: ${elsewhere.join(", ")}`}. The
                    dashboard answers only what was asked in Ask.
                </p>
            ) : (
                <div className="space-y-2">
                    {/* An agent that drives this page never answers for the person: both buttons need a person. */}
                    <div
                        className="flex flex-wrap items-center gap-2"
                        data-agent-confirm={`Answers the Approval of ${approval.tool}${approval.summary === "" ? "" : ` with ${approval.summary}`}`}
                    >
                        <Button
                            variant="primary"
                            disabled={answer.off}
                            data-action="approve"
                            aria-label="Approve"
                            onClick={() => answer.send("approve")}
                        >
                            <Check /> Approve once
                        </Button>
                        <DenyWithReason
                            approval={approval}
                            off={answer.off}
                            onDeny={(reason, stop) =>
                                answer.send("deny", reason, stop)
                            }
                        />
                    </div>
                    <p className="max-w-measure text-xs text-ink-3">
                        {APPROVE_DOES} {DENY_DOES}
                    </p>
                    {!brief && <NameLine />}
                </div>
            )}
        </div>
    );
};
