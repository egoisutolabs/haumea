// Owns the Tools tab of Settings: the tool servers and whether each connected, every tool an agent could call as
// a row with what the Policy says of it, and under an open row its description, its arguments and one call to try.
import { MessageSquarePlus } from "lucide-react";
import { CopyBlock } from "@/components/copy";
import { FilterBar, SearchFilter } from "@/components/filter-bar";
import { Code, EmptyLine, InlineLink } from "@/components/list-states";
import { Marked } from "@/components/marked";
import { Detail, OpenRow, OpenRows } from "@/components/open-rows";
import { RuleLink } from "@/components/rule-link";
import { State } from "@/components/state";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/tabs";
import { Row, RowList } from "@/components/work-row";
import { type Settings } from "@/lib/api";
import { type ToolView } from "@/lib/api/settings";
import { writeDraft } from "@/lib/drafts";
import {
    type Route,
    href,
    go,
    navigate,
    oneOf,
    useUrlState,
} from "@/lib/route";
import { draftKey } from "@/views/ask/use-conversation";
import { Block } from "@/views/settings/block";
import { ArgumentsTable } from "@/views/settings/tools/arguments";
import {
    PERMISSION_LABEL,
    PERMISSIONS,
    permissionOf,
    permissionWord,
    tierMeaning,
} from "@/views/settings/tools/permission";

/** Where a tool comes from, in words. */
const fromWords = (tool: ToolView): string =>
    tool.from === undefined
        ? ""
        : `${tool.from.kind === "plugin" ? "plugin" : "tool server"} ${tool.from.name}`;

/** The first line of a description: what a row shows of it. */
const firstLine = (text: string): string => text.trim().split("\n")[0] ?? "";

/** What the Policy says of a tool, in sentences, with a link to each rule that can decide a call. */
const PolicyWords = ({ tool }: { tool: ToolView }) => {
    const rules = tool.rules ?? [];

    if (rules.length === 0)
        return (
            <p className="text-sm">
                No rule of the Policy names this tool, so an agent cannot call
                it. Add a rule in{" "}
                <InlineLink href={href("policy", "tools")}>
                    Tool permissions
                </InlineLink>
                , or run{" "}
                <Code>
                    haumea policy tool {tool.name} &lt;read | auto | confirm |
                    deny&gt;
                </Code>
                .
            </p>
        );

    return (
        <ul className="space-y-1 text-sm">
            {rules.map((rule, index) => (
                <li key={rule.number}>
                    {index > 0 && "Else: "}
                    {tierMeaning(rule.tier)}{" "}
                    <span className="text-ink-2">
                        {rule.when !== undefined &&
                            `Only when ${Object.entries(rule.when)
                                .map(
                                    ([name, pattern]) =>
                                        `${name} is like ${pattern}`
                                )
                                .join(" and ")}. `}
                        Decided by <RuleLink rule={rule} />:{" "}
                        <Code>{rule.pattern}</Code> is <Code>{rule.tier}</Code>.
                    </span>
                </li>
            ))}
            {tool.open === true && (
                <li className="text-ink-2">
                    Else: no rule decides, and the call does not run.
                </li>
            )}
        </ul>
    );
};

/** The detail of one tool. */
const ToolDetail = ({ tool }: { tool: ToolView }) => (
    <>
        <div className="space-y-1">
            <p className="max-w-2xl text-base whitespace-pre-wrap text-ink">
                {(tool.text ?? tool.description) || "It has no description."}
            </p>
            {tool.from !== undefined && (
                <p className="text-xs text-ink-3">
                    From the {fromWords(tool)}
                    {tool.readOnly && " · the tool says it only reads"}
                </p>
            )}
        </div>
        <Detail label="What the Policy says">
            <PolicyWords tool={tool} />
        </Detail>
        {tool.arguments !== undefined && (
            <Detail label="Arguments">
                <ArgumentsTable tool={tool.name} arguments={tool.arguments} />
            </Detail>
        )}
        {tool.example !== undefined && (
            <Detail label="A call to try">
                <CopyBlock
                    value={tool.example}
                    label={`Copy the example call of ${tool.name}`}
                />
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-ink-3">
                    <Button
                        size="sm"
                        onClick={() => {
                            // The draft of a new conversation of Ask: the composer opens with the call in it.
                            writeDraft(draftKey(undefined), tool.example ?? "");
                            go("ask");
                        }}
                    >
                        <MessageSquarePlus /> Try it in Ask
                    </Button>
                    <span>
                        The line runs as it is with the offline model. Replace
                        the placeholder values first.
                    </span>
                </p>
            </Detail>
        )}
    </>
);

