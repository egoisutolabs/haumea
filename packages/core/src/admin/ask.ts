// "Ask" in the operator's dashboard: a person's conversation with haumea. A message is a Trigger of the console
// Source (`packages/core/src/sources/console.ts`), so it takes the gate, the Eval and the Approvals as any message does; what
// haumea answers is what the outbox stored for the conversation. Nothing here decides or grants anything.
import { Clock, Effect, Layer, Schema } from "effect";
import type { HttpServerRequest } from "effect/http";
import { randomUUID } from "node:crypto";
import { LiveText } from "../agent/live-text.ts";
import type { ApprovalState } from "../core/approval-log.ts";
import { ApprovalLog, Approvals } from "../core/approvals.ts";
import { Engine, type EngineForPeople } from "../core/engine.ts";
import { Receipts } from "../core/outbox.ts";
import { listedPerson } from "../core/policy/admission.ts";
import { reasonText } from "../core/policy/reasons.ts";
import { PolicySource, Store } from "../core/ports.ts";
import { waitingOf } from "../core/stage.ts";
import { Activities } from "../executor/activity.ts";
import {
    CONSOLE,
    consoleThread,
    consoleTrigger,
    OPERATOR,
} from "../sources/console.ts";
import { Inbox } from "../sources/inbox.ts";
import { Sources } from "../sources/registry.ts";
import { badRequest, bodyOf, notFound, outcome, routesOn } from "./route.ts";
import { CLAIMED, NO_NAME } from "./tickets/calls.ts";
import { ticketRow } from "./views.ts";

// What a person sends in Ask: a message, or the answer to an Approval. Each one becomes a Trigger of the console Source.

/** The most characters of one message a person sends. */
const MESSAGE_CHARS = 8000;

const Conversation = Schema.String.check(
    Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/)
);

const Sent = Schema.Struct({ text: Schema.String });

const Answered = Schema.Struct({
    approvalId: Schema.String,
    verdict: Schema.Literals(["approve", "deny"]),
    /** Why a person denies: the agent reads it as a note of the work. */
    reason: Schema.optionalKey(Schema.String),
    /** The name the person at this browser gave themselves. Nobody checked it: it is recorded as a claim. */
    name: Schema.optionalKey(Schema.String),
});

/** The most characters of a reason, and of a claimed name. */
const REASON_CHARS = 2000;

const NAME_CHARS = 80;

/** How an Approval that does not wait any more ended, in a word. */
const APPROVAL_ENDS = {
    approve: "approved",
    deny: "denied",
    expired: "expired",
    superseded: "closed, because its call ended without an answer",
} satisfies Record<Exclude<ApprovalState, "pending">, string>;

/** What a request must name as its conversation. */
export const CONVERSATION_NEEDED =
    "The query needs id: the conversation, 1 to 64 letters, digits, _ or -.";

/** The conversation that a request names in its query. A missing or invalid id is a bad request. */
export const conversationOf = (query: URLSearchParams) =>
    Schema.decodeUnknownEffect(Conversation)(query.get("id")).pipe(
        Effect.mapError(() => badRequest(CONVERSATION_NEEDED))
    );

