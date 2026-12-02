// Owns a plugin's panels at the dashboard boundary: their execution, validation and redaction, and the document
// and the response of a frame block: what the frame may load, and how it is kept apart.
import { Cause, Effect, Schema } from "effect";
import { HttpServerResponse } from "effect/http";
import { createHash } from "node:crypto";
import type { LoadedPlugin } from "../plugins/loaded.ts";
import {
    type PanelBlock,
    PanelDocument,
    type PluginPanel,
} from "../plugins/panel.ts";
import { type Redactor, secretUrl } from "../plugins/redact.ts";
import { redactorOf } from "../plugins/redact/registry.ts";
import { PluginFailure, ran } from "../plugins/work.ts";

// The text of why a plugin's value for the dashboard could not be used. It goes to the log only, redacted.

/**
 * Why a plugin's status or panel failed, as one text: what the plugin threw or rejected with, or what reading its
 * value threw. A plugin is plain JavaScript: a field can be a getter that throws when the host reads it.
 */
export const pluginCause = <E>(cause: Cause.Cause<E>): string => {
    const found = Cause.squash(cause);

    return String(found instanceof PluginFailure ? found.cause : found);
};

// The document and the response of a plugin's frame block.

/** A frame may run its own inline scripts and styles and show `data:` images. It may load nothing from a network. */
export const FRAME_POLICY =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:";

/** The height of a frame that names none, in pixels. */
export const FRAME_HEIGHT = 320;

const OPENING = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${FRAME_POLICY}">`;

/**
 * Put the policy before everything the plugin wrote. The host writes the start of the document itself, so the
 * policy is always the first element of `<head>`, also when the plugin's text has no `<head>`. The host does not
 * search the plugin's text for a `<head>` tag: a tag inside a comment or an attribute would then hide the policy.
 * A browser ignores a second doctype and a second `<head>` tag, and what follows them stays in the head.
 */
export const frameDocument = (html: string): string => `${OPENING}${html}`;

/** A short name of one document's text. A new text gets a new address, so the dashboard loads the frame again. */
export const frameVersion = (document: string): string =>
    createHash("sha256").update(document).digest("hex").slice(0, 16);

/**
 * Serve one frame document. The header repeats the policy, and its `sandbox` word gives the document an origin
 * of its own even when a person opens the address in a tab. So the document cannot read the dashboard's page,
 * cookies or storage, and cannot call the dashboard's API as the operator: the guard refuses its `null` origin,
 * and the policy stops every request before that.
 */
export const frameResponse = (document: string) =>
    HttpServerResponse.text(document, {
        contentType: "text/html; charset=utf-8",
        headers: {
            "content-security-policy": `${FRAME_POLICY}; sandbox allow-scripts; frame-ancestors 'self'`,
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
            "x-content-type-options": "nosniff",
        },
    });

/** The answer when no frame is at the address, or its panel failed. It holds no text of a plugin. */
export const frameMissing = () => HttpServerResponse.empty({ status: 404 });

// Panel execution, validation and redaction.

/** Where the routes find a panel: the index of its plugin, and its index in that plugin. */
export interface PanelPlace {
    readonly plugin: number;
    readonly panel: number;
}

const query = (place: PanelPlace) =>
    `plugin=${place.plugin}&panel=${place.panel}`;

const clean = (block: PanelBlock, redact: Redactor): PanelBlock => {
    const text = (value: string) => redact(value).slice(0, 200);

    switch (block.kind) {
        case "text":
            return { kind: "text", text: text(block.text) };
        case "rows":
            return {
                kind: "rows",
                rows: block.rows.map((row) => ({
                    label: text(row.label),
                    value: text(row.value),
                })),
            };
        case "table":
            return {
                kind: "table",
                columns: block.columns.map(text),
                rows: block.rows.map((row) => row.map(text)),
            };
        case "meter":
            return { ...block, label: text(block.label) };
        // A redacted URL could lead somewhere else. Hide it instead of changing its destination.
        case "link":
            return !secretUrl(block.href, redact)
                ? { ...block, label: text(block.label) }
                : { kind: "text", text: text(`${block.label} (link hidden)`) };
        // The whole document is redacted first, then the host puts its policy in front. It is not cut.
        case "frame":
            return { ...block, html: frameDocument(redact(block.html)) };
    }
};

/** List panel headings without running any render function. Paths contain no plugin text. */
export const panelList = (plugin: LoadedPlugin, index: number) => {
    const redact = redactorOf(plugin);

    return (plugin.panels ?? []).map((panel, ordinal) => ({
        id: redact(panel.id).slice(0, 200),
        title: redact(panel.title).slice(0, 200),
        pin: panel.pin === true,
        path: `/api/plugin-panel?${query({ plugin: index, panel: ordinal })}`,
    }));
};

/**
 * Render one panel in isolation, within `seconds` and with no host services: the checked, redacted and cut blocks,
 * or the failure itself. The dashboard hides the failure (`rendered`); `haumea plugin check` and a test show it.
 */
export const panelBlocks = (
    plugin: LoadedPlugin,
    panel: PluginPanel,
    seconds = 5
) =>
    ran(panel.render, seconds).pipe(
        Effect.flatMap(
            Schema.decodeUnknownEffect(PanelDocument, {
                onExcessProperty: "error",
            })
        ),
        Effect.map((blocks) =>
            blocks.map((block) => clean(block, redactorOf(plugin)))
        )
    );

const rendered = (plugin: LoadedPlugin, panel: PluginPanel) =>
    panelBlocks(plugin, panel).pipe(
        // A block that throws when the host reads it fails the panel as a rejected render does.
        Effect.catchCause((cause) => {
            const redact = redactorOf(plugin);

            return Effect.logWarning("a plugin's panel failed", {
                plugin: redact(plugin.name),
                panel: redact(panel.id),
                error: redact(pluginCause(cause)),
            }).pipe(Effect.andThen(Effect.fail("failed" as const)));
        })
    );

/**
 * The blocks of one panel for the dashboard. A frame block answers the address of its document and no HTML: the
 * dashboard's own page never holds a plugin's markup. `place` names the panel in that address. `data` names the
 * views the page posts to the frame; the host sends the names only, and the page fills them from its own reads.
 */
export const panelView = (
    plugin: LoadedPlugin,
    panel: PluginPanel,
    place: PanelPlace = { plugin: 0, panel: 0 }
) =>
    rendered(plugin, panel).pipe(
        Effect.map((blocks) => ({
            blocks: blocks.map((block, index) =>
                block.kind === "frame"
                    ? {
                          kind: "frame" as const,
                          path: `/api/plugin-frame?${query(place)}&block=${index}&v=${frameVersion(block.html)}`,
                          height: block.height ?? FRAME_HEIGHT,
                          data: block.data,
                      }
                    : block
            ),
        })),
        Effect.catch(() => Effect.succeed({ error: "Panel failed." }))
    );

/** The document of one frame block, rendered again, or nothing when the block is no frame or the panel failed. */
export const frameView = (
    plugin: LoadedPlugin,
    panel: PluginPanel,
    block: number
) =>
    rendered(plugin, panel).pipe(
        Effect.map((blocks) => {
            const found = blocks[block];

            return found?.kind === "frame" ? found.html : undefined;
        }),
        Effect.catch(() => Effect.succeed(undefined))
    );
