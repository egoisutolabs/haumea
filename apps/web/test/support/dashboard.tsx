// Owns the shared setup of the dashboard's view tests: a stub of the API by path, the providers a view needs,
// and the answers of a haumea in a few known states.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { type ReactNode } from "react";
import { vi } from "vitest";
import { Toaster } from "@/components/ui/toast";
import type {
    Facets,
    FoundPage,
    ActivityEntry,
    AskState,
    ConversationSummary,
    Effect,
    Health,
    LessonsState,
    Outcome,
    Overview,
    PolicyState,
    Settings,
    StuckMessage,
    TicketDetail,
    TicketRow,
    Usage,
} from "@/lib/api";
import type { PanelResponse, PluginView } from "@/lib/api/plugins";
import type { PolicyReview, RevisionEntry } from "@/lib/api/policy-review";
import { type Need } from "@/lib/api/answers";
import { type RecoveryState } from "@/lib/api/recovery";
import { type Route, parseRoute, useRoute } from "@/lib/route";

/** The JSON bodies that the API answers, by path. A path that is absent fails as haumea does. */
export interface Bodies {
    "/api/overview"?: Overview;
    "/api/tickets?state=open"?: TicketRow[];
    "/api/tickets?state=ended"?: TicketRow[];
    [ended: `/api/tickets?state=ended&limit=${number}`]: TicketRow[];
    "/api/activity"?: ActivityEntry[];
    "/api/outcomes"?: Outcome[];
    "/api/usage"?: Usage;
    "/api/effects"?: Effect[];
    "/api/messages"?: StuckMessage[];
    "/api/settings"?: Settings;
    "/api/policy"?: PolicyState;
    /** The review of any draft: the stub does not read the draft that was sent. */
    "/api/policy/review"?: PolicyReview;
    "/api/policy/revisions"?: RevisionEntry[];
    "/api/lessons"?: LessonsState;
    "/api/plugins"?: PluginView[];
    "/api/ask"?: AskState;
    "/api/ask/conversations"?: ConversationSummary[];
    /** One page of the search, by its whole path. Without one, the search is answered from the two lists above. */
    [find: `/api/tickets/find${string}`]: FoundPage;
    "/api/tickets/facets"?: Facets;
    /** What each piece of work needs from a person. */
    "/api/needs"?: Need[];
    "/api/recovery"?: RecoveryState;
    [ticket: `/api/ticket?id=${string}`]: TicketDetail;
    [panel: `/api/plugin-panel?${string}`]: PanelResponse;
}

/** Makes the response of one path, for an answer that is not a plain body: a failure, or one that changes. */
export type Responder = () => Response | Promise<Response>;

/** One request the page sent. */
export interface Asked {
    path: string;
    method: string;
}

/** The answer of a haumea that failed inside: status 500 with the fixed text. */
export const failed = (): Response =>
    Response.json(
        { error: "The request failed. The cause is in haumea's log." },
        { status: 500 }
    );

const changedAt = (row: TicketRow): number =>
    Date.parse(row.ended?.at ?? row.latest?.at ?? row.started ?? "") || 0;

const RANKS = { person: 0, worker: 1, event: 2, none: 3 };

const stateOf = (row: TicketRow): "person" | "worker" | "event" | "ended" =>
    row.open ? (row.waiting.on === "none" ? "event" : row.waiting.on) : "ended";

/**
 * The search of Work as haumea answers it, over the rows of the two lists: the same filters, order and pages
 * (`findTickets` of the admin API, which has its own tests). The cursor of a page is the number of rows before it.
 */
