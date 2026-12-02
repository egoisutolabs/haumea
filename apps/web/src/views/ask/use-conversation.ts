// Owns the state of one conversation: its reads, sending, and what haumea does for it now. What a person typed
// and what is being sent belong to one conversation: neither shows in another, and a draft survives a reload.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNeeds } from "@/components/needed";
import { toast } from "@/components/ui/toast";
import { type Conversation, api } from "@/lib/api";
import { answers } from "@/lib/api/answers";
import { useDraft, writeDraft } from "@/lib/drafts";
import { elapsed } from "@/lib/format";
import { go } from "@/lib/route";

/** The Ticket of the conversation that an agent works on now. */
const busyTicket = (conversation: Conversation) =>
    conversation.tickets.find(
        (ticket) => ticket.open && ticket.waiting.on === "worker"
    );

/** The text that the agent's model wrote so far in the turn that runs now. It is a preview, not a message. */
const writing = (
    conversation: Conversation | undefined
): string | undefined => {
    if (conversation === undefined || conversation.evaluating) return undefined;

    const live = busyTicket(conversation)?.live;

    return live === undefined || live === "" ? undefined : live;
};

/** What haumea does for this conversation at this moment, in a person's words. */
const working = (
    conversation: Conversation | undefined
): string | undefined => {
    if (conversation === undefined) return undefined;

    if (conversation.evaluating) return JUDGING;

    const busy = busyTicket(conversation);

    if (busy === undefined) return undefined;

    const tool = busy.activity?.tool;

    return tool === undefined
        ? "Thinking"
        : `Running ${tool.name} for ${elapsed(tool.since)}`;
};

/** What a conversation says while haumea judges a message of it. */
export const JUDGING = "Deciding what to do with your message";

/** Creates an id for a new conversation. */
const newId = () => crypto.randomUUID().slice(0, 13);

/** The key of a conversation's draft. A conversation that has no id yet has one draft of its own. */
export const draftKey = (id: string | undefined): string => `ask:${id ?? ""}`;

/** A message that was sent and is not in the conversation's read yet, with the conversation it was sent to. */
interface Sending {
    conversation: string;
    id: string;
    text: string;
}

/** Who acts next in a conversation: haumea works, it waits for the person, or nothing runs. */
export type Turn = "haumea" | "person" | "nobody";

/** Loads a conversation and owns its draft and its sending. */
export const useConversation = (id: string | undefined) => {
    const client = useQueryClient();
    const [draft, setDraft] = useDraft(draftKey(id));
    const [sending, setSending] = useState<Sending | undefined>();
    const needs = useNeeds();

    const state = useQuery({
        queryKey: ["ask"],
        queryFn: api.ask,
        // A read that failed is tried again soon and by itself: when haumea is back, so is Ask.
        refetchInterval: (query) =>
            query.state.status === "error" ? 3000 : 15_000,
        retry: false,
    });

    // What every page knows of haumea: the health board and the judging. Ask says the same as the Overview.
    const overview = useQuery({
        queryKey: ["overview"],
        queryFn: api.overview,
        refetchInterval: 3000,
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

    // The tool calls of the conversation's work. A haumea that does not answer them shows the messages alone.
    const steps = useQuery({
        queryKey: ["conversation-steps", id],
        queryFn: () => answers.steps(id ?? ""),
        enabled: id !== undefined,
        refetchInterval: 1200,
        retry: false,
    });

    const capability = useQuery({
        queryKey: ["ask-capability"],
        queryFn: answers.capability,
        refetchInterval: 30_000,
        retry: false,
    });

    const messages = conversation.data?.messages ?? [];

    // Only the conversation the message was sent to shows it as being sent, and only until its read holds it.
    const pending =
        sending !== undefined &&
        sending.conversation === id &&
        !messages.some((message) => message.id === sending.id)
            ? sending
            : undefined;

    const busy =
        working(conversation.data) ??
        (pending === undefined ? undefined : "Sending");

    // The preview of the answer that the agent writes now. It is there only while the conversation is busy.
    const live = busy === undefined ? undefined : writing(conversation.data);

    // What the conversation's work needs from the person now: an Approval, an answer, a confirmation.
    const waiting = (conversation.data?.tickets ?? []).filter(
        (ticket) => ticket.open && ticket.waiting.on === "person"
    );

    const turn: Turn =
        busy !== undefined
            ? "haumea"
            : waiting.length > 0
              ? "person"
              : "nobody";

    const send = useMutation({
        mutationFn: async ({ text, to }: { text: string; to?: string }) => {
            // A message about a piece of work goes to the conversation of that work.
            const target = to ?? id ?? newId();
            const done = await api.send(target, text);

            return { target, done, text, from: draftKey(id) };
        },
        onSuccess: ({ target, done, text, from }) => {
            if (!done.done) {
                toast.error(
                    done.why ?? done.error ?? "The message did not go."
                );

                return;
            }

            setSending({ conversation: target, id: done.id ?? "", text });
            // The draft of the conversation the message was written in: a person may be in another one by now.
            writeDraft(from, "");

            if (target !== id) go("ask", target);

            void client.invalidateQueries({
                queryKey: ["conversation", target],
            });
            void client.invalidateQueries({ queryKey: ["conversations"] });
        },
    });

    const submit = (text: string, to?: string) => {
        if (text.trim() !== "" && !send.isPending)
            send.mutate(
                to === undefined
                    ? { text: text.trim() }
                    : { text: text.trim(), to }
            );
    };

    const health = overview.data?.health;

    // The open work a message can be about: what was asked for in Ask, each with its conversation.
    const open = useQuery({
        queryKey: ["tickets", "open"],
        queryFn: () => api.tickets("open"),
        refetchInterval: 3000,
    });

    const prefix = `${state.data?.source ?? ""}:`;

    // An answer that is no list (another haumea behind the address) offers no work: Ask stays on the page.
    const work = (Array.isArray(open.data) ? open.data : []).flatMap((row) => {
        const thread = row.threads.find((key) => key.startsWith(prefix));

        return state.data?.source === undefined || thread === undefined
            ? []
            : [
                  {
                      id: row.id,
                      title: row.title,
                      conversation: thread.slice(prefix.length),
                  },
              ];
    });

    return {
        draft,
        setDraft,
        state,
        list,
        conversation,
        steps: steps.data ?? {},
        capability: capability.data,
        needs,
        messages,
        pending,
        busy,
        live,
        turn,
        waiting,
        send,
        submit,
        work,
        /** The model that does the work, and the judging of new messages, as the Overview reads them. */
        worker: health?.["model: worker"],
        judging: overview.data?.judging,
    };
};

/** What `useConversation` answers. */
export type ConversationState = ReturnType<typeof useConversation>;
