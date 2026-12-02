// Owns the record of a piece of work, one level below its story: the messages it got, its attempts, and its raw
// ids, each with a button that copies it.
import { EmptyLine } from "@/components/list-states";
import { CopyValue } from "@/components/raw-record";
import { State } from "@/components/state";
import { Disclosure } from "@/components/ui/disclosure";
import { type TicketDetail } from "@/lib/api";
import { moment } from "@/lib/format";

/** The ids of the record by what each one names. */
const idsOf = (data: TicketDetail): [label: string, value: string][] => [
    ["Ticket", data.ticket.id],
    ...data.ticket.threads.map((thread, index): [string, string] => [
        `Thread ${index + 1}`,
        thread,
    ]),
    ...(data.ticket.assignments ?? []).map(
        (assignment, index): [string, string] => [
            `Attempt ${index + 1}`,
            assignment.id,
        ]
    ),
    ...data.triggers.map((trigger, index): [string, string] => [
        `Message ${index + 1}`,
        trigger.id,
    ]),
    ...(data.calls ?? []).map((call, index): [string, string] => [
        `Call ${index + 1}`,
        call.id,
    ]),
];

export const Record = ({ data }: { data: TicketDetail }) => {
    const { ticket } = data;
    const attempts = ticket.assignments ?? [];

    return (
        <Disclosure
            summary="Record: messages, attempts and ids"
            summaryClassName="text-base"
        >
            <div className="space-y-4 pt-2 pb-2 pl-5">
                <div className="space-y-1">
                    <p className="text-xs text-ink-3">Messages it got</p>
                    {data.triggers.length === 0 ? (
                        <EmptyLine>
                            No message. Each message and event that this work
                            gets shows here.
                        </EmptyLine>
                    ) : (
                        <ul className="divide-y divide-line">
                            {data.triggers.map((trigger) => (
                                <li key={trigger.id} className="py-1.5">
                                    <p className="text-xs text-ink-3">
                                        {trigger.actor.name ??
                                            trigger.actor.id ??
                                            trigger.source}{" "}
                                        · {trigger.source} ·{" "}
                                        {moment(trigger.at)}
                                    </p>
                                    <p className="line-clamp-4 font-mono text-sm break-words whitespace-pre-wrap">
                                        {trigger.text}
                                    </p>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <div className="space-y-1">
                    <p className="text-xs text-ink-3">Attempts</p>
                    {attempts.length === 0 ? (
                        <EmptyLine>
                            No attempt yet. Each run of an agent at this work
                            shows here; Retry starts a new one.
                        </EmptyLine>
                    ) : (
                        <ul className="divide-y divide-line">
                            {attempts.map((assignment, index) => (
                                <li
                                    key={assignment.id}
                                    className="flex flex-wrap items-baseline gap-x-3 py-1.5 text-sm"
                                >
                                    <State
                                        family="attempt"
                                        state={assignment.state}
                                        className="w-36 shrink-0"
                                    />
                                    <span className="text-ink-2">
                                        Attempt {index + 1}
                                        {assignment.endedReason !== undefined &&
                                            `: ${assignment.endedReason}`}
                                    </span>
                                    <span className="ml-auto text-xs text-ink-3">
                                        {moment(
                                            assignment.startedAt ??
                                                assignment.createdAt
                                        )}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <div className="space-y-1">
                    <p className="text-xs text-ink-3">Technical ids</p>
                    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-4 gap-y-0.5 text-sm">
                        {idsOf(data).flatMap(([label, value]) => [
                            <dt key={`${label}-name`} className="text-ink-3">
                                {label}
                            </dt>,
                            <dd key={`${label}-value`} className="min-w-0">
                                <CopyValue label={label} value={value} />
                            </dd>,
                        ])}
                    </dl>
                </div>
            </div>
        </Disclosure>
    );
};
