// Comments of the GitHub kind as Triggers: a comment on an issue or pull request, and a comment on a line of a diff.
import { Option, Schema } from "effect";
import type { Trigger } from "@haumea/core/plugin";
import type { SourceInstance } from "@haumea/core/plugin";
import { conversationTrigger } from "./conversation.ts";
import {
    type Delivery,
    IssueCommentEvent,
    ReviewCommentEvent,
} from "./events.ts";
import { accepted, type GithubSettings, isOwn } from "./settings.ts";

/** A line comment as a message: where in the diff it was written, then its words. */
const onLine = (
    comment: (typeof ReviewCommentEvent.Type)["comment"]
): string => {
    const where =
        comment.path === undefined
            ? ""
            : `On ${comment.path}${comment.line === undefined || comment.line === null ? "" : `:${comment.line}`}:\n`;

    return `${where}${comment.body}`;
};

const issueComment = (
    delivery: Delivery,
    instance: SourceInstance<GithubSettings>
): Option.Option<Trigger> => {
    const { settings } = instance;

    return Schema.decodeUnknownOption(IssueCommentEvent)(delivery.body).pipe(
        Option.filter(
            (event) =>
                event.action === "created" &&
                accepted(settings, event.repository.full_name) &&
                !isOwn(settings, event.sender.login)
        ),
        Option.map((event) =>
            conversationTrigger(instance, {
                eventId: `comment:${event.comment.id}`,
                repo: event.repository.full_name,
                number: event.issue.number,
                sender: event.sender,
                text: event.comment.body,
                url: event.comment.html_url,
                pr: event.issue.pull_request !== undefined,
                at: event.comment.created_at,
            })
        )
    );
};

const reviewComment = (
    delivery: Delivery,
    instance: SourceInstance<GithubSettings>
): Option.Option<Trigger> => {
    const { settings } = instance;

    return Schema.decodeUnknownOption(ReviewCommentEvent)(delivery.body).pipe(
        Option.filter(
            (event) =>
                event.action === "created" &&
                accepted(settings, event.repository.full_name) &&
                !isOwn(settings, event.sender.login)
        ),
        Option.map((event) =>
            conversationTrigger(instance, {
                eventId: `review-comment:${event.comment.id}`,
                repo: event.repository.full_name,
                number: event.pull_request.number,
                sender: event.sender,
                text: onLine(event.comment),
                url: event.comment.html_url,
                pr: true,
                at: event.comment.created_at,
            })
        )
    );
};

/** The Trigger of a comment that a person wrote. haumea's own comments and other repositories give none. */
export const commentTrigger = (
    delivery: Delivery,
    instance: SourceInstance<GithubSettings>
): Option.Option<Trigger> =>
    delivery.event === "issue_comment"
        ? issueComment(delivery, instance)
        : reviewComment(delivery, instance);
