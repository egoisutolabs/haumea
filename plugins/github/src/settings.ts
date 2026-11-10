// The settings of the GitHub kind, and the two rules read from them: which repositories count, and which login is haumea.
import { Schema } from "effect";
import { ChannelRef } from "@haumea/core/plugin";

/** The admission-table row of every workflow run. A repository `owner/name` is the row of its comments. */
export const CI_ROW = "ci";

/**
 * How haumea writes to GitHub. `token`: a personal access token; haumea writes as that user. `app`: a GitHub
 * App installation; haumea writes as `<app>[bot]`, with installation tokens it gets from the App's private key.
 */
export const GithubAuth = Schema.Union([
    Schema.Struct({ type: Schema.Literal("token"), token: Schema.String }),
    Schema.Struct({
        type: Schema.Literal("app"),
        appId: Schema.String,
        /** The App's private key, PEM. A `\n` in one line (as an environment variable gives it) reads as a newline. */
        privateKey: Schema.String,
        installationId: Schema.String,
    }),
]);

export type GithubAuth = typeof GithubAuth.Type;

/** GitHub settings. */
export const GithubSettings = Schema.Struct({
    /** The webhook secret. GitHub signs each delivery with it (`X-Hub-Signature-256`). */
    webhookSecret: Schema.String,
    auth: GithubAuth,
    /**
     * haumea's own GitHub login: the token's user, or `<app slug>[bot]`. Comments by it are dropped, and
     * `@<login>` (without `[bot]`) in a comment addresses haumea.
     */
    login: Schema.String,
    /** The repositories (`owner/name`) haumea takes events from. The default is every repository that sends. */
    repos: Schema.optionalKey(Schema.Array(Schema.String)),
    /**
     * Where replies about a workflow run go when the run has no pull request: a Channel of any Source, such as
     * a Teams conversation, or an issue of this Source (`{ "source": "<id>", "address": "owner/name#1" }`).
     */
    notify: Schema.optionalKey(ChannelRef),
    /** The API URL. The default is `https://api.github.com`; GitHub Enterprise Server has its own. */
    apiUrl: Schema.optionalKey(Schema.String),
    /** The webhook path. The default is `/sources/<id>`. */
    path: Schema.optionalKey(Schema.String),
});

export type GithubSettings = typeof GithubSettings.Type;

export const accepted = (settings: GithubSettings, repo: string) =>
    settings.repos === undefined || settings.repos.includes(repo);

export const isOwn = (settings: GithubSettings, login: string) =>
    login.toLowerCase() === settings.login.toLowerCase();
