// Owns the contracts and calls of what a person reads and answers (`packages/core/src/admin/person.ts` of
// haumea): what a piece of work needs from them in full, the answer to it, the tool calls of a conversation as
// steps, and what Ask can do in this installation.
import { act, read } from "@/lib/api/request";
import { type WaitReason } from "@/lib/api/inbox";
import { type ApprovalView } from "@/lib/api/tickets";

interface Asked {
    ticketId: string;
    /** The title of the work. */
    title: string;
    /** The conversation of Ask where the dashboard answers. Absent: it is answered where it was asked. */
    conversation?: string;
    /** The Sources of the other conversations of the work. */
    elsewhere: string[];
    /** Names this one need: a later need of the same work has another key. */
    key: string;
    /** Why the work waits, as a typed fact with its sentence, its age and its actions. */
    reason?: WaitReason;
}

/** A tool call that a person approves or denies. */
export type ApprovalNeed = Asked & { kind: "approval"; approval: ApprovalView };

/** A question of the agent: its Report, whole. `failed`: the agent said that it failed. */
export type QuestionNeed = Asked & {
    kind: "question";
    text: string;
    failed: boolean;
    at: string;
};

/** A result that no event confirmed in time. `asks` is the question as a sentence. */
export type ConfirmNeed = Asked & {
    kind: "confirm";
    text: string;
    asks: string;
    at: string;
};

/** What one piece of work needs from a person now. */
export type Need = ApprovalNeed | QuestionNeed | ConfirmNeed;

/** What came of a tool call (`StepState` of haumea). */
export type StepState =
    | "running"
    | "waiting"
    | "done"
    | "failed"
    | "refused"
    | "denied"
    | "invalid"
    | "lapsed"
    | "dropped";

/** One tool call of a piece of work. */
export interface CallStep {
    id: string;
    tool: string;
    /** The arguments as JSON. */
    input: string;
    /** What the tool or the host answered. Absent while the call has no answer. */
    output?: string;
    state: StepState;
    /** Why a call did not run, as haumea's sentence. */
    said?: string;
    /** The argument that did not fit. */
    field?: string;
    /** The Policy's tool permissions decide this. */
    policy?: boolean;
    /** The id of the message the call followed. */
    messageId?: string;
    /** What the agent wrote before the call. */
    why?: string;
}

/** The steps of the work of one conversation, by Ticket id. */
export type ConversationSteps = Record<string, CallStep[]>;

/** A message a person can send as it stands. */
export interface Example {
    text: string;
    tool: string;
    tier: "read" | "auto" | "confirm";
}

/** What Ask can do in this installation. */
export interface Capability {
    model: { name: string; rules: boolean };
    /** The one syntax of the offline rule model. Absent with a real model. */
    syntax?: string;
    examples: Example[];
    tools: {
        name: string;
        description: string;
        tier: "read" | "auto" | "confirm" | "deny";
        arguments: { name: string; type: string; required: boolean }[];
    }[];
}

const q = encodeURIComponent;

/** The key of the read of the needs, the same in every view that makes it. */
export const NEEDS_KEY = ["needs"] as const;

/** Calls what a person reads and answers. */
export const answers = {
    needs: () => read<Need[]>("/api/needs"),
    steps: (conversation: string) =>
        read<ConversationSteps>(`/api/ask/steps?id=${q(conversation)}`),
    capability: () => read<Capability>("/api/ask/capability"),
    /** Answers the question or the confirmation of a piece of work, in the conversation it belongs to. */
    answer: (ticketId: string, text: string) =>
        act(`/api/ticket/answer?id=${q(ticketId)}`, { text }),
};
