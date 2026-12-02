// Owns one plugin panel: its own polling, its loading and failure states, and its blocks drawn as plain text
// and safe links. A frame block goes to its own sandboxed frame.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Hint } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { span } from "@/lib/format";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { PanelFrame } from "@/components/panel-frame";
import type {
    PanelBlock as Block,
    PanelHeading,
    PanelResponse,
} from "@/lib/api/plugins";
import { Meter } from "@/components/ui/meter";
import { Skeleton } from "@/components/ui/skeleton";
import { read } from "@/lib/api/request";

/** Display a validated block. No markdown, HTML, tools or actions are interpreted in this page. */
export const PanelBlock = ({
    block,
    title = "Plugin frame",
}: {
    block: Block;
    title?: string;
}) => {
    switch (block.kind) {
        case "text":
            return (
                <p className="text-sm break-words whitespace-pre-wrap">
                    {block.text}
                </p>
            );
        case "rows":
            return (
                <dl className="space-y-1 text-sm">
                    {block.rows.map((row, index) => (
                        <div
                            key={index}
                            className="flex flex-wrap gap-2 break-all"
                        >
                            <dt className="text-ink-3">{row.label}</dt>
                            <dd>{row.value}</dd>
                        </div>
                    ))}
                </dl>
            );
        case "table":
            return (
                <Table>
                    <TableHeader>
                        <TableRow>
                            {block.columns.map((column, index) => (
                                <TableHead key={index}>{column}</TableHead>
                            ))}
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {block.rows.map((row, index) => (
                            <TableRow key={index}>
                                {row.map((cell, column) => (
                                    <TableCell key={column}>{cell}</TableCell>
                                ))}
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            );
        case "meter":
            return (
                <Meter
                    label={block.label}
                    value={block.value}
                    max={block.max}
                />
            );
        case "link":
            return (
                <a
                    href={block.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-all text-sm text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink"
                >
                    {block.label}
                </a>
            );
        case "frame":
            return (
                <PanelFrame
                    path={block.path}
                    height={block.height}
                    data={block.data}
                    title={title}
                />
            );
    }
};

/** How long ago the panel was read, in words that count up while the page is open. */
const useAge = (readAt: number): string => {
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);

        return () => clearInterval(timer);
    }, []);

    const seconds = Math.max(0, Math.round((now - readAt) / 1000));

    return seconds < 1 ? "read now" : `read ${span(seconds * 1000)} ago`;
};

/** Where the numbers of a panel come from and how fresh they are. */
const Origin = ({
    plugin,
    readAt,
    interval,
}: {
    plugin: string | undefined;
    readAt: number;
    interval: number;
}) => {
    const age = useAge(readAt);

    return (
        <p className="text-xs break-words text-ink-3">
            <Hint
                text={`The plugin makes this panel. haumea shows it as it is, and reads it every ${Math.round(interval / 1000)} s. Its numbers are the plugin's own, not haumea's.`}
            >
                {plugin === undefined
                    ? "from a plugin"
                    : `from the plugin ${plugin}`}
            </Hint>
            {readAt > 0 && ` · ${age}`}
        </p>
    );
};

/**
 * One panel of a plugin. It polls alone, so a slow panel cannot hold up another. The panel stands apart from
 * haumea's own facts: a rule at its side, and a line that names the plugin and how fresh the read is.
 */
export const PluginPanel = ({
    panel,
    plugin,
    interval = 20_000,
}: {
    panel: PanelHeading;
    plugin?: string;
    interval?: number;
}) => {
    const panelRead = useQuery({
        queryKey: ["plugin-panel", panel.path],
        queryFn: () => read<PanelResponse>(panel.path),
        refetchInterval: interval,
        retry: false,
    });

    const { data, error } = panelRead;
    const failed = error !== null || (data !== undefined && "error" in data);
    const blocks = data !== undefined && "blocks" in data ? data.blocks : [];

    return (
        <section
            aria-label={panel.title}
            data-slot="plugin-panel"
            className="min-w-0 space-y-3 border-l-2 border-line-strong py-1 pl-4"
        >
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <h3 className="text-base font-medium break-words">
                    {panel.title}
                </h3>
                {/* Where the numbers come from and how fresh they are: a panel is a plugin's own count, not haumea's. */}
                <Origin
                    plugin={plugin}
                    readAt={panelRead.dataUpdatedAt}
                    interval={interval}
                />
            </div>
            {failed ? (
                <p
                    role="status"
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fault"
                >
                    Panel failed. The plugin did not give this panel; the cause
                    is in haumea's log.
                    <Button
                        size="sm"
                        variant="ghost"
                        disabled={panelRead.isFetching}
                        onClick={() => void panelRead.refetch()}
                    >
                        Read it again
                    </Button>
                </p>
            ) : data === undefined ? (
                <Skeleton className="h-12 w-full" />
            ) : blocks.length === 0 ? (
                <p className="text-sm text-ink-3">
                    The plugin gave nothing to show in this panel.
                </p>
            ) : (
                blocks.map((block, index) => (
                    <PanelBlock key={index} block={block} title={panel.title} />
                ))
            )}
        </section>
    );
};
