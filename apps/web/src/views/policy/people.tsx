// Owns the section for each Source's part of the Policy: who may ask haumea for work, the machine senders it
// listens to, and what a message becomes in each place (the admission rows), as sentences with one choice each.
import { Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { TextField } from "@/components/field";
import { Code, EmptyLine } from "@/components/list-states";
import { Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import type { AdmissionRow, Listed, SourcePolicy } from "@/lib/api";
import type { PolicyTerms } from "@/lib/api/policy-review";
import { listedProblem } from "@/lib/policy";
import type { PartProps } from "@/views/policy/shared";

/** The row that holds for every place without a row of its own. */
const ANY = "*";

/** A list of people or machine senders: one line each, and two fields that add one. */
const Senders = ({
    title,
    hint,
    empty,
    what,
    list,
    onChange,
}: {
    title: string;
    hint: string;
    empty: string;
    /** What one entry is, for the labels: `person`, `machine sender`. */
    what: string;
    list: Listed[];
    onChange: (list: Listed[]) => void;
}) => {
    const [id, setId] = useState("");
    const [name, setName] = useState("");
    const typed = id !== "" || name !== "";
    const problem = typed ? listedProblem(id, name, list) : undefined;

    const add = () => {
        if (!typed || problem !== undefined) return;

        onChange([
            ...list,
            name.trim() === ""
                ? { id: id.trim() }
                : { id: id.trim(), name: name.trim() },
        ]);
        setId("");
        setName("");
    };

    return (
        <div className="space-y-1.5">
            <h3 className="text-base font-medium">
                {title} <span className="font-normal text-ink-3">· {hint}</span>
            </h3>
            {list.length === 0 && (
                <EmptyLine className="py-0">{empty}</EmptyLine>
            )}
            <ul aria-label={title} className="empty:hidden">
                {list.map((entry) => (
                    <li
                        key={entry.id}
                        className="flex animate-arrive items-center gap-2 border-b border-line py-1.5 pl-2 last:border-0"
                    >
                        <span className="min-w-0 flex-1 truncate text-base">
                            {entry.name !== undefined && entry.name !== "" && (
                                <span className="mr-2">{entry.name}</span>
                            )}
                            <Code>{entry.id}</Code>
                        </span>
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove ${entry.name ?? entry.id}`}
                            onClick={() =>
                                onChange(
                                    list.filter((old) => old.id !== entry.id)
                                )
                            }
                        >
                            <X />
                        </Button>
                    </li>
                ))}
            </ul>
            <div className="flex flex-wrap items-start gap-2 pt-1">
                <TextField
                    label={`Id of a ${what} to add`}
                    hideLabel
                    value={id}
                    onValueChange={setId}
                    onEnter={add}
                    error={problem}
                    placeholder="id the Source uses"
                    mono
                    className="w-52 max-w-full"
                />
                <TextField
                    label={`Name of the ${what}`}
                    hideLabel
                    value={name}
                    onValueChange={setName}
                    onEnter={add}
                    placeholder="name (to read, optional)"
                    className="w-52 max-w-full"
                />
                <Button
                    disabled={!typed || problem !== undefined}
                    onClick={add}
                >
                    <Plus /> Add
                </Button>
            </div>
        </div>
    );
};

/** One place of a Source: three kinds of message, each with what it becomes. */
const Place = ({
    name,
    cells,
    terms,
    removable,
    onChange,
    onRemove,
}: {
    name: string;
    cells: AdmissionRow;
    terms: PolicyTerms;
    removable: boolean;
    onChange: (cells: AdmissionRow) => void;
    onRemove: () => void;
}) => (
    <li className="animate-arrive border-b border-line py-2 pl-2 last:border-0">
        <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 text-sm font-medium">
                {name === ANY ? (
                    <>
                        Every place{" "}
                        <span className="font-normal text-ink-3">
                            without a row of its own · <Code>*</Code>
                        </span>
                    </>
                ) : (
                    <>
                        In <Code>{name}</Code>
                    </>
                )}
            </span>
            {removable && (
                <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={
                        name === ANY
                            ? "Back to the defaults for every place"
                            : `Remove the place ${name}`
                    }
                    onClick={onRemove}
                >
                    <Trash2 />
                </Button>
            )}
        </div>
        <dl>
            {terms.cells.map((term) => (
                <div
                    key={term.cell}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1"
                >
                    <dt className="min-w-0 flex-1 basis-64 text-sm text-ink-2">
                        {term.message}
                    </dt>
                    <dd className="flex items-center gap-2 max-sm:w-full">
                        <span aria-hidden="true" className="text-ink-3">
                            →
                        </span>
                        <Select
                            aria-label={`${name === ANY ? "Every place" : name}: ${term.message}`}
                            className="w-80 max-w-full whitespace-nowrap max-sm:w-full"
                            value={cells[term.cell] ?? term.preset}
                            options={term.values.map((value) => ({
                                value,
                                label: `${terms.admission[value] ?? value} · ${value}`,
                            }))}
                            onValueChange={(value) =>
                                onChange({ ...cells, [term.cell]: value })
                            }
                        />
                    </dd>
                </div>
            ))}
        </dl>
    </li>
);

/** What a message becomes in each place of one Source. */
const Places = ({
    part,
    terms,
    onChange,
}: {
    part: SourcePolicy;
    terms: PolicyTerms;
    onChange: (admission: SourcePolicy["admission"]) => void;
}) => {
    const [row, setRow] = useState("");
    const name = row.trim();

    const problem =
        name !== "" && part.admission[name] !== undefined
            ? `The place ${name} has a row already.`
            : undefined;

    const add = () => {
        if (name === "" || problem !== undefined) return;

        onChange({ ...part.admission, [name]: {} });
        setRow("");
    };

    const without = (gone: string) =>
        Object.fromEntries(
            Object.entries(part.admission).filter(([key]) => key !== gone)
        );

    // The row of every place is always on the page: without one, it shows the defaults.
    const names = [
        ...Object.keys(part.admission).filter((key) => key !== ANY),
        ANY,
    ];

    return (
        <div className="space-y-1.5">
            <h3 className="text-base font-medium">
                <span title="admission in the Policy file">
                    What a message becomes
                </span>
            </h3>
            <p className="text-sm text-ink-2">
                A message of an allowed person that mentions haumea is always a
                request. For every other message, by the place it came in:
            </p>
            <ul aria-label="Places">
                {names.map((place) => (
                    <Place
                        key={place}
                        name={place}
                        cells={part.admission[place] ?? {}}
                        terms={terms}
                        removable={part.admission[place] !== undefined}
                        onChange={(cells) =>
                            onChange({ ...part.admission, [place]: cells })
                        }
                        onRemove={() => onChange(without(place))}
                    />
                ))}
            </ul>
            <div className="flex flex-wrap items-start gap-2 pt-1">
                <TextField
                    label="A place to add"
                    hideLabel
                    value={row}
                    onValueChange={setRow}
                    onEnter={add}
                    error={problem}
                    placeholder="a place, such as one channel"
                    mono
                    className="w-80 max-w-full"
                />
                <Button
                    disabled={name === "" || problem !== undefined}
                    onClick={add}
                >
                    <Plus /> Add a place
                </Button>
            </div>
        </div>
    );
};

/** The people, the machine senders and the places of each Source. */
export const PeoplePart = ({
    policy,
    change,
    review,
    configured,
}: PartProps & { configured: string[] }) => {
    const ids = Array.from(
        new Set([...configured, ...Object.keys(policy.sources)])
    );

    const set = (id: string, part: SourcePolicy | undefined) =>
        change({
            ...policy,
            sources: Object.fromEntries([
                ...Object.entries(policy.sources).filter(([key]) => key !== id),
                ...(part === undefined ? [] : [[id, part] as const]),
            ]),
        });

    if (ids.length === 0)
        return (
            <EmptyLine>
                No Source is configured. Each Source shows here with the people
                it obeys. Add one with{" "}
                <Code>haumea source add &lt;kind&gt; &lt;id&gt;</Code>.
            </EmptyLine>
        );

    return (
        <div className="space-y-10">
            {ids.map((id) => {
                const part = policy.sources[id];

                return (
                    <Section
                        key={id}
                        title={`Source ${id}`}
                        aside={
                            part === undefined ? undefined : (
                                <button
                                    type="button"
                                    className="rounded-sm underline decoration-line-strong underline-offset-4 hover:text-ink"
                                    onClick={() => set(id, undefined)}
                                >
                                    Take {id} out of the Policy
                                </button>
                            )
                        }
                    >
                        {part === undefined ? (
                            <div className="flex flex-wrap items-center gap-3 py-1">
                                <p className="min-w-0 flex-1 basis-64 text-sm text-ink-2">
                                    Not in the Policy: haumea ignores every
                                    message of this Source.
                                </p>
                                <Button
                                    onClick={() =>
                                        set(id, {
                                            allowed: [],
                                            bots: [],
                                            admission: {},
                                        })
                                    }
                                >
                                    <Plus /> Add {id} to the Policy
                                </Button>
                            </div>
                        ) : (
                            <div className="space-y-6 pt-1">
                                <Senders
                                    title="Who may ask"
                                    hint="the allowed people; they also approve tool calls"
                                    what="person"
                                    empty="Nobody: no person can ask haumea for work here."
                                    list={part.allowed}
                                    onChange={(allowed) =>
                                        set(id, { ...part, allowed })
                                    }
                                />
                                <Senders
                                    title="Machine senders"
                                    hint="the bots whose messages count as events"
                                    what="machine sender"
                                    empty="None: a message of a bot is ignored."
                                    list={part.bots}
                                    onChange={(bots) =>
                                        set(id, { ...part, bots })
                                    }
                                />
                                <Places
                                    part={part}
                                    terms={review.terms}
                                    onChange={(admission) =>
                                        set(id, { ...part, admission })
                                    }
                                />
                            </div>
                        )}
                    </Section>
                );
            })}
        </div>
    );
};
