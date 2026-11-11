// Bot Framework activities of the Teams kind: the Schema, the translation into a Trigger, and the Channel address.
import { Option, Schema } from "effect";
import type { ChannelRef } from "@haumea/core/plugin";
import type { Trigger } from "@haumea/core/plugin";
import type { SourceInstance } from "@haumea/core/plugin";
import type { TeamsSettings } from "./settings.ts";

const Account = Schema.Struct({
    id: Schema.String,
    name: Schema.optionalKey(Schema.String),
    aadObjectId: Schema.optionalKey(Schema.String),
    role: Schema.optionalKey(Schema.String),
});

/** The part of a Bot Framework activity that haumea reads. Other fields are ignored. */
export const Activity = Schema.Struct({
    type: Schema.String,
    id: Schema.String,
    timestamp: Schema.optionalKey(Schema.String),
    serviceUrl: Schema.String,
    from: Account,
    recipient: Account,
    conversation: Schema.Struct({
        id: Schema.String,
        conversationType: Schema.optionalKey(Schema.String),
        tenantId: Schema.optionalKey(Schema.String),
    }),
    text: Schema.optionalKey(Schema.String),
    entities: Schema.optionalKey(
        Schema.Array(
            Schema.Struct({
                type: Schema.String,
                mentioned: Schema.optionalKey(Account),
            })
        )
    ),
    channelData: Schema.optionalKey(
        Schema.Struct({
            channel: Schema.optionalKey(Schema.Struct({ id: Schema.String })),
        })
    ),
    /** The data of an Adaptive Card submit, such as an approval answer. */
    value: Schema.optionalKey(
        Schema.Struct({
            haumeaApproval: Schema.String,
            verdict: Schema.Literals(["approve", "deny"]),
        })
    ),
});

export type Activity = typeof Activity.Type;

/**
 * Translate an activity into a Trigger of the instance. Answers `none` for the bot's own messages,
 * for other tenants, and for activities that are not messages.
 */
export const toTrigger = (
    activity: Activity,
    instance: SourceInstance<TeamsSettings>
): Option.Option<Trigger> => {
    const { id, settings } = instance;
    const ownMessage = activity.from.id === activity.recipient.id;
    const otherTenant = activity.conversation.tenantId !== settings.tenantId;

    if (activity.type !== "message" || ownMessage || otherTenant)
        return Option.none();

    const conversation = activity.conversation.id;
    const personal = activity.conversation.conversationType === "personal";

    const row = personal
        ? "direct"
        : (activity.channelData?.channel?.id ??
          conversation.split(";")[0] ??
          conversation);

    const mentioned = (activity.entities ?? []).some(
        (entity) =>
            entity.type === "mention" &&
            entity.mentioned?.id === activity.recipient.id
    );

    const base: Trigger = {
        id: `${id}:${activity.id}`,
        source: id,
        threads: [`${id}:${conversation}`],
        actor: {
            source: id,
            id: activity.from.aadObjectId ?? activity.from.id,
            human: activity.from.role !== "bot",
            name: activity.from.name ?? activity.from.id,
        },
        scope: { row, observed: (settings.observedRows ?? []).includes(row) },
        text: plainText(activity.text ?? ""),
        channels: [channelOf(id, activity.serviceUrl, conversation)],
        // An activity without its time is taken as of now: the year 1970 would put it before every other message.
        at: activity.timestamp ?? new Date().toISOString(),
    };

    const withApproval: Trigger =
        activity.value === undefined
            ? base
            : {
                  ...base,
                  approval: {
                      approvalId: activity.value.haumeaApproval,
                      verdict: activity.value.verdict,
                  },
              };

    if (personal) return Option.some({ ...withApproval, addressed: "direct" });

    return Option.some(
        mentioned ? { ...withApproval, addressed: "mention" } : withApproval
    );
};

/** Remove the `<at>` mention markup and other HTML tags that Teams puts in message text. */
const plainText = (html: string): string =>
    html
        .replace(/<at>[^<]*<\/at>/g, "")
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .trim();

/** What stands between the service URL and the conversation id in a Channel address. */
export const ADDRESS_SEPARATOR = "\n";

/** A Channel address is the service URL and the conversation id, so a reply goes to the same thread. */
export const channelOf = (
    source: string,
    serviceUrl: string,
    conversationId: string
): ChannelRef => ({
    source,
    address: `${serviceUrl}${ADDRESS_SEPARATOR}${conversationId}`,
});
