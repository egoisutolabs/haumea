// Tests of the GitHub Source kind: webhook events to Triggers, the signature, and comments with both auths.
import { createHmac, createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Ref, Result } from "effect";
import {
    FetchHttpClient,
    HttpClient,
    HttpClientResponse,
    HttpRouter,
} from "effect/http";
import { approvalFromText } from "@haumea/core/plugin";
import type { Trigger } from "@haumea/core/plugin";
import type { OutboundMessage } from "@haumea/core/plugin";
import {
    appJwt,
    conclusionSignal,
    type Delivery,
    GithubKind,
    type GithubSettings,
    marker,
    readMention,
    refused,
    toTrigger,
    validSignature,
    pullClosed,
    pullReopened,
} from "../src/index.ts";
import { MAX_BODY_BYTES } from "@haumea/core/plugin";
import { collectingInbox } from "@haumea/core/plugin";

const settings: GithubSettings = {
    webhookSecret: "s",
    auth: { type: "token", token: "pat" },
    login: "haumea-bot",
    repos: ["acme/api"],
};

const gh = { id: "gh", settings };

const repository = { full_name: "acme/api" };

const comment = (body: string, login = "alice", patch = {}): Delivery => ({
    event: "issue_comment",
    body: {
        action: "created",
        issue: {
            number: 12,
            title: "CI is red",
            body: null,
            html_url: "https://github.com/acme/api/issues/12",
        },
        comment: {
            id: 901,
            body,
            html_url: "https://github.com/acme/api/issues/12#c901",
            created_at: "2026-11-06T10:00:00Z",
        },
        repository,
        sender: { login, type: "User" },
        ...patch,
    },
});

const run = (
    conclusion: string,
    prs: ReadonlyArray<number> = []
): Delivery => ({
    event: "workflow_run",
    body: {
        action: "completed",
        workflow_run: {
            id: 5501,
            name: "CI",
            workflow_id: 77,
            head_branch: "main",
            head_sha: "abcdef1234567",
            run_attempt: 2,
            conclusion,
            html_url: "https://github.com/acme/api/actions/runs/5501",
            updated_at: "2026-11-06T10:05:00Z",
            pull_requests: prs.map((number) => ({ number })),
        },
        repository,
    },
});

const trigger = (delivery: Delivery, instance = gh) =>
    Option.getOrThrow(toTrigger(delivery, instance));

