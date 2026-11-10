// Check runs of the GitHub kind: a completed check of an app other than GitHub Actions, as a senderless event.
// The jobs of GitHub Actions also arrive as check runs; their workflow run already reports them (`workflow.ts`).
import type { ChannelRef } from "@haumea/core/plugin";
import type { Trigger } from "@haumea/core/plugin";
import type { SourceInstance } from "@haumea/core/plugin";
import { checkThread, issueAddress } from "./address.ts";
import type { CheckRunEvent } from "./events.ts";
import { CI_ROW, type GithubSettings } from "./settings.ts";
import { conclusionSignal } from "./workflow.ts";

/** The app whose check runs are the jobs of a workflow run. */
const ACTIONS = "github-actions";

/** Whether a check run is one that no workflow run reports. */
export const ownCheck = (event: typeof CheckRunEvent.Type): boolean =>
    event.check_run.app?.slug !== ACTIONS;

/** A completed check run as a senderless event, on the Thread of the check and of each pull request it checked. */
export const checkTrigger = (
    event: typeof CheckRunEvent.Type,
    instance: SourceInstance<GithubSettings>
): Trigger => {
    const { id, settings } = instance;
    const check = event.check_run;
    const repo = event.repository.full_name;
    const branch = check.check_suite?.head_branch ?? "";
    const conclusion = check.conclusion ?? "unknown";
    const prs = (check.pull_requests ?? []).map((pr) => pr.number);
    const url = check.html_url ?? "";

    // A check of one pull request answers there; any other answers where `notify` says, if anywhere.
    const channels: ReadonlyArray<ChannelRef> =
        prs.length === 1 && prs[0] !== undefined
            ? [{ source: id, address: issueAddress(repo, prs[0]) }]
            : settings.notify === undefined
              ? []
              : [settings.notify];

    const checkMeta = {
        repo,
        branch,
        sha: check.head_sha,
        check: check.name,
        url,
    };

    const signal = conclusionSignal(check.conclusion);

    const trigger: Trigger = {
        id: `${id}:check:${check.id}`,
        source: id,
        threads: [
            `${id}:${checkThread(repo, check.name, branch)}`,
            ...prs.map((number) => `${id}:${issueAddress(repo, number)}`),
        ],
        actor: {
            source: id,
            id: "",
            human: false,
            name: check.app?.slug ?? "GitHub checks",
        },
        scope: { row: CI_ROW, observed: true },
        text: `[${conclusion}] ${check.name} on ${branch} (${check.head_sha.slice(0, 7)})\n${url}`,
        channels: [...channels],
        meta:
            prs.length === 0 ? checkMeta : { ...checkMeta, pr: prs.join(",") },
        at: check.completed_at ?? new Date().toISOString(),
    };

    return signal === undefined ? trigger : { ...trigger, signal };
};
