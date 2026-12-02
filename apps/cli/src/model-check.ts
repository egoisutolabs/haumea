// One check of each model role before any message arrives, for `haumea doctor` and for the start of
// `haumea serve`. An endpoint is asked for its list of models: one small request that costs nothing. A custom
// model of a plugin has no endpoint, so its `generate` gets one request of one message and ten seconds.
import type {
    ModelEndpoint,
    ModelEndpoints,
    RoleModel,
} from "@haumea/core/llm/endpoints.ts";
import { PluginDeadline, ran } from "@haumea/core/plugins/work.ts";
import {
    type CustomModel,
    isCustomModel,
    ModelResponse,
} from "@haumea/core/plugins/models.ts";
import { redactedAddress, type Redactor } from "@haumea/core/plugins/redact.ts";
import { Effect, Option, Predicate, Schema } from "effect";

/** The two model roles. */
export const ROLES = ["worker", "assessor"] as const;

/** A model role. */
export type Role = (typeof ROLES)[number];

/** What each role does, for a sentence a person reads. */
export const ROLE_WORK: Readonly<Record<Role, string>> = {
    worker: "the model that does the work",
    assessor: "the model that judges requests",
};

/** How long a model endpoint has to answer the one small request. */
const ANSWER_MS = 5000;

/** How long a plugin's own model has to answer one message. */
const GENERATE_MS = 10_000;

/** What one check found of the model behind one or both roles. */
export interface ModelAnswer {
    /** The roles that run on this model. */
    readonly roles: ReadonlyArray<Role>;
    /** `the model endpoint http://host/v1`, or `the plugin's model <name>`. */
    readonly subject: string;
    /** Why it does not work, with what to check. Nothing when it answers. */
    readonly problem?: string;
    /** The role models that the endpoint's list does not have, with what it lists. */
    readonly unlisted?: string;
}

/** What a request that got no answer leaves: the name of the failure, and the cause the network gave. */
const Unanswered = Schema.Struct({
    name: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(
        Schema.Struct({
            code: Schema.optionalKey(Schema.String),
            message: Schema.optionalKey(Schema.String),
        })
    ),
});

const REASONS = new Map([
    ["ECONNREFUSED", "the connection is refused: nothing listens there"],
    ["ENOTFOUND", "the host is not found"],
    ["EAI_AGAIN", "the host is not found"],
    ["ECONNRESET", "the connection was closed"],
]);

/** Why a request got no answer, in plain words. */
const reasonOf = ({ name, cause }: typeof Unanswered.Type): string => {
    if (name === "TimeoutError")
        return `no answer in ${ANSWER_MS / 1000} seconds`;

    // The HTTP client itself refuses some ports, such as 9, before it connects.
    if (cause?.message === "bad port")
        return "the port of this address is not one for HTTP";

    return REASONS.get(cause?.code ?? "") ?? "the connection failed";
};

/** Ask an endpoint for its models. Answers the response, or in plain words why there is none. */
const models = async (model: ModelEndpoint): Promise<Response | string> => {
    const headers = new Headers(model.headers);

    if (model.apiKey !== undefined)
        headers.set("authorization", `Bearer ${model.apiKey}`);

    try {
        return await fetch(`${model.url.replace(/\/+$/, "")}/models`, {
            headers,
            signal: AbortSignal.timeout(ANSWER_MS),
        });
    } catch (error) {
        return reasonOf(
            Option.getOrElse(
                Schema.decodeUnknownOption(Unanswered)(error),
                () => ({})
            )
        );
    }
};

const Listed = Schema.Struct({
    data: Schema.Array(Schema.Struct({ id: Schema.String })),
});

/** The model ids an endpoint lists, when its answer is a list of models. */
const listed = async (
    answer: Response
): Promise<ReadonlyArray<string> | undefined> => {
    try {
        return Schema.decodeUnknownSync(Listed)(await answer.json()).data.map(
            (entry) => entry.id
        );
    } catch {
        return undefined;
    }
};