describe("GitHub comments", () => {
    it("translates a mention into an addressed Trigger on the issue's Thread, without the mention", () => {
        const result = trigger(comment("@haumea-bot why is CI red on main?"));

        expect(result).toMatchObject({
            id: "gh:comment:901",
            threads: ["gh:acme/api#12"],
            addressed: "mention",
            text: "why is CI red on main?",
            actor: { source: "gh", id: "alice", human: true },
            scope: { row: "acme/api", observed: true },
            channels: [{ source: "gh", address: "acme/api#12" }],
            meta: { repo: "acme/api", issue: "12" },
        });
    });

    it("reads a comment without the mention as unaddressed, and a mention of a longer name as none", () => {
        expect(trigger(comment("looks fine")).addressed).toBeUndefined();
        expect(readMention("@haumea-bot-2 hi", "haumea-bot").mentioned).toBe(
            false
        );
        expect(readMention("cc @Haumea-Bot.", "haumea-bot")).toEqual({
            mentioned: true,
            text: "cc .",
        });
    });

    it("addresses an App by its slug, without [bot]", () => {
        const app = {
            id: "gh",
            settings: { ...settings, login: "haumea[bot]" },
        };

        expect(trigger(comment("@haumea hi"), app).addressed).toBe("mention");
        expect(
            Option.isNone(toTrigger(comment("hi", "haumea[bot]"), app))
        ).toBe(true);
    });

    it("drops haumea's own comments and other repositories, and marks bots as not human", () => {
        expect(Option.isNone(toTrigger(comment("x", "haumea-bot"), gh))).toBe(
            true
        );
        expect(
            Option.isNone(
                toTrigger(
                    comment("x", "alice", {
                        repository: { full_name: "acme/web" },
                    }),
                    gh
                )
            )
        ).toBe(true);
        expect(trigger(comment("x", "dependabot[bot]")).actor.human).toBe(
            false
        );
    });

    it("marks a comment on a pull request with meta.pr", () => {
        const delivery = comment("@haumea-bot look", "alice", {
            issue: {
                number: 30,
                title: "Fix",
                html_url: "u",
                pull_request: { url: "x" },
            },
        });

        expect(trigger(delivery).meta).toMatchObject({
            pr: "30",
        });
    });

    it("carries an approval answer as text the Engine reads", () => {
        const result = trigger(comment("@haumea-bot approve k-1:c1"));

        expect(approvalFromText(result.text)).toEqual({
            approvalId: "k-1:c1",
            verdict: "approve",
        });
    });

    it("reads an edited comment as a new message with the new words, and a submitted review with its verdict", () => {
        const first = trigger(comment("please look"));

        const edit = (at: string) =>
            trigger({
                event: "issue_comment",
                body: {
                    ...Object(comment("please fix the build").body),
                    action: "edited",
                    comment: {
                        ...Object(
                            Object(comment("please fix the build").body).comment
                        ),
                        updated_at: at,
                    },
                },
            });

        const edited = edit("2026-11-06T10:00:00Z");

        expect(edited.id).not.toBe(first.id);
        expect(edited.text).toContain("(edited) ");
        expect(edited.text).toContain("please fix the build");
        expect(edited.at).toBe("2026-11-06T10:00:00Z");
        // A second delivery of one edit is the same event; a second edit is another.
        expect(edit("2026-11-06T10:00:00Z").id).toBe(edited.id);
        expect(edit("2026-11-06T11:00:00Z").id).not.toBe(edited.id);

        const reviewed = (state: string, body: string | null): Delivery => ({
            event: "pull_request_review",
            body: {
                action: "submitted",
                pull_request: { number: 31 },
                review: {
                    id: 9001,
                    state,
                    body,
                    html_url: "u",
                    submitted_at: "2026-11-06T12:00:00Z",
                },
                repository,
                sender: { login: "alice" },
            },
        });

        // An approval with no words is still a message.
        expect(trigger(reviewed("approved", null))).toMatchObject({
            id: "gh:review:9001",
            threads: ["gh:acme/api#31"],
            text: "Approved this pull request.",
        });
        expect(trigger(reviewed("changes_requested", "Rename it.")).text).toBe(
            "Requested changes on this pull request.\n\nRename it."
        );
        // A plain review without words: its line comments carry the text.
        expect(Option.isNone(toTrigger(reviewed("commented", ""), gh))).toBe(
            true
        );
    });

    it("ignores a deleted comment and events it does not read", () => {
        expect(
            Option.isNone(
                toTrigger(comment("x", "alice", { action: "deleted" }), gh)
            )
        ).toBe(true);
        expect(Option.isNone(toTrigger({ event: "ping", body: {} }, gh))).toBe(
            true
        );
        expect(
            Option.isNone(toTrigger({ event: "issue_comment", body: {} }, gh))
        ).toBe(true);
    });
});

