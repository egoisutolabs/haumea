// Owns the Sources tab of Settings: each Source as a row with what it does, where it receives, who may use it
// under the Policy, when it last brought a message, and its settings with every secret named and never shown.
import { CopyBlock, CopyButton } from "@/components/copy";
import { Code, EmptyLine, InlineLink } from "@/components/list-states";
import {
    Detail,
    Fact,
    Facts,
    OpenRow,
    OpenRows,
    type RowWord,
} from "@/components/open-rows";
import { State } from "@/components/state";
import { type Settings } from "@/lib/api";
import { type SourceView } from "@/lib/api/settings";
import { ago } from "@/lib/format";
import { type Route, go, href } from "@/lib/route";
import { Block } from "@/views/settings/block";

/** What a Source does now, as the word and the tone of its row. */
const sourceState = (source: SourceView): RowWord => {
    if (!source.enabled) return { word: "off", tone: "quiet" };

    // Every message of a Source the Policy does not name is ignored: a person has to add it.
    if (!source.inPolicy) return { word: "ignored", tone: "act" };

    if (source.receives || source.intake)
        return {
            word: source.answers ? "receives, answers" : "receives",
            tone: "done",
        };

    return {
        word: source.answers ? "answers only" : "does nothing",
        tone: source.answers ? "done" : "quiet",
    };
};

const count = (many: number, one: string, more: string): string =>
    `${many} ${many === 1 ? one : more}`;

/** Who may use a Source, as one sentence with the counts of the Policy. */
const whoWords = (source: SourceView): string =>
    !source.inPolicy
        ? "Nobody: the Policy does not name this Source."
        : `${count(source.people ?? 0, "person", "people")} may ask, ${count(source.machines ?? 0, "machine", "machines")} may send events.`;

/** The line of a row: how it receives, and when it last brought a message. */
const sourceLine = (source: SourceView): string =>
    [
        source.route !== undefined
            ? `Receives at ${source.route}`
            : source.intake
              ? "Receives over its own connection"
              : "Receives nothing from outside",
        source.lastEvent === undefined
            ? undefined
            : `last message ${ago(source.lastEvent)}`,
    ]
        .filter((part) => part !== undefined)
        .join(" · ");

const SourceDetail = ({ source }: { source: SourceView }) => (
    <>
        {source.url !== undefined && (
            <Detail label="Where it receives">
                <CopyBlock
                    value={source.url}
                    label={`Copy the address of ${source.id}`}
                />
                <p className="text-xs text-ink-3">
                    This is the address on haumea's own computer. Give the
                    provider the public address that forwards to it, with the
                    same path.
                </p>
            </Detail>
        )}
        <Detail label="Who may use it">
            <p className="text-sm">
                {whoWords(source)}{" "}
                <InlineLink href={href("policy", "people")}>
                    {source.inPolicy
                        ? "People and sources"
                        : "Add it in People and sources"}
                </InlineLink>
            </p>
        </Detail>
        <Detail label="Lately">
            <Facts>
                <Fact label="Last message haumea judged">
                    {source.lastEvent === undefined
                        ? "None among the newest decisions"
                        : ago(source.lastEvent)}
                </Fact>
                <Fact label="Last message that did not go out">
                    {source.lastError === undefined ? (
                        "None waits"
                    ) : (
                        <>
                            <code className="font-mono text-xs break-words text-fault">
                                {source.lastError}
                            </code>{" "}
                            <InlineLink href={href("overview", "recovery")}>
                                Recovery
                            </InlineLink>
                        </>
                    )}
                </Fact>
            </Facts>
        </Detail>
        <Detail label="Settings">
            {(source.settings ?? []).length === 0 ? (
                <p className="text-sm text-ink-2">
                    This Source has no setting in the config.
                </p>
            ) : (
                <Facts aria-label={`Settings of ${source.id}`}>
                    {(source.settings ?? []).map((setting) => (
                        <Fact
                            key={setting.name}
                            label={<Code>{setting.name}</Code>}
                            under={
                                setting.env === undefined
                                    ? undefined
                                    : `A secret, and it is set. Change it with haumea secret set ${setting.env}, then start haumea again.`
                            }
                        >
                            <code className="font-mono text-xs break-all">
                                {setting.value}
                            </code>
                        </Fact>
                    ))}
                </Facts>
            )}
        </Detail>
        {source.notes !== "" && (
            <Detail label="What the agents are told about it">
                <p className="max-w-2xl text-sm whitespace-pre-wrap text-ink-2">
                    {source.notes}
                </p>
            </Detail>
        )}
    </>
);

/** Shows the configured Sources. The address names the open one. */
export const SourcesTab = ({
    data,
    route,
}: {
    data: Settings;
    route: Route;
}) => (
    <Block
        title="Sources"
        aside={`${data.sources.length} ${data.sources.length === 1 ? "Source" : "Sources"}`}
        hint="Where messages and events come from, and where haumea answers. Open one for its address, who may use it and its settings."
    >
        {data.sources.length === 0 ? (
            <EmptyLine>
                No Source is configured, so haumea gets no message. Add one with{" "}
                <Code>haumea source add &lt;kind&gt; &lt;id&gt;</Code>, then
                start haumea again.
            </EmptyLine>
        ) : (
            <OpenRows
                aria-label="Sources"
                open={route.path[1]}
                onOpen={(id) =>
                    id === undefined
                        ? go("settings", "sources")
                        : go("settings", "sources", id)
                }
            >
                {data.sources.map((source) => {
                    const { word, tone } = sourceState(source);

                    return (
                        <OpenRow
                            key={source.id}
                            value={source.id}
                            state={<State tone={tone}>{word}</State>}
                            title={
                                <>
                                    <code className="font-mono text-[0.93em]">
                                        {source.id}
                                    </code>{" "}
                                    <span className="text-sm text-ink-3">
                                        {source.kind}
                                    </span>
                                </>
                            }
                            line={
                                source.inPolicy || !source.enabled
                                    ? sourceLine(source)
                                    : "Not in the Policy: every message is ignored."
                            }
                            meta={
                                source.inPolicy ? (
                                    <>
                                        <span className="block">
                                            {count(
                                                source.people ?? 0,
                                                "person",
                                                "people"
                                            )}
                                        </span>
                                        <span className="block">
                                            {count(
                                                source.machines ?? 0,
                                                "machine",
                                                "machines"
                                            )}
                                        </span>
                                    </>
                                ) : undefined
                            }
                            actions={
                                source.url === undefined ? undefined : (
                                    <CopyButton
                                        value={source.url}
                                        label={`Copy the address of ${source.id}`}
                                    />
                                )
                            }
                        >
                            <SourceDetail source={source} />
                        </OpenRow>
                    );
                })}
            </OpenRows>
        )}
    </Block>
);
