// Owns conversation and chat response contracts.

import { type TicketRow } from "@/lib/api/tickets";

/** Describes whether the conversation interface is available. */
export interface AskState {
    enabled: boolean;
    source?: string;
    hint?: string;
}

/** Summarizes a conversation for the conversation list. */
export interface ConversationSummary {
    id: string;
    title: string;
    at: string;
    messages: number;
    open: number;
    /** What became of the newest work of the conversation, as a state of its family. */
    latest?: { family: "waits" | "ended"; state: string };
}

/** Describes a message and its decision or approval request. */
export interface ChatMessage {
    id: string;
    role: "person" | "haumea";
    at: number;
    text: string;
    purpose?: string;
    ticketId?: string;
    decision?: {
        kind: string;
        reason: string;
        /** The reason as a person reads it. */
        said?: string;
        ticketId?: string;
    };
    approval?: { id: string; tool: string; summary: string; state: string };
}

/** A Ticket of a conversation, with the text its agent's model wrote so far in the turn that runs now. */
export interface ConversationTicket extends TicketRow {
    live?: string;
}

/** Includes messages, Tickets, and evaluation status for one conversation. */
export interface Conversation {
    id: string;
    messages: ChatMessage[];
    tickets: ConversationTicket[];
    evaluating: boolean;
    /** Whether haumea has this conversation. An answer of an older haumea does not say. */
    known?: boolean;
    error?: string;
}