describe("GitHub issues and pull requests", () => {
    const issue = (
        action: string,
        assignee = "nobody",
        updated = "2026-11-06T09:00:00Z"
    ): Delivery => ({
        event: "issues",
        body: {
            action,
            assignee: { login: assignee },
            issue: {
                id: 4001,
                number: 13,
                title: "Restart the api job",
                body: "@haumea-bot please",
                html_url: "u",
                created_at: "2026-11-06T09:00:00Z",
                updated_at: updated,
            },
            repository,
            sender: { login: "alice" },
        },
    });

    it("reads an opened issue as its first message, title and body", () => {
        expect(trigger(issue("opened"))).toMatchObject({
            id: "gh:issue:4001:opened",
            threads: ["gh:acme/api#13"],
            addressed: "mention",
            text: "Restart the api job\n\nplease",
        });
    });

    it("reads an issue assigned to haumea as direct, and one assigned to another person as nothing", () => {
        expect(trigger(issue("assigned", "haumea-bot")).addressed).toBe(
            "direct"
        );
        expect(Option.isNone(toTrigger(issue("assigned", "bob"), gh))).toBe(
            true
        );
    });

    it("reads a second assignment of the same issue as a new event, and a second delivery of one as the same", () => {
        const first = trigger(issue("assigned", "haumea-bot"));
        const again = trigger(issue("assigned", "haumea-bot"));

        const later = trigger(
            issue("assigned", "haumea-bot", "2026-11-07T10:00:00Z")
        );

        expect(again.id).toBe(first.id);
        expect(later.id).not.toBe(first.id);
        expect(later.at).toBe("2026-11-07T10:00:00Z");
    });

    it("reads an opened pull request on its own Thread", () => {
        const result = trigger({
            event: "pull_request",
            body: {
                action: "opened",
                pull_request: {
                    id: 7001,
                    number: 31,
                    title: "Bump",
                    body: "",
                    html_url: "u",
                    created_at: "2026-11-06T09:00:00Z",
                },
                repository,
                sender: { login: "alice" },
            },
        });

        expect(result.threads).toEqual(["gh:acme/api#31"]);
        expect(result.meta).toMatchObject({ pr: "31" });
        expect(result.text).toBe("Bump");
    });
});

describe("GitHub bindings", () => {
    it("binds a pull request's conversation to the Ticket opened on it, and no issue or run", () => {
        const loaded = Effect.runSync(GithubKind.load("gh", settings));
        const binds = Option.getOrThrow(Option.fromNullishOr(loaded.binds));

        const pr = trigger({
            event: "pull_request",
            body: {
                action: "opened",
                pull_request: {
                    id: 7001,
                    number: 31,
                    title: "Bump",
                    body: "",
                    html_url: "u",
                    created_at: "2026-11-06T09:00:00Z",
                },
                repository,
                sender: { login: "alice" },
            },
        });

        expect(binds(pr)).toBe("gh:acme/api#31");
        expect(binds(trigger(run("failure", [31])))).toBeUndefined();
        expect(binds(trigger(comment("hello")))).toBeUndefined();
    });
});

describe("GitHub pull request closes", () => {
    it("reads a merged or closed pull request as the close of its Thread, not a Trigger", () => {
        const closed = (merged: boolean) => ({
            event: "pull_request",
            body: {
                action: "closed",
                pull_request: {
                    id: 7001,
                    number: 31,
                    title: "Bump",
                    body: "",
                    html_url: "u",
                    created_at: "2026-11-06T09:00:00Z",
                    merged,
                    closed_at: "2026-11-09T12:00:00Z",
                },
                repository,
                sender: { login: "alice" },
            },
        });

        expect(Option.getOrThrow(pullClosed(closed(true), gh))).toEqual({
            threadKey: "gh:acme/api#31",
            outcome: "merged",
            at: "2026-11-09T12:00:00Z",
        });
        expect(Option.getOrThrow(pullClosed(closed(false), gh)).outcome).toBe(
            "closed"
        );
        expect(Option.isNone(toTrigger(closed(true), gh))).toBe(true);

        // A pull request that a person opened again: its Thread is open again, and that is no close.
        const again: Delivery = {
            event: "pull_request",
            body: { ...Object(closed(false).body), action: "reopened" },
        };

        expect(Option.getOrThrow(pullReopened(again, gh))).toBe(
            "gh:acme/api#31"
        );
        expect(Option.isNone(pullClosed(again, gh))).toBe(true);
        expect(Option.isNone(pullReopened(closed(true), gh))).toBe(true);
    });
});

