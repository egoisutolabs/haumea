// The destinations of the config: where a Ticket's agent may ask for help outside its own conversations.
import { Context, Effect, Layer } from "effect";
import type { Destination } from "../core/models/destination.ts";
import { HaumeaConfig } from "./config.ts";

/** The destinations. None by default, so a part that never reaches out needs no wiring. */
export const Destinations = Context.Reference<ReadonlyArray<Destination>>(
    "haumea/Destinations",
    { defaultValue: () => [] }
);

/** The destinations of the config file. */
export const ConfiguredDestinations = Layer.effect(
    Destinations,
    Effect.map(HaumeaConfig, (config) => config.destinations ?? [])
);

/** The destinations as the worker prompt lists them. */
export const destinationsText = (
    destinations: ReadonlyArray<Destination>
): string =>
    destinations
        .map((entry) => `- ${entry.id}: ${entry.description}`)
        .join("\n");
