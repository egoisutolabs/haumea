// Owns the documented jsdom gaps for the tests that render a view: the popups of ui-sdk, and `matchMedia`. Import
// this file before the app.
import "./support/match-media";
import { beforeAll } from "vitest";

function visible(element: Element) {
    if (!element.isConnected) return false;

    for (let node: Element | null = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);

        if (
            node.hasAttribute("hidden") ||
            style.display === "none" ||
            style.visibility === "hidden"
        )
            return false;
    }

    return true;
}

beforeAll(() => {
    // These SDK stubs render popups. Native top-layer behavior needs a browser.
    HTMLElement.prototype.showPopover ??= function () {};

    HTMLElement.prototype.hidePopover ??= function () {};

    Element.prototype.getAnimations ??= () => [];
    Element.prototype.scrollIntoView ??= function () {};

    // Mirrors the SDK test helper: jsdom has no layout boxes for focus checks.
    Element.prototype.checkVisibility ??= function () {
        return visible(this);
    };

    document.head.append(
        Object.assign(document.createElement("style"), {
            textContent: "[popover] { display: block !important }",
        })
    );
});
