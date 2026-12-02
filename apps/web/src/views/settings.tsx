// Owns the Settings view: its frame, the config file it reads, and its six tabs. Each tab is a file of
// `views/settings/`. The address names the tab and, after it, the row that is open.
import { FileCog } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { FirstRead, InlineLink } from "@/components/list-states";
import { Page, PageHeader } from "@/components/page";
import { PathLine } from "@/components/path-line";
import { Skeleton } from "@/components/ui/skeleton";
import { Count, Tab, TabPanel, Tabs, TabsList } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { sectionsOf } from "@/lib/destinations";
import { type Route, go, href, oneOf } from "@/lib/route";
import { LessonsTab } from "@/views/settings/lessons-tab";
import { ModelsTab } from "@/views/settings/models-tab";
import { PluginsTab } from "@/views/settings/plugins-tab";
import { PromptsTab } from "@/views/settings/prompts-tab";
import { SourcesTab } from "@/views/settings/sources-tab";
import { ToolsTab } from "@/views/settings/tools-tab";

/** The tabs of Settings, by the part of the address that names each. */
const TABS = [
    "sources",
    "tools",
    "plugins",
    "models",
    "prompts",
    "lessons",
] as const;

/** Shows how haumea is set up, as it runs now. The address names the tab. */
export const SettingsView = ({ route }: { route: Route }) => {
    const settings = useQuery({
        queryKey: ["settings"],
        queryFn: api.settings,
        refetchInterval: 20_000,
    });

    const { data } = settings;
    const tab = oneOf(TABS, route.path[0] ?? "", "sources");

    const labels = new Map(
        sectionsOf("settings").map((entry) => [entry.path, entry.label])
    );

    const counts: Partial<Record<(typeof TABS)[number], number>> =
        data === undefined
            ? {}
            : { sources: data.sources.length, tools: data.tools.length };

    return (
        <Page width="list">
            <PageHeader
                title="Settings"
                description={
                    <>
                        How haumea is set up, as it runs now. What it may do is
                        in <InlineLink href={href("policy")}>Policy</InlineLink>
                        .
                    </>
                }
            >
                {data !== undefined && (
                    <div className="flex min-w-0 items-center gap-2 text-ink-2">
                        <FileCog className="size-3.5 shrink-0" />
                        <PathLine
                            path={data.file}
                            short={data.fileShort}
                            copyable
                        />
                    </div>
                )}
            </PageHeader>
            {data === undefined ? (
                <FirstRead what="the settings" query={settings}>
                    <div className="space-y-4">
                        <Skeleton className="h-10 w-80" />
                        <Skeleton className="h-64 w-full" />
                    </div>
                </FirstRead>
            ) : (
                <Tabs
                    value={tab}
                    onValueChange={(next) =>
                        next !== null && go("settings", next)
                    }
                >
                    <TabsList aria-label="Parts of the settings">
                        {TABS.map((name) => (
                            <Tab key={name} value={name}>
                                {labels.get(name) ?? name}
                                {counts[name] !== undefined && (
                                    <Count>{counts[name]}</Count>
                                )}
                            </Tab>
                        ))}
                    </TabsList>
                    <TabPanel value="sources">
                        <SourcesTab data={data} route={route} />
                    </TabPanel>
                    <TabPanel value="tools">
                        <ToolsTab data={data} route={route} />
                    </TabPanel>
                    <TabPanel value="plugins">
                        <PluginsTab />
                    </TabPanel>
                    <TabPanel value="models">
                        <ModelsTab data={data} />
                    </TabPanel>
                    <TabPanel value="prompts">
                        <PromptsTab data={data} route={route} />
                    </TabPanel>
                    <TabPanel value="lessons">
                        <LessonsTab />
                    </TabPanel>
                </Tabs>
            )}
        </Page>
    );
};
