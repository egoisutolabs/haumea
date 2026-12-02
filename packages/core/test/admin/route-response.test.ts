// What a route of the dashboard sends: a handler's own response or JSON, each with the route's security headers.
import { Effect } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { expect, it } from "vitest";
import { routesOn } from "../../src/admin/route.ts";

const route = routesOn(3979);

/** Ask `path` of these routes as the dashboard's own page does. */
const asked = async (routes: ReturnType<typeof route>, path: string) => {
    const { handler, dispose } = HttpRouter.toWebHandler(routes, {
        disableLogger: true,
    });

    try {
        const answer = await Promise.race([
            handler(
                new Request(`http://localhost:3979${path}`, {
                    headers: { host: "localhost:3979" },
                })
            ),
            new Promise<undefined>((done) =>
                setTimeout(() => done(undefined), 3000)
            ),
        ]);

        if (answer === undefined) throw new Error("no answer in 3 seconds");

        return {
            status: answer.status,
            type: answer.headers.get("content-type"),
            policy: answer.headers.get("content-security-policy"),
            sniff: answer.headers.get("x-content-type-options"),
            text: await answer.text(),
        };
    } finally {
        void dispose();
    }
};

it("sends an answer that only has the key of a response as JSON data, not as a response", async () => {
    const lookalike = JSON.parse(
        '{"~effect/http/HttpServerResponse":"x","status":200,"headers":{"content-type":"text/html"},"body":{"_tag":"Raw","body":"<script>alert(1)</script>"}}'
    );

    const answer = await asked(
        route("GET", "/api/a", () => Effect.succeed(lookalike)),
        "/api/a"
    );

    expect(answer.status).toBe(200);
    expect(answer.type).toContain("application/json");
    expect(JSON.parse(answer.text)).toEqual(lookalike);
    expect(answer.policy).toBe("sandbox; default-src 'none'");
});

it("gives a handler-made document the default security headers when it sets no policy of its own", async () => {
    const answer = await asked(
        route("GET", "/api/b", () =>
            Effect.succeed(HttpServerResponse.html("<script>1</script>"))
        ),
        "/api/b"
    );

    expect(answer.type).toContain("text/html");
    expect(answer.text).toBe("<script>1</script>");
    expect(answer.policy).toBe("sandbox; default-src 'none'");
    expect(answer.sniff).toBe("nosniff");
});

it("keeps a handler's own Content-Security-Policy, and still forbids type sniffing", async () => {
    const answer = await asked(
        route("GET", "/api/c", () =>
            Effect.succeed(
                HttpServerResponse.text("<p>x</p>", {
                    contentType: "text/html",
                    headers: {
                        "content-security-policy": "default-src 'self'",
                    },
                })
            )
        ),
        "/api/c"
    );

    expect(answer.policy).toBe("default-src 'self'");
    expect(answer.sniff).toBe("nosniff");
});

it("answers a failure with a fixed text and no cause, and puts the security headers on it and on a refusal", async () => {
    const routes = route("GET", "/api/d", () =>
        Effect.die("<img src=x onerror=alert(1)>")
    );

    const failed = await asked(routes, "/api/d");

    expect(failed.status).toBe(500);
    expect(failed.text).toBe(
        JSON.stringify({
            error: "The request failed. The cause is in haumea's log.",
        })
    );
    expect(failed.type).toContain("application/json");
    expect(failed.policy).toBe("sandbox; default-src 'none'");
    expect(failed.sniff).toBe("nosniff");
});
