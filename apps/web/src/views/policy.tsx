// Owns Policy, the destination where a person decides what haumea may do: the work it starts by itself, the people
// and sources it obeys, the tool permissions, and the saved revisions, each a section with its own address. One
// draft spans the sections. Nothing applies before a person has read what it changes, and it cannot be applied
// while a field shows an error or while another save is newer than the draft.
import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { FirstRead } from "@/components/list-states";
import { Page, PageHeader } from "@/components/page";
import { State } from "@/components/state";
import { Skeleton } from "@/components/ui/skeleton";
import { Tab, TabPanel, Tabs, TabsList } from "@/components/ui/tabs";
import { type PolicyConfig, api } from "@/lib/api";
import { policyApi } from "@/lib/api/policy-review";
import { sectionsOf } from "@/lib/destinations";
import { ago } from "@/lib/format";
import { problemsOf } from "@/lib/policy";
import { type Route, go, oneOf } from "@/lib/route";
import { ReviewDialog, RebaseDialog, SaveArea } from "@/views/policy/apply";
import { usePolicyDraft } from "@/views/policy/draft";
import { PeoplePart } from "@/views/policy/people";
import { ProblemBoard, useProblems } from "@/views/policy/problems";
import { useReview } from "@/views/policy/review";
import { Revisions } from "@/views/policy/revisions";
import { ToolsPart } from "@/views/policy/tools";
import { TryCall, TryEvent } from "@/views/policy/try";
import { ModePart, RulesPart } from "@/views/policy/work";

/** The sections of the page, by the part of the address that names each. */
const SECTIONS = ["work", "people", "tools", "revisions"] as const;

