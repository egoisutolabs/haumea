// `haumea source`: where requests and events come from. A new Source gets its part of the Policy with it.
import { Effect } from "effect";
import { paths, Problem, setupOf, type Context } from "./context.ts";
import { changePolicy } from "./policy-home.ts";
import { fieldsAt, referenced, writeSetup, type Fields } from "./setup-file.ts";
import { KIND_NAMES, startOf } from "./source-kinds.ts";

const ID = /^[a-z][a-z0-9-]{0,31}$/;

const USAGE = [
    "Usage:",
    `  haumea source add <kind> [id]     kinds: ${KIND_NAMES.join(", ")}, or a plugin's`,
    "  haumea source list",
    "  haumea source remove <id>",
].join("\n");

const routeOf = (id: string, entry: Fields) =>
    String(fieldsAt(entry, "settings")["path"] ?? `/sources/${id}`);

const add = async (context: Context, kind = "", id = kind) => {
    const setup = setupOf(context);
    const sources = fieldsAt(setup, "sources");

    if (kind === "" || !ID.test(id)) throw new Problem(USAGE);

    if (sources[id] !== undefined)
        throw new Problem(`There is a Source ${id} already.`);

    const made = startOf(kind, id.toUpperCase().replaceAll("-", "_"));
    const entry: Fields = { kind, settings: made.settings };

    writeSetup(paths(context).config, {
        ...setup,
        sources: { ...sources, [id]: entry },
    });

    const saved = await Effect.runPromise(
        changePolicy(context, (policy) => ({
            ...policy,
            sources: { ...policy.sources, [id]: made.policy },
        }))
    );

    const route = `https://<your host>${routeOf(id, entry)}`;

    context.say(
        [
            `Added the ${kind} Source ${id}. ${saved} A haumea that runs serves it after its next start.`,
            ...referenced(made.settings).map(
                (name) => `  haumea secret set ${name}`
            ),
            made.next.replace("<route>", route),
            !made.people
                ? ""
                : `Nobody may ask for work on it yet: haumea policy allow ${id} <their id> [name]`,
        ]
            .filter((text) => text !== "")
            .join("\n")
    );
};

const remove = async (context: Context, id = "") => {
    const setup = setupOf(context);
    const { [id]: gone, ...sources } = fieldsAt(setup, "sources");
    const filed = fieldsAt(setup, "policy");
    const { [id]: _part, ...parts } = fieldsAt(filed, "sources");

    if (gone === undefined) throw new Problem(`No Source ${id}.`);

    // The stored Policy drops the Source first: a Policy must name only Sources that are configured.
    await Effect.runPromise(
        changePolicy(context, (policy) => {
            const { [id]: _dropped, ...kept } = policy.sources;

            return { ...policy, sources: kept };
        }).pipe(Effect.catchDefect(() => Effect.succeed("")))
    );
    writeSetup(paths(context).config, {
        ...setupOf(context),
        sources,
        policy: { ...fieldsAt(setupOf(context), "policy"), sources: parts },
    });
    context.say(`Removed the Source ${id}.`);
};

export const source = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    const [verb, first, second] = words;

    if (verb === "add") return add(context, first, second);

    if (verb === "remove") return remove(context, first);

    if (verb === "list")
        return context.say(
            Object.entries(fieldsAt(setupOf(context), "sources"))
                .map(([id, entry]) => {
                    const fields = fieldsAt({ entry }, "entry");

                    return `${id.padEnd(16)} ${String(fields["kind"]).padEnd(10)} ${fields["kind"] === "console" ? "the dashboard" : routeOf(id, fields)}`;
                })
                .join("\n")
        );

    throw new Problem(USAGE);
};
