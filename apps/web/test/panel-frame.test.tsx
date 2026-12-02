// @vitest-environment jsdom
// Owns checks that a plugin's frame is kept apart from the dashboard's page.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PanelBlock } from "@/components/plugin-panel";

afterEach(cleanup);

const path = "/api/plugin-frame?plugin=0&panel=0&block=1&v=0123456789abcdef";

it("shows a frame with scripts allowed and nothing else, so it cannot act as the operator", () => {
    render(
        <PanelBlock
            block={{ kind: "frame", path, height: 400 }}
            title="Queue chart"
        />
    );
    const frame = screen.getByTitle("Queue chart");
    expect(frame.tagName).toBe("IFRAME");
    // Exactly one word: no allow-same-origin, allow-forms, allow-popups or allow-top-navigation.
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame.getAttribute("loading")).toBe("lazy");
    expect(frame.getAttribute("src")).toBe(path);
    // The page holds no markup of the plugin: the document comes from the host's guarded address.
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    expect(frame.style.height).toBe("400px");
});

it("names a frame when the panel gives no title", () => {
    render(<PanelBlock block={{ kind: "frame", path, height: 320 }} />);
    expect(screen.getByTitle("Plugin frame").getAttribute("sandbox")).toBe(
        "allow-scripts"
    );
});

it.each([
    "https://evil.example/page",
    "//evil.example/page",
    "javascript:alert(1)",
    "/api/tickets",
])("shows no frame for an address the host did not make: %s", (address) => {
    render(
        <PanelBlock block={{ kind: "frame", path: address, height: 320 }} />
    );
    expect(document.querySelector("iframe")).toBeNull();
});

it("a browser keeps the host's policy first in the head, whatever the plugin wrote after it", () => {
    const opening =
        '<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'">';

    for (const html of [
        "<!doctype html><html lang='en'><head><title>Chart</title></head><body><p>Hi</p></body></html>",
        "<p>No head</p>",
        "<!-- <head> --><script>1</script>",
        '<html data-x="<head>"><script>1</script>',
    ]) {
        const parsed = new DOMParser().parseFromString(
            `${opening}${html}`,
            "text/html"
        );

        const first = parsed.head.firstElementChild;
        expect(first?.getAttribute("http-equiv")).toBe(
            "Content-Security-Policy"
        );
        expect(parsed.querySelectorAll("head").length).toBe(1);
        expect(parsed.compatMode).toBe("CSS1Compat");
    }
});