export const findOver = (
    rows: readonly TicketRow[],
    path: string
): FoundPage => {
    const query = new URL(path, "http://haumea").searchParams;

    const words = (query.get("q") ?? "")
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);

    const since = Number(query.get("since") ?? 0);
    const state = query.get("state") ?? "all";

    const within = rows
        .filter((row) => {
            const text = [
                row.title,
                row.request,
                row.actor,
                row.id,
                row.source,
                row.latest?.text,
            ]
                .join(" ")
                .toLowerCase();

            return (
                words.every((word) => text.includes(word)) &&
                (query.get("source") === null ||
                    row.source === query.get("source")) &&
                (query.get("person") === null ||
                    row.actor === query.get("person")) &&
                (query.get("outcome") === null ||
                    row.ended?.outcome === query.get("outcome")) &&
                changedAt(row) >= since
            );
        })
        .sort(
            (left, right) =>
                (left.open ? RANKS[left.waiting.on] : 4) -
                    (right.open ? RANKS[right.waiting.on] : 4) ||
                changedAt(right) - changedAt(left)
        );

    const counts = {
        all: within.length,
        person: 0,
        worker: 0,
        event: 0,
        ended: 0,
    };

    for (const row of within) counts[stateOf(row)] += 1;

    const matching = within.filter(
        (row) => state === "all" || stateOf(row) === state
    );

    const from = Number(query.get("cursor") ?? 0);
    const limit = Number(query.get("limit") ?? 50);
    const page = matching.slice(from, from + limit);

    return from + limit < matching.length
        ? { rows: page, counts, next: String(from + limit) }
        : { rows: page, counts };
};

/** The rows of the two lists of a stub: the open work and every answer of the ended work. */
const rowsOf = (bodies: Bodies): TicketRow[] => {
    const ended = Object.entries(bodies).flatMap(([path, body]) =>
        // SAFETY: the bodies under these paths are lists of rows (`Bodies`).
        path.startsWith("/api/tickets?state=ended") ? (body as TicketRow[]) : []
    );

    return [
        ...(bodies["/api/tickets?state=open"] ?? []),
        ...new Map(ended.map((row) => [row.id, row])).values(),
    ];
};

/**
 * Stub `fetch` with the bodies by path; `responders` answers a path with a response of its own. A path with
 * neither fails as haumea does. The list that comes back holds every request, in order.
 */
export const stubApi = (
    bodies: Bodies,
    responders: Readonly<Record<string, Responder>> = {}
): Asked[] => {
    const asked: Asked[] = [];
    const known = new Map(Object.entries(bodies));

    vi.stubGlobal(
        "fetch",
        vi.fn(async (path: string, init?: RequestInit) => {
            asked.push({ path, method: init?.method ?? "GET" });

            const responder = responders[path];

            if (responder !== undefined) return responder();

            const body = known.get(path);

            if (body !== undefined) return Response.json(body);

            // The search and its filters are answered from the lists of the stub, when the stub has them.
            if (
                bodies["/api/tickets?state=open"] !== undefined &&
                path.startsWith("/api/tickets/find")
            )
                return Response.json(findOver(rowsOf(bodies), path));

            if (path === "/api/tickets/facets") {
                const rows = rowsOf(bodies);

                return Response.json({
                    sources: [
                        ...new Set(rows.flatMap((row) => row.source ?? [])),
                    ].sort(),
                    people: [...new Set(rows.map((row) => row.actor))].map(
                        (name) => ({ id: name, name })
                    ),
                });
            }

            return failed();
        })
    );

    return asked;
};

const clients: QueryClient[] = [];

/** Render a view inside the providers of the app, with a query client that does not retry. */
export const mount = (view: ReactNode) => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });

    clients.push(client);

    return {
        client,
        ...render(
            <QueryClientProvider client={client}>
                {view}
                <Toaster />
            </QueryClientProvider>
        ),
    };
};

/** The route of an address, for a view that takes one: `routeOf("#work/k-1?state=ended")`. */
export const routeOf = (hash: string): Route => {
    location.hash = hash;

    return parseRoute(hash);
};

const Routed = ({ view }: { view: (route: Route) => ReactNode }) =>
    view(useRoute());

/**
 * Render a view at an address, as the app does: the view gets the route of the address, and a new address draws it
 * again. `mountAt("#policy/tools", (route) => <Policy route={route} />)`.
 */
export const mountAt = (hash: string, view: (route: Route) => ReactNode) => {
    location.hash = hash;

    return mount(<Routed view={view} />);
};

/** Drop the caches of the mounted views. Call it after each test. */
export const clearClients = (): void => {
    for (const client of clients.splice(0)) client.clear();
};

/** The time of the answers: every span of the fixtures is counted from it. */
export const NOW = Date.now();

const part = (
    state: Health["state"],
    detail: string,
    agoMs: number
): Health => ({ state, detail, since: NOW - agoMs });

const HOURS = 3_600_000;

