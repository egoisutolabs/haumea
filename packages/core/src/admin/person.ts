// What a person reads and answers in the operator's dashboard, next to the conversation of Ask: what each piece
// of work needs from them in full, the answer to it, the tool calls of a conversation as steps, and what Ask can
// do here. An answer is a message of the console Source, so it takes the gate and the Eval as any message does.
import { Clock, Effect, Layer, Schema } from "effect";
import type { HttpServerRequest } from "effect/http";
import { randomUUID } from "node:crypto";
import { HaumeaConfig } from "../app/config.ts";
import { type ApprovalRequest, Approvals } from "../core/approvals.ts";
import { isOpen, type Ticket } from "../core/models/ticket.ts";
import { waitingOf } from "../core/stage.ts";
import { PolicySource, Store } from "../core/ports.ts";
import { CONSOLE, consoleThread, consoleTrigger } from "../sources/console.ts";
import { Inbox } from "../sources/inbox.ts";
import { Sources } from "../sources/registry.ts";
import { Toolbox } from "../tools/mcp.ts";
import { conversationOf } from "./ask.ts";
import { capabilityOf } from "./person/capability.ts";
import { workFacts } from "./person/known.ts";
import { needOf } from "./person/needs.ts";
import { waitReason } from "./person/reason.ts";
import { bodyOf, outcome, routesOn } from "./route.ts";

/** The most characters of one answer, as of one message of Ask. */
const ANSWER_CHARS = 8000;

/** How many Tickets of a conversation one answer holds the steps of: the newest ones. */
const TICKETS_SHOWN = 30;

const Answer = Schema.Struct({ text: Schema.String });

/** The reads and the one action, on the records they show. */
export const personViews = Effect.gen(function* () {
    const store = yield* Store;
    const approvals = yield* Approvals;
    const inbox = yield* Inbox;
    const facts = yield* workFacts;

    // The console Source of the config, if it has one: the dashboard answers only in its conversations.
    const console = (yield* Sources).instances.find(
        (instance) => instance.kind === CONSOLE && instance.enabled
    )?.id;

    /**
     * What one Ticket needs from a person, in full: why it waits as a typed fact, and its Approval with what a
     * person needs to judge it. Nothing for a Ticket that waits for nobody.
     */
    const needFor = (
        ticket: Ticket,
        pending: ReadonlyArray<ApprovalRequest>,
        now: number
    ) =>
        Effect.gen(function* () {
            if (!isOpen(ticket) || waitingOf(ticket, pending).on !== "person")
                return undefined;

            const known = yield* facts.knownOf(ticket);

            const request = pending.find(
                (entry) => entry.ticketId === ticket.id
            );

            return needOf(ticket, pending, console, {
                reason: waitReason(ticket, pending, now, known),
                approval:
                    request === undefined
                        ? undefined
                        : yield* facts.approvalOf(
                              request,
                              ticket,
                              console,
                              known
                          ),
            });
        });

    /** What each open Ticket needs from a person, one entry for each Ticket that waits for one. */
    const needs = Effect.gen(function* () {
        const pending = yield* approvals.pending;
        const now = yield* Clock.currentTimeMillis;

        return (yield* Effect.forEach(yield* store.openTickets, (ticket) =>
            needFor(ticket, pending, now)
        )).flatMap((need) => (need === undefined ? [] : [need]));
    });

    /** The tool calls of one Ticket as steps. */
    const stepsOf = (ticketId: string) =>
        Effect.gen(function* () {
            const ticket = yield* store.ticket(ticketId);

            return ticket === undefined
                ? []
                : (yield* facts.knownOf(ticket)).steps;
        });

    /** The steps of the Tickets of one conversation of Ask, by Ticket id. */
    const steps = (conversation: string) =>
        Effect.gen(function* () {
            if (console === undefined) return {};

            const thread = yield* store.thread(
                consoleThread(console, conversation)
            );

            const ids = [
                ...(thread?.ended ?? []),
                ...Object.keys(thread?.members ?? {}),
            ].slice(-TICKETS_SHOWN);

            return Object.fromEntries(
                yield* Effect.forEach(ids, (id) =>
                    Effect.map(stepsOf(id), (found) => [id, found] as const)
                )
            );
        });

    /**
     * A person's answer to what a Ticket needs: a message in the conversation of Ask the Ticket belongs to. It
     * is refused for a Ticket that waits for nobody, and for one that was asked for elsewhere: an answer counts
     * only where the work was asked for.
     */
    const answer = (ticketId: string, written: string) =>
        Effect.gen(function* () {
            const text = written.trim();

            if (text === "" || text.length > ANSWER_CHARS)
                return outcome(
                    false,
                    `An answer has 1 to ${ANSWER_CHARS} characters.`
                );

            const ticket = yield* store.ticket(ticketId);

            const need =
                ticket === undefined || !isOpen(ticket)
                    ? undefined
                    : needOf(ticket, yield* approvals.pending, console);

            if (need === undefined || need.kind === "approval")
                return outcome(
                    false,
                    "This work does not wait for an answer now."
                );

            if (console === undefined || need.conversation === undefined)
                return outcome(
                    false,
                    `Answer it where it was asked${need.elsewhere.length > 0 ? `: ${need.elsewhere.join(", ")}` : ""}. The dashboard answers only what was asked in Ask.`
                );

            const id = randomUUID();

            yield* inbox.admit(
                consoleTrigger({
                    source: console,
                    conversation: need.conversation,
                    id,
                    text,
                    at: new Date(yield* Clock.currentTimeMillis).toISOString(),
                })
            );

            return { done: true, id: `${console}:${id}` };
        });

    return { needs, needFor, steps, stepsOf, answer };
});

/** The routes, for a dashboard that listens on `port`. */
export const personRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const views = yield* personViews;
            const config = yield* HaumeaConfig;
            const policies = yield* PolicySource;
            const toolbox = yield* Toolbox;
            const route = routesOn(port);

            const written = (request: HttpServerRequest.HttpServerRequest) =>
                Effect.map(
                    bodyOf(request, Answer, 'The body needs "text": a string.'),
                    (body) => body.text
                );

            return Layer.mergeAll(
                route("GET", "/api/needs", () => views.needs),
                route("GET", "/api/ask/steps", (query) =>
                    Effect.flatMap(conversationOf(query), views.steps)
                ),
                route("GET", "/api/ask/capability", () =>
                    Effect.map(policies.current, (policy) =>
                        // Read at each request: a tool server that connects late adds its tools then.
                        capabilityOf(
                            config.models.worker,
                            policy,
                            toolbox.tools
                        )
                    )
                ),
                route("POST", "/api/ticket/answer", (query, request) =>
                    Effect.flatMap(written(request), (text) =>
                        views.answer(query.get("id") ?? "", text)
                    )
                )
            );
        })
    );
