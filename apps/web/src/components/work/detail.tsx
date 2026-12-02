// Owns the story of one piece of work, for its page and for the panel beside the list: what it is and how it
// stands, the outcome or the latest Report with its evidence, what is needed now with its action, what happened
// as a trace, why it was allowed, and the record behind one line. On a phone the action area stays at the bottom
// edge. Raw ids stay in the record.
import { useQuery } from "@tanstack/react-query";
import { ApprovalBlock } from "@/components/approval";
import { EmptyLine, FirstRead, InlineLink } from "@/components/list-states";
import { Line, Prose } from "@/components/markdown";
import { NeededBlock, useNeeds } from "@/components/needed";
import { Section } from "@/components/page";
import { References } from "@/components/references";
import { State } from "@/components/state";
import { Story } from "@/components/story";
import { STEP, Trace } from "@/components/trace";
import { TraceTree } from "@/components/trace/tree";
import { Waits } from "@/components/age";
import { CopyBlock } from "@/components/copy";
import { type Step, stepsOf, took } from "@/components/trace/steps";
import { Disclosure } from "@/components/ui/disclosure";
import { Code } from "@/components/ui/kbd";
import { Skeleton } from "@/components/ui/skeleton";
import { useAction } from "@/components/use-action";
import {
    AddNote,
    CheckedButton,
    RetryButton,
    UncertainCalls,
    WorkActions,
} from "@/components/work/actions";
import { Authorization } from "@/components/work/authorization";
import { Record } from "@/components/work/record";
import { who, WorkState } from "@/components/work-row";
import { type Report, type TicketDetail, api } from "@/lib/api";
import { type Need } from "@/lib/api/answers";
import { notFound } from "@/lib/api/request";
import { ago, elapsed, moment } from "@/lib/format";
import { href, hrefOf, useRoute } from "@/lib/route";
import { stateWord, waitingLine, waitingShort } from "@/lib/words/states";

/** The address of a call's row in the trace of this work, or nothing when the trace does not show the call. */
type CallHref = (callId: string) => string | undefined;

/**
 * The call a Report is the answer of, when the Report says nothing more: one piece of evidence whose whole
 * result is the end of the Report's own text. Such a result is said one time: the call, and what it answered.
 */
export const soleAnswer = (
    report: Report,
    sources: TicketDetail["sources"]
): { callId: string; tool: string; args: string; text: string } | undefined => {
    const [only, ...more] = report.evidence ?? [];
    const source = only === undefined ? undefined : sources?.[only.callId];

    if (only === undefined || more.length > 0 || source === undefined)
        return undefined;

    // The text a result posts: the sentence, then the list of its evidence.
    const said = (report.text.split("**Evidence**")[0] ?? "").trim();

    return !source.failed &&
        source.text.trim() !== "" &&
        said.endsWith(source.text.trim())
        ? {
              callId: only.callId,
              tool: source.tool,
              args: source.args,
              text: source.text,
          }
        : undefined;
};

/** A Report that is the answer of one call: the call and its answer, one time, with the way to the call. */
const AnswerBlock = ({
    report,
    answer,
    callHref,
}: {
    report: Report;
    answer: NonNullable<ReturnType<typeof soleAnswer>>;
    callHref: CallHref;
}) => {
    const to = callHref(answer.callId);

    return (
        <div data-slot="sole-answer" className="space-y-2">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <State family="report" state={report.state} />
                <span className="min-w-0 text-base">
                    <Code className="font-medium">{answer.tool}</Code>
                    {answer.args !== "{}" && answer.args !== "" && (
                        <>
                            {" "}
                            <Code>{answer.args}</Code>
                        </>
                    )}{" "}
                    answered
                </span>
                {to !== undefined && (
                    <a
                        href={to}
                        aria-label="Evidence 1: show the call in the trace"
                        className="rounded-sm font-mono text-xs underline decoration-line-strong underline-offset-4 hover:decoration-ink"
                    >
                        [1]
                    </a>
                )}
                <span className="ml-auto text-xs text-ink-3">
                    {ago(report.at)}
                </span>
            </div>
            <CopyBlock
                value={answer.text}
                label={`Copy the answer of ${answer.tool}`}
                className="[&_pre]:max-h-72 [&_pre]:text-sm [&_pre]:whitespace-pre-wrap"
            />
        </div>
    );
};

