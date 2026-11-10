// One Ticket, in a panel over the page: why it exists, what it reported, and everything its agent read and did.
// Any view opens it (`useTicketSheet().open(id)`), so a person never loses their place.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
    Bot,
    ChevronRight,
    MessageSquare,
    RefreshCw,
    Send,
    Square,
    TriangleAlert,
    User,
    Wrench,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
    createContext,
    useContext,
    useMemo,
    useState,
    type ReactNode,
} from "react";
import { toast } from "sonner";
import { Prose } from "@/components/markdown";
import { References } from "@/components/references";
import { StateBadge, WaitBadge } from "@/components/status";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
    api,
    type Done,
    type HistoryMessage,
    type HistoryPart,
    type TicketDetail,
} from "@/lib/api";
import { ago, elapsed } from "@/lib/format";
import { cn } from "@/lib/utils";

const Context = createContext<{ open: (id: string) => void }>({
    open: () => undefined,
});

export const useTicketSheet = () => useContext(Context);

const Section = ({
    title,
    children,
}: {
    title: string;
    children: ReactNode;
}) => (
    <section className="space-y-2">
        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {title}
        </h3>
        {children}
    </section>
);

/** One step of the agent's history: a tool call or its result folds open; text shows as it is. */
const Part = ({ part }: { part: HistoryPart }) => {
    const [open, setOpen] = useState(false);

    if (part.type === "text")
        return <Prose text={part.text} className="text-[13px]" />;

    const call = part.type === "call";

    return (
        <div className="rounded-lg border bg-background/50">
            <button
                type="button"
                onClick={() => setOpen((was) => !was)}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-muted/60"
            >
                <motion.span
                    animate={{ rotate: open ? 90 : 0 }}
                    transition={{ duration: 0.15 }}
                >
                    <ChevronRight className="size-3.5 text-muted-foreground" />
                </motion.span>
                <Wrench
                    className={cn(
                        "size-3.5",
                        part.failed === true
                            ? "text-red-500"
                            : "text-muted-foreground"
                    )}
                />
                <span className="font-mono">{part.name}</span>
                <span className="text-muted-foreground">
                    {call
                        ? "called"
                        : part.failed === true
                          ? "failed"
                          : "answered"}
                </span>
            </button>
            <AnimatePresence initial={false}>
                {open && (
                    <motion.pre
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="max-h-80 overflow-auto border-t px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground"
                    >
                        {part.text}
                    </motion.pre>
                )}
            </AnimatePresence>
        </div>
    );
};

/** The sign of who wrote a step: the person or the host, the agent, a tool. */
const ROLE_ICONS = new Map([
    ["user", <User key="user" />],
    ["assistant", <Bot key="assistant" />],
]);

const Step = ({ message }: { message: HistoryMessage }) => {
    const icon = ROLE_ICONS.get(message.role) ?? <Wrench />;

    return (
        <div className="flex gap-3">
            <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border bg-card text-muted-foreground [&_svg]:size-3.5">
                {icon}
            </div>
            <div className="min-w-0 flex-1 space-y-1.5 pb-4">
                {message.parts.map((part, index) => (
                    <Part key={`${part.id ?? ""}-${index}`} part={part} />
                ))}
            </div>
        </div>
    );
};

