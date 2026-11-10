// The build of the operator's dashboard. `pnpm build` writes `dist/`, which haumea's loopback listener serves.
// `pnpm dev` serves the app with hot reload and sends `/api` to a running haumea (HAUMEA_ADMIN, default port 3979).
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const target = process.env["HAUMEA_ADMIN"] ?? "http://127.0.0.1:3979";

export default defineConfig({
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
    server: {
        host: "127.0.0.1",
        proxy: {
            "/api": {
                target,
                changeOrigin: true,
                // The dashboard's guard refuses another site's Origin; the dev server is this machine's own page.
                configure: (proxy) => {
                    proxy.on("proxyReq", (request) => {
                        request.removeHeader("origin");
                    });
                },
            },
        },
    },
    build: { outDir: "dist", emptyOutDir: true },
});
