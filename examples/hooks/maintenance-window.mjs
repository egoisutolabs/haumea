// Refuse write calls outside the team's maintenance window. The window comes from pluginSettings.
import { Effect, Schema } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function maintenanceWindow(haumea) {
    const Hour = Schema.Number.check(
        Schema.isInt(),
        Schema.isBetween({ minimum: 0, maximum: 23 })
    );

    return haumea.configure({
        settings: haumea.Settings()(
            "maintenance-window",
            Schema.Struct({ startHour: Hour, endHour: Hour })
        ),
        // Hours in UTC. { "startHour": 22, "endHour": 4 } is a window that crosses midnight.
        make: ({ startHour, endHour }) => ({
            hooks: haumea.hooks({
                toolCall: (event) =>
                    Effect.sync(() => {
                        const hour = new Date().getUTCHours();

                        const inside =
                            startHour <= endHour
                                ? hour >= startHour && hour < endHour
                                : hour >= startHour || hour < endHour;

                        // The Policy owns the tier. A hook can only add a refusal, and reads stay free.
                        const writes =
                            event.tier === "auto" || event.tier === "confirm";

                        if (writes && !inside)
                            return {
                                deny: `Writes run only from ${startHour}:00 to ${endHour}:00 UTC.`,
                            };
                    }),
            }),
        }),
    });
}