/** Make the actions. `source` is the id of the console Source. */
export const askActions = Effect.gen(function* () {
    const inbox = yield* Inbox;
    const log = yield* ApprovalLog;
    const engine: EngineForPeople = yield* Engine;

    /** Admit a person's message to a conversation. */
    const send = (
        source: string,
        query: URLSearchParams,
        request: HttpServerRequest.HttpServerRequest
    ) =>
        Effect.gen(function* () {
            const key = yield* conversationOf(query);

            const text = (yield* bodyOf(
                request,
                Sent,
                'The body needs "text": a string.'
            )).text.trim();

            if (text === "" || text.length > MESSAGE_CHARS)
                return outcome(
                    false,
                    `A message has 1 to ${MESSAGE_CHARS} characters.`
                );

            const id = randomUUID();

            // Stored before the answer, as every Source does: the page shows it from the record.
            yield* inbox.admit(
                consoleTrigger({
                    source,
                    conversation: key,
                    id,
                    text,
                    at: new Date(yield* Clock.currentTimeMillis).toISOString(),
                })
            );

            return { done: true, id: `${source}:${id}` };
        });

    /** Admit a person's answer to an Approval of a conversation. */
    const answerApproval = (
        source: string,
        query: URLSearchParams,
        request: HttpServerRequest.HttpServerRequest
    ) =>
        Effect.gen(function* () {
            const key = yield* conversationOf(query);

            const answer = yield* bodyOf(
                request,
                Answered,
                'The body needs "approvalId": a string, and "verdict": "approve" or "deny". It may have "reason" and "name": strings.'
            );

            const claimed = (answer.name ?? "").trim().slice(0, NAME_CHARS);
            const why = (answer.reason ?? "").trim().slice(0, REASON_CHARS);

            const approval = yield* log.get(answer.approvalId);

            if (approval === undefined)
                return yield* notFound(
                    `No Approval has the id ${answer.approvalId.slice(0, 120)}. The open ones are in the Overview.`
                );

            if (approval.state !== "pending")
                return outcome(
                    false,
                    `This Approval does not wait any more: it is ${APPROVAL_ENDS[approval.state]}.`
                );

            // The reason of a denial is a note of the work, given before the verdict: the agent reads it with
            // the result of the call that did not run. A note is a fact for the agent and grants nothing.
            if (answer.verdict === "deny" && why !== "")
                yield* engine.note(
                    approval.request.ticketId,
                    `A person denied ${approval.request.tool}${claimed === "" ? "" : ` (${claimed}, a name given at the dashboard)`} and gives this reason: ${why}`
                );

            // The answer is a Trigger with the verdict, as a card click in Teams is: the Engine
            // checks that an allowed person answers, in a conversation of the request. The dashboard has
            // no sign-in: a name given there is the person's own claim, and the record says so.
            const given = {
                source,
                conversation: key,
                id: randomUUID(),
                text: `${answer.verdict} ${answer.approvalId}`,
                at: new Date(yield* Clock.currentTimeMillis).toISOString(),
                approval: {
                    approvalId: answer.approvalId,
                    verdict: answer.verdict,
                },
            };

            const trigger = consoleTrigger(
                claimed === "" ? given : { ...given, name: claimed }
            );

            yield* inbox.admit({
                ...trigger,
                meta: { [CLAIMED]: claimed === "" ? NO_NAME : "name" },
            });

            return { done: true };
        });

    return { send, answerApproval };
});

// The views of Ask: the list of a person's conversations, and one conversation with its messages and Tickets.

/** Make the views, on the records they show. `id` is the id of the console Source. */
export const askViews = Effect.gen(function* () {
    const store = yield* Store;
    const receipts = yield* Receipts;
    const approvals = yield* Approvals;
    const log = yield* ApprovalLog;
    const activities = yield* Activities;
    const live = yield* LiveText;

    const conversations = (id: string) =>
        Effect.gen(function* () {
            const keys = yield* store.threadKeys(id);
            const pending = yield* approvals.pending;

            const listed = yield* Effect.forEach(keys, (key) =>
                Effect.gen(function* () {
                    const thread = yield* store.thread(key);
                    const ids = thread?.triggerIds ?? [];
                    const first = yield* store.trigger(ids[0] ?? "");
                    const last = yield* store.trigger(ids.at(-1) ?? "");

                    // What became of the newest work of the conversation: a row then says more than its age.
                    const newest = [
                        ...(thread?.ended ?? []),
                        ...Object.keys(thread?.members ?? {}),
                    ].at(-1);

                    const ticket =
                        newest === undefined
                            ? undefined
                            : yield* store.ticket(newest);

                    return {
                        id: key.slice(id.length + 1),
                        title: (first?.text ?? "").slice(0, 80),
                        at: last?.at ?? first?.at ?? "",
                        messages: ids.length,
                        open: Object.keys(thread?.members ?? {}).length,
                        latest:
                            ticket === undefined
                                ? undefined
                                : ticket.ended === undefined
                                  ? {
                                        family: "waits" as const,
                                        state: waitingOf(ticket, pending).on,
                                    }
                                  : {
                                        family: "ended" as const,
                                        state: ticket.ended.outcome,
                                    },
                    };
                })
            );

            return listed
                .filter((entry) => entry.messages > 0)
                .sort((left, right) => right.at.localeCompare(left.at));
        });

    /** One conversation: the person's messages and haumea's, in the order of time, and its Tickets. */
    const conversation = (id: string, key: string) =>
        Effect.gen(function* () {
            const thread = yield* store.thread(consoleThread(id, key));

            const decisions = yield* store.decisions(consoleThread(id, key));

            const sent = yield* Effect.forEach(
                thread?.triggerIds ?? [],
                (triggerId) => store.trigger(triggerId)
            );

            // A click on Approve or Deny is a Trigger too, and no message: the Approval's own line says how it
            // ended, so the conversation does not say it a second time.
            const said = sent.flatMap((trigger) => {
                if (trigger === undefined || trigger.approval !== undefined)
                    return [];

                // A message that was judged again has two Decisions: the newest one says what became of it.
                const decision = decisions
                    .filter((entry) =>
                        (entry.triggerIds ?? [entry.triggerId]).includes(
                            trigger.id
                        )
                    )
                    .sort((left, right) => left.at.localeCompare(right.at))
                    .at(-1);

                return [
                    {
                        id: trigger.id,
                        role: "person" as const,
                        at: Date.parse(trigger.at),
                        text: trigger.text,
                        decision:
                            decision === undefined
                                ? undefined
                                : {
                                      kind: decision.kind,
                                      reason: decision.reason,
                                      said: reasonText(
                                          decision.reason,
                                          trigger,
                                          decision.detail
                                      ),
                                      ticketId: decision.ticketId,
                                  },
                    },
                ];
            });

            const answered = yield* Effect.forEach(
                yield* receipts.sentTo({ source: id, address: key }),
                (receipt) =>
                    Effect.map(
                        receipt.message.approvalId === undefined
                            ? Effect.succeed(undefined)
                            : log.get(receipt.message.approvalId),
                        (approval) => ({
                            id: receipt.message.id,
                            role: "haumea" as const,
                            at: receipt.at,
                            text: receipt.message.text,
                            purpose: receipt.message.purpose,
                            ticketId: receipt.message.ticketId,
                            approval:
                                approval === undefined
                                    ? undefined
                                    : {
                                          id: approval.request.id,
                                          tool: approval.request.tool,
                                          summary: approval.request.summary,
                                          state: approval.state,
                                      },
                        })
                    )
            );

            const pending = yield* approvals.pending;

            const ticketIds = [
                ...Object.keys(thread?.members ?? {}),
                ...(thread?.ended ?? []),
            ];

            const tickets = yield* Effect.forEach(ticketIds, (ticketId) =>
                Effect.gen(function* () {
                    const ticket = yield* store.ticket(ticketId);

                    if (ticket === undefined) return [];

                    const activity = yield* activities.get(ticketId);
                    const row = ticketRow(ticket, pending, activity);

                    // The text of the model turn that runs now: a preview.
                    return [{ ...row, live: live.read(ticketId) }];
                })
            );

            return {
                id: key,
                // Whether haumea has this conversation: a link to one it never had says so.
                known: thread !== undefined,
                messages: [...said, ...answered].sort(
                    (left, right) => left.at - right.at
                ),
                tickets: tickets.flat(),
                // An Eval of the conversation runs now, or waits for its turn.
                evaluating:
                    (thread?.queued ?? []).length +
                        (thread?.evaluating ?? []).length >
                    0,
            };
        });

    return { conversations, conversation };
});

