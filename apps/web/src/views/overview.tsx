// Owns the Overview, the operator's inbox and the default page. In this order: what does not work in haumea
// itself, the three steps of a setup that is not done, what needs a person as a queue with its actions, what
// agents do now, how the recent work went, and one line about the system. Recovery is its sub-view
// (`#overview/recovery`).
import { useQuery } from "@tanstack/react-query";
import { MessageSquarePlus } from "lucide-react";
import { Hint } from "@/components/hint";
import { FirstRead, InlineLink } from "@/components/list-states";
import { Page, PageHeader, Section } from "@/components/page";
import { buttonClass } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Code } from "@/components/ui/kbd";
import { Skeleton } from "@/components/ui/skeleton";
import { Segmented } from "@/components/ui/tabs";
import { type Overview as OverviewResponse, api } from "@/lib/api";
import { inboxOf } from "@/lib/api/overview";
import { type Route, go, href, usePart } from "@/lib/route";
import { healthLine } from "@/lib/words/health";
import { inboxSentence } from "@/lib/words/reasons";
import { ATTENTION } from "@/components/shell/status-line";
import { HealthParts } from "@/views/overview/health";
import { WorkingNow } from "@/views/overview/now";
import { Outcomes } from "@/views/overview/outcomes";
import { PinnedPanels } from "@/views/overview/panels";
import { Queue } from "@/views/overview/queue";
import { Recovery } from "@/views/overview/recovery";
import { Setup, setupOpen } from "@/views/overview/setup";
import { toRecover, Trouble } from "@/views/overview/trouble";
import { ModelUsage } from "@/views/overview/usage";

/** What automatic work does, in a person's words. The recorded mode is the hint. */
const MODE_WORDS = new Map<string, string>(
    Object.entries({
        off: "haumea starts no work by itself",
        observe:
            "haumea records what it would start by itself, and starts nothing",
        auto: "haumea starts the work its rules allow by itself",
    })
);

/** The secondary facts in one line, which opens: how the parts are, what the models cost, the Policy in use. */
const System = ({ data }: { data: OverviewResponse }) => (
    <Section title="System">
        <p className="max-w-measure py-1 text-sm text-ink-2">
            <Hint
                text={`The Policy's mode is ${data.policy.mode}.`}
                className="text-ink"
            >
                {(MODE_WORDS.get(data.policy.mode) ?? data.policy.mode)
                    .charAt(0)
                    .toUpperCase() +
                    (
                        MODE_WORDS.get(data.policy.mode) ?? data.policy.mode
                    ).slice(1)}
            </Hint>{" "}
            (
            <InlineLink href={href("policy", "work")}>
                Automatic work
            </InlineLink>
            ).
        </p>
        <HealthParts health={data.health} now={data.now} />
        <Disclosure summary="Model usage">
            <div className="pl-5">
                <ModelUsage />
            </div>
        </Disclosure>
        <Disclosure summary="The Policy that applies now">
            <p className="py-1 pl-5 text-sm text-ink-2">
                Its revisions are in{" "}
                <InlineLink href={href("policy", "revisions")}>
                    Policy › Revisions
                </InlineLink>
                . The version a record names is{" "}
                <Code>{data.policy.version}</Code>.
            </p>
        </Disclosure>
    </Section>
);

/** The inbox: trouble, setup, the queue, work in progress, outcomes, then the secondary facts. */
const Inbox = ({ data }: { data: OverviewResponse }) => {
    const inbox = inboxOf(data);
    const setup = data.setup ?? [];

    return (
        <>
            <Trouble overview={data} />
            {setupOpen(data.setup) && <Setup steps={setup} />}
            <Queue items={inbox.items} counts={inbox.counts} />
            <WorkingNow />
            <Outcomes above={inbox.items.map((item) => item.id)} />
            <System data={data} />
            <PinnedPanels />
        </>
    );
};

/** Shows the inbox, or Recovery when the address names it. */
export const Overview = ({ route }: { route: Route }) => {
    const overview = useQuery({
        queryKey: ["overview"],
        queryFn: api.overview,
        refetchInterval: 3000,
    });

    usePart(ATTENTION);

    const { data } = overview;
    const recovery = route.path[0] === "recovery";
    const stuck = data === undefined ? 0 : toRecover(data);

    return (
        <Page>
            <PageHeader
                title="Overview"
                description={
                    data === undefined
                        ? undefined
                        : // Both truths in one sentence: what needs a person, and how haumea itself is.
                          `${inboxSentence(inboxOf(data).counts)}. ${healthLine(data.health, data.now, data.counts.worker)}`
                }
                action={
                    <a href={href("ask")} className={buttonClass("primary")}>
                        <MessageSquarePlus /> New request
                    </a>
                }
            >
                <Segmented
                    aria-label="Part of the Overview"
                    value={recovery ? "recovery" : "inbox"}
                    onValueChange={(part) =>
                        part === "recovery"
                            ? go("overview", "recovery")
                            : go("overview")
                    }
                    options={[
                        { value: "inbox", label: "Inbox" },
                        {
                            value: "recovery",
                            label:
                                stuck > 0 ? `Recovery · ${stuck}` : "Recovery",
                        },
                    ]}
                />
            </PageHeader>

            {recovery ? (
                <Recovery />
            ) : data === undefined ? (
                <FirstRead what="the Overview" query={overview}>
                    {/* The place of the queue and of the first rows, so nothing moves when they come. */}
                    <div className="space-y-8">
                        <div className="space-y-2">
                            <Skeleton className="h-5 w-48" />
                            <Skeleton className="h-44 w-full rounded-lg" />
                        </div>
                        <div className="space-y-2">
                            <Skeleton className="h-5 w-24" />
                            <Skeleton className="h-12 w-full" />
                            <Skeleton className="h-12 w-full" />
                            <Skeleton className="h-12 w-full" />
                        </div>
                    </div>
                </FirstRead>
            ) : (
                <Inbox data={data} />
            )}
        </Page>
    );
};
