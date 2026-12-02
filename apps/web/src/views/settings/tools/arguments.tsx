// Owns the arguments of a tool as a table a person reads before writing a call or an `args` rule: each
// argument's name, its type, whether a call needs it, the values it may have and what it is.
import { Code } from "@/components/ui/kbd";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { type ToolArgument } from "@/lib/api/settings";

/** The values an argument may have, each as code. */
const Values = ({ values }: { values: unknown[] }) => (
    <span className="flex flex-wrap gap-1">
        {values.map((value, index) => (
            <Code key={index}>{JSON.stringify(value)}</Code>
        ))}
    </span>
);

/** The table of a tool's arguments. A tool without one says so in a line. */
export const ArgumentsTable = ({
    tool,
    arguments: all,
}: {
    tool: string;
    arguments: ToolArgument[];
}) =>
    all.length === 0 ? (
        <p className="text-sm text-ink-2">It takes no argument.</p>
    ) : (
        <Table aria-label={`Arguments of ${tool}`}>
            <TableHeader>
                <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Needed</TableHead>
                    <TableHead>What it is</TableHead>
                </TableRow>
            </TableHeader>
            <TableBody>
                {all.map((argument) => (
                    <TableRow key={argument.name}>
                        <TableCell>
                            <Code>{argument.name}</Code>
                        </TableCell>
                        <TableCell>
                            {argument.values === undefined ? (
                                argument.type
                            ) : (
                                <span className="space-y-1">
                                    <span className="block">one of</span>
                                    <Values values={argument.values} />
                                </span>
                            )}
                        </TableCell>
                        <TableCell>
                            {argument.required ? "required" : "optional"}
                        </TableCell>
                        <TableCell className="whitespace-normal text-ink-2">
                            {argument.description ?? ""}
                        </TableCell>
                    </TableRow>
                ))}
            </TableBody>
        </Table>
    );
