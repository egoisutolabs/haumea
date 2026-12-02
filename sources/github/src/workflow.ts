// Workflow runs of the GitHub kind: a completed run as a senderless event, and what its conclusion signals.
import type { ChannelRef } from "@haumea/core/plugin";
import type { Signal, Trigger } from "@haumea/core/plugin";
import type { SourceInstance } from "@haumea/core/plugin";
import { issueAddress, workflowThread } from "./address.ts";
import type { WorkflowRunEvent } from "./events.ts";
import { CI_ROW, type GithubSettings } from "./settings.ts";

/** What a workflow run's conclusion says: success recovers; failure, timeout and a failed start fail. */
export const conclusionSignal = (
    conclusion: string | null | undefined
): Signal | undefined => {
    if (conclusion === "success") return "recovered";

    return ["failure", "timed_out", "startup_failure"].includes(
        conclusion ?? ""
    )
        ? "failing"
        : undefined;
};

/** A completed workflow run as a senderless event. */
export const runTrigger = (
    event: typeof WorkflowRunEvent.Type,
    instance: SourceInstance<GithubSettings>
): Trigger => {
    const { id, settings } = instance;
    const run = event.workflow_run;
    const repo = event.repository.full_name;
    const branch = run.head_branch ?? "";
    const name = run.name ?? `workflow ${run.workflow_id}`;
    const conclusion = run.conclusion ?? "unknown";
    const prs = (run.pull_requests ?? []).map((pr) => pr.number);

    const prThreads = prs.map(
        (number) => `${id}:${issueAddress(repo, number)}`
    );

    // A run of one pull request answers there; any other run answers where `notify` says, if anywhere.
    const channels: ReadonlyArray<ChannelRef> =
        prs.length === 1 && prs[0] !== undefined
            ? [{ source: id, address: issueAddress(repo, prs[0]) }]
            : settings.notify === undefined
              ? []
              : [settings.notify];

    const signal = conclusionSignal(run.conclusion);

    const runMeta = {
        repo,
        branch,
        sha: run.head_sha,
        run: String(run.id),
        workflow: String(run.workflow_id),
        url: run.html_url,
    };

    const meta = prs.length === 0 ? runMeta : { ...runMeta, pr: prs.join(",") };

    const trigger: Trigger = {
        id: `${id}:run:${run.id}:${run.run_attempt ?? 1}`,
        source: id,
        threads: [
            `${id}:${workflowThread(repo, run.workflow_id, branch)}`,
            ...prThreads,
        ],
        actor: { source: id, id: "", human: false, name: "GitHub Actions" },
        scope: { row: CI_ROW, observed: true },
        text: `[${conclusion}] ${name} on ${branch} (${run.head_sha.slice(0, 7)})\n${run.html_url}`,
        channels: [...channels],
        meta,
        at: run.updated_at,
    };

    return signal === undefined ? trigger : { ...trigger, signal };
};
