// Settings: what haumea is configured to do, as it runs now. The Policy is edited here (`views/policy`); the rest is
// read only, and changes in the config file.
import { useQuery } from "@tanstack/react-query";
import { Check, FileCog, Minus, Search } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { Prose } from "@/components/markdown";
import { LiveDot } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
    Tooltip,
    TooltipContent,
    TooltipTrigger,
} from "@/components/ui/tooltip";
import { api, type Settings, type ToolTierView } from "@/lib/api";
import { cn } from "@/lib/utils";
import { LessonsTab } from "@/views/lessons";
import { PolicyEditor } from "@/views/policy/editor";

const TIER_TONES = new Map([
    ["read", "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"],
    ["auto", "bg-sky-500/15 text-sky-600 dark:text-sky-400"],
    ["confirm", "bg-amber-500/15 text-amber-600 dark:text-amber-400"],
    ["deny", "bg-red-500/15 text-red-600 dark:text-red-400"],
    ["explicit", "bg-sky-500/15 text-sky-600 dark:text-sky-400"],
    ["inferred", "bg-amber-500/15 text-amber-600 dark:text-amber-400"],
    ["ignore", "bg-muted text-muted-foreground"],
]);

const TIER_MEANING = new Map([
    ["read", "Runs without a question. It only reads."],
    [
        "auto",
        "Runs without a question when a person asked for the work. For work nobody asked for, haumea asks first.",
    ],
    ["confirm", "A person approves each call."],
    ["deny", "Never runs."],
]);

const Pill = ({ value, children }: { value: string; children?: ReactNode }) => (
    <Badge
        variant="ghost"
        className={cn(
            TIER_TONES.get(value) ?? "bg-muted text-muted-foreground"
        )}
    >
        {children ?? value}
    </Badge>
);

const Block = ({
    title,
    hint,
    children,
}: {
    title: string;
    hint?: string;
    children: ReactNode;
}) => (
    <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="space-y-3"
    >
        <div>
            <h3 className="font-medium">{title}</h3>
            {hint !== undefined && (
                <p className="text-sm text-muted-foreground">{hint}</p>
            )}
        </div>
        {children}
    </motion.section>
);

const Fact = ({ label, value }: { label: string; value: ReactNode }) => (
    <div className="flex items-baseline justify-between gap-4 border-b py-2 text-sm last:border-0">
        <span className="text-muted-foreground">{label}</span>
        <span className="text-right font-mono text-[13px]">{value}</span>
    </div>
);

const TierLine = ({ tiers }: { tiers: ToolTierView[] }) => (
    <div className="flex flex-wrap items-center gap-1.5">
        {tiers.map((entry, index) => (
            <span
                key={index}
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
                {index > 0 && "else"}
                <Tooltip>
                    <TooltipTrigger render={<span />}>
                        <Pill value={entry.tier} />
                    </TooltipTrigger>
                    <TooltipContent>
                        {TIER_MEANING.get(entry.tier)}{" "}
                        {entry.rule === undefined
                            ? "No rule matches: the call does not run."
                            : `Rule: ${entry.rule}`}
                    </TooltipContent>
                </Tooltip>
                {entry.when !== undefined &&
                    `when ${Object.entries(entry.when)
                        .map(([key, value]) => `${key} = ${value}`)
                        .join(", ")}`}
            </span>
        ))}
    </div>
);

const Yes = ({ on }: { on: boolean }) =>
    on ? (
        <Check className="size-4 text-emerald-500" />
    ) : (
        <Minus className="size-4 text-muted-foreground/50" />
    );

const SourcesTab = ({ data }: { data: Settings }) => (
    <Block
        title="Sources"
        hint="Where messages and events come from, and where haumea answers."
    >
        <div className="space-y-2">
            {data.sources.map((source) => (
                <motion.div
                    key={source.id}
                    whileHover={{ y: -1 }}
                    className={cn(
                        "rounded-xl border bg-card p-4",
                        !source.enabled && "opacity-60"
                    )}
                >
                    <div className="flex flex-wrap items-center gap-2">
                        <LiveDot tone={source.enabled ? "ok" : "idle"} />
                        <span className="font-medium">{source.id}</span>
                        <Badge variant="outline">{source.kind}</Badge>
                        {!source.enabled && <Badge variant="ghost">off</Badge>}
                        {!source.inPolicy && (
                            <Badge
                                variant="ghost"
                                className="bg-amber-500/15 text-amber-600 dark:text-amber-400"
                            >
                                not in the Policy: every message is ignored
                            </Badge>
                        )}
                        <span className="ml-auto flex items-center gap-4 text-xs text-muted-foreground">
                            <span className="flex items-center gap-1">
                                <Yes on={source.receives || source.intake} />{" "}
                                receives
                            </span>
                            <span className="flex items-center gap-1">
                                <Yes on={source.answers} /> answers
                            </span>
                        </span>
                    </div>
                    <p className="mt-2 text-sm text-muted-foreground">
                        {source.notes}
                    </p>
                </motion.div>
            ))}
        </div>
    </Block>
);

