// Turn a small table of runbooks into skills the worker reads on demand, and tell it that they exist.

// One row for each runbook. Keep secrets out: a skill is text the model reads.
const RUNBOOKS = [
    {
        name: "disk-full",
        when: "A host reports a full or nearly full disk.",
        steps: [
            "Read the disk usage by directory.",
            "Name the three largest directories and what writes to them.",
            "Propose a cleanup. Delete nothing without an Approval.",
        ],
    },
    {
        name: "queue-backlog",
        when: "A queue grows and its consumers do not keep up.",
        steps: [
            "Read the queue depth and the consumer count.",
            "Check the last deploy of the consumer.",
            "Report whether the cause is load or a failing consumer.",
        ],
    },
];

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function runbookSkill(haumea) {
    return haumea.plugin({
        name: "runbook-skill",
        // Notes are always in the worker's prompt, so keep them to one line. The steps stay in the skills.
        notes: `The team has runbooks as skills: ${RUNBOOKS.map((runbook) => runbook.name).join(", ")}. Read the one that fits before you act.`,
        // A skill is guidance. It gives no permission: each step still needs a tool the Policy allows.
        skills: RUNBOOKS.map((runbook) => ({
            name: runbook.name,
            description: runbook.when,
            text: runbook.steps
                .map((step, index) => `${index + 1}. ${step}`)
                .join("\n"),
        })),
    });
}
