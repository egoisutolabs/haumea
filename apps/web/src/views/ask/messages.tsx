// Owns what a conversation shows: a message with what it needs from the person, the tool calls of the work a
// message started, and the working indicator with the text that the agent writes now.
import { ApprovalBlock } from "@/components/approval";
import { Hint } from "@/components/hint";
import { InlineLink } from "@/components/list-states";
import { Line, Prose } from "@/components/markdown";
import { NeededBlock } from "@/components/needed";
import { JudgeAgain } from "@/components/decision-row";
import { Elapsed } from "@/components/age";
import { Dot, State } from "@/components/state";
import { type ChatMessage } from "@/lib/api";
import { type CallStep, type Need } from "@/lib/api/answers";
import { clock } from "@/lib/format";
import { href } from "@/lib/route";
import { cn } from "@/lib/utils";
import { stateWord, decisionReason } from "@/lib/words/states";
import { Steps } from "@/views/ask/steps";

/**
 * Shows one message, its decision, and what it needs. `need` is given to the message that asks what its work
 * waits for now: it shows as the block a person answers. `steps` are the tool calls of the work this message
 * started: they stand under it, where the work happened.
 */
export const Bubble = ({
    message,
    conversation,
    need,
    steps = [],
    known = false,
    told = false,
    answer,
    quiet = [],
}: {
    /** The call this message is the whole answer of: it then shows that answer one time, and nothing around it. */
    answer?: CallStep | undefined;
    /** The calls whose answer a message below shows whole: their rows do not repeat it. */
    quiet?: readonly string[];
    message: ChatMessage;
    conversation: string;
    need?: Need | undefined;
    /** The conversation already says why the agent stopped (a denied call): the question does not say it again. */
    told?: boolean;
    steps?: readonly CallStep[];
    /** The message's work is on the page: it has a link to it. */
    known?: boolean;
}) => {
    const mine = message.role === "person";
    const asks = !mine && need !== undefined && need.kind !== "approval";

    return (
        <div
            data-role={message.role}
            className={cn(
                "flex w-full animate-arrive flex-col gap-1",
                mine ? "items-end" : "items-start"
            )}
        >
            <div
                className={cn(
                    "max-w-[min(42rem,88%)] min-w-0",
                    mine
                        ? "rounded-lg rounded-br-sm bg-sunken px-3.5 py-2"
                        : cn(
                              "border-l-2 pl-3.5 transition-colors duration-(--slow)",
                              asks || message.approval?.state === "pending"
                                  ? "border-signal"
                                  : "border-line-strong"
                          )
                )}
            >
                {mine ? (
                    // A person's words show as they were typed: a command keeps its underscores and braces.
                    <p className="text-base leading-relaxed break-words whitespace-pre-wrap">
                        {message.text}
                    </p>
                ) : message.approval !== undefined ? (
                    <ApprovalBlock
                        approval={message.approval}
                        conversation={conversation}
                    />
                ) : asks ? (
                    <NeededBlock need={need} field="below" told={told} />
                ) : answer !== undefined && answer.state !== "done" ? (
                    // The row of the call above says what went wrong: the agent's line about it is not
                    // said a second time.
                    <p
                        data-slot="echoed-failure"
                        className="text-sm text-ink-2"
                    >
                        The agent reported this and stopped.
                    </p>
                ) : answer !== undefined ? (
                    <div data-slot="sole-answer" className="space-y-1">
                        <p className="text-sm text-ink-2">
                            <code className="font-mono text-[0.93em] text-ink">
                                {answer.tool}
                            </code>{" "}
                            answered
                        </p>
                        <pre className="max-h-72 overflow-auto font-mono text-sm leading-relaxed break-words whitespace-pre-wrap">
                            {answer.output}
                        </pre>
                    </div>
                ) : (
                    <Prose text={message.text} />
                )}
            </div>

            <div className="flex max-w-full flex-wrap items-center gap-x-2 px-1 text-xs text-ink-3">
                <span>{clock(message.at)}</span>
                {!mine &&
                    message.purpose !== undefined &&
                    message.purpose !== "result" &&
                    message.purpose !== "approval" &&
                    message.purpose !== "attention" && (
                        <span>{message.purpose}</span>
                    )}
                {known && message.ticketId !== undefined && (
                    <InlineLink
                        href={href("work", message.ticketId)}
                        className="font-normal text-ink-3"
                    >
                        Open the work
                    </InlineLink>
                )}
                {mine &&
                    message.decision !== undefined &&
                    message.decision.kind !== "accept" &&
                    message.decision.kind !== "attach" &&
                    message.decision.kind !== "unavailable" && (
                        <Hint
                            text={decisionReason(message.decision)}
                            className={cn(
                                "max-w-80 truncate",
                                message.decision.kind === "unavailable" &&
                                    "text-fault"
                            )}
                        >
                            {message.decision.kind === "unavailable" ? (
                                stateWord("decision", "unavailable")
                            ) : (
                                <Line text={decisionReason(message.decision)} />
                            )}
                        </Hint>
                    )}
            </div>

            {mine && message.decision?.kind === "unavailable" && (
                <div
                    role="alert"
                    className="flex max-w-[min(42rem,100%)] flex-wrap items-center justify-end gap-x-3 gap-y-1 self-end"
                >
                    <span className="min-w-0 text-right text-sm">
                        <State tone="fault" className="whitespace-normal">
                            haumea could not judge this message
                        </State>
                        <span className="block text-ink-2">
                            <Line text={decisionReason(message.decision)} />
                        </span>
                    </span>
                    <JudgeAgain triggerId={message.id} />
                </div>
            )}

            {steps.length > 0 && (
                <Steps steps={steps} quiet={quiet} className="mt-1" />
            )}
        </div>
    );
};

/**
 * Shows what haumea does while the conversation is busy. With `live`, the text that the agent's model wrote so
 * far stands like a message of haumea, marked as not finished. The real message replaces it.
 */
export const Working = ({
    text,
    live,
    since,
    stuck,
}: {
    text: string;
    live?: string | undefined;
    /** Since when haumea is at it, in epoch milliseconds: a wait that lasts shows its length. */
    since?: number | undefined;
    /** haumea knows that this will not go on by itself, and why: the line says so in place of "working". */
    stuck?: string | undefined;
}) => (
    <div
        role="status"
        className="flex w-full animate-arrive flex-col items-start gap-1"
    >
        {live === undefined || live === "" ? (
            stuck !== undefined ? (
                <div className="flex items-baseline gap-2.5 pl-1 text-sm">
                    <State tone="fault" className="whitespace-normal">
                        {stuck}
                    </State>
                </div>
            ) : (
                <div className="flex items-center gap-2.5 pl-1 text-sm text-ink-2">
                    <Dot tone="live" />
                    <span>
                        <Line text={text} />
                        {since !== undefined && Date.now() - since > 10_000 && (
                            <>
                                {" · "}
                                <Elapsed since={since} />
                            </>
                        )}
                    </span>
                </div>
            )
        ) : (
            <>
                <div
                    aria-label="haumea is writing"
                    className="max-w-[min(42rem,88%)] border-l-2 border-signal pl-3.5"
                >
                    <Prose text={live} />
                </div>
                <div className="flex items-center gap-2 px-1 text-xs text-ink-3">
                    <Dot tone="live" />
                    <span>writing…</span>
                </div>
            </>
        )}
    </div>
);
