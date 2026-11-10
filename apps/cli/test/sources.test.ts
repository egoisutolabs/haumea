// Tests of the Teams and Datadog translations from wire payloads to Triggers.
import { Option } from "effect";
import { describe, expect, it } from "vitest";
import { alertTrigger } from "@haumea/datadog";
import { type Activity, toTrigger } from "@haumea/teams";

const teams = {
    id: "teams",
    settings: {
        appId: "bot",
        appPassword: "unused",
        tenantId: "tenant",
        observedRows: ["19:ops@thread.tacv2"],
    },
};

const activity = (patch: Partial<Activity>): Activity => ({
    type: "message",
    id: "1700",
    serviceUrl: "https://smba.example/amer/",
    from: { id: "29:alice", name: "Alice", aadObjectId: "aad-alice" },
    recipient: { id: "28:bot" },
    conversation: {
        id: "19:ops@thread.tacv2;messageid=1700",
        conversationType: "channel",
        tenantId: "tenant",
    },
    text: "<at>haumea</at> why is checkout slow?",
    entities: [{ type: "mention", mentioned: { id: "28:bot" } }],
    channelData: { channel: { id: "19:ops@thread.tacv2" } },
    ...patch,
});

describe("Teams toTrigger", () => {
    it("translates a channel mention into an addressed Trigger on the reply thread", () => {
        const trigger = Option.getOrThrow(toTrigger(activity({}), teams));

        expect(trigger.addressed).toBe("mention");
        expect(trigger.actor.id).toBe("aad-alice");
        expect(trigger.threads).toEqual([
            "teams:19:ops@thread.tacv2;messageid=1700",
        ]);
        expect(trigger.scope).toEqual({
            row: "19:ops@thread.tacv2",
            observed: true,
        });
        expect(trigger.text).toBe("why is checkout slow?");
    });

    it("drops the bot's own messages and other tenants", () => {
        expect(
            Option.isNone(
                toTrigger(activity({ from: { id: "28:bot" } }), teams)
            )
        ).toBe(true);

        const other = activity({
            conversation: {
                id: "c",
                conversationType: "channel",
                tenantId: "x",
            },
        });

        expect(Option.isNone(toTrigger(other, teams))).toBe(true);
    });

    it("marks a personal chat as direct", () => {
        const personal = activity({
            conversation: {
                id: "a:1",
                conversationType: "personal",
                tenantId: "tenant",
            },
            entities: [],
        });

        expect(Option.getOrThrow(toTrigger(personal, teams)).addressed).toBe(
            "direct"
        );
    });

    it("carries an approval card answer", () => {
        const answer = activity({
            text: "",
            value: { haumeaApproval: "k-1:call-1", verdict: "approve" },
        });

        expect(Option.getOrThrow(toTrigger(answer, teams)).approval).toEqual({
            approvalId: "k-1:call-1",
            verdict: "approve",
        });
    });
});

describe("Datadog alertTrigger", () => {
    it("puts every alert of a monitor on the monitor's Thread, as a senderless Trigger", () => {
        const alert = {
            id: "9",
            monitor: "42",
            title: "High 5xx",
            transition: "Triggered",
            body: "b",
            url: "u",
        };

        const instance = {
            id: "datadog",
            settings: {
                secret: "unused",
                notify: { source: "teams", address: "https://s/\nc" },
            },
        };

        const trigger = alertTrigger(alert, instance, "2026-11-05T00:00:00Z");

        expect(trigger.threads).toEqual(["datadog:monitor:42"]);
        expect(trigger.actor).toEqual({
            source: "datadog",
            id: "",
            human: false,
            name: "Datadog",
        });
        expect(trigger.channels).toEqual([
            { source: "teams", address: "https://s/\nc" },
        ]);
        expect(trigger.meta).toEqual({ monitor: "42", url: "u" });
    });
});
