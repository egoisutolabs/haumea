// The service catalog (use-case gap G3): per service, the facts the agents need to find its code, its monitors, its
// jobs and its people. Config only; the worker prompt renders it, so the agent reads the right repository (G1).
import { Context, Effect, Layer } from "effect";
import { Service } from "../core/models/service.ts";
import { HaumeaConfig } from "./config.ts";

export { Service } from "../core/models/service.ts";

/** The services of the config. */
export class Services extends Context.Service<
    Services,
    { readonly all: ReadonlyArray<Service> }
>()("haumea/Services") {
    static readonly none = Layer.succeed(Services, { all: [] });

    static readonly configured = Layer.effect(
        Services,
        Effect.map(HaumeaConfig, (config) => ({ all: config.services ?? [] }))
    );
}

/** The catalog as the worker prompt shows it: one service per line, with the facts it has. */
export const catalogText = (services: ReadonlyArray<Service>): string =>
    services
        .map((service) => {
            const facts = [
                service.repo === undefined
                    ? ""
                    : `code: github ${service.repo}`,
                service.datadogService === undefined
                    ? ""
                    : `datadog service: ${service.datadogService}`,
                (service.jenkinsJobs ?? []).length === 0
                    ? ""
                    : `jenkins jobs: ${service.jenkinsJobs?.join(", ")}`,
                (service.owners ?? []).length === 0
                    ? ""
                    : `owners: ${service.owners?.join(", ")}`,
                service.channel === undefined
                    ? ""
                    : `channel: ${service.channel}`,
            ].filter((fact) => fact !== "");

            return `- ${service.name}${service.description === undefined ? "" : `: ${service.description}`}${facts.length === 0 ? "" : ` (${facts.join("; ")})`}`;
        })
        .join("\n");