/** One Report: its state, its text, what it did not check, and its evidence. */
const ReportBlock = ({
    report,
    data,
    callHref,
}: {
    report: Report;
    data: TicketDetail;
    callHref: CallHref;
}) => {
    const answer = soleAnswer(report, data.sources);

    if (answer !== undefined)
        return (
            <AnswerBlock report={report} answer={answer} callHref={callHref} />
        );

    return (
        <div className="space-y-2">
            <div className="flex items-baseline gap-3">
                <State family="report" state={report.state} />
                <span className="text-xs text-ink-3">{ago(report.at)}</span>
            </div>
            <Prose text={report.text} />
            {report.unchecked !== undefined && (
                <p className="text-sm text-ink-2">
                    Not checked: {report.unchecked}
                </p>
            )}
            {(report.evidence ?? []).length > 0 &&
                data.ticket.journalClearedAt !== undefined && (
                    <p className="text-sm text-ink-3">
                        The raw tool results of this work were removed by
                        retention on{" "}
                        {new Date(
                            data.ticket.journalClearedAt
                        ).toLocaleDateString()}
                        . The quotes below are what remains.
                    </p>
                )}
            {(report.evidence ?? []).length > 0 && (
                <References
                    evidence={report.evidence ?? []}
                    sources={data.sources ?? {}}
                    callHref={callHref}
                />
            )}
        </div>
    );
};

/** The outcome: the latest Report, with the earlier ones one line below. Open work without a Report has none. */
const Outcome = ({
    data,
    need,
    callHref,
}: {
    data: TicketDetail;
    need: Need | undefined;
    callHref: CallHref;
}) => {
    const reports = data.ticket.reports.slice().reverse();
    const { ended } = data.ticket;

    // The agent's question is its latest Report: "Needed now" shows it whole, so it is not said here too.
    const asked =
        need !== undefined &&
        need.kind !== "approval" &&
        reports[0]?.text === need.text;

    const [latest, ...earlier] = asked ? reports.slice(1) : reports;

    if (latest === undefined && (ended === undefined || asked)) return null;

    return (
        <Section
            title={
                !data.row.open
                    ? "Outcome"
                    : asked
                      ? "Report before"
                      : "Latest report"
            }
        >
            {latest === undefined ? (
                <EmptyLine>
                    The work ended as {stateWord("ended", ended?.outcome ?? "")}{" "}
                    by {stateWord("endedBy", ended?.by ?? "")}, and its agent
                    made no Report.
                </EmptyLine>
            ) : (
                <div className="space-y-3 pt-1">
                    <ReportBlock
                        report={latest}
                        data={data}
                        callHref={callHref}
                    />
                    {earlier.length > 0 && (
                        <Disclosure
                            summary={`${earlier.length} earlier report${earlier.length === 1 ? "" : "s"}`}
                        >
                            <div className="space-y-4 pt-2 pl-5">
                                {earlier.map((report, index) => (
                                    <ReportBlock
                                        key={`${report.at}-${index}`}
                                        report={report}
                                        data={data}
                                        callHref={callHref}
                                    />
                                ))}
                            </div>
                        </Disclosure>
                    )}
                </div>
            )}
        </Section>
    );
};

type Act = ReturnType<typeof useAction>;

/**
 * What the work needs now, with the action that gives it. Only open work, and work with an unchecked call, has
 * it. On a phone it is the action area at the bottom edge of the page: the answer stays in reach while a person
 * reads what happened.
 */
const NeededNow = ({
    data,
    need,
    act,
}: {
    data: TicketDetail;
    need: Need | undefined;
    act: Act;
}) => {
    const { row, ticket, approval } = data;

    const unchecked = (ticket.uncertain ?? []).some(
        (entry) => entry.checkedAt === undefined
    );

    if (!row.open && !unchecked) return null;

    return (
        <Section
            title={row.open ? "Needed now" : "Still to check"}
            className="max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:order-last max-sm:-mx-4 max-sm:max-h-[46dvh] max-sm:overflow-y-auto max-sm:border-t max-sm:border-line max-sm:bg-canvas max-sm:px-4 max-sm:pt-3 max-sm:pb-3 max-sm:shadow-pop max-sm:[&>div:first-child]:hidden"
        >
            <div data-slot="action-area" className="space-y-4 pt-1">
                {approval !== undefined ? (
                    <ApprovalBlock
                        approval={{ ...approval, ticketId: row.id }}
                        conversation={approval.conversation}
                        elsewhere={approval.elsewhere}
                    />
                ) : need !== undefined ? (
                    <NeededBlock need={need} />
                ) : (
                    row.open && (
                        <p className="text-base">
                            <Line
                                text={
                                    data.ticket.reports.length > 0
                                        ? waitingShort(row.waiting.action)
                                        : waitingLine(row.waiting.action)
                                }
                            />
                            {row.waiting.on === "person" &&
                                data.conversation !== undefined && (
                                    <>
                                        {" "}
                                        <InlineLink
                                            href={href(
                                                "ask",
                                                data.conversation
                                            )}
                                        >
                                            Answer in the conversation
                                        </InlineLink>
                                    </>
                                )}
                        </p>
                    )
                )}
                {unchecked && <UncertainCalls ticket={ticket} act={act} />}
                {row.open && (
                    <WorkActions
                        data={data}
                        act={act}
                        shown={
                            approval === undefined ? need?.reason?.actions : []
                        }
                    />
                )}
            </div>
        </Section>
    );
};

