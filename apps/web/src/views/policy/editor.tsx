// The Policy editor of Settings: the Policy in force as a draft a person changes, a bar that shows what a save
// would change, and the saved revisions. A save holds at once; no running work is stopped.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, RotateCcw, Save, TriangleAlert } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, type PolicyConfig, type PolicyState } from "@/lib/api";
import { ago } from "@/lib/format";
import { changes } from "@/lib/policy";
import { keepDraft, loadDraft } from "@/lib/policy-draft";
import {
    Block,
    ModePart,
    RulesPart,
    SourcesPart,
    ToolsPart,
} from "@/views/policy/sections";

/** The draft: the Policy a person edits, and the revision it started from. */
interface Draft {
    base: number;
    policy: PolicyConfig;
    /** Counts each time the whole draft is replaced, so the fields start again from it. */
    generation: number;
}

const Revisions = ({
    state,
    onLoad,
}: {
    state: PolicyState;
    onLoad: (policy: PolicyConfig) => void;
}) => (
    <Block
        title="Saved revisions"
        hint="Every save, newest first. Loading one puts it in the editor; it holds only after you save it."
    >
        <div className="divide-y rounded-xl border bg-card">
            {state.history.map((entry, index) => {
                const older = state.history[index + 1];

                const lines =
                    older === undefined
                        ? ["The first revision, from the config file."]
                        : changes(older.policy, entry.policy);

                return (
                    <div
                        key={entry.revision}
                        className="flex items-start gap-3 px-4 py-3"
                    >
                        <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums">
                            {entry.revision}
                        </span>
                        <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 text-sm">
                                <span className="font-medium">{entry.by}</span>
                                <span className="text-muted-foreground">
                                    {ago(entry.at)}
                                </span>
                                <span className="font-mono text-xs text-muted-foreground">
                                    {entry.version}
                                </span>
                                {entry.revision === state.revision && (
                                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-600 dark:text-emerald-400">
                                        in force
                                    </span>
                                )}
                            </div>
                            <ul className="mt-1 text-xs text-muted-foreground">
                                {lines.map((line) => (
                                    <li key={line}>{line}</li>
                                ))}
                            </ul>
                        </div>
                        {entry.revision !== state.revision && (
                            <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => onLoad(entry.policy)}
                            >
                                <RotateCcw /> Load
                            </Button>
                        )}
                    </div>
                );
            })}
        </div>
    </Block>
);