const Body = ({ data, id }: { data: TicketDetail; id: string }) => {
    const client = useQueryClient();
    const [note, setNote] = useState("");
    const { row, ticket } = data;

    const act = useMutation({
        mutationFn: ({ run }: { run: () => Promise<Done>; done: string }) =>
            run(),
        onSuccess: (answer, { done }) => {
            if (answer.done) toast.success(done);
            else toast.error(answer.why ?? answer.error ?? "Not done");

            void client.invalidateQueries();
        },
    });

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="space-y-3 border-b px-6 pb-4">
                <div className="flex flex-wrap items-center gap-2">
                    {row.open ? (
                        <WaitBadge on={row.waiting.on} />
                    ) : (
                        <StateBadge state={ticket.ended?.outcome ?? "ended"}>
                            ended {ticket.ended?.outcome}
                        </StateBadge>
                    )}
                    <span className="text-sm text-muted-foreground">
                        {row.open
                            ? row.waiting.action
                            : `by the ${ticket.ended?.by}, ${ago(ticket.ended?.at)}`}
                    </span>
                    {row.activity?.tool !== undefined && (
                        <span className="flex items-center gap-1.5 text-xs text-sky-600 dark:text-sky-400">
                            <RefreshCw className="size-3 animate-spin" />
                            {row.activity.tool.name} for{" "}
                            {elapsed(row.activity.tool.since)}
                        </span>
                    )}
                </div>

                {row.open && (
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={act.isPending}
                            onClick={() =>
                                act.mutate({
                                    run: () => api.retry(id),
                                    done: "A new attempt starts",
                                })
                            }
                        >
                            <RefreshCw /> Retry
                        </Button>
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={act.isPending}
                            onClick={() =>
                                act.mutate({
                                    run: () => api.status(id),
                                    done: "Asked the agent for its status",
                                })
                            }
                        >
                            <MessageSquare /> Ask for status
                        </Button>
                        <AlertDialog>
                            <AlertDialogTrigger
                                render={
                                    <Button size="sm" variant="destructive" />
                                }
                            >
                                <Square /> Stop
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                                <AlertDialogHeader>
                                    <AlertDialogTitle>
                                        Stop this Ticket?
                                    </AlertDialogTitle>
                                    <AlertDialogDescription>
                                        The agent's run ends now and the Ticket
                                        ends as stopped by a person. A tool call
                                        that runs at this moment may still take
                                        effect.
                                    </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                    <AlertDialogCancel>
                                        Keep it
                                    </AlertDialogCancel>
                                    <AlertDialogAction
                                        onClick={() =>
                                            act.mutate({
                                                run: () => api.stop(id),
                                                done: "Stopped",
                                            })
                                        }
                                    >
                                        Stop the Ticket
                                    </AlertDialogAction>
                                </AlertDialogFooter>
                            </AlertDialogContent>
                        </AlertDialog>
                        <form
                            className="flex min-w-56 flex-1 gap-2"
                            onSubmit={(event) => {
                                event.preventDefault();

                                if (note.trim() === "") return;

                                act.mutate({
                                    run: () => api.note(id, note.trim()),
                                    done: "The agent gets the note",
                                });
                                setNote("");
                            }}
                        >
                            <Input
                                value={note}
                                onChange={(event) =>
                                    setNote(event.target.value)
                                }
                                placeholder="A fact for the agent (it grants nothing)"
                                className="h-7 text-xs"
                            />
                            <Button
                                size="icon-sm"
                                variant="outline"
                                type="submit"
                                disabled={note.trim() === ""}
                                aria-label="Send note"
                            >
                                <Send />
                            </Button>
                        </form>
                    </div>
                )}
            </div>

            <Tabs
                defaultValue="summary"
                className="flex min-h-0 flex-1 flex-col gap-0"
            >
                <TabsList variant="line" className="mx-6 mt-2">
                    <TabsTrigger value="summary">Summary</TabsTrigger>
                    <TabsTrigger value="history">
                        What the agent did ({data.history.length})
                    </TabsTrigger>
                    <TabsTrigger value="record">Record</TabsTrigger>
                </TabsList>

                <TabsContent
                    value="summary"
                    className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5"
                >
                    {(ticket.uncertain ?? []).some(
                        (entry) => entry.checkedAt === undefined
                    ) && (
                        <div className="flex gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm">
                            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-red-500" />
                            <div>
                                <p className="font-medium">
                                    Tool calls with an unknown outcome
                                </p>
                                <p className="text-muted-foreground">
                                    They were cut while they ran. Check each
                                    system before anyone repeats them.
                                </p>
                                <ul className="mt-1 font-mono text-xs">
                                    {(ticket.uncertain ?? [])
                                        .filter(
                                            (entry) =>
                                                entry.checkedAt === undefined
                                        )
                                        .map((entry) => (
                                            <li
                                                key={entry.callId}
                                                className="flex items-center gap-2 py-0.5"
                                            >
                                                <span>
                                                    {entry.tool} ·{" "}
                                                    {ago(entry.at)}
                                                </span>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    className="ml-auto h-6 px-2 font-sans text-xs"
                                                    onClick={() =>
                                                        act.mutate({
                                                            run: () =>
                                                                api.checked(
                                                                    ticket.id,
                                                                    entry.callId
                                                                ),
                                                            done: "Marked as checked",
                                                        })
                                                    }
                                                >
                                                    I checked it
                                                </Button>
                                            </li>
                                        ))}
                                </ul>
                            </div>
                        </div>
                    )}

                    <Section title="Why it exists">
                        <p className="text-sm">{ticket.mandate.scope}</p>
                        <p className="text-xs text-muted-foreground">
                            {ticket.mandate.strength} Mandate from {row.actor} ·
                            Policy {ticket.mandate.policyVersion}
                            {ticket.mandate.rules.length > 0 &&
                                ` · rules: ${ticket.mandate.rules.join(", ")}`}
                        </p>
                        {ticket.mandate.evidence !== undefined && (
                            <p className="border-l-2 pl-3 text-sm text-muted-foreground italic">
                                {ticket.mandate.evidence}
                            </p>
                        )}
                    </Section>

                    <Section title="Reports">
                        {ticket.reports.length === 0 && (
                            <p className="text-sm text-muted-foreground">
                                No Report yet.
                            </p>
                        )}
                        {ticket.reports
                            .slice()
                            .reverse()
                            .map((report, index) => (
                                <motion.div
                                    key={`${report.at}-${index}`}
                                    initial={{ opacity: 0, y: 6 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: 0.03 * index }}
                                    className="rounded-xl border bg-card p-3"
                                >
                                    <div className="mb-2 flex items-center gap-2">
                                        <StateBadge state={report.state} />
                                        <span className="text-xs text-muted-foreground">
                                            {ago(report.at)}
                                        </span>
                                    </div>
                                    <Prose text={report.text} />
                                    {report.unchecked !== undefined && (
                                        <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                                            Not checked: {report.unchecked}
                                        </p>
                                    )}
                                    {(report.evidence ?? []).length > 0 &&
                                        data.ticket.journalClearedAt !==
                                            undefined && (
                                            <p className="mt-2 text-xs text-muted-foreground">
                                                The raw tool results of this
                                                Ticket were removed by retention
                                                on{" "}
                                                {new Date(
                                                    data.ticket.journalClearedAt
                                                ).toLocaleDateString()}
                                                . The quotes below are what
                                                remains.
                                            </p>
                                        )}
                                    {(report.evidence ?? []).length > 0 && (
                                        <References
                                            evidence={report.evidence ?? []}
                                            sources={data.sources ?? {}}
                                        />
                                    )}
                                </motion.div>
                            ))}
                    </Section>

                    <Section title="Messages it got">
                        {data.triggers.map((trigger) => (
                            <div
                                key={trigger.id}
                                className="rounded-lg border px-3 py-2 text-sm"
                            >
                                <div className="mb-0.5 text-xs text-muted-foreground">
                                    {trigger.actor.name ??
                                        trigger.actor.id ??
                                        trigger.source}{" "}
                                    · {ago(trigger.at)}
                                </div>
                                <p className="line-clamp-4 whitespace-pre-wrap">
                                    {trigger.text}
                                </p>
                            </div>
                        ))}
                    </Section>
                </TabsContent>

                <TabsContent
                    value="history"
                    className="min-h-0 flex-1 overflow-y-auto px-6 py-5"
                >
                    {data.history.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                            The agent has no history yet.
                        </p>
                    ) : (
                        data.history.map((message, index) => (
                            <Step key={index} message={message} />
                        ))
                    )}
                </TabsContent>

                <TabsContent
                    value="record"
                    className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5"
                >
                    <Section title="Decisions on its Threads">
                        {data.decisions.map((decision) => (
                            <div
                                key={decision.id}
                                className="flex items-start gap-3 rounded-lg border px-3 py-2 text-sm"
                            >
                                <StateBadge state={decision.kind} />
                                <div className="min-w-0 flex-1">
                                    <p>{decision.reason}</p>
                                    <p className="font-mono text-[11px] text-muted-foreground">
                                        {decision.triggerId} ·{" "}
                                        {ago(decision.at)}
                                    </p>
                                </div>
                            </div>
                        ))}
                    </Section>
                    <Section title="Attempts">
                        {(ticket.assignments ?? []).map((assignment) => (
                            <div
                                key={assignment.id}
                                className="flex items-center gap-3 rounded-lg border px-3 py-2 text-sm"
                            >
                                <StateBadge state={assignment.state} />
                                <span className="font-mono text-xs">
                                    {assignment.id}
                                </span>
                                <span className="ml-auto text-xs text-muted-foreground">
                                    {assignment.endedReason ??
                                        ago(
                                            assignment.startedAt ??
                                                assignment.createdAt
                                        )}
                                </span>
                            </div>
                        ))}
                    </Section>
                    <Section title="Threads">
                        <p className="font-mono text-xs text-muted-foreground">
                            {ticket.threads.join(", ")}
                        </p>
                    </Section>
                </TabsContent>
            </Tabs>
        </div>
    );
};

