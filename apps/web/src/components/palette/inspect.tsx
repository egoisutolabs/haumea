// Owns the results of the palette for what a person inspects in Settings: every tool, plugin and Source by
// name, each opening its own row, and the address of each Source that receives, as an action that copies it.
import { useQuery } from "@tanstack/react-query";
import { Copy, Plug, Puzzle, Wrench } from "lucide-react";
import { copyText } from "@/components/copy";
import { Crumb, PaletteText } from "@/components/palette/text";
import { CommandGroup, CommandItem } from "@/components/ui/command";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { go } from "@/lib/route";

/** Copies the address a Source receives on, and says so. */
const copyAddress = async (id: string, url: string): Promise<void> => {
    if (await copyText(url)) toast.success(`The address of ${id} is copied`);
};

/**
 * The tools, the plugins and the Sources as results. They are read while the palette is open. `run` closes the
 * palette and then does the result's action.
 */
export const InspectEntries = ({
    open,
    run,
}: {
    open: boolean;
    run: (action: () => void) => () => void;
}) => {
    const settings = useQuery({
        queryKey: ["settings"],
        queryFn: api.settings,
        enabled: open,
    });

    const plugins = useQuery({
        queryKey: ["plugins"],
        queryFn: api.plugins,
        enabled: open,
    });

    const tools = settings.data?.tools ?? [];
    const sources = settings.data?.sources ?? [];
    const receiving = sources.filter((source) => source.url !== undefined);
    // Two plugins of one name have one result: it opens the first.
    const names = [...new Set((plugins.data ?? []).map((each) => each.name))];

    return (
        <>
            {receiving.length > 0 && (
                <CommandGroup heading="Copy">
                    {receiving.map((source) => (
                        <CommandItem
                            key={source.id}
                            value={`copy address ${source.id}`}
                            label={`Copy the webhook URL of ${source.id}`}
                            keywords={[
                                "address",
                                "route",
                                source.kind,
                                source.route ?? "",
                            ]}
                            onSelect={run(
                                () =>
                                    void copyAddress(
                                        source.id,
                                        source.url ?? ""
                                    )
                            )}
                        >
                            <Copy />
                            <PaletteText />
                            <Crumb steps={["Settings", "Sources"]} />
                        </CommandItem>
                    ))}
                </CommandGroup>
            )}
            {sources.length > 0 && (
                <CommandGroup heading="Sources">
                    {sources.map((source) => (
                        <CommandItem
                            key={source.id}
                            value={`source ${source.id}`}
                            label={source.id}
                            keywords={["source", source.kind]}
                            onSelect={run(() =>
                                go("settings", "sources", source.id)
                            )}
                        >
                            <Plug />
                            <PaletteText code />
                            <span className="truncate text-sm text-ink-3">
                                {source.kind}
                            </span>
                            <Crumb steps={["Settings", "Sources"]} />
                        </CommandItem>
                    ))}
                </CommandGroup>
            )}
            {tools.length > 0 && (
                <CommandGroup heading="Tools">
                    {tools.map((tool) => (
                        <CommandItem
                            key={tool.name}
                            value={`tool ${tool.name}`}
                            label={tool.name}
                            keywords={[
                                "tool",
                                tool.from?.name ?? "",
                                tool.description.slice(0, 120),
                            ]}
                            onSelect={run(() =>
                                go("settings", "tools", tool.name)
                            )}
                        >
                            <Wrench />
                            <PaletteText code />
                            <Crumb steps={["Settings", "Tools"]} />
                        </CommandItem>
                    ))}
                </CommandGroup>
            )}
            {names.length > 0 && (
                <CommandGroup heading="Plugins">
                    {names.map((name) => (
                        <CommandItem
                            key={name}
                            value={`plugin ${name}`}
                            label={name}
                            keywords={["plugin"]}
                            onSelect={run(() =>
                                go("settings", "plugins", name)
                            )}
                        >
                            <Puzzle />
                            <PaletteText code />
                            <Crumb steps={["Settings", "Plugins"]} />
                        </CommandItem>
                    ))}
                </CommandGroup>
            )}
        </>
    );
};
