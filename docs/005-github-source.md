# 005 GitHub Source

This document tells what the `github` Source gives, how to set it up, and how to test haumea with only GitHub available.

The `github` Source is one Source of haumea, next to Teams, Datadog and the webhooks. It gives three things:

1. **Events:** a GitHub Actions run that completes. A failed run can start a triage Ticket by a rule, as a Datadog alert does.
2. **Confirmation:** a run's conclusion is a signal. A Ticket that fixed something waits on the workflow's Thread, and a green run confirms the fix ([008 Agents at work](008-agents.md), section 3). The request can come from any Source, such as a Teams message.
3. **A second conversation:** comments on issues and pull requests. A person can address haumea there, and approve its calls with a text reply.

The GitHub MCP server gives the tools: read runs, logs, issues and pull requests; rerun or start a workflow after approval.
The kind is described in [009 Sources and tool servers](009-sources.md), section 5. `haumea.example.json` has it with Teams, Datadog and Jenkins.

## 1 How it fits with the other Sources

| Situation                                         | What happens                                                                                                                      |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| A person asks in Teams: "rerun the deploy check"  | The Ticket is on the Teams Thread. The worker reruns the workflow after approval, and waits on the workflow Thread for the result |
| A run on `main` fails, with no pull request       | A senderless event. Its replies go to `notify`, such as the Teams builds channel                                                  |
| A run of a pull request fails                     | The event is also on the pull request's Thread. Its replies go to the pull request                                                |
| A person comments `@haumea ...` on a pull request | A Ticket on the pull request's Thread. Approvals there are text replies                                                           |
| A Datadog alert Ticket finds a bad deploy         | The worker can read the runs and the pull request with the GitHub tools                                                           |

### 1.1 The facts a Trigger carries

The `meta` of a GitHub Trigger, for rule filters (`when.meta`, [002 §2.4](002-policy.md)) and for the agent: a conversation carries `repo`, `issue` or `pr` (the number), and `url`; a workflow run carries `repo`, `branch`, `workflow` (its id), `run`, `conclusion`, `url`, and `pr` (the numbers, comma-separated) when it has pull requests. These keys are a contract of the kind: a change to them is a change to this section.

## 2 Choose how haumea writes to GitHub

| Setup                    | haumea comments as | Use it when                                                          |
| ------------------------ | ------------------ | -------------------------------------------------------------------- |
| A: personal access token | the token's user   | a fast local test, with a second account for haumea                  |
| B: GitHub App            | `<app slug>[bot]`  | a team setup: its own identity, a webhook secret, short-lived tokens |

## 3 Setup A: a personal access token

haumea comments as the token's user.

> **Use a second GitHub account for haumea**, such as `haumea-bot`. haumea drops the comments of its own `login`.
> With your own token, haumea does not see your comments.

1. Make the account, and give it write access to the repositories haumea works on.
2. As that account, make a fine-grained personal access token for only the repositories haumea works on:
    - Issues: read and write.
    - Pull requests: read and write.
    - Actions: read and write (to read logs and rerun workflows).
    - Contents: read. Metadata: read.
3. Make a webhook secret: `openssl rand -hex 32`.
4. Set these variables in `.env`:

    ```sh
    GITHUB_WEBHOOK_SECRET=<the secret>
    GITHUB_TOKEN=<the token>
    GITHUB_BOT_LOGIN=haumea-bot
    GITHUB_MCP_TOKEN=<the same token, or a read-mostly one>
    ```

5. In the Source settings, set `"auth": { "type": "token", "token": "env:GITHUB_TOKEN" }` and `"login": "env:GITHUB_BOT_LOGIN"`.

## 4 Setup B: a GitHub App

haumea comments as `<app slug>[bot]`. People address it as `@<app slug>`. You can use your own account to talk to it.

1. Go to **Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Set:
    - Webhook URL: `https://<host>/sources/<id>` (section 5).
    - Webhook secret: `openssl rand -hex 32`.
    - Repository permissions: Issues read and write, Pull requests read and write, Actions read and write, Contents read, Metadata read.
    - Subscribe to events: Issue comment, Issues, Pull request, Pull request review, Pull request review comment, Workflow run, Check run.
    - Where can this App be installed: only on this account.