describe("GitHub workflow runs", () => {
    it("reads a failed run as a senderless failing event on the workflow's branch Thread", () => {
        expect(trigger(run("failure"))).toMatchObject({
            id: "gh:run:5501:2",
            threads: ["gh:acme/api:workflow:77@main"],
            actor: { id: "", human: false },
            scope: { row: "ci", observed: true },
            signal: "failing",
            channels: [],
            text: "[failure] CI on main (abcdef1)\nhttps://github.com/acme/api/actions/runs/5501",
        });
    });

    it("puts a run of one pull request on its Thread too, and answers there", () => {
        const result = trigger(run("success", [31]));

        expect(result.signal).toBe("recovered");
        expect(result.threads).toEqual([
            "gh:acme/api:workflow:77@main",
            "gh:acme/api#31",
        ]);
        expect(result.channels).toEqual([
            { source: "gh", address: "acme/api#31" },
        ]);
    });

    it("answers a run without a pull request where notify says, such as a Teams conversation", () => {
        const notified = {
            id: "gh",
            settings: {
                ...settings,
                notify: { source: "ops", address: "teams-room" },
            },
        };

        expect(trigger(run("failure"), notified).channels).toEqual([
            { source: "ops", address: "teams-room" },
        ]);
    });

    it("gives a cancelled or skipped run no signal", () => {
        expect(conclusionSignal("cancelled")).toBeUndefined();
        expect(conclusionSignal("skipped")).toBeUndefined();
        expect(conclusionSignal("timed_out")).toBe("failing");
        expect(trigger(run("cancelled")).signal).toBeUndefined();
    });
});

describe("GitHub line comments and checks of other apps", () => {
    const line = (body: string, login = "alice"): Delivery => ({
        event: "pull_request_review_comment",
        body: {
            action: "created",
            pull_request: { number: 15 },
            comment: {
                id: 77,
                body,
                path: "src/pool.ts",
                line: 42,
                html_url: "https://github.com/acme/api/pull/15#r77",
                created_at: "2026-11-06T10:00:00Z",
            },
            repository,
            sender: { login, type: "User" },
        },
    });

    const check = (
        conclusion: string,
        app = "jenkins",
        prs: ReadonlyArray<number> = [15]
    ): Delivery => ({
        event: "check_run",
        body: {
            action: "completed",
            check_run: {
                id: 5001,
                name: "integration-tests",
                head_sha: "9f3c2ab1234567",
                conclusion,
                html_url: "https://ci.example/job/5001",
                completed_at: "2026-11-06T10:05:00Z",
                app: { slug: app },
                check_suite: { head_branch: "fix-pool" },
                pull_requests: prs.map((number) => ({ number })),
            },
            repository,
        },
    });

    it("reads a comment on a line of a diff as a message on the pull request, with the file and the line", () => {
        const trigger = Option.getOrThrow(
            toTrigger(line("@haumea-bot why 20 here?"), gh)
        );

        expect(trigger).toMatchObject({
            id: "gh:review-comment:77",
            threads: ["gh:acme/api#15"],
            addressed: "mention",
            channels: [{ source: "gh", address: "acme/api#15" }],
            meta: { repo: "acme/api", pr: "15" },
        });
        expect(trigger.text).toContain("On src/pool.ts:42:");
        expect(trigger.text).toContain("why 20 here?");
        expect(trigger.actor).toMatchObject({ id: "alice", human: true });

        // Its own line comments, and a comment that was only edited, are not messages.
        expect(Option.isNone(toTrigger(line("done", "haumea-bot"), gh))).toBe(
            true
        );
    });

    it("reads a finished check of another app as an event on the check's Thread and the pull request's", () => {
        const failed = Option.getOrThrow(toTrigger(check("failure"), gh));

        expect(failed).toMatchObject({
            id: "gh:check:5001",
            threads: [
                "gh:acme/api:check:integration-tests@fix-pool",
                "gh:acme/api#15",
            ],
            signal: "failing",
            channels: [{ source: "gh", address: "acme/api#15" }],
            meta: {
                sha: "9f3c2ab1234567",
                check: "integration-tests",
                pr: "15",
            },
        });
        expect(failed.actor).toMatchObject({ human: false, name: "jenkins" });
        expect(failed.text).toBe(
            "[failure] integration-tests on fix-pool (9f3c2ab)\nhttps://ci.example/job/5001"
        );
        expect(Option.getOrThrow(toTrigger(check("success"), gh)).signal).toBe(
            "recovered"
        );

        // A job of GitHub Actions comes as a check run too: its workflow run already reports it.
        expect(
            Option.isNone(toTrigger(check("failure", "github-actions"), gh))
        ).toBe(true);
    });
});

