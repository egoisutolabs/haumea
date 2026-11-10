// Telemetry out of the process: the spans (one for each model request and tool call), the log lines and the metrics go
// to an OpenTelemetry collector when the config names one. Without it they stay where they are: the log on stdout.
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Otlp } from "effect/observability";
import { HaumeaConfig } from "./config.ts";

/** The name every signal of this process carries. */
export const SERVICE_NAME = "haumea";

/**
 * The exporter of `observability.otlp`, or nothing. The log lines also stay on stdout: a collector that is down
 * must not take the log away.
 */
export const ConfiguredTelemetry = Layer.unwrap(
    Effect.map(HaumeaConfig, (config) => {
        const otlp = config.observability?.otlp;

        return otlp === undefined
            ? Layer.empty
            : Otlp.layerJson({
                  baseUrl: otlp.url,
                  resource: { serviceName: SERVICE_NAME },
                  headers: otlp.headers ?? {},
                  loggerMergeWithExisting: true,
              }).pipe(Layer.provide(FetchHttpClient.layer));
    })
);
