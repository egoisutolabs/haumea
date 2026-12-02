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
    Schema.Struct({
        type: Schema.Literal("token").annotate({
            description:
                "token: haumea writes as the user of a personal access token.",
        }),
        token: Schema.String.annotate({
            description: "The personal access token. Use env:NAME.",
        }),
    }),
    Schema.Struct({
        type: Schema.Literal("app").annotate({
            description:
                "app: haumea writes as <app>[bot], through a GitHub App installation.",
        }),
        appId: Schema.String.annotate({
            description: "The App ID, from the GitHub App's settings page.",
        }),
        privateKey: Schema.String.annotate({
            description:
                "The App's private key, PEM. In one line, write each line break as \\n. Use env:NAME.",
        }),
        installationId: Schema.String.annotate({
            description:
                "The id of the App's installation: the number at the end of the installation's settings URL.",
        }),
    }),
]);

export type GithubAuth = typeof GithubAuth.Type;

/** GitHub settings. */
export const GithubSettings = Schema.Struct({
    webhookSecret: Schema.String.annotate({
        description:
            "The secret of the GitHub webhook. GitHub signs each delivery with it. Use env:NAME.",
    }),
    auth: GithubAuth.annotate({
        description:
            "How haumea writes to GitHub: as a user with a token, or as a GitHub App.",
    }),
    // Comments by this login are dropped, and `@<login>` (without `[bot]`) in a comment addresses haumea.
    login: Schema.String.annotate({
        description:
            "haumea's own GitHub login: the token's user, or <app slug>[bot]. A comment with @<login> addresses haumea.",
    }),
    repos: Schema.optionalKey(
        Schema.Array(Schema.String).annotate({
            description:
                "The repositories (owner/name) haumea takes events from. The default is every repository that sends.",
        })
    ),
    notify: Schema.optionalKey(
        ChannelRef.annotate({
            description:
                'Where replies about a workflow run without a pull request go: a conversation of any Source, or an issue of this one ("address": "owner/name#1").',
        })
    ),
    apiUrl: Schema.optionalKey(
        Schema.String.annotate({
            description:
                "The API URL. The default is https://api.github.com. GitHub Enterprise Server has its own.",
        })
    ),
    path: Schema.optionalKey(
        Schema.String.annotate({
            description: "The webhook path. The default is /sources/<id>.",
        })
    ),
});

export type GithubSettings = typeof GithubSettings.Type;

export const accepted = (settings: GithubSettings, repo: string) =>
    settings.repos === undefined || settings.repos.includes(repo);

export const isOwn = (settings: GithubSettings, login: string) =>
    login.toLowerCase() === settings.login.toLowerCase();
