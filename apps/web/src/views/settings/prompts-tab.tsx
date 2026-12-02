// Owns the Prompts tab of Settings: the standing instructions of the agents and of the judge, each with the file
// it is read from, the key that names the file, and its text one click away with a copy button.
import { CopyButton } from "@/components/copy";
import { EmptyLine } from "@/components/list-states";
import { Prose } from "@/components/markdown";
import { PathLine } from "@/components/path-line";
import { Disclosure } from "@/components/ui/disclosure";
import { type Settings } from "@/lib/api";
import { type Route, go } from "@/lib/route";
import { Block } from "@/views/settings/block";
import { Origin } from "@/views/settings/origin";

/** The value of a prompt in the address: `#settings/prompts/worker`. */
const valueOf = (name: string): string => name.toLowerCase();

const sizeOf = (text: string): string =>
    `${text.split("\n").length.toLocaleString()} lines, ${text.length.toLocaleString()} characters`;

/** Shows each prompt haumea reads. The address names the open one. */
export const PromptsTab = ({
    data,
    route,
}: {
    data: Settings;
    route: Route;
}) => (
    <div className="space-y-8">
        {data.prompts.length === 0 && (
            <EmptyLine>
                No prompt is read. The prompt of the agents and the prompt of
                the judge show here.
            </EmptyLine>
        )}
        {data.prompts.map((prompt) => {
            const value = valueOf(prompt.name);

            return (
                <Block
                    key={prompt.name}
                    title={`${prompt.name} prompt`}
                    aside={sizeOf(prompt.text)}
                >
                    <div className="space-y-1 pt-1 text-xs text-ink-3">
                        <PathLine
                            path={prompt.file}
                            short={prompt.fileShort}
                            copyable
                        />
                        {prompt.key !== undefined && (
                            <Origin
                                name={prompt.key}
                                origin={data.origins?.[prompt.key]}
                            />
                        )}
                        <p>
                            haumea reads the file when it starts: a change needs
                            a new start.
                        </p>
                    </div>
                    <Disclosure
                        findable
                        open={route.path[1] === value}
                        onOpenChange={(open) =>
                            open
                                ? go("settings", "prompts", value)
                                : go("settings", "prompts")
                        }
                        summary={`Read the ${prompt.name} prompt`}
                        aside={
                            <CopyButton
                                value={prompt.text}
                                label={`Copy the ${prompt.name} prompt`}
                            />
                        }
                    >
                        <div className="max-h-[32rem] overflow-y-auto rounded-sm bg-sunken px-4 py-3">
                            <Prose text={prompt.text} />
                        </div>
                    </Disclosure>
                </Block>
            );
        })}
    </div>
);
