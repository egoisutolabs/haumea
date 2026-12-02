// Owns the tone of each state that haumea records: what a person does about it, as one of five tones. The dot of
// a state shows its tone (`components/state.tsx`) and its word comes from `states.ts`. One mapping for every view.
import { type StateFamily } from "@/lib/words/states";

/**
 * What a state asks of a person: `act` wants a decision, `late` wants one that has waited too long, `live` is
 * work that runs now, `done` went well, `quiet` needs nothing, `fault` is wrong.
 */
export type Tone = "act" | "late" | "live" | "done" | "quiet" | "fault";

/** The tone of each state, by family. A state that is not here is `quiet`. */
export const STATE_TONES = {
    decision: {
        accept: "done",
        attach: "done",
        ignore: "quiet",
        stop: "quiet",
        unavailable: "fault",
    },
    judging: { evaluating: "live", queued: "quiet" },
    report: {
        progress: "live",
        waiting: "quiet",
        ready: "done",
        blocked: "act",
        failed: "fault",
        dropped: "quiet",
    },
    ended: {
        completed: "done",
        dropped: "quiet",
        stopped: "quiet",
        revoked: "quiet",
        failed: "fault",
    },
    endedBy: {},
    waits: { person: "act", worker: "live", event: "quiet", none: "quiet" },
    attempt: { pending: "quiet", running: "live", ended: "quiet" },
    message: {
        pending: "quiet",
        parked: "act",
        delivered: "done",
        abandoned: "fault",
        withdrawn: "quiet",
    },
    approval: {
        pending: "act",
        approve: "done",
        deny: "quiet",
        expired: "quiet",
    },
    // Red is a tool that ran and failed. A call haumea did not let run is no fault; one that nobody knows the
    // effect of asks for a person.
    call: {
        running: "live",
        waiting: "act",
        done: "done",
        failed: "fault",
        refused: "quiet",
        denied: "quiet",
        invalid: "quiet",
        lapsed: "fault",
        dropped: "quiet",
        unknown: "act",
    },
    effect: {},
    queued: { waiting: "quiet", pending: "quiet", parked: "act" },
    health: { ok: "done", degraded: "fault", error: "fault" },
} as const satisfies Readonly<
    Record<StateFamily, Readonly<Record<string, Tone>>>
>;

/** The tone of `state` in its family. */
export const stateTone = (family: StateFamily, state: string): Tone => {
    const tones: Readonly<Record<string, Tone>> = STATE_TONES[family];

    return tones[state] ?? "quiet";
};
