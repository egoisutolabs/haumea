import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { startTheme } from "./lib/theme";
import "./index.css";

const client = new QueryClient({
    defaultOptions: {
        queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 500 },
    },
});

startTheme();

const root = document.getElementById("root");

if (root !== null)
    createRoot(root).render(
        <StrictMode>
            <QueryClientProvider client={client}>
                <App />
            </QueryClientProvider>
        </StrictMode>
    );