describe("GitHub webhook signature", () => {
    it("accepts the HMAC of the raw body, and nothing else", () => {
        const body = '{"zen":"hi"}';

        const signature = `sha256=${createHmac("sha256", "s").update(body).digest("hex")}`;

        expect(validSignature("s", body, signature)).toBe(true);
        expect(validSignature("s", `${body} `, signature)).toBe(false);
        expect(validSignature("other", body, signature)).toBe(false);
        expect(validSignature("s", body, "")).toBe(false);

        // The HMAC of an empty secret is one that anyone can compute.
        const unsigned = `sha256=${createHmac("sha256", "").update(body).digest("hex")}`;

        expect(validSignature("", body, unsigned)).toBe(false);
    });
});

describe("GitHub refusals", () => {
    it("parks a refused comment, and retries timeouts and rate limits", () => {
        expect(refused(410)).toBe(true);
        expect(refused(422)).toBe(true);
        // A permission or a token can be put right while the message waits (dsh): these are tried again.
        expect(refused(404)).toBe(false);
        expect(refused(403)).toBe(false);
        expect(refused(401)).toBe(false);
        expect(refused(429)).toBe(false);
        expect(refused(502)).toBe(false);
    });
});

describe("GitHub App JWT", () => {
    it("signs RS256 with the App id, back-dated a minute, valid nine", () => {
        const { privateKey, publicKey } = generateKeyPairSync("rsa", {
            modulusLength: 2048,
        });

        const pem = privateKey
            .export({ type: "pkcs1", format: "pem" })
            .toString()
            .replace(/\n/g, "\\n");

        const jwt = appJwt("123", pem, 1_000_000);
        const [header = "", claims = "", signature = ""] = jwt.split(".");

        expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual(
            { iat: 999_940, exp: 1_000_540, iss: "123" }
        );
        expect(
            createVerify("RSA-SHA256")
                .update(`${header}.${claims}`)
                .verify(publicKey, signature, "base64url")
        ).toBe(true);
    });
});

interface Sent {
    readonly url: string;
    readonly authorization: string;
    readonly body: string;
}

const OWN = "haumea-bot";

/** The `since` of the fake API's last read of comments. */
const read = { since: "" };

/** In a fake comment: what stands between its text and the login of an author other than haumea. */
const BY = "\u0000by:";

/** A fake GitHub API: it records each request, and answers token requests and comments. */
const fakeApi = (
    log: Ref.Ref<ReadonlyArray<Sent>>,
    commentStatus = 201,
    existing: ReadonlyArray<string> = []
) =>
    Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
            Effect.gen(function* () {
                const body =
                    "body" in request.body &&
                    request.body.body instanceof Uint8Array
                        ? new TextDecoder().decode(request.body.body)
                        : "";

                // The sender first reads the issue's comments, to see whether its message is there already.
                // As GitHub does, it gives them a page of 100 at a time.
                if (request.method === "GET") {
                    const asked = new Map(request.urlParams.params);
                    const page = Number(asked.get("page") ?? "1");

                    read.since = String(asked.get("since") ?? "");

                    return HttpClientResponse.fromWeb(
                        request,
                        new Response(
                            JSON.stringify(
                                existing
                                    .slice((page - 1) * 100, page * 100)
                                    // A comment is haumea's own, unless the test names another author.
                                    .map((text) => {
                                        const [body = "", login = OWN] =
                                            text.split(BY);

                                        return { body, user: { login } };
                                    })
                            ),
                            { headers: { "content-type": "application/json" } }
                        )
                    );
                }

                yield* Ref.update(log, (all) => [
                    ...all,
                    {
                        url: request.url,
                        authorization: request.headers["authorization"] ?? "",
                        body,
                    },
                ]);

                const answer = request.url.endsWith("/access_tokens")
                    ? new Response(
                          JSON.stringify({
                              token: "installation-token",
                              expires_at: "2999-01-01T00:00:00Z",
                          }),
                          { status: 201 }
                      )
                    : new Response("{}", { status: commentStatus });

                return HttpClientResponse.fromWeb(request, answer);
            })
        )
    );

