// Owns a plugin's panel: the closed, display-only document language with its structural limits, and panel
// registration and names within one plugin.
import { Predicate, Schema } from "effect";
import type { Work } from "./work.ts";

// The document a panel answers.

/** Accept only absolute HTTP links. No browser code or relative host actions. */
export const httpLink = (href: string): boolean => {
    try {
        const url = new URL(href);

        return url.protocol === "https:" || url.protocol === "http:";
    } catch {
        return false;
    }
};

const Cell = Schema.String;
const Row = Schema.Struct({ label: Cell, value: Cell });
const Cells = Schema.Array(Cell).check(Schema.isMaxLength(8));
const Finite = Schema.Number.check(Schema.isFinite());

/** The dashboard views a frame can ask to read. Each is a trimmed copy of a read the dashboard already makes. */
export const FrameView = Schema.Literals(["overview", "tickets", "health"]);

/** The name of one view a frame can read. */
export type FrameView = typeof FrameView.Type;

/** A panel can contain only these six kinds of display blocks. */
export const PanelBlock = Schema.Union([
    Schema.Struct({ kind: Schema.Literal("text"), text: Cell }),
    Schema.Struct({
        kind: Schema.Literal("rows"),
        rows: Schema.Array(Row).check(Schema.isMaxLength(50)),
    }),
    Schema.Struct({
        kind: Schema.Literal("table"),
        columns: Cells.check(Schema.isMinLength(1)),
        rows: Schema.Array(Cells).check(Schema.isMaxLength(50)),
    }).check(
        Schema.makeFilter(
            (block) =>
                block.rows.every(
                    (row) => row.length === block.columns.length
                ) || "Each table row must have one cell per column."
        )
    ),
    Schema.Struct({
        kind: Schema.Literal("meter"),
        label: Cell,
        value: Finite.check(Schema.isGreaterThanOrEqualTo(0)),
        max: Finite.check(Schema.isGreaterThan(0)),
    }).check(
        Schema.makeFilter(
            (block) =>
                block.value <= block.max ||
                "The meter value must not exceed max."
        )
    ),
    Schema.Struct({
        kind: Schema.Literal("link"),
        label: Cell,
        href: Schema.String.check(
            Schema.isMaxLength(200),
            Schema.makeFilter(
                (href) => httpLink(href) || "Use an absolute http or https URL."
            )
        ),
    }),
    // A whole HTML document of the plugin. The dashboard shows it in a sandboxed frame, never in its own page.
    Schema.Struct({
        kind: Schema.Literal("frame"),
        html: Schema.String.check(
            Schema.isMinLength(1),
            Schema.isMaxLength(200_000)
        ),
        height: Schema.optional(
            Schema.Number.check(
                Schema.isInt(),
                Schema.isBetween({ minimum: 80, maximum: 800 })
            )
        ),
        // The dashboard views this frame asks to read. The page posts them to the frame; a frame sends nothing.
        data: Schema.optional(
            Schema.Array(FrameView).check(Schema.isMaxLength(3))
        ),
    }),
]);

/** One display block, with no host action. Only a frame holds browser code, and it runs apart from the page. */
export type PanelBlock = typeof PanelBlock.Type;

/** A panel answers a list of at most twelve blocks. */
export const PanelDocument = Schema.Array(PanelBlock).check(
    Schema.isMaxLength(12)
);

/** The document returned by a plugin's render function. */
export type PanelDocument = typeof PanelDocument.Type;

// Registration.

/** A display-only panel. Its render function gets no host services. */
export interface PluginPanel {
    readonly id: string;
    readonly title: string;
    readonly pin?: boolean;
    readonly render: () => Work<PanelDocument>;
}

/** Check panel registration before loading a plugin written in JavaScript. */
export const Panel = Schema.Struct({
    id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
    title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
    pin: Schema.optional(Schema.Boolean),
    render: Schema.declare(Predicate.isFunction, { expected: "a function" }),
});

/** Panel ids belong to a plugin; two plugins may use the same id. */
export const panelConflict = (
    panels: ReadonlyArray<PluginPanel>
): string | undefined => {
    const ids = new Set<string>();

    for (const panel of panels) {
        if (ids.has(panel.id)) return `Panel id "${panel.id}" is repeated.`;
        ids.add(panel.id);
    }

    return undefined;
};

// Why a rendered value is no document, for the author of the panel.

const KINDS = PanelBlock.members.map((member) => member.fields.kind.literal);

const checkBlock = Schema.decodeUnknownResult(PanelBlock, {
    onExcessProperty: "error",
});

/** One schema fault as a sentence part: `expected string at ["text"]`, or `the field ["colour"] does not exist`. */
const faultText = (message: string): string => {
    const [what = "", place = ""] = message.split("\n  at ");

    if (what === "Expected no excess property")
        return `the field ${place} does not exist`;

    if (what === "Missing key") return `the field ${place} is missing`;

    const said = what.startsWith("Expected ")
        ? `expected ${what.slice("Expected ".length)}`
        : what;

    return place === "" ? said : `${said} at ${place}`;
};

/**
 * Why a value that `render` answered is not a panel document, or nothing when the dashboard can show it. The text
 * names the block by its place in the list, counted from 0, and says what to change. The type is the contract of
 * `render`; a plugin in plain JavaScript can answer anything, so every part is checked here.
 */
export const panelFault = (rendered: PanelDocument): string | undefined => {
    if (!Array.isArray(rendered))
        return 'render must answer a list of blocks, such as [{ kind: "text", text: "Ready." }]';

    if (rendered.length > 12)
        return `a panel has at most 12 blocks, and render answered ${rendered.length}`;

    for (const [index, block] of rendered.entries()) {
        const kind = Predicate.hasProperty(block, "kind")
            ? block.kind
            : undefined;

        if (!KINDS.some((known) => known === kind))
            return `block [${index}] has the kind ${JSON.stringify(kind)}, which does not exist. Use ${KINDS.slice(0, -1).join(", ")} or ${KINDS.at(-1)}`;

        const checked = checkBlock(block);

        if (checked._tag === "Failure")
            return `block [${index}] (${String(kind)}): ${faultText(checked.failure.message)}`;
    }

    return undefined;
};
