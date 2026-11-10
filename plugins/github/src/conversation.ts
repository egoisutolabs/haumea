// Conversation Triggers of the GitHub kind: a comment, an issue or a pull request as a message on its Thread.
import type { Trigger } from "@haumea/core/plugin";
import type { SourceInstance } from "@haumea/core/plugin";
import { issueAddress, readMention } from "./address.ts";
import type { Account } from "./events.ts";
import type { GithubSettings } from "./settings.ts";

const actorOf = (source: string, account: typeof Account.Type) => ({
    source,
    id: account.login,
    human: account.type !== "Bot" && !account.login.endsWith("[bot]"),
    name: account.login,
});

/** A conversation Trigger on an issue or pull request. */
export const conversationTrigger = (
    instance: SourceInstance<GithubSettings>,
    input: {
        readonly eventId: string;
        readonly repo: string;
        readonly number: number;
        readonly sender: typeof Account.Type;
        readonly text: string;
        readonly url: string;
        readonly pr: boolean;
        readonly at: string;
        readonly direct?: boolean;
    }
): Trigger => {
    const { id, settings } = instance;
    const address = issueAddress(input.repo, input.number);
    const mention = readMention(input.text, settings.login);

    const base: Trigger = {
        id: `${id}:${input.eventId}`,
        source: id,
        threads: [`${id}:${address}`],
        actor: actorOf(id, input.sender),
        scope: { row: input.repo, observed: true },
        text: mention.text,
        channels: [{ source: id, address }],
        meta: {
            repo: input.repo,
            [input.pr ? "pr" : "issue"]: String(input.number),
            url: input.url,
        },
        at: input.at,
    };

    if (input.direct === true) return { ...base, addressed: "direct" };

    return mention.mentioned ? { ...base, addressed: "mention" } : base;
};

export const titled = (title: string, body: string | null | undefined) =>
    body === undefined || body === null || body.trim() === ""
        ? title
        : `${title}\n\n${body}`;