const message: OutboundMessage = {
    id: "m-1",
    channel: { source: "gh", address: "acme/api#12" },
    text: "CI is green again.",
    purpose: "result",
};

const sendAll = (
    raw: GithubSettings,
    messages: ReadonlyArray<OutboundMessage>,
    commentStatus?: number,
    existing: ReadonlyArray<string> = []
) =>
    Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<Sent>>([]);
        const loaded = yield* GithubKind.load("gh", raw);

        const results = yield* Effect.scoped(
            Effect.gen(function* () {
                const sender = yield* Option.getOrThrow(
                    Option.fromNullishOr(loaded.channel)
                );

                return yield* Effect.forEach(messages, (item) =>
                    sender.send(item).pipe(Effect.result)
                );
            })
        ).pipe(Effect.provide(fakeApi(log, commentStatus, existing)));

        return { results, sent: yield* Ref.get(log) };
    });

describe("GitHub comments out", () => {
    it.effect(
        "does not post a message a second time when a comment with its marker is on the issue already",
        () =>
            Effect.gen(function* () {
                // The state after a crash between the post and the outbox's mark: the comment is there.
                const { results, sent } = yield* sendAll(
                    settings,
                    [message],
                    201,
                    [
                        "an older comment",
                        `CI is green again.\n\n${marker("m-1")}`,
                    ]
                );

                expect(results.map(Result.isSuccess)).toEqual([true]);
                expect(sent).toEqual([]);

                // Another message's marker is not this one's.
                const other = yield* sendAll(settings, [message], 201, [
                    `something else\n\n${marker("m-2")}`,
                ]);

                expect(other.sent).toHaveLength(1);

                // A busy conversation: the comment is past the first page of 100.
                const busy = yield* sendAll(settings, [message], 201, [
                    ...Array.from({ length: 130 }, (_, n) => `comment ${n}`),
                    `CI is green again.\n\n${marker("m-1")}`,
                ]);

                expect(busy.sent).toEqual([]);

                // Another account wrote the marker: that proves nothing, and the message goes out.
                const forged = yield* sendAll(settings, [message], 201, [
                    `${marker("m-1")}${BY}mallory`,
                ]);

                expect(forged.sent).toHaveLength(1);

                // More comments than the look-back reads: nobody knows, so nothing is posted, and it is tried again.
                const crowded = yield* sendAll(
                    settings,
                    [message],
                    201,
                    Array.from({ length: 1000 }, (_, n) => `comment ${n}`)
                );

                // A message stored days ago, sent again after a long stop: the look-back starts at its own time.
                yield* sendAll(
                    settings,
                    [{ ...message, storedAt: "2026-11-01T10:00:00.000Z" }],
                    201
                );
                expect(read.since).toBe("2026-11-01T09:55:00.000Z");

                expect(crowded.sent).toEqual([]);
                expect(crowded.results.map(Result.isFailure)).toEqual([true]);
            })
    );

    it.effect(
        "posts a comment with a personal token and the message marker",
        () =>
            Effect.gen(function* () {
                const { sent } = yield* sendAll(settings, [message]);

                expect(sent).toEqual([
                    {
                        url: "https://api.github.com/repos/acme/api/issues/12/comments",
                        authorization: "Bearer pat",
                        body: JSON.stringify({
                            body: `CI is green again.\n\n${marker("m-1")}`,
                        }),
                    },
                ]);
            })
    );

    it.effect("gets one installation token for an App, and reuses it", () =>
        Effect.gen(function* () {
            const { privateKey } = generateKeyPairSync("rsa", {
                modulusLength: 2048,
            });

            const app: GithubSettings = {
                ...settings,
                login: "haumea[bot]",
                auth: {
                    type: "app",
                    appId: "123",
                    privateKey: privateKey
                        .export({ type: "pkcs1", format: "pem" })
                        .toString(),
                    installationId: "456",
                },
            };

            const { sent } = yield* sendAll(app, [message, message]);

            expect(sent.map((item) => item.url)).toEqual([
                "https://api.github.com/app/installations/456/access_tokens",
                "https://api.github.com/repos/acme/api/issues/12/comments",
                "https://api.github.com/repos/acme/api/issues/12/comments",
            ]);
            expect(sent[0]?.authorization).toMatch(/^Bearer ey/);
            expect(sent[1]?.authorization).toBe("Bearer installation-token");
            expect(sent[2]?.authorization).toBe("Bearer installation-token");
        })
    );

    it.effect(
        "parks a comment that GitHub refuses, and one to an address that is not an issue",
        () =>
            Effect.gen(function* () {
                const { results } = yield* sendAll(
                    settings,
                    [
                        message,
                        {
                            ...message,
                            channel: { source: "gh", address: "acme/api" },
                        },
                    ],
                    422
                );

                expect(JSON.stringify(results)).toMatch(
                    /"rejected":true.*"rejected":true/s
                );

                // "Not found" can be an app that is not installed yet: the comment waits and is tried again.
                const waiting = yield* sendAll(settings, [message], 404);

                expect(JSON.stringify(waiting.results)).toContain(
                    '"rejected":false'
                );
            })
    );
});

