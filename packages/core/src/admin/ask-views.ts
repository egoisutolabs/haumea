// The views of Ask: the list of a person's conversations, and one conversation with its messages and Tickets.
import { Effect } from "effect";
import { ApprovalLog, Approvals } from "../core/approvals.ts";
import { Receipts } from "../core/outbox.ts";
import { Store } from "../core/ports.ts";
import { Activities } from "../executor/activity.ts";
import { consoleThread } from "../sources/console.ts";
import { ticketRow } from "./views.ts";

/** Make the views, on the records they show. `id` is the id of the console Source. */
export const askViews = Effect.gen(function* () {
    const store = yield* Store;
    const receipts = yield* Receipts;
    const approvals = yield* Approvals;
    const log = yield* ApprovalLog;
    const activities = yield* Activities;

    const conversations = (id: string) =>
        Effect.gen(function* () {
            const keys = yield* store.threadKeys(id);

            const listed = yield* Effect.forEach(keys, (key) =>
                Effect.gen(function* () {
                    const thread = yield* store.thread(key);
                    const ids = thread?.triggerIds ?? [];
                    const first = yield* store.trigger(ids[0] ?? "");
                    const last = yield* store.trigger(ids.at(-1) ?? "");

                    return {
                        id: key.slice(id.length + 1),
                        title: (first?.text ?? "").slice(0, 80),
                        at: last?.at ?? first?.at ?? "",
                        messages: ids.length,
                        open: Object.keys(thread?.members ?? {}).length,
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

            const said = sent.flatMap((trigger) => {
                if (trigger === undefined) return [];

                const decision = decisions.find((entry) =>
                    (entry.triggerIds ?? [entry.triggerId]).includes(trigger.id)
                );

                return [
                    {
                        id: trigger.id,
                        role: "person" as const,
                        at: Date.parse(trigger.at),
                        text:
                            trigger.approval === undefined
                                ? trigger.text
                                : `${trigger.approval.verdict === "approve" ? "Approved" : "Denied"}.`,
                        decision:
                            decision === undefined
                                ? undefined
                                : {
                                      kind: decision.kind,
                                      reason: decision.reason,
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

                    return ticket === undefined
                        ? []
                        : [
                              ticketRow(
                                  ticket,
                                  pending,
                                  yield* activities.get(ticketId)
                              ),
                          ];
                })
            );

            return {
                id: key,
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