/** The tool servers, each with whether it connected and, when it did not, why. */
const Servers = ({ data }: { data: Settings }) => (
    <Block
        title="Tool servers"
        hint="The MCP servers of the config. A server's tools are in the list below once it connected."
    >
        {data.mcp.length === 0 ? (
            <EmptyLine>
                No tool server: haumea can answer, and it cannot read or change
                any system. Add one with{" "}
                <Code>haumea mcp add &lt;name&gt;</Code>, then start haumea
                again.
            </EmptyLine>
        ) : (
            <RowList aria-label="Tool servers">
                {data.mcp.map((server) => {
                    const down =
                        server.problem !== undefined || server.tools === 0;

                    return (
                        <Row
                            key={server.name}
                            whole
                            state={
                                <State tone={down ? "fault" : "done"}>
                                    {down ? "not connected" : "connected"}
                                </State>
                            }
                            title={<Code>{server.name}</Code>}
                            line={
                                server.problem ??
                                (down
                                    ? "It gave no tool. The cause is in haumea's log."
                                    : undefined)
                            }
                            meta={
                                <>
                                    <span className="block font-mono">
                                        {server.reach}
                                    </span>
                                    <span className="block">
                                        {server.tools}{" "}
                                        {server.tools === 1 ? "tool" : "tools"}
                                    </span>
                                </>
                            }
                        />
                    );
                })}
            </RowList>
        )}
    </Block>
);

/** The filter values: every tool, or one group. */
const SHOWN = ["all", ...PERMISSIONS] as const;

/** Shows the tool servers, every tool with its permission, and the stored scripts. */
export const ToolsTab = ({ data, route }: { data: Settings; route: Route }) => {
    const [words] = useUrlState("q", "", true);
    const [may, setMay] = useUrlState("may", "all");
    const shownGroup = oneOf(SHOWN, may, "all");
    const open = route.path[1];

    const counts = Object.fromEntries(
        PERMISSIONS.map((group) => [
            group,
            data.tools.filter((tool) => permissionOf(tool) === group).length,
        ])
    );

    const needle = words.trim().toLowerCase();

    // The tools nobody can call come first: they are what a person looks for.
    const shown = data.tools
        .filter(
            (tool) =>
                (shownGroup === "all" || permissionOf(tool) === shownGroup) &&
                (needle === "" ||
                    tool.name.toLowerCase().includes(needle) ||
                    tool.description.toLowerCase().includes(needle) ||
                    fromWords(tool).toLowerCase().includes(needle))
        )
        .toSorted(
            (left, right) =>
                PERMISSIONS.indexOf(permissionOf(left)) -
                PERMISSIONS.indexOf(permissionOf(right))
        );

    return (
        <div className="space-y-8">
            <Servers data={data} />

            <Block
                title="Tools"
                aside={
                    <>
                        {data.tools.length}{" "}
                        {data.tools.length === 1 ? "tool" : "tools"}
                        {(counts["blocked"] ?? 0) > 0 &&
                            ` · ${counts["blocked"]} cannot be called`}
                    </>
                }
                hint="Each tool an agent could call, and what the Policy does with a call. Open one for its arguments and a call to try."
            >
                {data.tools.length === 0 ? (
                    <EmptyLine>
                        No tool is loaded. The tools of each tool server and of
                        each plugin show here, with what the Policy does with a
                        call.
                    </EmptyLine>
                ) : (
                    <>
                        <FilterBar className="pt-1">
                            <SearchFilter
                                label="Search the tools"
                                placeholder="Find a tool"
                                className="max-sm:basis-full"
                            />
                            <Segmented
                                aria-label="Show the tools by permission"
                                value={shownGroup}
                                onValueChange={setMay}
                                options={[
                                    { value: "all", label: "All" },
                                    ...PERMISSIONS.filter(
                                        (group) =>
                                            (counts[group] ?? 0) > 0 ||
                                            group === shownGroup
                                    ).map((group) => ({
                                        value: group,
                                        label: `${PERMISSION_LABEL[group]} ${counts[group] ?? 0}`,
                                    })),
                                ]}
                            />
                        </FilterBar>
                        {shown.length === 0 ? (
                            <EmptyLine>
                                No tool fits the search and the filter.
                            </EmptyLine>
                        ) : (
                            <OpenRows
                                aria-label="Tools"
                                open={open}
                                onOpen={(name) =>
                                    navigate({
                                        view: "settings",
                                        path:
                                            name === undefined
                                                ? ["tools"]
                                                : ["tools", name],
                                        query: route.query,
                                    })
                                }
                            >
                                {shown.map((tool) => {
                                    const { word, tone } = permissionWord(tool);

                                    return (
                                        <OpenRow
                                            key={tool.name}
                                            value={tool.name}
                                            state={
                                                <State tone={tone}>
                                                    {word}
                                                </State>
                                            }
                                            title={
                                                <code className="font-mono text-[0.93em]">
                                                    <Marked
                                                        text={tool.name}
                                                        words={words}
                                                    />
                                                </code>
                                            }
                                            line={
                                                open === tool.name
                                                    ? undefined
                                                    : firstLine(
                                                          tool.description
                                                      ) || undefined
                                            }
                                            meta={fromWords(tool)}
                                        >
                                            <ToolDetail tool={tool} />
                                        </OpenRow>
                                    );
                                })}
                            </OpenRows>
                        )}
                    </>
                )}
            </Block>

            {data.scripts.length > 0 && (
                <Block
                    title="Stored scripts"
                    hint="Procedures the team reviewed. An agent runs one by name."
                >
                    <RowList aria-label="Stored scripts">
                        {data.scripts.map((script) => (
                            <Row
                                key={script.name}
                                whole
                                state={<State tone="done">reviewed</State>}
                                title={<Code>{script.name}</Code>}
                                line={script.description}
                            />
                        ))}
                    </RowList>
                </Block>
            )}
        </div>
    );
};