const ToolsTab = ({ data }: { data: Settings }) => {
    const [filter, setFilter] = useState("");

    const shown = data.tools.filter((tool) =>
        tool.name.toLowerCase().includes(filter.toLowerCase())
    );

    return (
        <div className="space-y-8">
            <Block
                title="Tool servers"
                hint="The MCP servers haumea is connected to."
            >
                <div className="flex flex-wrap gap-3">
                    {data.mcp.length === 0 && (
                        <p className="text-sm text-muted-foreground">
                            None: haumea can answer, and it cannot read or
                            change any system.
                        </p>
                    )}
                    {data.mcp.map((server) => (
                        <div
                            key={server.name}
                            className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3"
                        >
                            <LiveDot tone={server.tools > 0 ? "ok" : "error"} />
                            <div>
                                <div className="text-sm font-medium">
                                    {server.name}
                                </div>
                                <div className="font-mono text-xs text-muted-foreground">
                                    {server.reach} · {server.tools} tools
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            </Block>

            <Block
                title={`Tools (${data.tools.length})`}
                hint="Each tool an agent can call, and what the Policy does with a call to it."
            >
                <div className="relative max-w-sm">
                    <Search className="absolute top-2 left-2.5 size-4 text-muted-foreground" />
                    <Input
                        value={filter}
                        onChange={(event) => setFilter(event.target.value)}
                        placeholder="Find a tool"
                        className="pl-8"
                    />
                </div>
                <div className="space-y-1.5">
                    <AnimatePresence initial={false} mode="popLayout">
                        {shown.map((tool) => (
                            <motion.div
                                key={tool.name}
                                layout
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                exit={{ opacity: 0 }}
                                className="flex flex-wrap items-start gap-x-4 gap-y-1 rounded-lg border bg-card px-3 py-2"
                            >
                                <div className="min-w-0 flex-1">
                                    <div className="font-mono text-[13px]">
                                        {tool.name}
                                    </div>
                                    <div className="line-clamp-1 text-xs text-muted-foreground">
                                        {tool.description}
                                    </div>
                                </div>
                                <TierLine tiers={tool.tiers} />
                            </motion.div>
                        ))}
                    </AnimatePresence>
                </div>
            </Block>

            {data.scripts.length > 0 && (
                <Block
                    title="Stored scripts"
                    hint="Procedures the team reviewed. An agent runs one by name."
                >
                    {data.scripts.map((script) => (
                        <div
                            key={script.name}
                            className="rounded-lg border bg-card px-3 py-2 text-sm"
                        >
                            <span className="font-mono">{script.name}</span>
                            <span className="ml-3 text-muted-foreground">
                                {script.description}
                            </span>
                        </div>
                    ))}
                </Block>
            )}
        </div>
    );
};

const Runtime = ({ data }: { data: Settings }) => (
    <div className="grid gap-6 md:grid-cols-2">
        <Block title="Models">
            <Card>
                <CardContent>
                    <Fact label="Endpoint" value={data.models.endpoint} />
                    <Fact label="Agents" value={data.models.worker} />
                    <Fact label="Decisions" value={data.models.assessor} />
                </CardContent>
            </Card>
        </Block>
        <Block title="Agents">
            <Card>
                <CardContent>
                    <Fact
                        label="Agents at one time"
                        value={data.agents.maxWorkers}
                    />
                    <Fact
                        label="Model turns in one run"
                        value={data.agents.maxTurns}
                    />
                    <Fact
                        label="Characters kept of one tool result"
                        value={data.agents.maxResultChars.toLocaleString()}
                    />
                    <Fact
                        label="Summarize the history above"
                        value={`${data.agents.compactAtTokens.toLocaleString()} tokens`}
                    />
                    <Fact
                        label="Newest part kept as it is"
                        value={`${data.agents.keepTokens.toLocaleString()} tokens`}
                    />
                </CardContent>
            </Card>
        </Block>
        <Block title="Decisions">
            <Card>
                <CardContent>
                    {Object.entries(data.assessment).map(([key, value]) => (
                        <Fact key={key} label={key} value={value} />
                    ))}
                </CardContent>
            </Card>
        </Block>
        <Block title="Process">
            <Card>
                <CardContent>
                    <Fact
                        label="Port of the Sources"
                        value={data.runtime.port}
                    />
                    <Fact
                        label="Port of this dashboard (loopback)"
                        value={data.runtime.adminPort}
                    />
                    <Fact label="State file" value={data.runtime.state} />
                    <Fact
                        label="Scripts: time, calls"
                        value={`${data.agents.code["timeoutSeconds"]} s, ${data.agents.code["maxCalls"]}`}
                    />
                </CardContent>
            </Card>
        </Block>
        {data.schedules.length > 0 && (
            <Block title="Schedules">
                <Card>
                    <CardContent>
                        {data.schedules.map((schedule) => (
                            <Fact
                                key={schedule.id}
                                label={`${schedule.id}: ${schedule.text.slice(0, 60)}`}
                                value={`${schedule.cron} ${schedule.tz ?? ""}`}
                            />
                        ))}
                    </CardContent>
                </Card>
            </Block>
        )}
        {data.services.length > 0 && (
            <Block title="Services the team maintains">
                <Card>
                    <CardContent>
                        {data.services.map((service) => (
                            <Fact
                                key={service.name}
                                label={service.name}
                                value={service.repo ?? ""}
                            />
                        ))}
                    </CardContent>
                </Card>
            </Block>
        )}
    </div>
);

export const SettingsView = () => {
    const { data } = useQuery({
        queryKey: ["settings"],
        queryFn: api.settings,
        refetchInterval: 20_000,
    });

    if (data === undefined)
        return (
            <div className="mx-auto max-w-5xl space-y-4 p-8">
                <Skeleton className="h-10 w-80" />
                <Skeleton className="h-64 w-full rounded-xl" />
            </div>
        );

    return (
        <div className="mx-auto max-w-5xl space-y-6 p-8">
            <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-lg font-semibold tracking-tight">
                    Settings
                </h2>
                <span className="flex items-center gap-2 rounded-lg border border-dashed px-3 py-1 text-xs text-muted-foreground">
                    <FileCog className="size-3.5" />
                    The Policy is changed here. The Sources, tools, models and
                    limits are read from{" "}
                    <span className="font-mono">{data.file}</span> at start.
                </span>
            </div>

            <Tabs defaultValue="policy" className="gap-6">
                <TabsList>
                    <TabsTrigger value="policy">Policy</TabsTrigger>
                    <TabsTrigger value="sources">
                        Sources ({data.sources.length})
                    </TabsTrigger>
                    <TabsTrigger value="tools">
                        Tools ({data.tools.length})
                    </TabsTrigger>
                    <TabsTrigger value="lessons">Lessons</TabsTrigger>
                    <TabsTrigger value="runtime">Models and limits</TabsTrigger>
                    <TabsTrigger value="prompts">Prompts</TabsTrigger>
                </TabsList>
                <TabsContent value="policy">
                    <PolicyEditor
                        configured={data.sources.map((source) => source.id)}
                    />
                </TabsContent>
                <TabsContent value="sources">
                    <SourcesTab data={data} />
                </TabsContent>
                <TabsContent value="tools">
                    <ToolsTab data={data} />
                </TabsContent>
                <TabsContent value="lessons">
                    <LessonsTab />
                </TabsContent>
                <TabsContent value="runtime">
                    <Runtime data={data} />
                </TabsContent>
                <TabsContent value="prompts" className="space-y-6">
                    {data.prompts.map((prompt) => (
                        <Block
                            key={prompt.name}
                            title={`${prompt.name} prompt`}
                            hint={prompt.file}
                        >
                            <Card>
                                <CardContent>
                                    <Prose text={prompt.text} />
                                </CardContent>
                            </Card>
                        </Block>
                    ))}
                </TabsContent>
            </Tabs>
        </div>
    );
};