describe("GitHub webhook route", () => {
    const post = async (
        event: string,
        body: string,
        signature: string
    ): Promise<{ status: number; admitted: ReadonlyArray<Trigger> }> => {
        const admitted: Array<Trigger> = [];
        const loaded = await Effect.runPromise(GithubKind.load("gh", settings));

        const routes = Option.getOrThrow(Option.fromNullishOr(loaded.routes));

        const { handler, dispose } = HttpRouter.toWebHandler(
            routes.pipe(
                Layer.provide(
                    Layer.mergeAll(
                        collectingInbox(admitted),
                        FetchHttpClient.layer
                    )
                )
            ),
            { disableLogger: true }
        );

        const response = await handler(
            new Request("http://haumea/sources/gh", {
                method: "POST",
                headers: {
                    "x-github-event": event,
                    "x-hub-signature-256": signature,
                },
                body,
            })
        );

        lastBody = await response.text();

        await dispose();

        return { status: response.status, admitted };
    };

    /** The body of the last answer, for the tests of what a refused sender is told. */
    let lastBody = "";

    const sign = (body: string) =>
        `sha256=${createHmac("sha256", "s").update(body).digest("hex")}`;

    it("stores a signed comment before it answers 202", async () => {
        const body = JSON.stringify(comment("@haumea-bot hi").body);
        const result = await post("issue_comment", body, sign(body));

        expect(result.status).toBe(202);
        expect(result.admitted.map((item) => item.id)).toEqual([
            "gh:comment:901",
        ]);
    });

    it("does not take a body over the limit, whatever its signature", async () => {
        const body = JSON.stringify({
            event: comment("@haumea-bot hi").body,
            padding: "x".repeat(MAX_BODY_BYTES + 10),
        });

        const result = await post("issue_comment", body, sign(body));

        expect(result.status).not.toBe(202);
        expect(result.admitted).toEqual([]);
    });

    it("tells a refused sender one general sentence as JSON", async () => {
        const body = JSON.stringify(comment("@haumea-bot hi").body);

        await post("issue_comment", body, sign(`${body} `));
        expect(lastBody).toBe(
            '{"error":"The request did not carry the right secret."}'
        );

        expect(await post("issue_comment", "a=form", sign("a=form"))).toEqual({
            status: 400,
            admitted: [],
        });
        expect(lastBody).toBe('{"error":"The body is not JSON."}');
    });

    it("refuses a bad signature with 401, and answers 204 to an event it does not read", async () => {
        const body = JSON.stringify(comment("@haumea-bot hi").body);

        expect(
            await post("issue_comment", body, sign(`${body} `))
        ).toMatchObject({ status: 401, admitted: [] });
        expect(
            await post("ping", '{"zen":"hi"}', sign('{"zen":"hi"}'))
        ).toEqual({ status: 204, admitted: [] });
    });
});