/** A title that is the person's own message, such as a typed command, is raw input: no sentence of haumea's. */
const isRaw = (data: TicketDetail): boolean =>
    data.row.request !== undefined &&
    data.row.request.trim() === data.ticket.title.trim();

/** A plain heading for work whose title is still the raw message: what the agent ran, or who asked. */
const Heading = ({ data, steps }: { data: TicketDetail; steps: Step[] }) => {
    if (!isRaw(data)) return <Line text={data.ticket.title} />;

    const tools = [
        ...new Set(
            steps.flatMap((step) => (step.kind === "call" ? [step.name] : []))
        ),
    ];

    const [first] = tools;

    if (first === undefined) return <>A request of {data.row.actor}</>;

    return (
        <>
            Run <code className="font-mono text-[0.93em]">{first}</code>
            {tools.length > 1 &&
                ` and ${tools.length - 1} more tool${tools.length === 2 ? "" : "s"}`}
        </>
    );
};

/** The head of the story: a title a person reads, the request in the person's words, the state, and who asked. */
const Head = ({
    data,
    steps,
    storyHref,
}: {
    data: TicketDetail;
    steps: Step[];
    /** The address of a span of the trace, for a stop of the story that names one. */
    storyHref: (span: string) => string | undefined;
}) => {
    const { row, ticket } = data;
    const started = Date.parse(row.started ?? "");
    const ended = Date.parse(ticket.ended?.at ?? "");

    return (
        <header className="space-y-2">
            <h1
                tabIndex={-1}
                data-slot="work-title"
                className="rounded-sm text-xl font-semibold break-words outline-none focus-visible:ring-2 focus-visible:ring-signal"
            >
                <Heading data={data} steps={steps} />
            </h1>
            {/* The request, one time, as it was typed. */}
            {row.request !== undefined && (
                <p
                    data-slot="request"
                    className="line-clamp-3 font-mono text-sm break-words whitespace-pre-wrap text-ink-2"
                >
                    {row.request}
                </p>
            )}
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 pt-1">
                <span className="[&_[data-slot=state]]:text-base">
                    <WorkState row={row} />
                </span>
                {row.reason !== undefined && row.open && (
                    <Waits
                        since={row.reason.since}
                        late={row.reason.late}
                        className="text-sm"
                    />
                )}
                <span className="text-base text-ink-2">
                    {row.open ? (
                        row.activity?.tool === undefined ? (
                            row.reason === undefined && (
                                <Line text={waitingShort(row.waiting.action)} />
                            )
                        ) : (
                            <>
                                Running <Code>{row.activity.tool.name}</Code>{" "}
                                for {elapsed(row.activity.tool.since)}
                            </>
                        )
                    ) : (
                        `by ${stateWord("endedBy", ticket.ended?.by ?? "")}, ${ago(ticket.ended?.at)}`
                    )}
                </span>
            </div>
            <p className="text-sm text-ink-3">
                Asked by {who(row.actor, row.source)}
                {row.started !== undefined &&
                    ` · started ${moment(row.started)}`}
                {Number.isFinite(started) &&
                    Number.isFinite(ended) &&
                    ` · took ${took(ended - started)}`}
                {data.conversation !== undefined && (
                    <>
                        {" · "}
                        <InlineLink
                            href={href("ask", data.conversation)}
                            className="font-normal text-ink-2"
                        >
                            Open the conversation
                        </InlineLink>
                    </>
                )}
            </p>
            {data.story !== undefined && data.story.length > 0 && (
                <Story
                    stops={data.story}
                    hrefOf={storyHref}
                    className="border-t border-line pt-3"
                />
            )}
        </header>
    );
};

