// Owns the Overview's line of what agents do at this moment: each piece of work an agent works on, with the tool
// that runs and a time that ticks. The section is not there while no agent works.
import { useQuery } from "@tanstack/react-query";
import { Elapsed } from "@/components/age";
import { Section } from "@/components/page";
import { Dot } from "@/components/state";
import { WorkTitle } from "@/components/work-row";
import { api, type TicketRow } from "@/lib/api";
import { href } from "@/lib/route";
import { waitingLine } from "@/lib/words/states";

/** What the agent of a piece of work does now, with how long: the tool that runs, or that it thinks. */
const Doing = ({ row }: { row: TicketRow }) => {
    const tool = row.activity?.tool;

    if (tool !== undefined)
        return (
            <>
                runs{" "}
                <code className="font-mono text-[0.93em]">{tool.name}</code> ·{" "}
                <Elapsed since={tool.since} />
            </>
        );

    if (row.activity?.running === true)
        return (
            <>
                the model thinks ·{" "}
                <Elapsed since={row.activity.lastProgressAt} /> since its last
                step
            </>
        );

    return <>{waitingLine(row.waiting.action)}</>;
};

/** The work that agents do at this moment. */
export const WorkingNow = () => {
    const open = useQuery({
        queryKey: ["tickets", "open"],
        queryFn: () => api.tickets("open"),
        refetchInterval: 3000,
    });

    const working = (open.data ?? []).filter(
        (row) => row.waiting.on === "worker"
    );

    if (working.length === 0) return null;

    return (
        <Section title="Now" aside={`${working.length} at work`}>
            <ul aria-label="Work that agents do now" className="min-w-0">
                {working.map((row) => (
                    <li
                        key={row.id}
                        className="border-b border-line last:border-0"
                    >
                        <a
                            href={href("work", row.id)}
                            className="flex min-w-0 items-baseline gap-3 rounded-sm px-2 py-2.5 transition-colors hover:bg-hover max-sm:flex-wrap"
                        >
                            <Dot tone="live" className="self-center" />
                            <span className="min-w-0 truncate text-md font-medium">
                                <WorkTitle
                                    title={row.title}
                                    request={row.request}
                                />
                            </span>
                            <span className="min-w-0 truncate text-sm text-ink-2">
                                <Doing row={row} />
                            </span>
                        </a>
                    </li>
                ))}
            </ul>
        </Section>
    );
};