const endpointAnswer = async (
    model: ModelEndpoint,
    roles: ReadonlyArray<Role>,
    wanted: ReadonlyArray<string>,
    redact: Redactor
): Promise<ModelAnswer> => {
    // The whole address, with its path such as `/v1`: it is what `models.url` holds.
    const subject = `the model endpoint ${redactedAddress(model.url, redact)}`;
    const answer = await models(model);

    if (Predicate.isString(answer))
        return {
            roles,
            subject,
            problem: `${subject} does not answer: ${answer}. Check its address (\`models.url\`, or the plugin that gives this model) and that the endpoint runs.`,
        };

    if (answer.status === 401 || answer.status === 403)
        return {
            roles,
            subject,
            problem: `${subject} refuses the key (it answers ${answer.status}). Check \`models.apiKey\`.`,
        };

    const names = answer.ok ? await listed(answer) : undefined;

    const missing =
        names === undefined
            ? []
            : [...new Set(wanted.filter((name) => !names.includes(name)))];

    return missing.length === 0
        ? { roles, subject }
        : {
              roles,
              subject,
              unlisted: `${subject} does not list ${missing.join(" and ")}: a request to a model it does not know fails. It lists: ${(names ?? []).slice(0, 12).join(", ") || "no model"}.`,
          };
};

/** One request of one message through a plugin's own model, with ten seconds to answer. */
const customAnswer = async (
    model: CustomModel,
    roles: ReadonlyArray<Role>,
    redact: Redactor
): Promise<ModelAnswer> => {
    const subject = `the plugin's model ${redact(model.name)}`;

    try {
        // The deadline interrupts the model's Effect: a model that hangs holds no request open after it.
        const answer = await Effect.runPromise(
            ran(
                () =>
                    model.generate({
                        system: "This is a check that the model answers.",
                        messages: [
                            {
                                role: "user",
                                text: "Answer with the one word: ok",
                            },
                        ],
                        tools: [],
                    }),
                GENERATE_MS / 1000
            ).pipe(
                Effect.mapError((failure) =>
                    failure instanceof PluginDeadline
                        ? new Error(
                              `no answer in ${GENERATE_MS / 1000} seconds`
                          )
                        : failure.cause instanceof Error
                          ? failure.cause
                          : new Error(String(failure.cause))
                )
            )
        );

        return Schema.is(ModelResponse)(answer)
            ? { roles, subject }
            : {
                  roles,
                  subject,
                  problem: `${subject} answered one test message with a value that is no model answer. Its \`generate\` must answer \`{ text, toolCalls, usage }\`.`,
              };
    } catch (error) {
        return {
            roles,
            subject,
            problem: `${subject} failed on one test message: ${redact(error instanceof Error ? error.message : String(error)).slice(0, 300)}. Check the plugin's settings and what its model calls.`,
        };
    }
};

/**
 * Check the model of each role one time. Two roles on one endpoint with one key are one request. Each answer
 * names the roles it is for.
 */
export const askModels = async (
    endpoints: ModelEndpoints,
    answering: (model: RoleModel) => Redactor
): Promise<ReadonlyArray<ModelAnswer>> => {
    const identity = (model: RoleModel): string =>
        isCustomModel(model)
            ? `custom\n${model.name}`
            : `${model.url}\n${model.apiKey ?? ""}`;

    const groups = new Map<string, ReadonlyArray<Role>>();

    for (const role of ROLES) {
        const key = identity(endpoints[role]);

        groups.set(key, [...(groups.get(key) ?? []), role]);
    }

    return Promise.all(
        [...groups.values()].map((roles) => {
            const model = endpoints[roles[0] ?? "worker"];

            return isCustomModel(model)
                ? customAnswer(model, roles, answering(model))
                : endpointAnswer(
                      model,
                      roles,
                      roles.flatMap((role) => {
                          const each = endpoints[role];

                          return isCustomModel(each) ? [] : [each.model];
                      }),
                      answering(model)
                  );
        })
    );
};
