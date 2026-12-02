// Owns the detail of one plugin in the inventory: each part it adds by name, with a link to where that part
// shows, then where its files are, whether a person accepted them, its settings and its own status rows.
import { type ReactNode } from "react";
import { CopyValue } from "@/components/raw-record";
import { Code, InlineLink } from "@/components/list-states";
import { Detail, Fact, Facts } from "@/components/open-rows";
import { PathLine } from "@/components/path-line";
import { type PluginView } from "@/lib/api/plugins";
import { href } from "@/lib/route";
import {
    PART_KINDS,
    type PartKind,
    namesOf,
    unnamedOf,
} from "@/views/settings/plugins/parts";

/** One part of a plugin by its name, as a link to where it shows when it shows somewhere. */
const Part = ({
    plugin,
    kind,
    name,
}: {
    plugin: PluginView;
    kind: PartKind;
    name: string;
}): ReactNode => {
    if (kind === "tools")
        return (
            <InlineLink
                href={href("settings", "tools", name)}
                className="font-mono text-[0.93em] font-normal"
            >
                {name}
            </InlineLink>
        );

    if (kind === "panels") {
        const panel = (plugin.panels ?? []).find((each) => each.title === name);

        return (
            <span>
                {name}
                <span className="text-ink-3">
                    {" · "}
                    {panel?.pin === true ? (
                        <InlineLink
                            href={href("overview")}
                            className="font-normal"
                        >
                            pinned on the Overview
                        </InlineLink>
                    ) : (
                        "under Panels, below"
                    )}
                </span>
            </span>
        );
    }

    // A command is typed in a terminal: the whole line is what a person copies.
    if (kind === "commands")
        return (
            <CopyValue
                label={`the command of ${name}`}
                value={`haumea ${name}`}
            />
        );

    return <Code>{name}</Code>;
};

/** What the trust state of a plugin means, as one sentence. */
const trustWords = (plugin: PluginView): string => {
    const trust = plugin.trust;

    if (trust === undefined) return "";

    if (trust.state === "bundled") return "It comes with haumea.";

    if (trust.state === "trusted")
        return trust.mode === "required"
            ? "A person accepted its files, and haumea loaded exactly those."
            : `A person accepted its files. pluginTrust is "${trust.mode}", so haumea does not refuse a changed file.`;

    return trust.mode === "off"
        ? 'Its files were not checked: pluginTrust is "off". Accept them with haumea plugin trust.'
        : "Nobody accepted its files yet. Review them, then run haumea plugin trust.";
};

/** The detail of one plugin. */
export const PluginDetail = ({ plugin }: { plugin: PluginView }) => {
    const settings = plugin.settings;

    return (
        <>
            {(settings?.faults.length ?? 0) > 0 && (
                <Detail label="Faults">
                    <ul className="space-y-1">
                        {settings?.faults.map((fault, index) => (
                            <li
                                key={index}
                                className="font-mono text-xs break-words text-fault"
                            >
                                {fault}
                            </li>
                        ))}
                    </ul>
                </Detail>
            )}
            <Detail label="What it adds">
                {PART_KINDS.every(
                    ([kind]) => namesOf(plugin, kind).length === 0
                ) && unnamedOf(plugin).length === 0 ? (
                    <p className="text-sm text-ink-2">
                        This plugin adds nothing to haumea.
                    </p>
                ) : (
                    <Facts aria-label={`Parts of ${plugin.name}`}>
                        {PART_KINDS.flatMap(([kind, , more]) => {
                            const names = namesOf(plugin, kind);

                            return names.length === 0
                                ? []
                                : [
                                      <Fact
                                          key={kind}
                                          label={
                                              more.charAt(0).toUpperCase() +
                                              more.slice(1)
                                          }
                                      >
                                          <span className="flex flex-col items-start gap-1">
                                              {names.map((name) => (
                                                  <Part
                                                      key={name}
                                                      plugin={plugin}
                                                      kind={kind}
                                                      name={name}
                                                  />
                                              ))}
                                          </span>
                                      </Fact>,
                                  ];
                        })}
                        {unnamedOf(plugin).length > 0 && (
                            <Fact label="Also has">
                                {unnamedOf(plugin).join(", ")}
                            </Fact>
                        )}
                    </Facts>
                )}
            </Detail>
            <Detail label="Where it is">
                <Facts>
                    {plugin.origin !== undefined && (
                        <Fact label="Comes from">
                            <PathLine
                                path={plugin.origin}
                                short={plugin.originShort}
                                copyable
                                className="text-ink"
                            />
                        </Fact>
                    )}
                    {plugin.dataDir !== undefined && (
                        <Fact label="Keeps its files in">
                            <PathLine
                                path={plugin.dataDir}
                                short={plugin.dataDirShort}
                                copyable
                                className="text-ink"
                            />
                        </Fact>
                    )}
                    {plugin.trust !== undefined && (
                        <Fact label="Trust">{trustWords(plugin)}</Fact>
                    )}
                </Facts>
            </Detail>
            {settings !== undefined &&
                (settings.given.length > 0 || settings.notGiven.length > 0) && (
                    <Detail label="Settings">
                        <Facts aria-label={`Settings of ${plugin.name}`}>
                            {settings.given.map((setting) => (
                                <Fact
                                    key={setting.name}
                                    label={<Code>{setting.name}</Code>}
                                    under={
                                        setting.env === undefined
                                            ? undefined
                                            : `A secret, and it is set. Change it with haumea secret set ${setting.env}.`
                                    }
                                >
                                    <code className="font-mono text-xs break-all">
                                        {setting.value}
                                    </code>
                                </Fact>
                            ))}
                            {settings.notGiven.map((setting) => (
                                <Fact
                                    key={setting.name}
                                    label={<Code>{setting.name}</Code>}
                                >
                                    {setting.required ? (
                                        <span className="text-fault">
                                            missing: the plugin needs it
                                        </span>
                                    ) : (
                                        <span className="text-ink-3">
                                            not set: the plugin's default holds
                                        </span>
                                    )}
                                </Fact>
                            ))}
                        </Facts>
                        <p className="text-xs text-ink-3">
                            They are under{" "}
                            <Code>pluginSettings.{plugin.name}</Code> in the
                            config file. A change needs a new start.
                        </p>
                    </Detail>
                )}
            {plugin.status.length > 0 && (
                <Detail label="What the plugin says of itself">
                    <Facts aria-label="Status">
                        {plugin.status.map((row, index) => (
                            <Fact key={index} label={row.label}>
                                {row.value}
                            </Fact>
                        ))}
                    </Facts>
                </Detail>
            )}
        </>
    );
};
