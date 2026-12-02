// Owns checks of the design tokens (`src/index.css`): the three levels of text, the accent and the red keep the
// contrast of WCAG AA on every background they stand on, in both themes; the text on an accent button reads; the
// focus ring is one rule in the accent; and a person who asked for less motion gets none that repeats.
import { readFileSync } from "node:fs";
import { contrastRatio, parseColor } from "@ui-sdk/core/color";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");

/** The tokens of one theme's block, by name. */
const tokens = (selector: string): ReadonlyMap<string, string> => {
    const block = css.slice(css.indexOf(`\n${selector} {`));

    return new Map(
        Array.from(
            block
                .slice(0, block.indexOf("\n}"))
                .matchAll(/--([\w-]+): ([^;]+);/g),
            (found) => [found[1] ?? "", found[2] ?? ""]
        )
    );
};

/** The contrast ratio of two tokens of a theme, as WCAG defines it. A token that is no color fails the check. */
const contrast = (
    theme: ReadonlyMap<string, string>,
    text: string,
    background: string
): number => {
    const front = parseColor(theme.get(text) ?? "");
    const back = parseColor(theme.get(background) ?? "");

    if (front === null || back === null)
        throw new Error(`Not a color: --${text} or --${background}`);

    return contrastRatio(front, back);
};

/** What text stands on: the page, a raised surface, and a sunken well such as a block of code. */
const BACKGROUNDS = ["canvas", "surface", "sunken"];

const THEMES = [
    ["light", ":root"],
    ["dark", ".dark"],
] as const;

it.each(THEMES)(
    "keeps the three levels of text, the accent and the red at 4.5:1 on every background of the %s theme",
    (_theme, selector) => {
        const theme = tokens(selector);

        for (const background of BACKGROUNDS)
            for (const text of ["ink", "ink-2", "ink-3", "signal", "fault"])
                expect(
                    contrast(theme, text, background),
                    `--${text} on --${background}`
                ).toBeGreaterThanOrEqual(4.5);
    }
);

it.each(THEMES)(
    "keeps body text at 7:1, the text of a primary button at 4.5:1 and the focus ring at 3:1 in the %s theme",
    (_theme, selector) => {
        const theme = tokens(selector);

        for (const background of BACKGROUNDS) {
            expect(contrast(theme, "ink", background)).toBeGreaterThanOrEqual(
                7
            );
            // The ring has the color of the accent.
            expect(
                contrast(theme, "signal", background),
                `the ring on --${background}`
            ).toBeGreaterThanOrEqual(3);
        }

        expect(contrast(theme, "signal-ink", "signal")).toBeGreaterThanOrEqual(
            4.5
        );
        // Text on a tinted block: a tint of the accent, or of the red.
        expect(contrast(theme, "ink", "signal-soft")).toBeGreaterThanOrEqual(7);
        expect(contrast(theme, "fault", "fault-soft")).toBeGreaterThanOrEqual(
            4.5
        );
    }
);

it.each(THEMES)(
    "draws the edge of a field at 3:1, so a field is seen as one before it has the focus, in the %s theme",
    (_theme, selector) => {
        const theme = tokens(selector);

        // A field stands on the page or on a surface; its own background is the surface.
        for (const background of ["canvas", "surface"])
            expect(
                contrast(theme, "edge", background),
                `--edge on --${background}`
            ).toBeGreaterThanOrEqual(3);
    }
);

it.each(THEMES)(
    "keeps every text of a state readable on the tints it stands on in the %s theme",
    (_theme, selector) => {
        const theme = tokens(selector);

        // The selected span of a trace and a token of the prompt input stand on the tint of the accent; the
        // block of what does not work stands on the tint of the red.
        for (const text of ["ink", "ink-2"])
            for (const tint of ["signal-soft", "fault-soft"])
                expect(
                    contrast(theme, text, tint),
                    `--${text} on --${tint}`
                ).toBeGreaterThanOrEqual(4.5);

        // A late wait and a failure are red words on the page, a surface and the red tint.
        for (const background of [...BACKGROUNDS, "fault-soft"])
            expect(
                contrast(theme, "fault", background),
                `--fault on --${background}`
            ).toBeGreaterThanOrEqual(4.5);

        // The mark of a state is no text: its shape is seen at 3:1 against the page.
        for (const mark of ["signal", "fault", "ink-2", "ink-3"])
            expect(
                contrast(theme, mark, "canvas"),
                `the mark --${mark}`
            ).toBeGreaterThanOrEqual(3);
    }
);

it("gives every control the keyboard reaches one visible focus ring, in the color of the accent", () => {
    expect(css.replace(/\s+/g, " ")).toMatch(
        /:where\( a, button, input, select, textarea, summary, \[role="button"\], \[tabindex\] \):focus-visible \{ outline: 2px solid var\(--signal\); outline-offset: 2px;/
    );
});

it("stops every animation that repeats and every transition for a person who asked for less motion", () => {
    const calm = css
        .slice(css.indexOf("@media (prefers-reduced-motion: reduce)"))
        .replace(/\s+/g, " ");

    expect(calm).toContain("animation-iteration-count: 1 !important");
    expect(calm).toContain("animation-duration: 1ms !important");
    expect(calm).toContain("transition-duration: 1ms !important");
    expect(calm).toContain("scroll-behavior: auto !important");
});

it("names one accent and one red, and no third hue", () => {
    for (const [, selector] of THEMES) {
        const hues = new Set(
            [...tokens(selector).values()].flatMap((value) => {
                const color = parseColor(value);

                // A grey that leans to the accent has almost no chroma: only a real color counts.
                return color?.space === "oklch" && (color.coords[1] ?? 0) > 0.05
                    ? [Math.round((color.coords[2] ?? 0) / 30)]
                    : [];
            })
        );

        expect(hues.size, `hues of ${selector}`).toBe(2);
    }
});