// The routes of Ask.

const HOW_TO_ENABLE =
    'Ask is off. Add a Source of the kind "console" to `sources` in the config, such as "console": { "kind": "console" }, and a part for it in `policy.sources` with the operator on its allowed list: "console": { "allowed": [{ "id": "operator" }], "bots": [], "admission": {} }.';

const NOT_ALLOWED = (source: string) =>
    `haumea does not act on a message from the dashboard: put { "id": "${OPERATOR}" } on the allowed list of \`policy.sources.${source}\`.`;

/** The routes of Ask, for a dashboard that listens on `port`. */
export const askRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const policies = yield* PolicySource;
            const views = yield* askViews;
            const actions = yield* askActions;
            const route = routesOn(port);

            // The console Source of the config, if it has one. Its id is the config's.
            const source = (yield* Sources).instances.find(
                (instance) => instance.kind === CONSOLE && instance.enabled
            )?.id;

            const state = Effect.gen(function* () {
                if (source === undefined)
                    return { enabled: false, hint: HOW_TO_ENABLE };

                const allowed =
                    listedPerson(yield* policies.current, {
                        source,
                        id: OPERATOR,
                        human: true,
                    }) !== undefined;

                return allowed
                    ? { enabled: true, source }
                    : { enabled: true, source, hint: NOT_ALLOWED(source) };
            });

            const off = { done: false, why: HOW_TO_ENABLE };

            return Layer.mergeAll(
                route("GET", "/api/ask", () => state),
                route("GET", "/api/ask/conversations", () =>
                    source === undefined
                        ? Effect.succeed([])
                        : views.conversations(source)
                ),
                route("GET", "/api/ask/conversation", (query) =>
                    source === undefined
                        ? Effect.succeed(off)
                        : Effect.flatMap(conversationOf(query), (key) =>
                              views.conversation(source, key)
                          )
                ),
                route("POST", "/api/ask/send", (query, request) =>
                    source === undefined
                        ? Effect.succeed(off)
                        : actions.send(source, query, request)
                ),
                route("POST", "/api/ask/approval", (query, request) =>
                    source === undefined
                        ? Effect.succeed(off)
                        : actions.answerApproval(source, query, request)
                )
            );
        })
    );