/** The health board of a haumea where every part works, for three hours. */
export const healthyBoard = () => ({
    passes: part("ok", "running", 3 * HOURS),
    "effect retries": part("ok", "no effect fails", 3 * HOURS),
    timers: part("ok", "running", 3 * HOURS),
    "timer handlers": part("ok", "no timer fails", 3 * HOURS),
    effects: part("ok", "running", 3 * HOURS),
    retention: part("ok", "running", 3 * HOURS),
    evals: part("ok", "running", 3 * HOURS),
    "model: worker": part("ok", "answered", 3 * HOURS),
    "model: assessor": part("ok", "answered", 3 * HOURS),
    "tools: builds": part("ok", "connected, 4 tools", 3 * HOURS),
});

/** What the board says of a model endpoint that is gone. */
export const DEAD_MODEL =
    "The model endpoint http://127.0.0.1:4000 did not answer. Check that it runs and that `models.url` in haumea.json is its address (the secret LITELLM_URL in a new setup).";

/** The Overview of a haumea with no work and no part. */
export const emptyOverview = (): Overview => ({
    now: NOW,
    policy: { mode: "observe", version: "p-1a2b3c" },
    health: {},
    needsPerson: [],
    approvals: [],
    uncertain: [],
    stuckMessages: [],
    effects: {},
    counts: { open: 0, person: 0, worker: 0, event: 0, ended: 0 },
});

/** One open Ticket that an agent works on. */
export const workingTicket = (): TicketRow => ({
    id: "k-1",
    title: "Check why build 12 failed",
    open: true,
    waiting: { on: "worker", action: "work" },
    strength: "explicit",
    actor: "ada",
    threads: ["teams:ops/1"],
    started: new Date(NOW - 120_000).toISOString(),
    assignments: 1,
    uncertain: 0,
    repairs: 0,
    watches: 0,
});

/** The Overview of a healthy haumea with one agent at work. */
export const healthyOverview = (): Overview => ({
    ...emptyOverview(),
    health: healthyBoard(),
    effects: {
        reply: { waiting: 1, failing: 0, parked: 0, lastError: "" },
    },
    counts: { open: 1, person: 0, worker: 1, event: 0, ended: 4 },
});

/** The Overview of a haumea whose judging model does not answer, for two minutes. */
export const deadAssessorOverview = (): Overview => ({
    ...emptyOverview(),
    health: {
        ...healthyBoard(),
        "model: assessor": part("degraded", DEAD_MODEL, 120_000),
    },
    counts: { open: 0, person: 0, worker: 0, event: 0, ended: 4 },
});

/** Model usage with no request. */
export const noUsage = (): Usage => ({
    since: NOW - 3 * HOURS,
    total: {
        calls: 0,
        failed: 0,
        inputTokens: 0,
        cachedTokens: 0,
        outputTokens: 0,
    },
    models: {},
    minutes: [],
});

/** Model usage of a haumea that worked. */
export const someUsage = (): Usage => ({
    since: NOW - 3 * HOURS,
    total: {
        calls: 14,
        failed: 0,
        inputTokens: 52_000,
        cachedTokens: 0,
        outputTokens: 3100,
    },
    models: {
        worker: {
            calls: 9,
            failed: 0,
            inputTokens: 48_000,
            cachedTokens: 0,
            outputTokens: 2600,
        },
        assessor: {
            calls: 5,
            failed: 0,
            inputTokens: 4000,
            cachedTokens: 0,
            outputTokens: 500,
        },
    },
    minutes: [],
});

/** A Policy with no rule, one saved revision. */
export const policyState = (): PolicyState => {
    const policy = { mode: "observe", rules: [], sources: {}, tools: [] };

    return {
        revision: 1,
        version: "p-1a2b3c",
        by: "config",
        at: NOW - HOURS,
        policy,
        fileVersion: "p-1a2b3c",
        history: [],
    };
};

