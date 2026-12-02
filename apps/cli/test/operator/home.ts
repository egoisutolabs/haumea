// A scratch home for the tests of what a new operator meets: the command on it, what it said, and its files.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import type { Context } from "../../src/cli/context.ts";
import { command } from "../../src/cli/main.ts";
import { Fields } from "../../src/cli/setup-file.ts";

/** A port that is free now. */
export const freePort = (): Promise<number> =>
    new Promise((resolve, reject) => {
        const probe = createServer();

        probe.once("error", reject);
        probe.listen(0, "127.0.0.1", () => {
            const { port } = Schema.decodeUnknownSync(
                Schema.Struct({ port: Schema.Number })
            )(probe.address());

            probe.close(() => resolve(port));
        });
    });

/** A new home directory, the command on it, and what the command said since the last `clear`. */
export const home = (readSecret: Context["readSecret"] = async () => "k") => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-operator-"));
    const said: Array<string> = [];
    const file = join(directory, "haumea.json");

    const context: Context = {
        env: { HAUMEA_HOME: directory, PATH: process.env["PATH"] },
        cwd: directory,
        say: (text) => said.push(text),
        readSecret,
    };

    const read = (): Fields =>
        Schema.decodeUnknownSync(Schema.fromJsonString(Fields))(
            readFileSync(file, "utf8")
        );

    return {
        directory,
        file,
        context,
        said: () => said.join("\n"),
        clear: () => {
            said.length = 0;
        },
        run: (...words: ReadonlyArray<string>) => command(context, words),
        read,
        /** Change the config file as a person does in an editor. */
        edit: (change: (config: Fields) => Fields) =>
            writeFileSync(file, JSON.stringify(change(read()), null, 4)),
    };
};

/** A home after `init`, with the model endpoint at `url`, its key stored, and two free ports. */
export const started = async (url = "http://127.0.0.1:9/v1") => {
    const at = home();
    const [port, adminPort] = [await freePort(), await freePort()];

    await at.run("init");
    await at.run("secret", "set", "LITELLM_API_KEY");
    at.edit((config) => ({
        ...config,
        models: {
            url,
            apiKey: "env:LITELLM_API_KEY",
            worker: "w",
            assessor: "a",
        },
        http: { port, adminPort },
    }));
    at.clear();

    return { ...at, port, adminPort };
};