/** The editor: the sections as tabs, the draft that spans them, and applying it. */
const Editor = ({
    section,
    configured,
}: {
    section: (typeof SECTIONS)[number];
    configured: string[];
}) => {
    const { draft, setDraft, data, read, dirty, stale, save, restored } =
        usePolicyDraft();

    const { review, current, unread, query } = useReview(
        draft?.policy,
        data?.revision
    );

    const ofDraft = useMemo(
        () => (draft === undefined ? [] : problemsOf(draft.policy)),
        [draft]
    );

    const { problems, board } = useProblems(ofDraft);
    const [reviewing, setReviewing] = useState(false);
    const [rebasing, setRebasing] = useState(false);
    const fields = useRef<HTMLFieldSetElement>(null);

    // The revision the draft began from, for a draft that fell behind.
    const revisions = useQuery({
        queryKey: ["policy", "revisions"],
        queryFn: policyApi.revisions,
        enabled: stale,
    });

    if (data === undefined || draft === undefined)
        return (
            <FirstRead what="the Policy" query={read}>
                <Skeleton className="h-64 w-full" />
            </FirstRead>
        );

    if (review === undefined)
        return (
            <FirstRead what="what the Policy covers" query={query}>
                <Skeleton className="h-64 w-full" />
            </FirstRead>
        );

    // While a save runs, the draft is the one that was sent: an edit made now would be lost with it.
    const change = (policy: PolicyConfig) => {
        if (!save.isPending) setDraft({ ...draft, policy });
    };

    const replace = (policy: PolicyConfig) =>
        setDraft({
            base: data.revision,
            policy,
            generation: draft.generation + 1,
        });

    const [problem] = problems;

    // The field with the error can be in another section: the page goes there first.
    const showProblem = () => {
        if (problem === undefined) return;

        go("policy", problem.section);

        requestAnimationFrame(() =>
            fields.current
                ?.querySelector<HTMLElement>(
                    `[data-problem="${CSS.escape(problem.key)}"]`
                )
                ?.focus()
        );
    };

    const labels = new Map(
        sectionsOf("policy").map((entry) => [entry.path, entry.label])
    );

    const changed = (name: string): number =>
        current && dirty
            ? review.changes.filter((entry) => entry.section === name).length
            : 0;

    const part = { policy: draft.policy, change, review, fresh: current };

    const trial = {
        policy: draft.policy,
        revision: data.revision,
        dirty,
    };

    const canApply = dirty && current && problems.length === 0 && !stale;

    return (
        <ProblemBoard board={board}>
            <div className="space-y-1 text-sm text-ink-2">
                {dirty ? (
                    <p className="flex flex-wrap items-baseline gap-x-2">
                        <State tone="act" className="font-medium">
                            Draft based on revision {draft.base}
                        </State>
                        <span>
                            Not applied yet: revision {data.revision} still
                            decides everything.
                            {restored &&
                                " The draft was kept while you were away."}
                        </span>
                    </p>
                ) : (
                    <p className="flex flex-wrap items-baseline gap-x-2">
                        <State tone="done" className="font-medium">
                            Revision {data.revision} applies now
                        </State>
                        <span>
                            applied by {data.by} {ago(data.at)}
                        </span>
                    </p>
                )}
                {data.fileVersion !== data.version && (
                    <p className="text-xs text-ink-3">
                        The Policy in the config file is another one: it was
                        only the first revision, and is not read again.
                    </p>
                )}
            </div>
            <Tabs
                value={section}
                onValueChange={(next) => next !== null && go("policy", next)}
                className="pb-8"
            >
                <TabsList aria-label="Sections of the Policy">
                    {SECTIONS.map((name) => (
                        <Tab key={name} value={name}>
                            {labels.get(name) ?? name}
                            {changed(name) > 0 && (
                                <span
                                    aria-label={`, ${changed(name)} changed`}
                                    className="ml-1.5 text-xs font-medium text-signal tabular-nums"
                                >
                                    {changed(name)}
                                </span>
                            )}
                        </Tab>
                    ))}
                </TabsList>
                <fieldset
                    ref={fields}
                    key={draft.generation}
                    disabled={save.isPending}
                    className="min-w-0 disabled:opacity-60"
                >
                    {/* A section stays in the page while another shows: a text a person typed, and its error,
                        are not lost by a look at another section. */}
                    <TabPanel value="work" keepMounted className="space-y-10">
                        <ModePart {...part} />
                        <RulesPart {...part} />
                        <TryEvent
                            {...trial}
                            sources={Object.keys(draft.policy.sources)}
                        />
                    </TabPanel>
                    <TabPanel value="people" keepMounted className="space-y-10">
                        <PeoplePart {...part} configured={configured} />
                        <TryEvent
                            {...trial}
                            sources={Object.keys(draft.policy.sources)}
                        />
                    </TabPanel>
                    <TabPanel value="tools" keepMounted className="space-y-10">
                        <ToolsPart {...part} />
                        <TryCall {...trial} known={review.tools.known} />
                    </TabPanel>
                </fieldset>
                <TabPanel value="revisions">
                    <Revisions
                        applied={data.revision}
                        pending={dirty ? Math.max(review.changes.length, 1) : 0}
                        // The line under the title and the area of the draft say what was loaded: a notice
                        // would lie over the button that reviews it.
                        onLoad={replace}
                    />
                </TabPanel>
            </Tabs>
            {dirty && (
                <SaveArea
                    draft={draft}
                    data={data}
                    review={review}
                    current={current}
                    unread={unread}
                    problems={problems}
                    stale={stale}
                    busy={save.isPending}
                    onDiscard={() => replace(data.policy)}
                    onReview={() => setReviewing(true)}
                    onRebase={() => setRebasing(true)}
                    onShowProblem={showProblem}
                />
            )}
            <ReviewDialog
                open={reviewing && dirty}
                onOpenChange={setReviewing}
                draft={draft}
                review={review}
                canApply={canApply && !save.isPending}
                onApply={() => {
                    setReviewing(false);

                    // What stops applying holds here too, whatever opened the review.
                    if (canApply) save.mutate(draft);
                }}
            />
            <RebaseDialog
                open={rebasing && stale}
                onOpenChange={setRebasing}
                draft={draft}
                data={data}
                base={
                    revisions.data?.find(
                        (entry) => entry.revision === draft.base
                    )?.policy
                }
                onRebase={(policy) => {
                    setRebasing(false);
                    replace(policy);
                }}
                onDiscard={() => {
                    setRebasing(false);
                    replace(data.policy);
                }}
            />
        </ProblemBoard>
    );
};

/** Shows the Policy editor on the section the address names. */
export const Policy = ({ route }: { route: Route }) => {
    const settings = useQuery({
        queryKey: ["settings"],
        queryFn: api.settings,
        refetchInterval: 30_000,
    });

    return (
        <Page width="list">
            <PageHeader
                title="Policy"
                description="What haumea may start by itself, whom it works for, and what each tool call needs. You edit a draft; nothing changes until you review and apply it."
            />
            <Editor
                section={oneOf(SECTIONS, route.path[0] ?? "", "work")}
                configured={(settings.data?.sources ?? []).map(
                    (source) => source.id
                )}
            />
        </Page>
    );
};
