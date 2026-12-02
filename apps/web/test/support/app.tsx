// Owns the setup of the tests that render the whole app at an address: a haumea that answers every read, and the
// app inside its providers.
import "./match-media";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { App } from "@/App";
import {
    type Bodies,
    bareSettings,
    bareTicket,
    healthyOverview,
    noUsage,
    policyReview,
    policyState,
    stubApi,
    workingTicket,
} from "./dashboard";

const clients: QueryClient[] = [];

/** The answers of a healthy haumea with one piece of work in progress and none that ended. */
export const answers = (): Bodies => ({
    "/api/overview": healthyOverview(),
    "/api/tickets?state=open": [workingTicket()],
    "/api/tickets?state=ended": [],
    "/api/tickets?state=ended&limit=100": [],
    "/api/ticket?id=k-1": bareTicket(),
    "/api/activity": [],
    "/api/outcomes": [],
    "/api/usage": noUsage(),
    "/api/plugins": [],
    "/api/effects": [],
    "/api/messages": [],
    "/api/settings": bareSettings(),
    "/api/policy": policyState(),
    "/api/policy/review": policyReview(),
    "/api/policy/revisions": [],
    "/api/lessons": { lessons: [], limit: 50 },
    "/api/ask": { enabled: true },
    "/api/ask/conversations": [],
});

/** Render the whole app at one address. `bodies` replace answers of the healthy haumea. */
export const openApp = (hash: string, bodies: Bodies = {}) => {
    location.hash = hash;

    const asked = stubApi({ ...answers(), ...bodies });

    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });

    clients.push(client);

    return {
        asked,
        ...render(
            <QueryClientProvider client={client}>
                <App />
            </QueryClientProvider>
        ),
    };
};

/** Drop the caches of the opened apps and go back to no address. Call it after each test. */
export const closeApps = (): void => {
    for (const client of clients.splice(0)) client.clear();

    location.hash = "";
};
