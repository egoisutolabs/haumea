// Owns the map of the dashboard: the five destinations and the sections of each. The navigation, the command
// palette, the shortcuts list and the tabs of a page all read it, so a section that exists is reachable from each.
import { type View } from "@/lib/route";

/** One section of a destination: a tab, or a sub-view, with an address of its own. */
export interface DestinationSection {
    /** The part of the address after the destination: `#policy/tools`. */
    path: string;
    label: string;
    /** More words the palette finds the section by. */
    keywords: readonly string[];
}

/** One destination, with what a person does there in a few words. */
export interface Destination {
    view: View;
    label: string;
    does: string;
    sections: readonly DestinationSection[];
}

export const DESTINATIONS: readonly Destination[] = [
    {
        view: "overview",
        label: "Overview",
        does: "What needs you, what failed, what happened",
        sections: [
            {
                path: "recovery",
                label: "Recovery",
                keywords: [
                    "queues",
                    "paused",
                    "parked",
                    "retry",
                    "messages",
                    "failed",
                    "stuck",
                ],
            },
        ],
    },
    {
        view: "work",
        label: "Work",
        does: "Every piece of work, open and ended",
        sections: [
            {
                path: "activity",
                label: "Activity",
                keywords: ["decisions", "events", "messages", "judged"],
            },
        ],
    },
    {
        view: "ask",
        label: "Ask",
        does: "Talk to haumea",
        sections: [],
    },
    {
        view: "policy",
        label: "Policy",
        does: "What haumea may do, and for whom",
        sections: [
            {
                path: "work",
                label: "Automatic work",
                keywords: ["accept mode", "rules", "auto", "observe"],
            },
            {
                path: "people",
                label: "People and sources",
                keywords: ["allowed", "bots", "admission", "who"],
            },
            {
                path: "tools",
                label: "Tool permissions",
                keywords: ["tiers", "confirm", "deny", "tool rules"],
            },
            {
                path: "revisions",
                label: "Revisions",
                keywords: ["history", "saved", "restore"],
            },
        ],
    },
    {
        view: "settings",
        label: "Settings",
        does: "How haumea is set up",
        sections: [
            {
                path: "sources",
                label: "Sources",
                keywords: ["channels", "webhook", "address", "secrets"],
            },
            {
                path: "tools",
                label: "Tools",
                keywords: ["mcp", "servers", "arguments", "schema", "example"],
            },
            {
                path: "plugins",
                label: "Plugins",
                keywords: ["panels", "trust", "inventory", "commands"],
            },
            {
                path: "models",
                label: "Models and limits",
                keywords: [
                    "agents",
                    "tokens",
                    "ports",
                    "health",
                    "usage",
                    "config",
                ],
            },
            {
                path: "prompts",
                label: "Prompts",
                keywords: ["instructions", "worker", "assessor"],
            },
            {
                path: "lessons",
                label: "Lessons",
                keywords: ["facts", "kept", "memory", "remove"],
            },
        ],
    },
];

/** The sections of a destination. */
export const sectionsOf = (view: View): readonly DestinationSection[] =>
    DESTINATIONS.find((destination) => destination.view === view)?.sections ??
    [];
