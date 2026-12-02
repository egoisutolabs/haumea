// Owns the plugin panels of the Overview: the ones a plugin pinned, each under its plugin's name. They are
// secondary: they stand under haumea's own facts and say whose numbers they are.
import { useQuery } from "@tanstack/react-query";
import { ReadFailed } from "@/components/list-states";
import { Section } from "@/components/page";
import { PluginPanel } from "@/components/plugin-panel";
import { api } from "@/lib/api";

/**
 * The panels that plugins pinned. It refreshes at the cadence of the model usage. Without a pinned panel the
 * section is not there.
 */
export const PinnedPanels = () => {
    const plugins = useQuery({
        queryKey: ["plugins"],
        queryFn: api.plugins,
        refetchInterval: 5000,
    });

    const pinned = (plugins.data ?? []).flatMap((plugin) =>
        (plugin.panels ?? []).flatMap((panel) =>
            panel.pin ? [{ panel, plugin: plugin.name }] : []
        )
    );

    if (plugins.data === undefined && plugins.isError)
        return <ReadFailed what="the plugin panels" query={plugins} />;

    if (pinned.length === 0) return null;

    return (
        <Section title="From plugins">
            <div className="space-y-6 pt-1 [&>section:first-child]:border-0 [&>section:first-child]:pt-0">
                {pinned.map(({ panel, plugin }) => (
                    <PluginPanel
                        key={panel.path}
                        panel={panel}
                        plugin={plugin}
                        interval={5000}
                    />
                ))}
            </div>
        </Section>
    );
};
