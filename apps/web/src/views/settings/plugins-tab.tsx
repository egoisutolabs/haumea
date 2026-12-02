// Owns the Plugins tab of Settings: the inventory of the loaded plugins as rows (the setup's own first, the ones
// that come with haumea as one closed group) and, apart from it, the panels the plugins show.
import { useQuery } from "@tanstack/react-query";
import { CopyButton } from "@/components/copy";
import { Code, EmptyLine, FirstRead } from "@/components/list-states";
import { OpenRow, OpenRows, type RowWord } from "@/components/open-rows";
import { PathLine } from "@/components/path-line";
import { PluginPanel } from "@/components/plugin-panel";
import { State } from "@/components/state";
import { Disclosure } from "@/components/ui/disclosure";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { type PluginView } from "@/lib/api/plugins";
import { go, useRoute } from "@/lib/route";
import { Block } from "@/views/settings/block";
import { PluginDetail } from "@/views/settings/plugins/detail";
import { addsLine } from "@/views/settings/plugins/parts";

/** Whether a person accepted a plugin's files, as the word and the tone of its row. */
const trustState = (plugin: PluginView): RowWord => {
    if ((plugin.settings?.faults.length ?? 0) > 0)
        return { word: "has faults", tone: "fault" };

    if (plugin.bundled === true || plugin.trust?.state === "bundled")
        return { word: "comes with haumea", tone: "done" };

    if (plugin.trust === undefined) return { word: "loaded", tone: "done" };

    return plugin.trust.state === "trusted"
        ? { word: "trusted", tone: "done" }
        : { word: "not checked", tone: "quiet" };
};

/** The value of a plugin's row in the address. Two plugins can have one name: the place in the list tells them apart. */
const rowValue = (plugin: PluginView, index: number): string =>
    index === 0 ? plugin.name : `${plugin.name}~${index}`;

/** The rows of some plugins. `all` is the whole inventory: a plugin's place in it names its row. */
const PluginRows = ({
    plugins,
    all,
    label,
}: {
    plugins: PluginView[];
    all: PluginView[];
    label: string;
}) => {
    const route = useRoute();

    // The same name a second time gets its place among the plugins of that name.
    const valueOf = (plugin: PluginView): string =>
        rowValue(
            plugin,
            all.filter((each) => each.name === plugin.name).indexOf(plugin)
        );

    return (
        <OpenRows
            aria-label={label}
            open={route.view === "settings" ? route.path[1] : undefined}
            onOpen={(value) =>
                value === undefined
                    ? go("settings", "plugins")
                    : go("settings", "plugins", value)
            }
        >
            {plugins.map((plugin) => {
                const { word, tone } = trustState(plugin);
                const value = valueOf(plugin);

                return (
                    <OpenRow
                        key={value}
                        value={value}
                        state={<State tone={tone}>{word}</State>}
                        title={
                            <code className="font-mono text-[0.93em]">
                                {plugin.name}
                            </code>
                        }
                        line={addsLine(plugin)}
                        actions={
                            plugin.origin === undefined ? undefined : (
                                <>
                                    <PathLine
                                        path={plugin.origin}
                                        short={plugin.originShort}
                                        className="max-w-64 max-sm:hidden"
                                    />
                                    <CopyButton
                                        value={plugin.origin}
                                        label={`Copy where ${plugin.name} comes from`}
                                    />
                                </>
                            )
                        }
                    >
                        <PluginDetail plugin={plugin} />
                    </OpenRow>
                );
            })}
        </OpenRows>
    );
};

/** Whether every plugin of a list adds Source kinds and nothing else. */
const sourceOnly = (plugins: PluginView[]): boolean =>
    plugins.every(
        (plugin) =>
            plugin.sources.length > 0 &&
            addsLine(plugin) ===
                `${plugin.sources.length} Source ${plugin.sources.length === 1 ? "kind" : "kinds"}`
    );

/** The plugins that come with haumea, as one line that opens into their rows. */
const Bundled = ({
    plugins,
    all,
}: {
    plugins: PluginView[];
    all: PluginView[];
}) => {
    const kind = sourceOnly(plugins) ? "Source plugin" : "plugin";
    const one = plugins.length === 1;

    return (
        <Disclosure
            className="pt-2"
            summary={
                <span className="min-w-0 flex-1">
                    {plugins.length} {kind}
                    {one ? "" : "s"} that {one ? "comes" : "come"} with haumea:{" "}
                    <span className="text-ink">
                        {plugins.map((plugin) => plugin.name).join(", ")}
                    </span>
                </span>
            }
        >
            <PluginRows
                plugins={plugins}
                all={all}
                label="Plugins that come with haumea"
            />
        </Disclosure>
    );
};

/** The panels of the plugins, each under the name of its plugin. They are what the plugins say, not haumea. */
const Panels = ({ plugins }: { plugins: PluginView[] }) => {
    const panels = plugins.flatMap((plugin) =>
        (plugin.panels ?? []).map((panel) => ({ panel, plugin: plugin.name }))
    );

    if (panels.length === 0) return null;

    return (
        <Block
            title="Panels"
            aside={`${panels.length} ${panels.length === 1 ? "panel" : "panels"}`}
            hint="What the plugins show. Each panel is made by its plugin: haumea draws it and does not check its numbers. A pinned panel is also on the Overview."
        >
            <div className="space-y-6 pt-2">
                {panels.map(({ panel, plugin }) => (
                    <div
                        key={panel.path}
                        id={`panel-${panel.id}`}
                        className="scroll-mt-6"
                    >
                        <PluginPanel panel={panel} plugin={plugin} />
                    </div>
                ))}
            </div>
        </Block>
    );
};

/** Show the plugins loaded by this process, and their panels. */
export const PluginsTab = () => {
    const plugins = useQuery({
        queryKey: ["plugins"],
        queryFn: api.plugins,
        refetchInterval: 20_000,
    });

    const { data } = plugins;

    if (data === undefined)
        return (
            <Block title="Plugins">
                <FirstRead what="the plugins" query={plugins}>
                    <Skeleton className="h-32 w-full rounded-lg" />
                </FirstRead>
            </Block>
        );

    const own = data.filter((plugin) => plugin.bundled !== true);
    const bundled = data.filter((plugin) => plugin.bundled === true);

    return (
        <div className="space-y-8">
            <Block
                title="Plugins"
                aside={
                    data.length === 0
                        ? undefined
                        : `${own.length} of your own · ${bundled.length} that come with haumea`
                }
                hint="What each loaded plugin adds to haumea. Open one for its parts, its settings and where it keeps its files."
            >
                {own.length === 0 ? (
                    <EmptyLine>
                        {data.length === 0
                            ? "No plugins are loaded."
                            : "No plugin of your own is loaded."}{" "}
                        A plugin adds Source kinds, tools, commands and more.
                        Make one with{" "}
                        <Code>haumea plugin new &lt;name&gt;</Code>, or add one
                        with{" "}
                        <Code>haumea plugin add &lt;file or package&gt;</Code>.
                    </EmptyLine>
                ) : (
                    <PluginRows plugins={own} all={data} label="Your plugins" />
                )}
                {bundled.length > 0 && <Bundled plugins={bundled} all={data} />}
            </Block>
            <Panels plugins={data} />
        </div>
    );
};
