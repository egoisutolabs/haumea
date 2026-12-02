// Owns the health of haumea's parts on the Overview: one line that says how many work, which opens into the list
// of the parts by their plain labels. A part that does not work is always listed, with what it means for the work.
import { Hint } from "@/components/hint";
import { State } from "@/components/state";
import { Disclosure } from "@/components/ui/disclosure";
import { type Health } from "@/lib/api";
import { span } from "@/lib/format";
import { failing, partWords } from "@/lib/words/health";
import { stateWord } from "@/lib/words/states";

/** The state of a part as a word and for how long: "works for 3 h", "failing for 2 min", "stopped for 40 s". */
const stateLine = (entry: Health, now: number): string =>
    `${stateWord("health", entry.state)} for ${span(now - entry.since)}`;

/** One part: its plain label with the technical name and the detail as a hint, and its state. */
const Part = ({
    name,
    entry,
    now,
}: {
    name: string;
    entry: Health;
    now: number;
}) => {
    const words = partWords(name);

    return (
        <li className="space-y-0.5 py-1.5 text-sm">
            <div className="flex items-baseline gap-3">
                <Hint
                    text={`${name}: ${entry.detail}`}
                    className="min-w-0 truncate"
                >
                    {words.label}
                </Hint>
                <State
                    family="health"
                    state={entry.state}
                    className="ml-auto shrink-0"
                >
                    {stateLine(entry, now)}
                </State>
            </div>
            {entry.state !== "ok" && words.impact !== undefined && (
                <p className="text-ink-2">{words.impact}</p>
            )}
        </li>
    );
};

/** What the line says of the whole board. */
export const healthSummary = (
    health: Readonly<Record<string, Health>>
): string => {
    const parts = Object.keys(health).length;
    const failed = failing(health).length;

    if (parts === 0) return "No part has reported yet";

    return failed === 0
        ? `All ${parts} parts work`
        : `${failed} of ${parts} parts ${failed === 1 ? "does" : "do"} not work`;
};

/** Shows the health of every part: closed, one line; open, each part by its label. */
export const HealthParts = ({
    health,
    now,
}: {
    health: Readonly<Record<string, Health>>;
    /** The server's time, so a span does not depend on the clock of the browser. */
    now: number;
}) => {
    const parts = Object.entries(health);
    const failed = failing(health);
    const well = parts.filter(([, entry]) => entry.state === "ok");
    const summary = healthSummary(health);

    return (
        <div className="space-y-1">
            {failed.length > 0 && (
                <ul
                    aria-label="Parts that do not work"
                    className="divide-y divide-line"
                >
                    {failed.map(([name, entry]) => (
                        <Part key={name} name={name} entry={entry} now={now} />
                    ))}
                </ul>
            )}
            {well.length === 0 ? (
                <p className="py-1 text-sm text-ink-3">
                    {summary}.{" "}
                    {parts.length === 0 &&
                        "Each background part of haumea, each model and each tool server shows here when it starts."}
                </p>
            ) : (
                <Disclosure
                    summary={
                        <span aria-label={`Health: ${summary}`}>{summary}</span>
                    }
                >
                    <ul
                        aria-label="Parts that work"
                        className="divide-y divide-line pl-5"
                    >
                        {well.map(([name, entry]) => (
                            <Part
                                key={name}
                                name={name}
                                entry={entry}
                                now={now}
                            />
                        ))}
                    </ul>
                </Disclosure>
            )}
        </div>
    );
};