export const PolicyEditor = ({ configured }: { configured: string[] }) => {
    const client = useQueryClient();
    const [draft, setDraft] = useState<Draft | undefined>();
    const [confirming, setConfirming] = useState(false);

    const { data } = useQuery({
        queryKey: ["policy"],
        queryFn: api.policy,
        refetchInterval: 10_000,
    });

    const pending =
        data === undefined || draft === undefined
            ? []
            : changes(data.policy, draft.policy);

    const dirty =
        data !== undefined &&
        draft !== undefined &&
        JSON.stringify(data.policy) !== JSON.stringify(draft.policy);

    // The draft follows the Policy in force until a person changes it.
    useEffect(() => {
        if (data === undefined || dirty) return;

        setDraft((old) =>
            old?.base === data.revision
                ? old
                : {
                      base: data.revision,
                      // Edits of this revision that a reload interrupted come back.
                      policy: loadDraft(data.revision) ?? data.policy,
                      generation: (old?.generation ?? 0) + 1,
                  }
        );
    }, [data, dirty]);

    // The session keeps the unsaved edits, and forgets them once they are saved or discarded.
    useEffect(() => {
        keepDraft(
            dirty && draft !== undefined
                ? { base: draft.base, policy: draft.policy }
                : undefined
        );
    }, [dirty, draft]);

    const save = useMutation({
        mutationFn: (now: Draft) => api.savePolicy(now.policy, now.base),
        onSuccess: async (done) => {
            if (done.done)
                toast.success(`Saved as revision ${done.revision}`, {
                    description: "It holds from now on.",
                });
            else toast.error(done.why ?? "The Policy was not saved.");

            await client.invalidateQueries({ queryKey: ["policy"] });

            // Only now, with the saved revision loaded, the draft starts again from the Policy in force. Before
            // that it would start from the old one and look like an unsaved change.
            if (done.done) setDraft(undefined);

            await client.invalidateQueries({ queryKey: ["settings"] });
            await client.invalidateQueries({ queryKey: ["overview"] });
        },
        onError: () => toast.error("haumea did not answer."),
    });

    if (data === undefined || draft === undefined)
        return <Skeleton className="h-64 w-full rounded-xl" />;

    // While a save runs, the draft is the one that was sent: an edit made now would be lost with it.
    const change = (policy: PolicyConfig) => {
        if (!save.isPending) setDraft({ ...draft, policy });
    };

    const replace = (policy: PolicyConfig) =>
        setDraft({
            base: data.revision,
            policy,
            generation: draft.generation + 1,
        });

    const stale = dirty && draft.base !== data.revision;

    return (
        <div className="space-y-8 pb-24">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-dashed px-4 py-2.5 text-sm text-muted-foreground">
                <History className="size-4" />
                Revision{" "}
                <span className="font-medium text-foreground">
                    {data.revision}
                </span>{" "}
                is in force, saved by {data.by} {ago(data.at)}.
                <span className="font-mono text-xs">{data.version}</span>
                {data.fileVersion !== data.version && (
                    <span className="w-full text-xs">
                        The config file's Policy is another one: it was only the
                        first revision, and is not read again.
                    </span>
                )}
            </div>

            <fieldset
                key={draft.generation}
                disabled={save.isPending}
                className="min-w-0 space-y-8 disabled:opacity-60"
            >
                <ModePart policy={draft.policy} change={change} />
                <RulesPart policy={draft.policy} change={change} />
                <SourcesPart
                    policy={draft.policy}
                    change={change}
                    configured={configured}
                />
                <ToolsPart policy={draft.policy} change={change} />
            </fieldset>

            <Revisions state={data} onLoad={replace} />

            <AnimatePresence>
                {dirty && (
                    <motion.div
                        initial={{ y: 80, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        exit={{ y: 80, opacity: 0 }}
                        transition={{
                            type: "spring",
                            stiffness: 420,
                            damping: 32,
                        }}
                        className="fixed bottom-6 left-1/2 z-40 flex w-[min(42rem,calc(100vw-6rem))] -translate-x-1/2 items-center gap-3 rounded-2xl border bg-popover px-4 py-3 shadow-xl"
                    >
                        {stale ? (
                            <TriangleAlert className="size-4 shrink-0 text-amber-500" />
                        ) : (
                            <span className="size-2 shrink-0 rounded-full bg-amber-500" />
                        )}
                        <span className="min-w-0 flex-1 truncate text-sm">
                            {stale
                                ? `Revision ${data.revision} was saved while you edited. Discard, then make the change again.`
                                : pending.length === 1
                                  ? pending[0]
                                  : `${pending.length} changes not saved`}
                        </span>
                        <Button
                            size="sm"
                            variant="ghost"
                            disabled={save.isPending}
                            onClick={() => replace(data.policy)}
                        >
                            Discard
                        </Button>
                        <Button
                            size="sm"
                            disabled={stale || save.isPending}
                            onClick={() => setConfirming(true)}
                        >
                            <Save /> Review and save
                        </Button>
                    </motion.div>
                )}
            </AnimatePresence>

            <AlertDialog open={confirming} onOpenChange={setConfirming}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Save the Policy?</AlertDialogTitle>
                        <AlertDialogDescription>
                            It holds at once for every new message and every
                            tool call. Running work is not stopped; each open
                            Ticket gets a note that the Policy changed.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <ul className="max-h-60 space-y-1 overflow-y-auto rounded-lg border bg-muted/40 p-3 text-sm">
                        {pending.map((line) => (
                            <li key={line}>{line}</li>
                        ))}
                    </ul>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Keep editing</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                setConfirming(false);
                                save.mutate(draft);
                            }}
                        >
                            Save as revision {data.revision + 1}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
};
