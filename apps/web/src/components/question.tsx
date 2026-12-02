// Owns the two blocks a person answers in words: a question of the agent, whole, and a result that waits for a
// person's confirmation. Each has its answer field in place. With the Approval block they are one family: the
// Overview, the page of the work and Ask show the same block, and one need takes one answer however many show it.
import {
    useMutation,
    useMutationState,
    useQueryClient,
} from "@tanstack/react-query";
import { ArrowUp, Check, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useState } from "react";
import { Prose } from "@/components/markdown";
import { ReasonActions, ReasonSaid } from "@/components/reason";
import { State } from "@/components/state";
import { Disclosure } from "@/components/ui/disclosure";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import {
    answers,
    type ConfirmNeed,
    type QuestionNeed,
} from "@/lib/api/answers";
import { type Done } from "@/lib/api/request";
import { useDraft } from "@/lib/drafts";
import { cn } from "@/lib/utils";
import { REASON_WORDS } from "@/lib/words/reasons";

type Asked = QuestionNeed | ConfirmNeed;

// The needs whose answer is on its way. Two presses in one moment, in one block or in two, come before the page
// is drawn again: this holds from the first one.
const sending = new Set<string>();

/**
 * The answer of a person to one need. Every block of the same need shares it: while an answer is sent, and after
 * haumea took one, no block sends a second. `sent` is the text haumea took, shown in place of the field.
 */
const useReply = (need: Asked) => {
    const client = useQueryClient();
    const key = ["reply", need.key];
    const [draft, setDraft] = useDraft(`answer:${need.key}`);

    const all = useMutationState<{
        status: string;
        taken: boolean;
        text: string;
    }>({
        filters: { mutationKey: key },
        select: (mutation) => {
            // SAFETY: every mutation under this key is the one below, whose data is the action's answer.
            const done = mutation.state.data as Done | undefined;
            // SAFETY: and whose variables are the text that was sent.
            const text = mutation.state.variables as string | undefined;

            return {
                status: mutation.state.status,
                taken: done?.done === true,
                text: text ?? "",
            };
        },
    });

    const busy = all.some((entry) => entry.status === "pending");
    const taken = all.find((entry) => entry.taken);

    const reply = useMutation({
        mutationKey: key,
        mutationFn: (text: string) => answers.answer(need.ticketId, text),
        onSuccess: (done) => {
            if (done.done) setDraft("");
            else toast.error(done.why ?? done.error ?? "Not sent");

            void client.invalidateQueries();
        },
        onSettled: () => {
            sending.delete(need.key);
        },
    });

    return {
        draft,
        setDraft,
        off: busy || taken !== undefined,
        sent: taken?.text,
        send: (text: string) => {
            const words = text.trim();

            if (
                words === "" ||
                busy ||
                taken !== undefined ||
                sending.has(need.key)
            )
                return;

            sending.add(need.key);
            reply.mutate(words);
        },
    };
};

/** How many characters, or lines, of a question show before "Show all". */
const CLAMP_CHARS = 420;

const CLAMP_LINES = 6;

const isLong = (text: string): boolean =>
    text.length > CLAMP_CHARS || text.split("\n").length > CLAMP_LINES;

/** The text of a question or a result, whole. A long one shows its start, and "Show all" opens the rest. */
export const AskedText = ({
    text,
    reading = false,
    className,
}: {
    text: string;
    /** The text stands among messages a person reads, as in Ask: it has their size, not a decision's. */
    reading?: boolean;
    className?: string;
}) => {
    const long = isLong(text);
    const [open, setOpen] = useState(false);

    return (
        <div className={cn("min-w-0", className)}>
            <div
                data-clamped={long && !open ? "" : undefined}
                className={cn(
                    long &&
                        !open &&
                        "max-h-36 overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]"
                )}
            >
                <Prose text={text} className={reading ? "" : "text-lg"} />
            </div>
            {long && (
                <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                    className="mt-1 rounded-sm text-sm font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink"
                >
                    {open ? "Show less" : "Show all"}
                </button>
            )}
        </div>
    );
};

/** Where an answer goes when the dashboard cannot send it: the work was asked for in another place. */
const Elsewhere = ({ need }: { need: Asked }) => (
    <p className="text-sm text-ink-2">
        Answer it where it was asked
        {need.elsewhere.length > 0 && `: ${need.elsewhere.join(", ")}`}. The
        dashboard answers only what was asked in Ask.
    </p>
);

/** The answer that haumea took, in place of the field. */
const Sent = ({ text }: { text: string }) => (
    <div className="animate-arrive space-y-1">
        <State tone="live">Answer sent</State>
        <p className="border-l-2 border-line-strong pl-3 text-base break-words whitespace-pre-wrap text-ink-2">
            {text}
        </p>
    </div>
);

