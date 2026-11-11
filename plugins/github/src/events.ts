// The GitHub webhook events that haumea reads, as Schemas, and the delivery that carries one.
import { Schema } from "effect";

export const Account = Schema.Struct({
    login: Schema.String,
    type: Schema.optionalKey(Schema.String),
});

const Repository = Schema.Struct({ full_name: Schema.String });

const Issue = Schema.Struct({
    number: Schema.Number,
    title: Schema.String,
    body: Schema.optionalKey(Schema.NullOr(Schema.String)),
    html_url: Schema.String,
    pull_request: Schema.optionalKey(Schema.Unknown),
});

/** The parts of the webhook events that haumea reads. Other events and fields are ignored. */
export const IssueCommentEvent = Schema.Struct({
    action: Schema.String,
    issue: Issue,
    comment: Schema.Struct({
        id: Schema.Number,
        body: Schema.String,
        html_url: Schema.String,
        created_at: Schema.String,
        updated_at: Schema.optionalKey(Schema.String),
    }),
    repository: Repository,
    sender: Account,
});

export const PullRequestEvent = Schema.Struct({
    action: Schema.String,
    pull_request: Schema.Struct({
        id: Schema.Number,
        number: Schema.Number,
        title: Schema.String,
        body: Schema.optionalKey(Schema.NullOr(Schema.String)),
        html_url: Schema.String,
        created_at: Schema.String,
        merged: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
        closed_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
    repository: Repository,
    sender: Account,
});

export const IssuesEvent = Schema.Struct({
    action: Schema.String,
    issue: Schema.Struct({
        ...Issue.fields,
        id: Schema.Number,
        created_at: Schema.String,
        updated_at: Schema.optionalKey(Schema.String),
    }),
    assignee: Schema.optionalKey(Schema.NullOr(Account)),
    repository: Repository,
    sender: Account,
});

export const WorkflowRunEvent = Schema.Struct({
    action: Schema.String,
    workflow_run: Schema.Struct({
        id: Schema.Number,
        name: Schema.optionalKey(Schema.NullOr(Schema.String)),
        workflow_id: Schema.Number,
        head_branch: Schema.optionalKey(Schema.NullOr(Schema.String)),
        head_sha: Schema.String,
        run_attempt: Schema.optionalKey(Schema.Number),
        conclusion: Schema.optionalKey(Schema.NullOr(Schema.String)),
        html_url: Schema.String,
        updated_at: Schema.String,
        pull_requests: Schema.optionalKey(
            Schema.Array(Schema.Struct({ number: Schema.Number }))
        ),
    }),
    repository: Repository,
});

/** A comment on a line of a pull request's diff. */
export const ReviewCommentEvent = Schema.Struct({
    action: Schema.String,
    pull_request: Schema.Struct({ number: Schema.Number }),
    comment: Schema.Struct({
        id: Schema.Number,
        body: Schema.String,
        path: Schema.optionalKey(Schema.String),
        line: Schema.optionalKey(Schema.NullOr(Schema.Number)),
        html_url: Schema.String,
        created_at: Schema.String,
        updated_at: Schema.optionalKey(Schema.String),
    }),
    repository: Repository,
    sender: Account,
});

/** A review of a pull request that a person submitted: an approval, a request for changes, or a comment. */
export const ReviewEvent = Schema.Struct({
    action: Schema.String,
    pull_request: Schema.Struct({ number: Schema.Number }),
    review: Schema.Struct({
        id: Schema.Number,
        state: Schema.String,
        body: Schema.optionalKey(Schema.NullOr(Schema.String)),
        html_url: Schema.String,
        submitted_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
    repository: Repository,
    sender: Account,
});

/** A check of a commit by an app other than GitHub Actions, such as a Jenkins or SonarQube check. */
export const CheckRunEvent = Schema.Struct({
    action: Schema.String,
    check_run: Schema.Struct({
        id: Schema.Number,
        name: Schema.String,
        head_sha: Schema.String,
        conclusion: Schema.optionalKey(Schema.NullOr(Schema.String)),
        html_url: Schema.optionalKey(Schema.NullOr(Schema.String)),
        completed_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
        app: Schema.optionalKey(
            Schema.NullOr(Schema.Struct({ slug: Schema.String }))
        ),
        check_suite: Schema.optionalKey(
            Schema.NullOr(
                Schema.Struct({
                    head_branch: Schema.optionalKey(
                        Schema.NullOr(Schema.String)
                    ),
                })
            )
        ),
        pull_requests: Schema.optionalKey(
            Schema.Array(Schema.Struct({ number: Schema.Number }))
        ),
    }),
    repository: Repository,
});

/** A webhook delivery as haumea sees it: the event name (`X-GitHub-Event`) and the decoded JSON body. */
export interface Delivery {
    readonly event: string;
    readonly body: unknown;
}