3. Make the App. Write down the **App ID**.
4. **Generate a private key**. GitHub downloads a `.pem` file.
5. **Install App** on only the repositories haumea works on. The URL of the installation ends with the **installation id**: `https://github.com/settings/installations/<id>`.
6. Put the key on one line, with `\n` for each newline:

    ```sh
    awk 'NF { sub(/\r/, ""); printf "%s\\n", $0 }' haumea.*.private-key.pem
    ```

7. Set these variables in `.env`:

    ```sh
    GITHUB_APP_WEBHOOK_SECRET=<the secret>
    GITHUB_APP_ID=<the App ID>
    GITHUB_APP_PRIVATE_KEY="<the key on one line>"
    GITHUB_APP_INSTALLATION_ID=<the installation id>
    GITHUB_APP_LOGIN=<app slug>[bot]
    GITHUB_MCP_TOKEN=<a fine-grained token for the repositories haumea works on>
    ```

8. In the Source settings, set `"auth": { "type": "app", ... }` and `"login": "env:GITHUB_APP_LOGIN"`, as `haumea.example.json` does.

The MCP server does not use the App. It takes `GITHUB_MCP_TOKEN`, so the tools act as that token's user.
A rerun or a comment from a tool shows that user, not the App. haumea's own replies show the App.

## 5 Webhooks

haumea listens on `http.port` (3978). GitHub must reach `/sources/<id>`. On a server, use its public URL. On a laptop, use one of these:

| Setup     | How                                                                                                                                                                                                                                                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A (token) | `gh webhook forward --repo=your-org/your-repo --events=issue_comment,issues,pull_request,pull_request_review,pull_request_review_comment,workflow_run,check_run --url=http://localhost:3978/sources/github --secret=$GITHUB_WEBHOOK_SECRET` (the `gh-webhook` extension). It makes the repository webhook for you while it runs |
| A or B    | A tunnel, such as `cloudflared tunnel --url http://localhost:3978`. Use its URL as the webhook URL                                                                                                                                                                                                                              |

For setup A with a tunnel, make the repository webhook yourself: **Settings → Webhooks → Add webhook**, content type `application/json`, the secret, and the seven events of the `gh webhook forward` line above.

Do not use a relay that changes the body. The signature is over the exact bytes; a changed body gets `401`.

## 6 Check the deliveries

In **Settings → Webhooks** (setup A) or in the App's **Advanced** tab (setup B), **Recent Deliveries** shows the answer of each delivery:

| Answer | Meaning                                                                          |
| ------ | -------------------------------------------------------------------------------- |
| `202`  | haumea stored the Trigger                                                        |
| `204`  | an event or action that haumea does not read, such as `ping`, or its own comment |
| `401`  | the signature is wrong: check the secret                                         |
| `400`  | the body is not JSON: set the content type `application/json`                    |

The MCP tools have the names `github_<tool>`. Check the names on the first run, and change `policy.tools` if necessary.
Each tool needs a tool rule: there is no default tier, so a tool that no rule names does not run ([002 Policy](002-policy.md), section 4). At start, haumea logs the connected tools that no rule names.

## 7 Test with only GitHub available

Use this when a machine has GitHub but not the other systems, such as no Datadog, Jira or Teams tenant.
It tests the core with real events: Tickets, the gate, Approvals, the verifying state, redelivery and the restart rule.
It does not test the Teams, Datadog, Jira or Jenkins parts. Test those when the systems are available.

`haumea.github-test.example.json` is this test config. It has the GitHub Source two times, `github` (setup A) and `github-app` (setup B, off), the GitHub MCP server, and replies on an issue of the test repository in place of Teams.
Copy it to `haumea.github-test.json`. Change `your-org/haumea-sandbox` and `your-github-login`.
An allowed person of a GitHub Source is a login: `haumea policy allow <source> <login>`, with the login as in `github.com/<login>` and without `@`. Every setting of the kind is in [009](009-sources.md), section 3.2. GitHub lets a person rename their account, and the old login is then free for another account: when a listed person renames, replace their entry in the Policy, or the new holder of the old login is allowed.
To use setup B, set `"enabled": false` on `github`, and remove it from `github-app`. The variables of the Source that is off must still have a value, because the config reads them.

### 7.1 Prepare a test repository

