// Owns the activity entries a plugin gets beyond the dashboard's three: a Ticket was opened, an Approval was asked
// or ended, a call's outcome is unknown. Each is read from a durable record and has a stable id.
import type { ActivityEntry } from "../../admin/activity.ts";
import type { ApprovalRecord } from "../../core/approval-log.ts";
import type { Ticket } from "../../core/models/ticket.ts";
import { ticketOpenedAt } from "../../store/activity.ts";

const TEXT_CHARS = 280;

const cut = (text: string): string =>
    text.length <= TEXT_CHARS ? text : `${text.slice(0, TEXT_CHARS)}…`;

// How an Approval's end reads. `superseded`: its wait was cut, by a restart or the end of its run.
const ENDINGS = {
    approve: "approve",
    deny: "deny",
    expired: "timeout",
    superseded: "superseded",
} as const;

/** The opening of a Ticket and its calls with an unknown outcome, at or after `since`. */
export const ticketEvents = (
    ticket: Ticket,
    since = 0
): ReadonlyArray<ActivityEntry> => {
    const opened = ticketOpenedAt(ticket);
    const actor = ticket.mandate.actor;

    const opening: ReadonlyArray<ActivityEntry> =
        opened === 0 || opened < since
            ? []
            : [
                  {
                      id: `${ticket.id}:opened`,
                      at: opened,
                      kind: "opened",
                      // A person asked for it (`explicit`), or the agent inferred it from a rule (`inferred`).
                      state: ticket.mandate.strength,
                      title: ticket.title,
                      text: cut(ticket.mandate.scope),
                      actor: actor.name ?? actor.id,
                      source: actor.source,
                      ticketId: ticket.id,
                  },
              ];

    const uncertain = (ticket.uncertain ?? []).flatMap(
        (call): ActivityEntry[] => {
            const at = Date.parse(call.at) || 0;

            return at < since
                ? []
                : [
                      {
                          id: `${ticket.id}:uncertain:${call.callId}`,
                          at,
                          kind: "uncertain",
                          state: "unknown",
                          title: ticket.title,
                          text: `The outcome of ${call.tool} (call ${call.callId}) is unknown.`,
                          ticketId: ticket.id,
                          tool: call.tool,
                          callId: call.callId,
                      },
                  ];
        }
    );

    return [...opening, ...uncertain];
};

/**
 * One entry when an Approval was asked, and one when it ended, at or after `since`. They name the tool and the
 * Ticket only: the summary of the arguments stays with the people who answer.
 */
export const approvalEntries = (
    record: ApprovalRecord,
    title: string | undefined,
    since = 0
): ReadonlyArray<ActivityEntry> => {
    const { id, tool, ticketId } = record.request;
    const kind: ActivityEntry["kind"] = "approval";
    const base = { kind, title: title ?? ticketId, ticketId, tool };
    const ended = record.settledAt;

    // A record from before the times were kept has no asked time. It was asked before the feed existed, so it
    // gives no entry at all: not when it was asked, and not when a later start superseded it.
    if (record.askedAt === 0) return [];

    const entries: ReadonlyArray<ActivityEntry> = [
        {
            ...base,
            id: `${id}:approval:asked`,
            at: record.askedAt,
            state: "asked",
            text: `A person is asked to approve ${tool}.`,
        },
        ...(record.state === "pending" || ended === undefined
            ? []
            : [
                  {
                      ...base,
                      id: `${id}:approval:answered`,
                      at: ended,
                      state: ENDINGS[record.state],
                      text: `The approval of ${tool} ended: ${ENDINGS[record.state]}.`,
                  },
              ]),
    ];

    return entries.filter((entry) => entry.at >= since);
};
