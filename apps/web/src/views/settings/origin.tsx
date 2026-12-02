// Owns the line under a value of the config that says where the value comes from: its key in the config file
// with a copy button, and whether the file has it, a secret gives it, or it is haumea's default.
import { CopyButton } from "@/components/copy";
import { Hint } from "@/components/hint";
import { Code } from "@/components/ui/kbd";
import { type ValueOrigin } from "@/lib/api/settings";

/** Where the value of `name` (a key of the config file, such as `agents.maxWorkers`) comes from. */
export const Origin = ({
    name,
    origin,
}: {
    name: string;
    /** Absent in an answer of an older haumea: the line shows the key alone. */
    origin: ValueOrigin | undefined;
}) => (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <Code>{name}</Code>
        <CopyButton value={name} label={`Copy the config key ${name}`} />
        {origin !== undefined &&
            (origin.env !== undefined ? (
                <span>
                    from the secret <Code>{origin.env}</Code>: change it with{" "}
                    <Code>haumea secret set {origin.env}</Code>
                    <CopyButton
                        value={`haumea secret set ${origin.env}`}
                        label={`Copy the command that sets ${origin.env}`}
                    />
                </span>
            ) : origin.written ? (
                <span>set in the config file</span>
            ) : (
                <span>haumea's default: the config file does not set it</span>
            ))}
    </span>
);

/**
 * Where a value comes from, in a word: the config file, a secret by its name, or haumea's default. The whole
 * sentence, with the command that sets a secret, is the hint.
 */
export const From = ({ origin }: { origin: ValueOrigin | undefined }) => {
    if (origin === undefined) return null;

    if (origin.env !== undefined)
        return (
            <span className="inline-flex items-center gap-1">
                <Hint
                    text={`The secret ${origin.env} gives this value. Change it with: haumea secret set ${origin.env}`}
                >
                    secret <code className="font-mono">{origin.env}</code>
                </Hint>
                <CopyButton
                    value={`haumea secret set ${origin.env}`}
                    label={`Copy the command that sets ${origin.env}`}
                />
            </span>
        );

    return origin.written ? (
        <Hint text="The config file sets this value.">the file</Hint>
    ) : (
        <Hint text="haumea's default: the config file does not set this key.">
            default
        </Hint>
    );
};