1. Make a **private** repository, such as `your-org/haumea-sandbox`. haumea writes comments there.
2. Add a workflow that you can make fail or pass:

    ```yaml
    # .github/workflows/ci.yml
    name: CI
    on: [push, workflow_dispatch]
    jobs:
        test:
            runs-on: ubuntu-latest
            steps:
                - uses: actions/checkout@v4
                - run: test ! -f FAIL || (echo "FAIL is present"; exit 1)
    ```

    Add a file `FAIL` to make CI red. Remove it to make CI green.

3. Open one issue, such as `#1 haumea notices`. Runs without a pull request report there (`notify`).
4. Get a model endpoint: LiteLLM, or another OpenAI-compatible API (README, "Try it in a terminal").
5. Install Docker. The config starts the GitHub MCP server as a container.

### 7.2 Start

```sh
HAUMEA_CONFIG=haumea.github-test.json node apps/cli/bin/haumea.mjs serve
```

### 7.3 What to test

Keep `policy.mode` at `observe` first. Then try `auto` for the rule `failed-ci`.

| #   | Do this                                                                                                             | Expect                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Comment `@haumea-bot hi` on an issue                                                                                | A short reply (`chat`). No Ticket                                                                                                             |
| 2   | Comment `@haumea-bot why did the last CI run on main fail?`                                                         | An acknowledgement, tool calls, then a result that names the run it read                                                                      |
| 3   | Comment without the mention, as a person who is not allowed                                                         | Nothing. The Decision is recorded                                                                                                             |
| 4   | Push `FAIL` to main, with no request                                                                                | A failed run event. In `auto`, a triage on issue `#1` by the rule `failed-ci`                                                                 |
| 5   | With `FAIL` on main, comment `@haumea-bot rerun the failed CI on main, and tell me when it is green`                | An approval request for the rerun. Reply `approve <id>`. Then a result that waits for CI. The run fails again: haumea works again and says so |
| 6   | Delete `FAIL` in a commit with `[skip ci]`. Comment `@haumea-bot run the CI workflow on main and confirm it passes` | An approval for the dispatch, a result that waits for CI, then "Confirmed" when the run passes. The Ticket ends                               |
| 7   | Reply `approve <id>` from an account that is not allowed                                                            | The call does not run                                                                                                                         |
| 8   | **Redeliver** a delivery from Recent Deliveries                                                                     | `202`, and no second Ticket or reply                                                                                                          |
| 9   | Stop haumea during a tool call, and start it again                                                                  | The restart rule applies. A write is not done two times                                                                                       |
| 10  | Open an issue assigned to haumea's account (setup A)                                                                | A Ticket from the issue body (`direct`)                                                                                                       |

Write down each finding with the number of its row.

## 8 Limits

- A comment on a line of a pull request's diff (`pull_request_review_comment`) is a message on the pull request's Thread; its text starts with the file and the line. A reply to it is an ordinary comment on the pull request, not a reply in the review thread.
- A finished check of an app other than GitHub Actions (`check_run`, such as a Jenkins or SonarQube check) is an event like a workflow run, on the Thread `<repo>:check:<name>@<branch>` and on the Thread of each pull request it checked, with `meta.check`. The jobs of GitHub Actions also arrive as check runs and are not read: their workflow run reports them. Both events need the webhook to send them.
- A comment that a person edits is a new message with the new words, marked `(edited)`. A submitted review (`pull_request_review`) is a message with its verdict (approved, or changes requested) and its words; a plain review without words is none, as its line comments arrive by themselves.
- GitHub's answers 401, 403 and 404 to a comment are tried again: a token, an installation or a permission can be put right while the message waits. Only an answer that the request itself is wrong, or that the target is gone (400, 410, 422), parks the message.
- A pull request that a person opens again (`pull_request` `reopened`) tells the Engine that its Thread is open again, so its earlier close is no fact for a Ticket that binds the Thread later.
- Before it posts a comment, the sender reads the comments on the issue since the outbox stored the message (less 5 minutes, for a difference of the clocks), up to 1000 of them. If one of haumea's own comments carries the message's marker (`<!-- haumea:<message id> -->`), the message went out already and is not posted again: this covers a crash between the post and the outbox's record, however long haumea was down. The marker in another account's comment proves nothing. With more than 1000 comments since then the sender cannot tell, posts nothing, and the outbox tries again later.
- In setup B, the MCP tools use a personal token, not the App.
