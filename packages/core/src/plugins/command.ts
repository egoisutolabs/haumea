// A command that a plugin adds to the `haumea` command line, such as `haumea pager test`.
import type { Schema } from "effect";
import type { Work } from "./work.ts";

/** What a plugin's command gets from the command line. */
export interface CommandContext {
    /** Print one text for the person. */
    readonly say: (text: string) => void;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly cwd: string;
    /** The config file of the setup. */
    readonly config: string;
    /** Secrets from the setup file, with environment values taking precedence. */
    readonly secrets: Readonly<Record<string, string | undefined>>;
    /** Raw Source settings with env references resolved, or nothing when absent. */
    readonly settings: (
        sourceId: string
    ) => Readonly<Record<string, Schema.Json>> | undefined;
}

/** What a plugin's command gets: what the command line gives, and the plugin's own data directory. */
export interface PluginCommandContext extends CommandContext {
    /**
     * The plugin's data directory, the same one as `haumea.dataDir`. A command runs in its own process: it reads
     * here what the serving process wrote, such as a `haumea.store`.
     */
    readonly dataDir: string;
}

/** A command run by the person at the terminal, bound to its plugin's host (`haumea.command` declares it). */
export interface PluginCommand {
    /** The first word after `haumea`. Lower case, digits and `-`. */
    readonly name: string;
    /** One line for `haumea help`. */
    readonly description: string;
    /** Run the command with the words after its name. One that fails ends the command with code 1. */
    readonly run: (
        words: ReadonlyArray<string>,
        context: PluginCommandContext
    ) => Work<void>;
}

/** A plugin's command as the host holds it: the loader adds the plugin's data directory to each run. */
export interface LoadedCommand extends Omit<PluginCommand, "run"> {
    readonly run: (
        words: ReadonlyArray<string>,
        context: CommandContext
    ) => Work<void>;
}

/** The command for the host: each run gets what the command line gives and the plugin's data directory. */
export const loadedCommand = (
    command: PluginCommand,
    dataDir: () => string
): LoadedCommand => ({
    ...command,
    run: (words, context) =>
        command.run(words, {
            ...context,
            // Read at use: the directory is made only for a command that asks for it.
            get dataDir() {
                return dataDir();
            },
        }),
});

const NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** Why a plugin command cannot have this name, or nothing. */
export const commandNameProblem = (name: string): string | undefined =>
    NAME.test(name)
        ? undefined
        : `the command name "${name}" must be lower case letters, digits and "-", start with a letter, and have at most 32 characters`;
