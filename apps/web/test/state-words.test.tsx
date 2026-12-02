// @vitest-environment jsdom
// Owns checks of the state words and tones: the one mapping of each, and that the state indicator of every view
// shows a dot in the tone and the word of a person, never the technical state.
import "./popup-environment";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { State } from "@/components/state";
import {
    STATE_WORDS,
    activityText,
    activityWord,
    endingWord,
    stateWord,
    waitingLine,
    waitingShort,
} from "@/lib/words/states";
import { STATE_TONES, stateTone } from "@/lib/words/tones";

afterEach(cleanup);

it("holds a word a person understands for every state haumea records", () => {
    expect(STATE_WORDS).toEqual({
        decision: {
            accept: "accepted",
            attach: "added to a Ticket",
            ignore: "ignored",
            stop: "asked to stop",
            unavailable: "not judged",
        },
        judging: {
            evaluating: "being judged",
            queued: "waits to be judged",
        },
        report: {
            progress: "in progress",
            waiting: "waiting",
            ready: "result",
            blocked: "blocked",
            failed: "failed",
            dropped: "not needed",
        },
        ended: {
            completed: "completed",
            dropped: "not needed",
            stopped: "stopped",
            revoked: "permission withdrawn",
            failed: "failed",
        },
        endedBy: {
            executor: "the agent",
            person: "a person",
            policy: "the Policy",
        },
        waits: {
            person: "Needs a person",
            worker: "Agent works",
            event: "Waits for an event",
            none: "Ended",
        },
        attempt: {
            pending: "waits to start",
            running: "running",
            ended: "ended",
        },
        message: {
            pending: "tries again",
            parked: "paused",
            delivered: "sent",
            abandoned: "given up",
            withdrawn: "withdrawn",
        },
        approval: {
            pending: "waits for an answer",
            approve: "approved",
            deny: "denied",
            expired: "expired",
        },
        effect: {
            reply: "Send a message",
            launch: "Start an agent",
            delivery: "Give an agent its messages",
            halt: "Stop an agent",
            notice: "Tell the orchestrator of a Report",
            poll: "Check a watched item",
            "approval-expiry": "End an Approval that nobody answered",
        },
        health: { ok: "works", degraded: "failing", error: "stopped" },
        call: {
            running: "runs now",
            waiting: "waits for approval",
            done: "ran",
            failed: "failed",
            refused: "refused",
            denied: "denied",
            invalid: "arguments did not fit",
            lapsed: "approval lost",
            dropped: "did not run",
            unknown: "unknown outcome",
        },
        queued: {
            waiting: "waits",
            pending: "tries again",
            parked: "paused",
        },
    });
});

it("says a message that was not judged is not judged, and shows a state it does not know as it is", () => {
    expect(activityWord("decision", "unavailable")).toBe("not judged");
    expect(activityWord("ended", "dropped")).toBe("ended: not needed");
    expect(endingWord("completed", "executor")).toBe("completed by the agent");
    expect(stateWord("report", "a-new-state")).toBe("a-new-state");
});

it("turns what a Ticket waits for into a sentence, and keeps a record it does not know", () => {
    expect(
        [
            "start",
            "work",
            "take the new messages",
            "wait for a new message",
            "confirm the result",
            "approve restart_service (service=worker)",
            "answer: Which environment?",
            "the close of github:acme/shop#12",
            "something new",
        ].map(waitingLine)
    ).toEqual([
        "The agent starts soon.",
        "The agent works on it.",
        "The agent reads the new messages.",
        "It waits for a new message.",
        "A person must confirm the result.",
        "A person must approve or deny: restart_service (service=worker)",
        "A person must answer: Which environment?",
        "It waits for the close of github:acme/shop#12.",
        "something new",
    ]);
    expect(activityText("Ended by the executor.")).toBe("Ended by the agent.");
    expect(activityText("The build is fixed.")).toBe("The build is fixed.");
});

it("says what a Ticket waits for in a few words where the whole sentence stands beside it", () => {
    expect(waitingShort("answer: Which environment?")).toBe(
        "The agent waits for a person's answer to its report."
    );
    expect(waitingShort("approve restart_service (service=worker)")).toBe(
        "A person must approve or deny a tool call."
    );
    expect(waitingShort("work")).toBe("The agent works on it.");
});

it("holds a tone for every state that has a word, and only six tones", () => {
    // A state with a word and no tone would show as quiet by accident: each one is decided here.
    for (const family of [
        "decision",
        "judging",
        "report",
        "ended",
        "waits",
        "attempt",
        "message",
        "approval",
        "call",
        "queued",
        "health",
    ] as const)
        expect(Object.keys(STATE_TONES[family]).sort(), family).toEqual(
            Object.keys(STATE_WORDS[family]).sort()
        );

    // Red is for what is wrong, and for nothing else.
    const faults = Object.entries(STATE_TONES).flatMap(([family, tones]) =>
        Object.entries(tones).flatMap(([state, tone]) =>
            tone === "fault" ? [`${family}:${state}`] : []
        )
    );

    expect(faults.sort()).toEqual([
        "call:failed",
        "call:lapsed",
        "decision:unavailable",
        "ended:failed",
        "health:degraded",
        "health:error",
        "message:abandoned",
        "report:failed",
    ]);
    // What needs a person has the accent; work that runs has it with a pulse.
    expect(stateTone("waits", "person")).toBe("act");
    expect(stateTone("approval", "pending")).toBe("act");
    expect(stateTone("waits", "worker")).toBe("live");
    // A person stopped it, or it was not needed: nothing to do, so no color.
    expect(stateTone("ended", "stopped")).toBe("quiet");
    expect(stateTone("report", "a-new-state")).toBe("quiet");
});

it("shows a state as a dot in its tone and the word of a person, never the technical state", () => {
    render(
        <>
            <State family="ended" state="dropped" />
            <State family="decision" state="unavailable" />
            <State family="waits" state="worker" />
            <State family="report" state="a-new-state" />
            <State tone="act">2 paused</State>
        </>
    );

    const states = Array.from(
        document.querySelectorAll<HTMLElement>("[data-slot=state]")
    ).map((state) => [state.dataset["tone"], state.textContent]);

    expect(states).toEqual([
        ["quiet", "not needed"],
        ["fault", "not judged"],
        ["live", "Agent works"],
        ["quiet", "a-new-state"],
        ["act", "2 paused"],
    ]);
    expect(screen.queryByText(/dropped|unavailable|worker/)).toBeNull();

    // The dot is for the eye: a screen reader reads the word.
    for (const dot of document.querySelectorAll(
        "[data-slot=state] > span:first-child"
    ))
        expect(dot.getAttribute("aria-hidden")).toBe("true");
});