/** The field of an answer with Send. Enter sends, Shift and Enter makes a new line. */
const AnswerField = ({
    need,
    reply,
    placeholder,
    children,
    quiet = false,
}: {
    need: Asked;
    reply: ReturnType<typeof useReply>;
    placeholder: string;
    /** Answers of one press, before the field. With them, Send is not the first action of the block. */
    children?: ReactNode;
    /** The block has a first action of its own, such as "Run it again": Send is then a quiet button. */
    quiet?: boolean;
}) => {
    const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
        if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
        ) {
            event.preventDefault();
            reply.send(reply.draft);
        }
    };

    return (
        // A browser agent may fill the field, and a person sends: an answer steers work under a person's name.
        <div
            className="space-y-2"
            data-agent-confirm={`Sends your answer to "${need.title}"`}
        >
            {children}
            <div className="flex items-end gap-2">
                <Textarea
                    value={reply.draft}
                    onChange={(event) => reply.setDraft(event.target.value)}
                    onKeyDown={onKey}
                    rows={1}
                    disabled={reply.off}
                    aria-label={`Your answer to ${need.title}`}
                    placeholder={placeholder}
                    className="max-h-40 min-h-8 flex-1 resize-none [field-sizing:content]"
                />
                <Button
                    variant={
                        children === undefined && !quiet
                            ? "primary"
                            : "secondary"
                    }
                    disabled={reply.off || reply.draft.trim() === ""}
                    onClick={() => reply.send(reply.draft)}
                >
                    <ArrowUp /> Send
                </Button>
            </div>
        </div>
    );
};

/**
 * A question of the agent: its text whole, and the field that answers it. `field="below"` is for Ask, where the
 * composer under the conversation is the answer field: the block then only says so. `told` is for a place that
 * already says why the agent stopped, such as a conversation where the step above reads "A person denied this
 * call": the block then says what is needed in one line, and keeps the agent's words one level below.
 */
export const QuestionBlock = ({
    need,
    field = "here",
    told = false,
    className,
}: {
    need: QuestionNeed;
    field?: "here" | "below";
    told?: boolean;
    className?: string;
}) => {
    const reply = useReply(need);
    const { reason } = need;
    // A stop that is no question: a tool failed, the Policy refused a call, a person denied one, an Approval
    // was lost. haumea's sentence says which; what the agent wrote about it is one level below.
    const happened = reason !== undefined && reason.kind !== "question";

    return (
        <div
            data-slot="question"
            data-kind={reason?.kind ?? "question"}
            role="group"
            aria-label={
                happened
                    ? `${REASON_WORDS[reason.kind]}: ${need.title}`
                    : `Question of ${need.title}`
            }
            className={cn(told ? "space-y-1" : "space-y-3", className)}
        >
            {told ? (
                <Disclosure summary="What the agent wrote when it stopped">
                    <div className="pt-1 pl-5">
                        <AskedText text={need.text} reading />
                    </div>
                </Disclosure>
            ) : happened ? (
                <>
                    <ReasonSaid
                        reason={reason}
                        {...(field === "below"
                            ? { className: "text-base" }
                            : {})}
                    />
                    <Disclosure summary="What the agent wrote when it stopped">
                        <div className="pt-1 pl-5">
                            <AskedText text={need.text} reading />
                        </div>
                    </Disclosure>
                </>
            ) : (
                <>
                    <p className="text-base text-ink-2">
                        {need.failed
                            ? "The agent stopped and says:"
                            : "The agent stopped and asks:"}
                    </p>
                    <AskedText text={need.text} reading={field === "below"} />
                </>
            )}
            {reason !== undefined && reply.sent === undefined && (
                <ReasonActions
                    reason={reason}
                    ticketId={need.ticketId}
                    title={need.title}
                    quiet={!happened}
                />
            )}
            {reply.sent !== undefined ? (
                <Sent text={reply.sent} />
            ) : field === "below" ? (
                <State tone="act">
                    {told || happened
                        ? "The agent stopped. Say what it should do instead, below"
                        : "Waits for your answer, below"}
                </State>
            ) : need.conversation === undefined ? (
                <Elsewhere need={need} />
            ) : (
                <AnswerField
                    need={need}
                    reply={reply}
                    quiet={happened}
                    placeholder={
                        happened
                            ? "Or tell the agent what to do instead"
                            : "Write your answer"
                    }
                />
            )}
        </div>
    );
};

/** What the two answers of one press send, as the person's own message. */
export const CONFIRM_WORDS = {
    yes: "Yes, it is fixed.",
    no: "No, it is not fixed.",
} as const;

/** A result that no event confirmed in time: what haumea asks, the result, and the answers. */
export const ConfirmBlock = ({
    need,
    field = "here",
    className,
}: {
    need: ConfirmNeed;
    field?: "here" | "below";
    className?: string;
}) => {
    const reply = useReply(need);

    return (
        <div
            data-slot="confirm"
            role="group"
            aria-label={`Confirmation of ${need.title}`}
            className={cn("space-y-3", className)}
        >
            <p className="text-lg">{need.asks}</p>
            <AskedText
                text={need.text}
                reading={field === "below"}
                className="text-ink-2"
            />
            {reply.sent !== undefined ? (
                <Sent text={reply.sent} />
            ) : field === "below" ? (
                <State tone="act">Waits for your answer, below</State>
            ) : need.conversation === undefined ? (
                <Elsewhere need={need} />
            ) : (
                <AnswerField
                    need={need}
                    reply={reply}
                    placeholder="Or say more"
                >
                    <div className="flex flex-wrap gap-2">
                        <Button
                            variant="primary"
                            disabled={reply.off}
                            onClick={() => reply.send(CONFIRM_WORDS.yes)}
                        >
                            <Check /> Yes, it is fixed
                        </Button>
                        <Button
                            disabled={reply.off}
                            onClick={() => reply.send(CONFIRM_WORDS.no)}
                        >
                            <X /> No, not fixed
                        </Button>
                    </div>
                </AnswerField>
            )}
        </div>
    );
};
