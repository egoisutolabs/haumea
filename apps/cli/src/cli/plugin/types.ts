// `haumea plugin types`: the editor configuration for the plugin files next to a setup. An editor file with
// comments or trailing commas is read, and left as it is.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { PACKAGE_ROOT } from "@haumea/core/app/home.ts";
import { Schema } from "effect";
import { paths, type Context } from "../context.ts";
import { Fields, fieldsAt, writeSetup } from "../setup-file.ts";

/** Read an editor object and mark syntax that must be kept untouched. */
const readEditor = (file: string) => {
    if (!existsSync(file)) return { value: {}, commented: false };
    const text = readFileSync(file, "utf8");
    let commented = false;

    // Match strings first so comment markers inside them stay literal.
    const plain = text.replace(
        /"(?:\\[\s\S]|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
        (token) => {
            if (token.startsWith('"')) return token;
            commented = true;

            return token.replace(/[^\r\n]/g, " ");
        }
    );

    const json = plain.replace(
        /"(?:\\[\s\S]|[^"\\])*"|,\s*(?=[}\]])/g,
        (token) => {
            if (token.startsWith('"')) return token;
            commented = true;

            return token.slice(1);
        }
    );

    return {
        value: Schema.decodeUnknownSync(Schema.fromJsonString(Fields))(json),
        commented,
    };
};

// Node types ship with the HTTP adapter through its WebSocket types.
// Resolve from each package so this also works with an isolated production install.
const nodeTypes = (): string => {
    let from = createRequire(join(PACKAGE_ROOT, "package.json"));

    for (const dependency of [
        "@effect/platform-node/package.json",
        "@effect/platform-node-shared/package.json",
        "@types/ws/package.json",
    ])
        from = createRequire(from.resolve(dependency));

    return join(
        dirname(from.resolve("@types/node/package.json")),
        "index.d.ts"
    );
};

/** The directory of the type declarations of the `effect` that haumea runs. */
const effectTypes = (): string =>
    join(
        dirname(
            createRequire(join(PACKAGE_ROOT, "package.json")).resolve(
                "effect/package.json"
            )
        ),
        "dist"
    );

/** Validate and prepare editor changes before a plugin can be published. */
export const preparePluginTypes = (context: Context): (() => void) => {
    const file = join(paths(context).directory, "jsconfig.json");
    const { value: existing, commented } = readEditor(file);
    const options = fieldsAt(existing, "compilerOptions");
    const aliases = fieldsAt(options, "paths");

    if (commented)
        return () =>
            context.say(
                `The editor file ${file} has comments or trailing commas; it was left unchanged. Configure plugin type paths in your editor if needed.`
            );

    const prepared = {
        include: ["plugins/**/*"],
        ...existing,
        compilerOptions: {
            checkJs: true,
            maxNodeModuleJsDepth: 0,
            module: "nodenext",
            target: "esnext",
            allowImportingTsExtensions: true,
            noEmit: true,
            strict: true,
            skipLibCheck: true,
            types: [nodeTypes()],
            ...options,
            paths: {
                ...aliases,
                "@haumea/core/plugin": [join(PACKAGE_ROOT, "src/plugin.ts")],
                "@haumea/core/testing": [join(PACKAGE_ROOT, "src/testing.ts")],
                // A plugin written with Effect imports `effect` itself: the copy haumea runs, with nothing
                // installed in the home.
                effect: [join(effectTypes(), "index.d.ts")],
                "effect/*": [
                    join(effectTypes(), "*", "index.d.ts"),
                    join(effectTypes(), "*.d.ts"),
                ],
            },
        },
    };

    return () => {
        writeSetup(file, prepared);
        context.say(`Updated ${file}. Editors can check your plugin files.`);
    };
};
