// Owns the paged read of one kind of activity record: a page is finished before the next one is asked.
import { Effect } from "effect";
import type { ActivityCursor } from "../../core/ports.ts";

/** How many records one page holds. */
const PAGE = 200;

/** Visit every record after `since` and at or before `through`, page by page, in the read's own order. */
export const visitPages = <A>(options: {
    /** Read one page after the cursor. */
    readonly read: (
        cursor: ActivityCursor,
        limit: number,
        through?: number
    ) => Effect.Effect<ReadonlyArray<A>>;
    /** The place of a record in the read's order: the next page starts after the last one visited. */
    readonly key: (record: A) => { readonly at: number; readonly id: string };
    readonly since: number;
    readonly through: number;
    readonly visit: (record: A) => Effect.Effect<void>;
}) =>
    Effect.gen(function* () {
        let cursor: ActivityCursor = { at: options.since };

        while (true) {
            const page = yield* options.read(cursor, PAGE, options.through);
            const last = page.at(-1);

            if (last === undefined) return;

            for (const record of page) yield* options.visit(record);

            cursor = options.key(last);
        }
    });
