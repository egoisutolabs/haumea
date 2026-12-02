// The GitHub Source kind: issue and pull request comments as a conversation, and workflow runs as events.
// The parts are in `github/`; this file defines the kind and exports the parts under their one known path.
import { routePath, type Plugin, defineSource } from "@haumea/core/plugin";
import { parseAddress } from "./address.ts";
import { routes } from "./route.ts";
import { channel } from "./sender.ts";
import { CI_ROW, GithubSettings } from "./settings.ts";

export {
    handleOf,
    issueAddress,
    type IssueTarget,
    type Mention,
    parseAddress,
    readMention,
    workflowThread,
} from "./address.ts";

export { appJwt } from "./auth.ts";

export {
    type Delivery,
    IssueCommentEvent,
    IssuesEvent,
    PullRequestEvent,
    WorkflowRunEvent,
} from "./events.ts";

export { COMMENT_CHARS, marker, refused } from "./sender.ts";

export { CI_ROW, GithubAuth, GithubSettings } from "./settings.ts";

export { validSignature } from "./route.ts";

export { pullClosed, pullReopened } from "./trigger.ts";

export { toTrigger } from "./trigger.ts";

export { conclusionSignal } from "./workflow.ts";

/** The GitHub kind. */
export const GithubKind = defineSource({
    kind: "github",
    description:
        "GitHub through a repository or App webhook: issue and pull request comments in and out, workflow runs as events.",
    settings: GithubSettings,
    setup: (prefix) => ({
        settings: {
            webhookSecret: `env:${prefix}_WEBHOOK_SECRET`,
            auth: { type: "token", token: `env:${prefix}_TOKEN` },
            login: `env:${prefix}_LOGIN`,
        },
        policy: {
            allowed: [],
            bots: [],
            admission: { [CI_ROW]: { unlistedUnaddressed: "inferred" } },
        },
        people: true,
        next: "Add a webhook to the repository with the URL <route>, the content type JSON and the secret.",
    }),
    make: (instance) => ({
        route: routePath(instance.settings.path ?? `/sources/${instance.id}`),
        routes: routes(instance),
        channel: channel(instance),
        // GitHub sends every comment of a repository, so each row is observed.
        // A Ticket opened on a pull request's conversation owns that pull request: it ends when the PR closes.
        binds: (trigger) =>
            trigger.meta?.pr !== undefined &&
            parseAddress(trigger.threads[0].slice(`${instance.id}:`.length)) !==
                undefined
                ? trigger.threads[0]
                : undefined,
        scope: (row) => ({
            listened:
                row === CI_ROW ||
                instance.settings.repos === undefined ||
                instance.settings.repos.includes(row),
            observed: true,
        }),
        notes: [
            `${instance.id} (GitHub): an issue or pull request is the Thread "${instance.id}:<owner>/<name>#<number>"; replies there are comments.`,
            `A workflow on a branch is the Thread "${instance.id}:<owner>/<name>:workflow:<workflow id>@<branch>"; each completed run arrives there, and on the Thread of its pull request.`,
            `To wait for CI after a fix, set verify.thread_key to the workflow Thread. meta.workflow of a run event has the workflow id.`,
        ].join(" "),
    }),
});

/** The plugin: what `haumea` loads, the same way as a plugin file of a person's setup. */
const plugin: Plugin = () => GithubKind;

export default plugin;
