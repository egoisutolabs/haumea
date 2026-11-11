// The close of a pull request, from its webhook delivery: the Thread that ends, and how.
import { Option, Schema } from "effect";
import type { ThreadClose } from "@haumea/core/plugin";
import type { SourceInstance } from "@haumea/core/plugin";
import { issueAddress } from "./address.ts";
import { type Delivery, PullRequestEvent } from "./events.ts";
import { accepted, type GithubSettings } from "./settings.ts";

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
