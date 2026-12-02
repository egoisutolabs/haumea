// A chat provider that signs its requests, as a simple Source: the signature check reads the host's Clock, the
// event is decoded as an Effect, and the reply goes through the host's HTTP client. "Chatter" is an invented
// provider.
import { type Api, signatureMatches } from "@haumea/core/plugin";
import { Clock, Data, Effect, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

const User = Schema.Struct({
    id: Schema.String,
    name: Schema.optional(Schema.String),
});

const Event = Schema.Struct({
    type: Schema.Literals([
        "url_verification",
        "message",
        "thread_archived",
        "interaction",
    ]),
    challenge: Schema.optional(Schema.String),
    event_id: Schema.optional(Schema.String),
    channel: Schema.optional(Schema.String),
    thread_ts: Schema.optional(Schema.String),
    user: Schema.optional(User),
    text: Schema.optional(Schema.String),
    mentions_bot: Schema.optional(Schema.Boolean),
    // A click on a button: which one, and the id of the Approval it answers.
    action: Schema.optional(Schema.Literals(["approve", "deny"])),
    value: Schema.optional(Schema.String),
});

const ChatterSettings = Schema.Struct({
    signingSecret: Schema.NonEmptyString,
    token: Schema.NonEmptyString,
    botUserId: Schema.String,
    apiUrl: Schema.optionalKey(Schema.String),
});

/** Chatter did not take the message. The outbox tries it again later. */
class ChatterRefused extends Data.TaggedError("ChatterRefused")<{
    readonly message: string;
}> {}

/** How old, or how far ahead, a request's timestamp may be, in seconds. */
const MAX_AGE = 300;

export default function chatterSource(haumea: Api) {
    return haumea.plugin({
        name: "chatter",
        sources: [
            haumea.source({
                kind: "chatter",
                description:
                    "Chatter messages with Chatter's own request signing; replies.",
                settings: ChatterSettings,
                route: { path: "/chatter/<id>/events" },
                // Chatter signs "<timestamp>:<raw body>" and sends "v1=<hex>". An old request is refused.
                verify: (request, settings) =>
                    Effect.gen(function* () {
                        const timestamp =
                            request.headers["x-chatter-timestamp"] ?? "";

                        const signature =
                            request.headers["x-chatter-signature"];

                        const now = (yield* Clock.currentTimeMillis) / 1000;

                        if (signature === undefined)
                            return "The request has no signature.";

                        if (!(Math.abs(now - Number(timestamp)) <= MAX_AGE))
                            return `The timestamp of the request is more than ${MAX_AGE} seconds from now.`;

                        return (
                            signatureMatches({
                                algorithm: "sha256",
                                secret: settings.signingSecret,
                                payload: `${timestamp}:${request.rawBody}`,
                                signature,
                                prefix: "v1=",
                            }) || "The signature does not match."
                        );
                    }),
                rows: {
                    channels: { observed: true },
                    direct: { observed: false },
                },
                receive: (body, settings) =>
                    Effect.gen(function* () {
                        // A body that is no Chatter event is dropped: the Effect answers nothing.
                        const event =
                            yield* Schema.decodeUnknownEffect(Event)(body);

                        if (event.type === "url_verification")
                            return {
                                respond: {
                                    status: 200,
                                    body: { challenge: event.challenge ?? "" },
                                },
                            };

                        // The bot's own messages come back too: drop them.
                        if (
                            event.channel === undefined ||
                            event.user === undefined ||
                            event.user.id === settings.botUserId
                        )
                            return undefined;

                        const thread = `${event.channel}/${event.thread_ts ?? event.event_id}`;

                        if (event.type === "thread_archived")
                            return { closed: thread };

                        // A click on Approve or Deny. The Engine still checks who clicked.
                        if (event.type === "interaction")
                            return event.action === undefined ||
                                event.value === undefined
                                ? undefined
                                : {
                                      approval: {
                                          id: event.value,
                                          verdict: event.action,
                                      },
                                      actor: { ...event.user, human: true },
                                      thread,
                                  };

                        const direct = event.channel.startsWith("D");

                        return {
                            id: event.event_id,
                            thread,
                            text: event.text ?? "",
                            actor: { ...event.user, human: true },
                            row: direct ? "direct" : "channels",
                            addressed: direct
                                ? ("direct" as const)
                                : event.mentions_bot === true
                                  ? ("mention" as const)
                                  : undefined,
                        };
                    }).pipe(
                        Effect.catchTag("SchemaError", () =>
                            Effect.succeed(undefined)
                        )
                    ),
                // `send` draws Approve and Deny itself, so the host adds no "Reply `approve <id>`" line.
                buttons: true,
                maxChars: 3000,
                send: (message, settings) =>
                    Effect.gen(function* () {
                        const http = yield* HttpClient.HttpClient;
                        const [channel, thread_ts] = message.address.split("/");
                        const { approval } = message;

                        const buttons =
                            approval === undefined
                                ? undefined
                                : [
                                      {
                                          label: "Approve",
                                          action: "approve",
                                          value: approval.id,
                                      },
                                      {
                                          label: "Deny",
                                          action: "deny",
                                          value: approval.id,
                                      },
                                  ];

                        const response = yield* http.execute(
                            HttpClientRequest.post(
                                `${settings.apiUrl ?? "https://chatter.example"}/api/chat.post`
                            ).pipe(
                                HttpClientRequest.bearerToken(settings.token),
                                HttpClientRequest.setHeader(
                                    "idempotency-key",
                                    message.idempotencyKey
                                ),
                                HttpClientRequest.bodyJsonUnsafe({
                                    channel,
                                    thread_ts,
                                    text: message.text,
                                    buttons,
                                })
                            )
                        );

                        // A deleted channel never works again: the message parks with this reason.
                        if (response.status === 404 || response.status === 410)
                            return {
                                retry: false as const,
                                reason: `Chatter has no channel ${channel} (${response.status}).`,
                            };

                        // Any other failure is tried again later.
                        if (response.status >= 400)
                            return yield* new ChatterRefused({
                                message: `Chatter answered ${response.status}.`,
                            });

                        return undefined;
                    }),
                notes: "Chatter Thread keys are <id>:<channel>/<thread_ts>. A channel id that starts with D is a direct chat.",
            }),
        ],
    });
}
