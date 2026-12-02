// Comments of the GitHub kind as Triggers: a comment on an issue or pull request, a comment on a line of a diff, and a
// submitted review of a pull request (an approval, a request for changes, or a review with words). A comment that a
// person edits is a new message with the new words (dsh): the first one may have been ignored for what it did not say
// yet.
import { Option, Schema } from "effect";
import type { Trigger, SourceInstance } from "@haumea/core/plugin";
import { conversationTrigger } from "./conversation.ts";
import {
    type Delivery,
    ReviewEvent,
    IssueCommentEvent,
    ReviewCommentEvent,
} from "./events.ts";
import { accepted, type GithubSettings, isOwn } from "./settings.ts";

/** What a review's state says, in words. A `commented` review says nothing by itself: its comments do. */
const VERDICTS = new Map([
    ["approved", "Approved this pull request."],
    ["changes_requested", "Requested changes on this pull request."],
]);

/**
 * A submitted review as a message: its verdict, then its words. A review with neither (a plain `commented` review
 * whose text is in its line comments) gives none; an approval with no text is still a message (dsh).
 */
export const review = (
    delivery: Delivery,
    instance: SourceInstance<GithubSettings>
): Option.Option<Trigger> => {
    const { settings } = instance;

    return Schema.decodeUnknownOption(ReviewEvent)(delivery.body).pipe(
        Option.filter(
            (event) =>
                event.action === "submitted" &&
                accepted(settings, event.repository.full_name) &&
                !isOwn(settings, event.sender.login)
        ),
        Option.flatMap((event) => {
            const text = [
                VERDICTS.get(event.review.state.toLowerCase()) ?? "",
                (event.review.body ?? "").trim(),
            ]
                .filter((part) => part !== "")
                .join("\n\n");

            return text === ""
                ? Option.none()
                : Option.some(
                      conversationTrigger(instance, {
                          eventId: `review:${event.review.id}`,
                          repo: event.repository.full_name,
                          number: event.pull_request.number,
                          sender: event.sender,
                          text,
                          url: event.review.html_url,
                          pr: true,
                          at:
                              event.review.submitted_at ??
                              new Date().toISOString(),
                      })
                  );
        })
    );
};

/** What a comment's delivery tells: written, or edited. Any other action (deleted) is no message. */
const written = (action: string): boolean =>
    action === "created" || action === "edited";

/**
 * The id and the time of a comment's event. An edit has an id of its own, with the time of the edit, so each edit
 * is one event and a second delivery of it is the same one.
 */
const version = (
    kind: string,
    action: string,
    comment: {
        readonly id: number;
        readonly created_at: string;
        readonly updated_at?: string;
    }
) =>
    action === "edited"
        ? {
              eventId: `${kind}:${comment.id}:edited:${comment.updated_at ?? ""}`,
              at: comment.updated_at ?? comment.created_at,
              prefix: "(edited) ",
          }
        : {
              eventId: `${kind}:${comment.id}`,
              at: comment.created_at,
              prefix: "",
          };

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
                written(event.action) &&
                accepted(settings, event.repository.full_name) &&
                !isOwn(settings, event.sender.login)
        ),
        Option.map((event) => {
            const { eventId, at, prefix } = version(
                "comment",
                event.action,
                event.comment
            );

            return conversationTrigger(instance, {
                eventId,
                repo: event.repository.full_name,
                number: event.issue.number,
                sender: event.sender,
                text: `${prefix}${event.comment.body}`,
                url: event.comment.html_url,
                pr: event.issue.pull_request !== undefined,
                at,
            });
        })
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
                written(event.action) &&
                accepted(settings, event.repository.full_name) &&
                !isOwn(settings, event.sender.login)
        ),
        Option.map((event) => {
            const { eventId, at, prefix } = version(
                "review-comment",
                event.action,
                event.comment
            );

            return conversationTrigger(instance, {
                eventId,
                repo: event.repository.full_name,
                number: event.pull_request.number,
                sender: event.sender,
                text: `${prefix}${onLine(event.comment)}`,
                url: event.comment.html_url,
                pr: true,
                at,
            });
        })
    );
};

const COMMENTS = new Map([
    ["issue_comment", issueComment],
    ["pull_request_review_comment", reviewComment],
    ["pull_request_review", review],
]);

/** The Trigger of a comment that a person wrote. haumea's own comments and other repositories give none. */
export const commentTrigger = (
    delivery: Delivery,
    instance: SourceInstance<GithubSettings>
): Option.Option<Trigger> =>
    COMMENTS.get(delivery.event)?.(delivery, instance) ?? Option.none();
