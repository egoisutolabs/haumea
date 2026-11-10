// The schedule tools of a Ticket's agent (part C5–C7, as Claude Code's scheduled routines): set a schedule a person
// asked for, list those of the conversation, cancel one. The host checks the rules (`ScheduleBook`), not the agent.
import { Effect, Schema } from "effect";
import { errorOutput, textOutput, type AgentTool } from "../agent/tool.ts";
import type { ScheduleBook } from "../core/schedule-book.ts";
import {
    hostTool,
    SCHEDULE_CANCEL_TOOL,
    SCHEDULE_TOOL,
    SCHEDULES_TOOL,
    type HostSession,
} from "./host-tool.ts";

const ScheduleArgs = Schema.Struct({
    cron: Schema.String,
    tz: Schema.optionalKey(Schema.String),
    text: Schema.String,
});

const CancelArgs = Schema.Struct({ schedule_id: Schema.String });

/** The schedule tools of a session. */
export const scheduleTools = (
    session: HostSession,
    book: ScheduleBook["Service"]
): ReadonlyArray<AgentTool> => [
    hostTool({
        name: SCHEDULE_TOOL,
        description:
            "Set a schedule that a person asked for, such as \"every Monday at 9, summarize the open alerts\". Each run is that person's request again, posted to this conversation. Only a person's request can create one; at most once an hour, at most 5 per person.",
        parameters: {
            type: "object",
            properties: {
                cron: {
                    type: "string",
                    description:
                        'minute hour day-of-month month day-of-week, such as "0 9 * * 1" for Mondays at 9:00.',
                },
                tz: {
                    type: "string",
                    description:
                        "The person's IANA time zone, such as Europe/Berlin. The default is UTC.",
                },
                text: {
                    type: "string",
                    description:
                        "What each run must do, in the person's terms.",
                },
            },
            required: ["cron", "text"],
        },
        args: ScheduleArgs,
        call: (args) =>
            Effect.map(
                book.create(
                    session.ticket,
                    args.tz === undefined
                        ? { cron: args.cron, text: args.text }
                        : { cron: args.cron, tz: args.tz, text: args.text }
                ),
                (made) =>
                    "id" in made
                        ? textOutput(
                              `Schedule ${made.id} is set. Its runs post to this conversation.`
                          )
                        : errorOutput(`Not set: ${made.refused}.`)
            ),
        answer: (output) => output,
        usage: "haumea_schedule needs a cron and a text.",
    }),
    {
        name: SCHEDULES_TOOL,
        description: "List the schedules that post to this conversation.",
        parameters: { type: "object", properties: {} },
        readOnlyHint: true,
        run: () =>
            Effect.gen(function* () {
                const post = session.ticket.channels[0];

                if (post === undefined)
                    return textOutput("This Ticket has no conversation.");

                const all = yield* book.list(post);

                return textOutput(
                    all.length === 0
                        ? "No schedules post here."
                        : all
                              .map(
                                  ({ schedule, next }) =>
                                      `- ${schedule.id}: "${schedule.cron}" ${schedule.tz ?? "UTC"}, by ${schedule.owner.name ?? schedule.owner.id}, next ${new Date(next).toISOString()}: ${schedule.text}`
                              )
                              .join("\n")
                );
            }),
    },
    hostTool({
        name: SCHEDULE_CANCEL_TOOL,
        description: "Cancel a schedule, when a person asks for it.",
        parameters: {
            type: "object",
            properties: { schedule_id: { type: "string" } },
            required: ["schedule_id"],
        },
        args: CancelArgs,
        call: (args) => book.cancel(session.ticket, args.schedule_id),
        answer: (done) =>
            "done" in done
                ? textOutput("Cancelled. It runs no more.")
                : errorOutput(`Not cancelled: ${done.refused}.`),
        usage: "haumea_schedule_cancel needs a schedule_id.",
    }),
];