/** The plain words of the Policy, as the API gives them beside each term. */
export const policyTerms = (): PolicyReview["terms"] => ({
    tiers: [
        { tier: "read", name: "may read", does: "The call runs." },
        {
            tier: "auto",
            name: "may run",
            does: "The call runs without a question for work a person asked for.",
        },
        {
            tier: "confirm",
            name: "asks a person each time",
            does: "The call waits until an allowed person approves it.",
        },
        { tier: "deny", name: "never", does: "The call never runs." },
    ],
    modes: [
        {
            mode: "off",
            name: "Only when asked",
            does: "haumea starts work only when an allowed person asks it.",
        },
        {
            mode: "observe",
            name: "Watch, start nothing",
            does: "haumea records what it would start by itself, and starts none of it.",
        },
        {
            mode: "auto",
            name: "Start work by itself",
            does: "haumea starts work by itself when an event matches a work rule that is on.",
        },
    ],
    cells: [
        {
            cell: "listedUnaddressed",
            message:
                "a message of an allowed person that does not mention haumea",
            values: ["inferred", "ignore"],
            preset: "inferred",
        },
        {
            cell: "unlistedAddressed",
            message:
                "a message that mentions haumea from someone not on the list",
            values: ["explicit", "inferred", "ignore"],
            preset: "ignore",
        },
        {
            cell: "unlistedUnaddressed",
            message:
                "any other message that does not mention haumea, or an event without a sender",
            values: ["inferred", "ignore"],
            preset: "ignore",
        },
    ],
    admission: {
        explicit: "treated as a request",
        inferred: "judged against the work rules",
        ignore: "ignored",
    },
});

/** The review of a draft that changes nothing, of a haumea with no connected tool. */
export const policyReview = (
    change: Partial<PolicyReview> = {}
): PolicyReview => ({
    revision: 1,
    changes: [],
    unaffected: [
        "Work that already runs is not stopped. Each open piece of work gets a note that the Policy changed.",
    ],
    tools: { rules: [], uncovered: [], known: [] },
    terms: policyTerms(),
    ...change,
});

/** The settings of a haumea with no Source, no tool and no prompt. */
export const bareSettings = (file = "/home/ada/.config/haumea/haumea.json") =>
    ({
        file,
        fileShort: "~/.config/haumea/haumea.json",
        policy: { ...policyState().policy, version: "p-1a2b3c" },
        sources: [],
        models: {
            endpoint: "127.0.0.1:4000",
            worker: "gpt-work",
            assessor: "gpt-judge",
        },
        assessment: {},
        agents: {
            maxWorkers: 2,
            maxTurns: 40,
            maxResultChars: 20_000,
            compactAtTokens: 100_000,
            keepTokens: 20_000,
            code: { timeoutSeconds: 60, maxCalls: 20 },
        },
        runtime: { port: 3978, adminPort: 3979, state: "state.db" },
        mcp: [],
        tools: [],
        services: [],
        schedules: [],
        scripts: [],
        prompts: [],
    }) satisfies Settings;

/** One Ticket with nothing in it yet: no Report, no message, no history, no Decision, no attempt. */
export const bareTicket = (row: TicketRow = workingTicket()): TicketDetail => ({
    row,
    ticket: {
        id: row.id,
        title: row.title,
        mandate: {
            scope: "Find why build 12 failed.",
            strength: "explicit",
            policyVersion: "p-1a2b3c",
            rules: [],
        },
        threads: [],
        reports: [],
    },
    triggers: [],
    decisions: [],
    history: [],
});

/**
 * The text of the page as a person reads it, one line for each block: hints that show only on hover and text
 * for screen readers alone are left out.
 */
export const visibleText = (root: Element = document.body): string => {
    const BLOCKS =
        "address,article,aside,button,dd,div,dl,dt,footer,h1,h2,h3,h4,header,li,main,nav,ol,p,section,table,tr,ul";

    const copy = root.cloneNode(true);

    if (!(copy instanceof Element)) return "";

    for (const hidden of copy.querySelectorAll(
        "[role=tooltip],.sr-only,script,style,svg,[aria-hidden=true]"
    ))
        hidden.remove();

    // A cell of a table and a block start a new line; the rest of the text runs on.
    for (const block of copy.querySelectorAll(BLOCKS)) {
        block.before("\n");
        block.after("\n");
    }

    for (const cell of copy.querySelectorAll("td,th")) cell.after(" | ");

    // Words of two inline parts that stand side by side do not run together.
    for (const inline of copy.querySelectorAll("span,a,time,code,kbd"))
        inline.after(" ");

    return (copy.textContent ?? "")
        .split("\n")
        .map((line) => line.replace(/\s+/g, " ").trim())
        .filter((line) => line !== "")
        .join("\n");
};