export const TicketSheetProvider = ({ children }: { children: ReactNode }) => {
    const [id, setId] = useState<string | undefined>();
    const value = useMemo(() => ({ open: setId }), []);

    const detail = useQuery({
        queryKey: ["ticket", id],
        queryFn: () => api.ticket(id ?? ""),
        enabled: id !== undefined,
        refetchInterval: 2500,
    });

    return (
        <Context.Provider value={value}>
            {children}
            <Sheet
                open={id !== undefined}
                onOpenChange={(open) => !open && setId(undefined)}
            >
                <SheetContent className="flex w-full flex-col gap-0 p-0 data-[side=right]:sm:max-w-2xl">
                    <SheetHeader className="px-6 pt-6 pb-3">
                        <SheetTitle className="pr-8 text-lg">
                            {detail.data?.ticket?.title ?? "Ticket"}
                        </SheetTitle>
                        <SheetDescription className="font-mono text-xs">
                            {id}
                        </SheetDescription>
                    </SheetHeader>
                    {detail.data === undefined ? (
                        <div className="space-y-3 px-6">
                            <Skeleton className="h-6 w-1/2" />
                            <Skeleton className="h-24 w-full" />
                            <Skeleton className="h-40 w-full" />
                        </div>
                    ) : detail.data.error !== undefined ? (
                        <p className="px-6 text-sm text-muted-foreground">
                            {detail.data.error}
                        </p>
                    ) : (
                        <Body data={detail.data} id={id ?? ""} />
                    )}
                </SheetContent>
            </Sheet>
        </Context.Provider>
    );
};
