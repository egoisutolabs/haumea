// Owns the Ask view: the conversations, the conversation with its header, its messages and the work under them,
// and the composer. The header says whose turn it is: haumea works, or it waits for the person.
import { ArrowDown } from "lucide-react";
import {
    EmptyState,
    FirstRead,
    InlineLink,
    ReadFailed,
} from "@/components/list-states";
import { Page } from "@/components/page";
import { State } from "@/components/state";
import { Button, buttonClass } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ticketState, WorkTitle } from "@/components/work-row";
import { type ChatMessage } from "@/lib/api";
import { type CallStep, type Need } from "@/lib/api/answers";
import { href, hrefOf } from "@/lib/route";
import { FirstRun, ModelLine } from "@/views/ask/capability";
import { Composer } from "@/views/ask/composer";
import {
    ConversationRail,
    ConversationSwitch,
    UNTITLED,
} from "@/views/ask/conversations";
import { Bubble, Working } from "@/views/ask/messages";
import {
    type ConversationState,
    JUDGING,
    type Turn,
    useConversation,
} from "@/views/ask/use-conversation";
import { useFollow } from "@/views/ask/use-follow";

/**
 * Whose turn it is, as a state: nothing shows while nothing runs and nothing waits. `stuck` is why haumea does
 * not go on by itself, when it knows: the header then never says that it works.
 */
const TurnState = ({
    turn,
    stuck,
}: {
    turn: Turn;
    stuck: string | undefined;
}) =>
    stuck !== undefined ? (
        <State tone="fault" className="shrink-0 animate-arrive">
            {stuck}
        </State>
    ) : turn === "haumea" ? (
        <State tone="live" className="shrink-0 animate-arrive">
            haumea is working
        </State>
    ) : turn === "person" ? (
        <State tone="act" className="shrink-0 animate-arrive">
            Waits for you
        </State>
    ) : null;

/**
 * The work of the conversation: each open piece of work as a link with its state, and the ended ones as one
 * count, so the line never takes the room of the messages.
 */
const ConversationWork = ({
    conversation,
}: {
    conversation: ConversationState["conversation"];
}) => {
    const tickets = conversation.data?.tickets ?? [];
    const open = tickets.filter((ticket) => ticket.open);
    const ended = tickets.length - open.length;

    if (tickets.length === 0) return null;

    return (
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-2 text-sm sm:px-8">
            {open.map((ticket) => (
                <a
                    key={ticket.id}
                    href={href("work", ticket.id)}
                    className="flex max-w-full min-w-0 items-center gap-2 rounded-sm"
                >
                    <State {...ticketState(ticket)} />
                    <span className="min-w-0 truncate text-ink-2">
                        <WorkTitle
                            title={ticket.title}
                            request={ticket.request}
                        />
                    </span>
                </a>
            ))}
            {ended > 0 && (
                <InlineLink
                    href={hrefOf({
                        view: "work",
                        query: { state: "ended" },
                    })}
                    className="font-normal text-ink-3"
                >
                    {ended} ended piece{ended === 1 ? "" : "s"} of work
                </InlineLink>
            )}
        </div>
    );
};

/** What stands with each message: the need it asks, and the tool calls it caused. */
interface Placed {
    message: ChatMessage;
    need: Need | undefined;
    steps: readonly CallStep[];
    /** The last call of the need's work was denied: the step under the request says so already. */
    told: boolean;
    /** The call this message is the whole answer of. */
    answer: CallStep | undefined;
    /** The calls under this message whose answer a message below shows whole. */
    quiet: string[];
}

/**
 * The call a message of haumea is the whole answer of: a result that cites one call, whose text ends with what
 * that call answered. Such a message says nothing the call did not: the conversation shows the answer one time.
 */
export const soleCall = (
    message: ChatMessage,
    steps: readonly CallStep[]
): CallStep | undefined => {
    if (message.role !== "haumea" || message.approval !== undefined)
        return undefined;

    const [said, evidence] = message.text.split("**Evidence**");

    // One piece of evidence, and no second one.
    if (evidence === undefined || /\[2\]/.test(evidence)) return undefined;

    return steps.find(
        (step) =>
            step.state === "done" &&
            step.output !== undefined &&
            step.output.trim() !== "" &&
            (said ?? "").trim().endsWith(step.output.trim())
    );
};

/**
 * The call a message of haumea only reports the failure of: its text ends with the error that the call's row
 * already shows. The conversation then says in one quiet line that the agent stopped there.
 */
