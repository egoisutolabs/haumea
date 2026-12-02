// The translation of a GitHub webhook delivery into a Trigger, and the close of a pull request from its delivery: the
// Thread that ends, and how.
import { Option, Schema } from "effect";
import type { Trigger, SourceInstance, ThreadClose } from "@haumea/core/plugin";
import { conversationTrigger, titled } from "./conversation.ts";
import { checkTrigger, ownCheck } from "./check.ts";
import { commentTrigger } from "./comments.ts";
import {
    CheckRunEvent,
    type Delivery,
    IssuesEvent,
    PullRequestEvent,
    WorkflowRunEvent,
} from "./events.ts";
import { accepted, type GithubSettings, isOwn } from "./settings.ts";
import { runTrigger } from "./workflow.ts";
import { issueAddress } from "./address.ts";

/**
 * Translate a webhook delivery into a Trigger of the instance. Answers `none` for haumea's own comments, for
 * repositories that are not in `repos`, and for events and actions that haumea does not read.
 *
 * - `issue_comment` created or edited: a message on the issue or pull request's Thread.
 * - `pull_request_review` submitted: the review's verdict and words, on the pull request's Thread.
 * - `issues` opened, or assigned to haumea (direct): the issue's first message.
 * - `pull_request` opened: the pull request's first message.
 * - `pull_request_review_comment` created: a message on the pull request's Thread, with the file and line.
 * - `workflow_run` completed: a senderless event on the workflow's branch Thread, and on the Thread of each
 *   pull request of the run; its conclusion is the signal.
 * - `check_run` completed, of an app other than GitHub Actions: the same, on the check's Thread.
 */
export const toTrigger = (
    delivery: Delivery,
    instance: SourceInstance<GithubSettings>
): Option.Option<Trigger> => {
    const { settings } = instance;

    switch (delivery.event) {
        case "issue_comment":
        case "pull_request_review_comment":
        case "pull_request_review":
            return commentTrigger(delivery, instance);

        case "issues":
            return Schema.decodeUnknownOption(IssuesEvent)(delivery.body).pipe(
                Option.filter(
                    (event) =>
                        accepted(settings, event.repository.full_name) &&
                        !isOwn(settings, event.sender.login) &&
                        (event.action === "opened" ||
                            (event.action === "assigned" &&
                                event.assignee !== undefined &&
                                event.assignee !== null &&
                                isOwn(settings, event.assignee.login)))
                ),
                Option.map((event) =>
                    conversationTrigger(instance, {
                        // An issue is opened one time, and assigned as often as people like: each assignment
                        // is an event of its own, and a second delivery of the same one has the same time.
                        eventId:
                            event.action === "assigned"
                                ? `issue:${event.issue.id}:assigned:${event.issue.updated_at ?? ""}`
                                : `issue:${event.issue.id}:${event.action}`,
                        repo: event.repository.full_name,
                        number: event.issue.number,
                        sender: event.sender,
                        text: titled(event.issue.title, event.issue.body),
                        url: event.issue.html_url,
                        pr: false,
                        at:
                            event.action === "assigned"
                                ? (event.issue.updated_at ??
                                  event.issue.created_at)
                                : event.issue.created_at,
                        direct: event.action === "assigned",
                    })
                )
            );

        case "pull_request":
            return Schema.decodeUnknownOption(PullRequestEvent)(
                delivery.body
            ).pipe(
                Option.filter(
                    (event) =>
                        event.action === "opened" &&
                        accepted(settings, event.repository.full_name) &&
                        !isOwn(settings, event.sender.login)
                ),
                Option.map((event) =>
                    conversationTrigger(instance, {
                        eventId: `pr:${event.pull_request.id}`,
                        repo: event.repository.full_name,
                        number: event.pull_request.number,
                        sender: event.sender,
                        text: titled(
                            event.pull_request.title,
                            event.pull_request.body
                        ),
                        url: event.pull_request.html_url,
                        pr: true,
                        at: event.pull_request.created_at,
                    })
                )
            );

        case "check_run":
            return Schema.decodeUnknownOption(CheckRunEvent)(
                delivery.body
            ).pipe(
                Option.filter(
                    (event) =>
                        event.action === "completed" &&
                        ownCheck(event) &&
                        accepted(settings, event.repository.full_name)
                ),
                Option.map((event) => checkTrigger(event, instance))
            );

        case "workflow_run":
            return Schema.decodeUnknownOption(WorkflowRunEvent)(
                delivery.body
            ).pipe(
                Option.filter(
                    (event) =>
                        event.action === "completed" &&
                        accepted(settings, event.repository.full_name)
                ),
                Option.map((event) => runTrigger(event, instance))
            );

        default:
            return Option.none();
    }
};

/** The Thread of a pull request that a person opened again, so its earlier close no longer holds. */
export const pullReopened = (
    delivery: Delivery,
    instance: SourceInstance<GithubSettings>
): Option.Option<string> =>
    delivery.event !== "pull_request"
        ? Option.none()
        : Schema.decodeUnknownOption(PullRequestEvent)(delivery.body).pipe(
              Option.filter(
                  (event) =>
                      event.action === "reopened" &&
                      accepted(instance.settings, event.repository.full_name)
              ),
              Option.map(
                  (event) =>
                      `${instance.id}:${issueAddress(event.repository.full_name, event.pull_request.number)}`
              )
          );

/** A pull request that closed: its Thread, how it ended, and when (dsh `threadClosed`). */
export const pullClosed = (
    delivery: Delivery,
    instance: SourceInstance<GithubSettings>
): Option.Option<ThreadClose> =>
    delivery.event !== "pull_request"
        ? Option.none()
        : Schema.decodeUnknownOption(PullRequestEvent)(delivery.body).pipe(
              Option.filter(
                  (event) =>
                      event.action === "closed" &&
                      accepted(instance.settings, event.repository.full_name)
              ),
              Option.map((event) => ({
                  threadKey: `${instance.id}:${issueAddress(event.repository.full_name, event.pull_request.number)}`,
                  outcome:
                      event.pull_request.merged === true ? "merged" : "closed",
                  at: event.pull_request.closed_at ?? new Date().toISOString(),
              }))
          );
