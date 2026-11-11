// A submitted review of a pull request as a Trigger: an approval, a request for changes, or a review with words.
import { Option, Schema } from "effect";
import type { Trigger } from "@haumea/core/plugin";
import type { SourceInstance } from "@haumea/core/plugin";
import { conversationTrigger } from "./conversation.ts";
import { type Delivery, ReviewEvent } from "./events.ts";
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
