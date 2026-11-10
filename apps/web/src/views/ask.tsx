// Ask: a person's conversation with haumea. A message goes in as any Source's message does; the answers, the
// Approvals and what the agent does now come back into the same conversation.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
    ArrowUp,
    Check,
    MessageSquarePlus,
    ShieldQuestion,
    Sparkles,
    X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { Prose } from "@/components/markdown";
import { LiveDot, StateBadge } from "@/components/status";
import { useTicketSheet } from "@/components/ticket-sheet";
import { Button } from "@/components/ui/button";
import {
    Empty,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
    api,
    type ChatMessage,
    type Conversation,
    type TicketRow,
} from "@/lib/api";
import { ago, clock, elapsed } from "@/lib/format";
import { go } from "@/lib/route";
import { cn } from "@/lib/utils";

const SUGGESTIONS = [
    "What are you working on right now?",
    "Is anything stuck or waiting for a person?",
    "Summarize what happened in the last hour.",
];

const newId = () => crypto.randomUUID().slice(0, 13);

/** What haumea does for this conversation at this moment, in a person's words. */
const working = (
    conversation: Conversation | undefined
): string | undefined => {
    if (conversation === undefined) return undefined;

    if (conversation.evaluating) return "Deciding what to do with your message";

    const busy = conversation.tickets.find(
        (ticket) => ticket.open && ticket.waiting.on === "worker"
    );

    if (busy === undefined) return undefined;

    const tool = busy.activity?.tool;

    return tool === undefined
        ? "Thinking"
        : `Running ${tool.name} for ${elapsed(tool.since)}`;
};

const Bubble = ({
    message,
    conversation,
    tickets,
}: {
    message: ChatMessage;
    conversation: string;
    tickets: TicketRow[];
}) => {
    const sheet = useTicketSheet();
    const client = useQueryClient();
    const mine = message.role === "person";

    const ticket = tickets.find(
        (row) => row.id === (message.ticketId ?? message.decision?.ticketId)
    );

    const answer = useMutation({
        mutationFn: (verdict: "approve" | "deny") =>
            api.answer(conversation, message.approval?.id ?? "", verdict),
        onSuccess: (done, verdict) => {
            if (done.done)
                toast.success(verdict === "approve" ? "Approved" : "Denied");
            else toast.error(done.why ?? done.error ?? "Not done");

            void client.invalidateQueries({
                queryKey: ["conversation", conversation],
            });
        },
    });

    return (
        <motion.div
            layout="position"
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className={cn(
                "flex w-full flex-col gap-1",
                mine ? "items-end" : "items-start"
            )}
        >
            <div
                className={cn(
                    "max-w-[min(42rem,85%)] rounded-2xl px-4 py-2.5 shadow-xs",
                    mine
                        ? "rounded-br-md bg-primary text-primary-foreground"
                        : "rounded-bl-md border bg-card"
                )}
            >
                {mine ? (
                    <p className="text-sm leading-relaxed whitespace-pre-wrap">
                        {message.text}
                    </p>
                ) : (
                    <Prose text={message.text} />
                )}

                {message.approval !== undefined && (
                    <div className="mt-3 rounded-xl border bg-background/60 p-3">
                        <div className="flex items-center gap-2 text-sm font-medium">
                            <ShieldQuestion className="size-4 text-amber-500" />
                            {message.approval.tool}
                        </div>
                        <p className="mt-1 font-mono text-xs text-muted-foreground">
                            {message.approval.summary}
                        </p>
                        {message.approval.state === "pending" ? (
                            <div className="mt-3 flex gap-2">
                                <Button
                                    size="sm"
                                    disabled={answer.isPending}
                                    onClick={() => answer.mutate("approve")}
                                >
                                    <Check /> Approve
                                </Button>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={answer.isPending}
                                    onClick={() => answer.mutate("deny")}
                                >
                                    <X /> Deny
                                </Button>
                            </div>
                        ) : (
                            <div className="mt-2">
                                <StateBadge state={message.approval.state}>
                                    {{ approve: "approved", deny: "denied" }[
                                        message.approval.state
                                    ] ?? message.approval.state}
                                </StateBadge>
                            </div>
                        )}
                    </div>
                )}
            </div>

            <div className="flex items-center gap-2 px-1 text-[11px] text-muted-foreground">
                <span>{clock(message.at)}</span>
                {!mine &&
                    message.purpose !== undefined &&
                    message.purpose !== "result" && (
                        <span>{message.purpose}</span>
                    )}
                {ticket !== undefined && (
                    <button
                        type="button"
                        className="underline-offset-2 hover:text-foreground hover:underline"
                        onClick={() => sheet.open(ticket.id)}
                    >
                        {ticket.title}
                    </button>
                )}
                {mine &&
                    message.decision !== undefined &&
                    message.decision.kind !== "accept" &&
                    message.decision.kind !== "attach" && (
                        <span
                            title={message.decision.reason}
                            className={cn(
                                message.decision.kind === "unavailable" &&
                                    "text-red-500"
                            )}
                        >
                            {message.decision.kind === "unavailable"
                                ? "could not decide"
                                : message.decision.reason.slice(0, 90)}
                        </span>
                    )}
            </div>
        </motion.div>
    );
};