export const echoedFailure = (
    message: ChatMessage,
    steps: readonly CallStep[]
): CallStep | undefined =>
    message.role !== "haumea" || message.approval !== undefined
        ? undefined
        : steps.find(
              (step) =>
                  step.state !== "done" &&
                  step.output !== undefined &&
                  step.output.trim() !== "" &&
                  message.text.trim().endsWith(step.output.trim())
          );

/**
 * Puts what the work needs and did at its messages. The tool calls of a piece of work stand under the person's
 * message that started it, one time. What the work needs now stands at haumea's last message about that work.
 */
const placed = (
    messages: readonly ChatMessage[],
    steps: Readonly<Record<string, CallStep[]>>,
    needs: ReadonlyMap<string, Need>
): Placed[] => {
    const started = new Set<string>();

    const lastOf = new Map(
        messages.flatMap((message) =>
            message.role === "haumea" && message.ticketId !== undefined
                ? [[message.ticketId, message.id] as const]
                : []
        )
    );

    const rows = messages.map((message, index): Placed => {
        const work = message.decision?.ticketId;
        const all = work === undefined ? [] : (steps[work] ?? []);

        // haumea says which message each call followed. An older haumea does not: the calls of a piece of
        // work then stand under the message that started it.
        const told = all.some((step) => step.messageId !== undefined);

        const starts =
            message.role === "person" &&
            work !== undefined &&
            !started.has(work);

        if (starts) started.add(work);

        const own =
            message.role !== "person"
                ? []
                : told
                  ? all.filter((step) => step.messageId === message.id)
                  : starts
                    ? all
                    : [];

        // A person wrote again on this work after haumea asked: the question is answered, and it gives way.
        const answered =
            message.ticketId !== undefined &&
            messages
                .slice(index + 1)
                .some(
                    (later) =>
                        later.role === "person" &&
                        (later.decision === undefined ||
                            later.decision.ticketId === message.ticketId)
                );

        return {
            message,
            need:
                message.ticketId !== undefined &&
                lastOf.get(message.ticketId) === message.id &&
                !answered
                    ? needs.get(message.ticketId)
                    : undefined,
            steps: own,
            told:
                message.ticketId !== undefined &&
                steps[message.ticketId]?.at(-1)?.state === "denied",
            answer:
                message.ticketId === undefined
                    ? undefined
                    : (soleCall(message, steps[message.ticketId] ?? []) ??
                      echoedFailure(message, steps[message.ticketId] ?? [])),
            quiet: [],
        };
    });

    // A call whose whole answer a message shows does not show it a second time in its row.
    const shown = rows.flatMap((row) =>
        row.answer?.state === "done" ? [row.answer.id] : []
    );

    return rows.map((row) => ({
        ...row,
        quiet: row.steps
            .filter((step) => shown.includes(step.id))
            .map((step) => step.id),
    }));
};

