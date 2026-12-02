// Owns the view of a tool result's structured data in a trace: closed by default, then a small table,
// a list of keys and values, or JSON text, each within its bound, with a button that copies the whole value.
import { Check, ChevronRight, Copy, Table2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import {
    DATA_BOUNDS,
    dataSummary,
    dataText,
    dataView,
    type DataView,
    type Json,
} from "@/lib/result-data";
import { cn } from "@/lib/utils";

const cellStyle = "max-w-64 px-2 py-1 align-top break-words";

/** What a view leaves out, in one line. Nothing when it shows everything. */
const leftOut = (view: DataView): string | undefined => {
    if (view.form === "json")
        return view.cut
            ? `The first ${DATA_BOUNDS.text} characters. Copy has all of it.`
            : undefined;

    const shown = view.form === "table" ? view.rows.length : view.fields.length;
    const what = view.form === "table" ? "rows" : "fields";

    const rows =
        shown < view.total
            ? [`The first ${shown} of ${view.total} ${what}.`]
            : [];

    const columns =
        view.form === "table" && view.columns.length < view.keys
            ? [`The first ${view.columns.length} of ${view.keys} columns.`]
            : [];

    const parts = [...rows, ...columns];

    return parts.length === 0
        ? undefined
        : `${parts.join(" ")} Copy has all of it.`;
};

const Body = ({ view }: { view: DataView }) => {
    if (view.form === "json")
        return (
            <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink-3">
                {view.text}
            </pre>
        );

    if (view.form === "fields")
        return (
            <table className="w-full text-[11px]">
                <tbody>
                    {view.fields.map(([key, value]) => (
                        <tr
                            key={key}
                            className="border-b border-line last:border-0"
                        >
                            <th
                                scope="row"
                                className={cn(
                                    cellStyle,
                                    "text-left font-mono font-normal text-ink-3"
                                )}
                            >
                                {key}
                            </th>
                            <td className={cellStyle}>{value}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        );

    return (
        <table className="w-full text-[11px]">
            <thead>
                <tr className="border-b border-line">
                    {view.columns.map((column) => (
                        <th
                            key={column}
                            scope="col"
                            className={cn(
                                cellStyle,
                                "text-left font-mono font-normal text-ink-3"
                            )}
                        >
                            {column}
                        </th>
                    ))}
                </tr>
            </thead>
            <tbody>
                {view.rows.map((row, index) => (
                    <tr
                        key={index}
                        className="border-b border-line last:border-0"
                    >
                        {row.map((value, column) => (
                            <td key={column} className={cellStyle}>
                                {value}
                            </td>
                        ))}
                    </tr>
                ))}
            </tbody>
        </table>
    );
};

/** The structured data of one tool result. `name` is the tool, for the labels of the two buttons. */
export const ResultData = ({ name, data }: { name: string; data: Json }) => {
    const [open, setOpen] = useState(false);
    const [copied, setCopied] = useState(false);
    const view = dataView(data);
    const note = leftOut(view);

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(dataText(data));
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
            toast.success("The data is copied");
        } catch {
            toast.error(
                "The browser did not allow the copy. Open the data and select it."
            );
        }
    };

    return (
        <div className="rounded-md bg-sunken">
            <div className="flex items-center gap-1 pr-1">
                <button
                    type="button"
                    aria-expanded={open}
                    aria-label={`Data of ${name}: ${dataSummary(data)}`}
                    onClick={() => setOpen((was) => !was)}
                    className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left text-xs hover:text-ink"
                >
                    <ChevronRight
                        className={cn(
                            "size-3.5 text-ink-3 transition-transform",
                            open && "rotate-90"
                        )}
                    />
                    <Table2 className="size-3.5 text-ink-3" />
                    <span>Data</span>
                    <span className="text-ink-3">{dataSummary(data)}</span>
                </button>
                <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Copy the data of ${name} as JSON`}
                    onClick={() => void copy()}
                >
                    {copied ? <Check /> : <Copy />}
                </Button>
            </div>
            {open && (
                <div className="max-h-80 overflow-auto border-t border-line px-1 py-1">
                    <Body view={view} />
                    {note !== undefined && (
                        <p className="px-2 py-1 text-[11px] text-ink-3">
                            {note}
                        </p>
                    )}
                </div>
            )}
        </div>
    );
};