const Working = ({ text }: { text: string }) => (
    <motion.div
        layout
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        className="flex items-center gap-3 self-start rounded-2xl rounded-bl-md border bg-card px-4 py-2.5"
    >
        <span className="flex gap-1">
            {[0, 1, 2].map((dot) => (
                <motion.span
                    key={dot}
                    className="size-1.5 rounded-full bg-muted-foreground"
                    animate={{ opacity: [0.3, 1, 0.3], y: [0, -2, 0] }}
                    transition={{
                        duration: 1.1,
                        repeat: Number.POSITIVE_INFINITY,
                        delay: dot * 0.16,
                    }}
                />
            ))}
        </span>
        <span className="bg-linear-to-r from-muted-foreground via-foreground to-muted-foreground bg-[length:200%_100%] bg-clip-text text-sm text-transparent animate-[shimmer_2.2s_linear_infinite]">
            {text}
        </span>
    </motion.div>
);

export const Ask = ({ id }: { id: string | undefined }) => {
    const client = useQueryClient();
    const sheet = useTicketSheet();
    const [draft, setDraft] = useState("");

    const [sending, setSending] = useState<
        { id: string; text: string } | undefined
    >();

    const bottom = useRef<HTMLDivElement>(null);

    const state = useQuery({
        queryKey: ["ask"],
        queryFn: api.ask,
        refetchInterval: 15_000,
    });

    const list = useQuery({
        queryKey: ["conversations"],
        queryFn: api.conversations,
        refetchInterval: 5000,
    });

    const conversation = useQuery({
        queryKey: ["conversation", id],
        queryFn: () => api.conversation(id ?? ""),
        enabled: id !== undefined,
        refetchInterval: 1200,
    });

    const messages = conversation.data?.messages ?? [];

    const pending =
        sending !== undefined &&
        !messages.some((message) => message.id === sending.id)
            ? sending
            : undefined;

    const busy =
        working(conversation.data) ??
        (pending === undefined ? undefined : "Sending");

    useEffect(() => {
        bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }, [messages.length, busy, pending?.id]);

    const send = useMutation({
        mutationFn: async (text: string) => {
            const target = id ?? newId();
            const done = await api.send(target, text);

            return { target, done, text };
        },
        onSuccess: ({ target, done, text }) => {
            if (!done.done) {
                toast.error(
                    done.why ?? done.error ?? "The message did not go."
                );

                return;
            }

            setSending({ id: done.id ?? "", text });
            setDraft("");

            if (target !== id) go("ask", target);

            void client.invalidateQueries({
                queryKey: ["conversation", target],
            });
            void client.invalidateQueries({ queryKey: ["conversations"] });
        },
    });

    const submit = (text: string) => {
        if (text.trim() !== "" && !send.isPending) send.mutate(text.trim());
    };

    const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
        if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
        ) {
            event.preventDefault();
            submit(draft);
        }
    };

    if (state.data !== undefined && !state.data.enabled)
        return (
            <Empty className="m-auto max-w-xl">
                <EmptyHeader>
                    <EmptyMedia variant="icon">
                        <Sparkles />
                    </EmptyMedia>
                    <EmptyTitle>Ask is not turned on</EmptyTitle>
                    <EmptyDescription>{state.data.hint}</EmptyDescription>
                </EmptyHeader>
            </Empty>
        );

    return (
        <div className="flex h-full min-h-0">
            <aside className="hidden w-64 shrink-0 flex-col border-r md:flex">
                <div className="p-3">
                    <Button
                        variant="outline"
                        className="w-full justify-start"
                        onClick={() => go("ask")}
                    >
                        <MessageSquarePlus /> New conversation
                    </Button>
                </div>
                <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
                    {list.isLoading &&
                        [0, 1, 2].map((row) => (
                            <Skeleton
                                key={row}
                                className="h-12 w-full rounded-lg"
                            />
                        ))}
                    <AnimatePresence initial={false}>
                        {(list.data ?? []).map((entry) => (
                            <motion.button
                                key={entry.id}
                                layout
                                initial={{ opacity: 0, x: -8 }}
                                animate={{ opacity: 1, x: 0 }}
                                whileTap={{ scale: 0.98 }}
                                type="button"
                                onClick={() => go("ask", entry.id)}
                                className={cn(
                                    "flex w-full flex-col gap-0.5 rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted",
                                    entry.id === id && "bg-muted"
                                )}
                            >
                                <span className="flex items-center gap-2 text-sm">
                                    {entry.open > 0 && <LiveDot tone="busy" />}
                                    <span className="truncate">
                                        {entry.title || "New conversation"}
                                    </span>
                                </span>
                                <span className="text-[11px] text-muted-foreground">
                                    {ago(entry.at)}
                                </span>
                            </motion.button>
                        ))}
                    </AnimatePresence>
                </div>
            </aside>

            <section className="flex min-w-0 flex-1 flex-col">
                {state.data?.hint !== undefined && (
                    <div className="border-b bg-amber-500/10 px-6 py-2 text-xs text-amber-700 dark:text-amber-300">
                        {state.data.hint}
                    </div>
                )}

                <div className="min-h-0 flex-1 overflow-y-auto">
                    <div className="mx-auto flex min-h-full max-w-3xl flex-col gap-4 px-6 py-8">
                        {id === undefined ||
                        (messages.length === 0 &&
                            pending === undefined &&
                            !conversation.isLoading) ? (
                            <motion.div
                                initial={{ opacity: 0, y: 12 }}
                                animate={{ opacity: 1, y: 0 }}
                                className="m-auto flex flex-col items-center gap-6 text-center"
                            >
                                <motion.div
                                    animate={{ rotate: [0, 8, -6, 0] }}
                                    transition={{
                                        duration: 5,
                                        repeat: Number.POSITIVE_INFINITY,
                                        ease: "easeInOut",
                                    }}
                                    className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary"
                                >
                                    <Sparkles className="size-6" />
                                </motion.div>
                                <div>
                                    <h2 className="text-xl font-semibold tracking-tight">
                                        Ask haumea
                                    </h2>
                                    <p className="mt-1 max-w-md text-sm text-muted-foreground">
                                        Your message goes through the same gate,
                                        decision and approvals as a message in
                                        the team chat. You see what it does
                                        while it does it.
                                    </p>
                                </div>
                                <div className="flex flex-wrap justify-center gap-2">
                                    {SUGGESTIONS.map((suggestion, index) => (
                                        <motion.button
                                            key={suggestion}
                                            type="button"
                                            initial={{ opacity: 0, y: 8 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            transition={{ delay: 0.08 * index }}
                                            whileHover={{ y: -2 }}
                                            whileTap={{ scale: 0.97 }}
                                            onClick={() => submit(suggestion)}
                                            className="rounded-full border bg-card px-3.5 py-1.5 text-sm text-muted-foreground shadow-xs transition-colors hover:border-primary/40 hover:text-foreground"
                                        >
                                            {suggestion}
                                        </motion.button>
                                    ))}
                                </div>
                            </motion.div>
                        ) : (
                            <>
                                {conversation.isLoading && (
                                    <Skeleton className="h-16 w-2/3 rounded-2xl" />
                                )}
                                {messages.map((message) => (
                                    <Bubble
                                        key={message.id}
                                        message={message}
                                        conversation={id}
                                        tickets={
                                            conversation.data?.tickets ?? []
                                        }
                                    />
                                ))}
                                {pending !== undefined && (
                                    <div className="flex justify-end opacity-60">
                                        <div className="max-w-[min(42rem,85%)] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm whitespace-pre-wrap text-primary-foreground">
                                            {pending.text}
                                        </div>
                                    </div>
                                )}
                                <AnimatePresence>
                                    {busy !== undefined && (
                                        <Working key="working" text={busy} />
                                    )}
                                </AnimatePresence>
                            </>
                        )}
                        <div ref={bottom} />
                    </div>
                </div>

                {(conversation.data?.tickets ?? []).length > 0 && (
                    <div className="mx-auto flex w-full max-w-3xl flex-wrap gap-2 px-6 pb-2">
                        {(conversation.data?.tickets ?? []).map((ticket) => (
                            <motion.button
                                key={ticket.id}
                                layout
                                type="button"
                                whileHover={{ y: -1 }}
                                onClick={() => sheet.open(ticket.id)}
                                className="flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs shadow-xs hover:border-primary/40"
                            >
                                <LiveDot
                                    tone={
                                        !ticket.open
                                            ? "idle"
                                            : ticket.waiting.on === "person"
                                              ? "error"
                                              : ticket.waiting.on === "worker"
                                                ? "busy"
                                                : "ok"
                                    }
                                />
                                <span className="max-w-56 truncate">
                                    {ticket.title}
                                </span>
                                <span className="text-muted-foreground">
                                    {ticket.open
                                        ? ticket.waiting.action
                                        : `ended ${ticket.ended?.outcome ?? ""}`}
                                </span>
                            </motion.button>
                        ))}
                    </div>
                )}

                <div className="mx-auto w-full max-w-3xl px-6 pb-6">
                    <div className="flex items-end gap-2 rounded-2xl border bg-card p-2 shadow-sm transition-shadow focus-within:shadow-md focus-within:ring-3 focus-within:ring-ring/20">
                        <Textarea
                            value={draft}
                            onChange={(event) => setDraft(event.target.value)}
                            onKeyDown={onKey}
                            rows={1}
                            placeholder="Ask haumea, or tell it what to do"
                            className="max-h-48 min-h-9 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
                        />
                        <motion.div whileTap={{ scale: 0.9 }}>
                            <Button
                                size="icon"
                                disabled={draft.trim() === "" || send.isPending}
                                onClick={() => submit(draft)}
                                aria-label="Send"
                            >
                                <ArrowUp />
                            </Button>
                        </motion.div>
                    </div>
                    <p className="mt-1.5 px-2 text-[11px] text-muted-foreground">
                        Enter sends. Shift and Enter makes a new line.
                    </p>
                </div>
            </section>
        </div>
    );
};