/** What the trace holds, in a few words: its steps, its calls, and the calls that did not go well. */
const traceSummary = (steps: readonly Step[]): string => {
    const calls = steps.flatMap((step) => (step.kind === "call" ? [step] : []));

    // A call that runs or waits for its Approval is not over: only a call that ended otherwise is counted.
    const wrong = calls.filter(
        (call) =>
            call.state !== "done" &&
            call.state !== "running" &&
            call.state !== "waiting"
    ).length;

    return [
        `${steps.length} step${steps.length === 1 ? "" : "s"}`,
        `${calls.length} tool call${calls.length === 1 ? "" : "s"}`,
        ...(wrong === 0 ? [] : [`${wrong} did not complete`]),
    ].join(" · ");
};

/** The story of the work `id`. It reads the work every few seconds while it is on the page. */
export const WorkDetail = ({ id }: { id: string }) => {
    const route = useRoute();
    const act = useAction();
    // The question or the confirmation in full, with its answer field: the same block as in the Overview. An
    // older haumea does not send it with the work: the shared read of the needs then has it.
    const shared = useNeeds().get(id);

    const detail = useQuery({
        queryKey: ["ticket", id],
        queryFn: () => api.ticket(id),
        refetchInterval: 2500,
        // A work nobody has is not asked for again and again.
        retry: (count, error) => !notFound(error) && count < 1,
    });

    const data = detail.data;

    if (data === undefined && notFound(detail.error))
        return (
            <EmptyLine>
                haumea has no work with this id. It may be older than what
                haumea keeps, or the link is cut.{" "}
                <InlineLink href={href("work")}>All work</InlineLink>
            </EmptyLine>
        );

    if (data === undefined)
        return (
            <FirstRead what="this work" query={detail}>
                <div className="space-y-3">
                    <Skeleton className="h-7 w-2/3" />
                    <Skeleton className="h-20 w-full" />
                    <Skeleton className="h-40 w-full" />
                </div>
            </FirstRead>
        );

    const need = data.need ?? shared;
    const steps = stepsOf(data.history, data.calls, data.ticket.reports);
    const spans = data.trace ?? [];
    const shown = new Set(steps.map((step) => step.key));

    const callHref: CallHref = (callId) =>
        shown.has(callId)
            ? hrefOf({
                  view: "work",
                  path: route.path,
                  query: { ...route.query, [STEP]: callId },
              })
            : undefined;

    return (
        <article className="flex flex-col gap-8">
            <Head
                data={data}
                steps={steps}
                storyHref={(span) => {
                    const call = /^(?:call|wait|run):(.*)$/.exec(span)?.[1];

                    return call === undefined ? undefined : callHref(call);
                }}
            />
            <Outcome data={data} need={need} callHref={callHref} />
            <NeededNow data={data} need={need} act={act} />
            <Section
                title="What happened"
                aside={steps.length > 0 ? traceSummary(steps) : undefined}
            >
                {steps.length === 0 ? (
                    <EmptyLine>
                        The agent has no history yet. Each message it reads,
                        each tool call with its result and each Report shows
                        here when its first run starts.
                    </EmptyLine>
                ) : spans.length > 0 ? (
                    <div className="@container pt-2">
                        <TraceTree
                            spans={spans}
                            steps={steps}
                            now={Date.now()}
                            facts={{
                                resultData: data.resultData ?? {},
                                request: data.row.request,
                                unknownActions: (step) => (
                                    <span className="flex flex-wrap items-center gap-2">
                                        {step.record?.checked !== true &&
                                            step.id !== undefined && (
                                                <CheckedButton
                                                    ticketId={data.row.id}
                                                    callId={step.id}
                                                    act={act}
                                                />
                                            )}
                                    </span>
                                ),
                            }}
                        />
                    </div>
                ) : (
                    <div className="pt-2">
                        <Trace
                            steps={steps}
                            facts={{
                                resultData: data.resultData ?? {},
                                request: data.row.request,
                                unknownActions: (step) => (
                                    <span className="flex flex-wrap items-center gap-2">
                                        {step.record?.checked !== true &&
                                            step.id !== undefined && (
                                                <CheckedButton
                                                    ticketId={data.row.id}
                                                    callId={step.id}
                                                    act={act}
                                                />
                                            )}
                                        {data.row.can?.retry === true && (
                                            <RetryButton
                                                id={data.row.id}
                                                act={act}
                                            />
                                        )}
                                    </span>
                                ),
                            }}
                        />
                    </div>
                )}
                {data.row.open && (
                    <div className="pt-3">
                        <AddNote id={data.row.id} act={act} />
                    </div>
                )}
            </Section>
            <Section title="Why this was allowed">
                <Authorization data={data} />
            </Section>
            <div className="border-y border-line">
                <Record data={data} />
            </div>
        </article>
    );
};