/** Shows a conversation, its work, and the message composer. */
export const Ask = ({ id }: { id: string | undefined }) => {
    const talk = useConversation(id);
    const { state, list, conversation, messages, pending, busy, live } = talk;

    const follow = useFollow(
        messages.length + (pending === undefined ? 0 : 1),
        `${busy ?? ""}:${live?.length ?? 0}`,
        id ?? ""
    );

    if (state.data === undefined && state.isError)
        return (
            <Page>
                <ReadFailed what="Ask" query={state} />
            </Page>
        );

    if (state.data !== undefined && !state.data.enabled)
        return (
            <Page>
                <EmptyState title="Ask is not turned on">
                    {state.data.hint}
                </EmptyState>
            </Page>
        );

    const title =
        id === undefined
            ? UNTITLED
            : (list.data?.find((entry) => entry.id === id)?.title ??
                  messages.find((message) => message.role === "person")?.text ??
                  "") ||
              UNTITLED;

    const known = new Set(
        (conversation.data?.tickets ?? []).map((ticket) => ticket.id)
    );

    const empty =
        id === undefined ||
        (messages.length === 0 &&
            pending === undefined &&
            conversation.data !== undefined);

    // The address names a conversation haumea never had: the page says so, and starts no new one in silence.
    const unknown =
        id !== undefined &&
        conversation.data?.known === false &&
        pending === undefined &&
        !talk.send.isPending;

    // haumea knows that it cannot judge now: a message that waits to be judged is not "being worked on".
    const judges = busy === JUDGING;

    const stuck =
        judges && talk.judging?.state === "failing"
            ? "Not judged: the judging does not work"
            : talk.worker !== undefined &&
                talk.worker.state !== "ok" &&
                talk.turn === "haumea" &&
                !judges
              ? "The model for the work does not answer"
              : undefined;

    const lastMine = messages.findLast((message) => message.role === "person");

    return (
        <div className="flex h-full min-h-0 max-md:flex-col">
            <ConversationRail list={list} id={id} />

            <section
                aria-label="The conversation"
                className="relative flex min-h-0 min-w-0 flex-1 flex-col"
            >
                <header className="flex min-h-11 items-center gap-3 border-b border-line py-1.5 pr-4 pl-2 md:px-8">
                    <ConversationSwitch list={list} id={id} title={title} />
                    <h2 className="min-w-0 flex-1 truncate text-sm font-medium max-md:hidden">
                        {title}
                    </h2>
                    <TurnState turn={talk.turn} stuck={stuck} />
                </header>

                {state.data?.hint !== undefined && (
                    <p className="border-b border-line bg-signal-soft px-4 py-2 text-sm sm:px-8">
                        {state.data.hint}
                    </p>
                )}

                <div
                    ref={follow.scroller}
                    onScroll={follow.onScroll}
                    className="min-h-0 flex-1 overflow-y-auto"
                >
                    <div
                        role="log"
                        aria-label="Messages"
                        className="mx-auto flex min-h-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-8 sm:py-8"
                    >
                        {unknown ? (
                            <EmptyState
                                title="No such conversation"
                                action={
                                    <a
                                        href={href("ask")}
                                        className={buttonClass("primary")}
                                    >
                                        New conversation
                                    </a>
                                }
                            >
                                haumea has no conversation with this id. It may
                                be older than what haumea keeps, or the link is
                                cut. Nothing was started.
                            </EmptyState>
                        ) : empty ? (
                            <FirstRun
                                capability={talk.capability}
                                send={talk.submit}
                            />
                        ) : (
                            <>
                                {conversation.data === undefined &&
                                    pending === undefined && (
                                        <FirstRead
                                            what="this conversation"
                                            query={conversation}
                                        >
                                            <Skeleton className="h-16 w-2/3" />
                                        </FirstRead>
                                    )}
                                {placed(messages, talk.steps, talk.needs).map(
                                    (entry) => (
                                        <Bubble
                                            key={entry.message.id}
                                            message={entry.message}
                                            conversation={id ?? ""}
                                            need={entry.need}
                                            told={entry.told}
                                            steps={entry.steps}
                                            answer={entry.answer}
                                            quiet={entry.quiet}
                                            known={
                                                entry.message.ticketId !==
                                                    undefined &&
                                                known.has(
                                                    entry.message.ticketId
                                                )
                                            }
                                        />
                                    )
                                )}
                                {pending !== undefined && (
                                    <div className="flex animate-arrive justify-end opacity-60">
                                        <p className="max-w-[min(42rem,88%)] rounded-lg rounded-br-sm bg-sunken px-3.5 py-2 text-base break-words whitespace-pre-wrap">
                                            {pending.text}
                                        </p>
                                    </div>
                                )}
                                {busy !== undefined && (
                                    <Working
                                        text={busy}
                                        live={live}
                                        since={
                                            judges ? lastMine?.at : undefined
                                        }
                                        stuck={
                                            stuck === undefined
                                                ? undefined
                                                : judges
                                                  ? `haumea cannot judge this message now. ${talk.judging?.said ?? ""}`
                                                  : "The model that does the work does not answer. The work goes on when it does."
                                        }
                                    />
                                )}
                            </>
                        )}
                    </div>
                </div>

                <div className="relative">
                    {follow.unseen > 0 && (
                        <Button
                            size="sm"
                            onClick={follow.jump}
                            className="absolute -top-10 left-1/2 -translate-x-1/2 animate-arrive shadow-pop"
                        >
                            <ArrowDown />
                            {follow.unseen} new message
                            {follow.unseen === 1 ? "" : "s"}
                        </Button>
                    )}
                    <ConversationWork conversation={conversation} />
                    {!unknown && (
                        <Composer
                            place={id ?? ""}
                            stuck={
                                stuck !== undefined ||
                                talk.judging?.state === "failing"
                            }
                            capability={talk.capability}
                            work={talk.work}
                            draft={talk.draft}
                            setDraft={talk.setDraft}
                            submit={talk.submit}
                            sending={talk.send.isPending}
                            turn={talk.turn}
                            sent={messages.flatMap((message) =>
                                message.role === "person" &&
                                // An answer to an Approval is no message a person typed.
                                !/^(Approved|Denied)\.$/.test(message.text)
                                    ? [message.text]
                                    : []
                            )}
                            hint={
                                <ModelLine
                                    capability={talk.capability}
                                    write={talk.setDraft}
                                    worker={talk.worker}
                                    judging={talk.judging}
                                />
                            }
                        />
                    )}
                </div>
            </section>
        </div>
    );
};
