// The exchange of an assessment with the model: the candidate card it reads (bounded facts, with the sender's words
// quoted), and the assessment it answers (the tool schema and the lenient decode).
import { Effect, Option, Schema } from "effect";
import { type Candidate, Assessment, AssessorError } from "../core/ports.ts";
import { label, quoted } from "../core/quote.ts";

/** Render a candidate as bounded facts for the model. */
export const candidateCard = (
    candidate: Candidate,
    systems: string
): string => {
    // The rules the model may match: the enabled ones, narrowed by the `when` filters when they could tell.
    const rules = candidate.policy.rules.filter(
        (rule) =>
            rule.enabled &&
            (candidate.rules === undefined || candidate.rules.includes(rule.id))
    );

    const tickets = candidate.tickets.map(
        (ticket) =>
            `- ${ticket.id} "${ticket.title}" ${ticket.ended === undefined ? "open" : "ended"}`
    );

    const ruleLines = rules.map((rule) => `- ${rule.id}: ${rule.instruction}`);

    const sender = label(
        candidate.trigger.actor.name ?? candidate.trigger.actor.id
    );

    const handedBack = candidate.handedBack.map(
        (entry) =>
            `- message ${entry.triggerId}, by ${entry.ticketId}: ${entry.reason}`
    );

    const earlier = candidate.batch
        .filter((trigger) => trigger.id !== candidate.trigger.id)
        .map(
            (trigger) =>
                `- ${label(trigger.actor.name ?? trigger.actor.id)}:\n${quoted(trigger.text.slice(0, 1000))}`
        );

    return [
        `Strength: ${candidate.strength}`,
        `From: ${sender} (source ${candidate.trigger.source})`,
        `Thread: ${candidate.thread.key}`,
        // The sender wrote only the quoted lines; every other line of the card is the host's.
        `Message:\n${quoted(candidate.trigger.text.slice(0, 4000))}`,
        earlier.length > 0
            ? `Earlier messages of the same batch, oldest first (they came during one Eval; judge them together):\n${earlier.join("\n")}`
            : "",
        handedBack.length > 0
            ? `Handed back by Tickets (a Ticket never gets back what it handed back):\n${handedBack.join("\n")}`
            : "",
        `Tickets on this thread:\n${tickets.join("\n") || "none"}`,
        `Enabled rules:\n${ruleLines.join("\n") || "none"}`,
        systems,
    ].join("\n\n");
};

/** The fields of an assessment, as the model sees them in a tool schema. */
export const assessmentFields = {
    decision: Schema.Literals(["accept", "attach", "stop", "ignore", "chat"]),
    title: Schema.String.annotate({
        description: "A short title for an accepted Ticket; empty otherwise.",
    }),
    scope: Schema.String.annotate({
        description: "What the work includes, for an accept; empty otherwise.",
    }),
    rules: Schema.Array(Schema.String).annotate({
        description: "The ids of the matched rules.",
    }),
    acknowledgement: Schema.String.annotate({
        description:
            "One short sentence for an explicit accept; empty otherwise.",
    }),
    reply: Schema.String.annotate({
        description:
            "For a chat: one or two short sentences back to the person. Empty otherwise.",
    }),
    evidence: Schema.String.annotate({
        description:
            "For an explicit accept: the person's own words that ask for the work, quoted from the message. Empty otherwise.",
    }),
    ticket_id: Schema.String.annotate({
        description:
            "The Ticket to stop or to attach to, for a stop or an attach; empty otherwise.",
    }),
    reason: Schema.String,
};

const Text = Schema.optionalKey(Schema.NullOr(Schema.String));

/**
 * The fields as the host decodes them. Through an OpenAI-compatible layer the schema is not enforced,
 * so a model can send `rules` as a string, or leave out an empty field. Only `decision` is required.
 */
export const AssessmentWire = Schema.Struct({
    decision: Schema.Literals(["accept", "attach", "stop", "ignore", "chat"]),
    title: Text,
    scope: Text,
    rules: Schema.optionalKey(
        Schema.NullOr(
            Schema.Union([Schema.Array(Schema.String), Schema.String])
        )
    ),
    acknowledgement: Text,
    reply: Text,
    evidence: Text,
    ticket_id: Text,
    reason: Text,
});

export type AssessmentWire = typeof AssessmentWire.Type;

const RuleList = Schema.fromJsonString(Schema.Array(Schema.String));

/** Turn the `rules` value into rule ids: a list, a JSON list in a string, or ids with commas. */
export const ruleIds = (
    value: ReadonlyArray<string> | string | null | undefined
): ReadonlyArray<string> => {
    if (value === null || value === undefined) return [];

    if (!Schema.is(Schema.String)(value)) return value;

    const parsed = Schema.decodeUnknownOption(RuleList)(value);

    if (Option.isSome(parsed)) return parsed.value;

    return value
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id !== "");
};

/** Decode tool arguments into an Assessment. The Policy's judgement decides what it may become. */
export const decodeAssessment = (params: Schema.Json | undefined) =>
    Schema.decodeUnknownEffect(AssessmentWire)(params).pipe(
        Effect.mapError(
            () =>
                new AssessorError({
                    message:
                        "The model's assessment was not in the form haumea asked for.",
                })
        ),
        Effect.map(toAssessment),
        Effect.filterOrFail(
            complete,
            () =>
                new AssessorError({
                    message:
                        "An accept needs a title, a scope and a reason, each with text. Send the assessment again with all three.",
                })
        )
    );

/**
 * Whether an assessment says what it must (dsh validates the same): an accept opens work, so it names the work
 * (`title`), what the work includes (`scope`) and why (`reason`). A model that leaves one out is asked again; the
 * host does not open a Ticket with an empty title or an empty scope.
 */
const complete = (assessment: Assessment): boolean =>
    !Assessment.$is("Accept")(assessment) ||
    [assessment.title, assessment.scope, assessment.reason].every(
        (text) => text.trim() !== ""
    );

/** The Assessment of a decoded answer. */
export const toAssessment = (wire: AssessmentWire): Assessment => {
    if (wire.decision === "attach") {
        return Assessment.Attach({
            ticketId: wire.ticket_id ?? "",
            reason: wire.reason ?? "",
        });
    }

    if (wire.decision === "stop") {
        return Assessment.Stop({
            ticketId: wire.ticket_id ?? "",
            reason: wire.reason ?? "",
        });
    }

    // An `ignore` with a reply, as a model can send, is a chat. Who may get the reply is the Policy's judgement.
    if (wire.decision === "chat" || wire.decision === "ignore") {
        const reply = (wire.reply ?? "").trim();

        return reply === ""
            ? Assessment.Ignore({ reason: wire.reason ?? "" })
            : Assessment.Chat({ reason: wire.reason ?? "", reply });
    }

    const accepted = Assessment.Accept({
        title: wire.title ?? "",
        scope: wire.scope ?? "",
        rules: ruleIds(wire.rules),
        acknowledgement: wire.acknowledgement ?? "",
        reason: wire.reason ?? "",
    });

    const evidence = (wire.evidence ?? "").trim();

    return evidence === ""
        ? accepted
        : Assessment.Accept({ ...accepted, evidence });
};
