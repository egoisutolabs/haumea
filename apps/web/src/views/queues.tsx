// Queues: the work haumea still owes (effects), and the messages that did not go out.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Play } from "lucide-react";
import { toast } from "sonner";
import { StateBadge } from "@/components/status";
import { useTicketSheet } from "@/components/ticket-sheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { api } from "@/lib/api";

const PARKED = Number.MAX_SAFE_INTEGER;

const Calm = ({ text }: { text: string }) => (
    <div className="flex items-center gap-3 rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
        <CircleCheck className="size-5 text-emerald-500" />
        {text}
    </div>
);

export const Queues = () => {
    const client = useQueryClient();
    const sheet = useTicketSheet();

    const effects = useQuery({
        queryKey: ["effects"],
        queryFn: api.effects,
        refetchInterval: 3000,
    });

    const messages = useQuery({
        queryKey: ["messages"],
        queryFn: api.messages,
        refetchInterval: 3000,
    });

    const parked = (effects.data ?? []).filter(
        (row) => row.due >= PARKED
    ).length;

    const unpark = useMutation({
        mutationFn: api.unpark,
        onSuccess: () => {
            toast.success("The parked work runs again");
            void client.invalidateQueries({ queryKey: ["effects"] });
        },
    });

    return (
        <div className="mx-auto max-w-5xl space-y-8 p-8">
            <section className="space-y-3">
                <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold tracking-tight">
                        Work that waits to run
                    </h2>
                    {parked > 0 && (
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={unpark.isPending}
                            onClick={() => unpark.mutate()}
                        >
                            <Play /> Run {parked} parked again
                        </Button>
                    )}
                </div>
                {(effects.data ?? []).length === 0 ? (
                    <Calm text="Nothing waits." />
                ) : (
                    <Card>
                        <CardContent>
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Kind</TableHead>
                                        <TableHead>For</TableHead>
                                        <TableHead>State</TableHead>
                                        <TableHead>Failed attempts</TableHead>
                                        <TableHead>Last error</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {(effects.data ?? []).map((row) => (
                                        <TableRow
                                            key={`${row.kind}:${row.key}`}
                                        >
                                            <TableCell className="font-medium">
                                                {row.kind}
                                            </TableCell>
                                            <TableCell className="max-w-64 truncate font-mono text-xs">
                                                {row.key}
                                            </TableCell>
                                            <TableCell>
                                                <StateBadge
                                                    state={
                                                        row.due >= PARKED
                                                            ? "parked"
                                                            : row.attempts > 0
                                                              ? "pending"
                                                              : "waiting"
                                                    }
                                                >
                                                    {row.due >= PARKED
                                                        ? "parked"
                                                        : row.attempts > 0
                                                          ? "tries again"
                                                          : "waits"}
                                                </StateBadge>
                                            </TableCell>
                                            <TableCell>
                                                {row.attempts > 0
                                                    ? row.attempts
                                                    : ""}
                                            </TableCell>
                                            <TableCell
                                                className="max-w-80 truncate text-xs text-muted-foreground"
                                                title={row.error}
                                            >
                                                {row.error}
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>
                )}
            </section>

            <section className="space-y-3">
                <h2 className="text-lg font-semibold tracking-tight">
                    Messages that did not go out
                </h2>
                {(messages.data ?? []).length === 0 ? (
                    <Calm text="Every message went out." />
                ) : (
                    <Card>
                        <CardContent>
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>State</TableHead>
                                        <TableHead>To</TableHead>
                                        <TableHead>Message</TableHead>
                                        <TableHead>Attempts</TableHead>
                                        <TableHead>Last error</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {(messages.data ?? []).map((entry) => (
                                        <TableRow
                                            key={entry.message.id}
                                            className="cursor-pointer"
                                            onClick={() =>
                                                entry.message.ticketId !==
                                                    undefined &&
                                                sheet.open(
                                                    entry.message.ticketId
                                                )
                                            }
                                        >
                                            <TableCell>
                                                <StateBadge
                                                    state={entry.state}
                                                />
                                            </TableCell>
                                            <TableCell className="text-xs">
                                                {entry.message.channel.source}
                                            </TableCell>
                                            <TableCell className="max-w-80 truncate">
                                                {entry.message.text}
                                            </TableCell>
                                            <TableCell>
                                                {entry.attempts}
                                            </TableCell>
                                            <TableCell
                                                className="max-w-64 truncate text-xs text-muted-foreground"
                                                title={entry.error}
                                            >
                                                {entry.error}
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>
                )}
            </section>
        </div>
    );
};
