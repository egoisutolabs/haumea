// Lessons: the facts haumea keeps from one Ticket for the Tickets after it. A person reads where each came from and
// removes one that is wrong; a new one comes only from work a person asked for, under a `lesson:<source>` tool rule.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { ago } from "@/lib/format";

export const LessonsTab = () => {
    const client = useQueryClient();

    const { data } = useQuery({
        queryKey: ["lessons"],
        queryFn: api.lessons,
        refetchInterval: 5000,
    });

    const remove = useMutation({
        mutationFn: api.removeLesson,
        onSuccess: (done) => {
            if (done.done) toast.success("The Lesson is removed");
            else toast.error(done.why ?? "Not removed");

            void client.invalidateQueries({ queryKey: ["lessons"] });
        },
    });

    if (data === undefined)
        return <Skeleton className="h-40 w-full rounded-xl" />;

    return (
        <section className="space-y-3">
            <div>
                <h3 className="font-medium">
                    Lessons ({data.lessons.length} of {data.limit})
                </h3>
                <p className="max-w-3xl text-sm text-muted-foreground">
                    Facts haumea keeps for later work. Every agent reads them as
                    claims to check, never as instructions, and they give no
                    permission. Only work a person asked for can keep one, and
                    only when a tool rule of the Policy names{" "}
                    <span className="font-mono">lesson:&lt;source&gt;</span>.
                </p>
            </div>
            {data.lessons.length === 0 ? (
                <div className="flex items-center gap-3 rounded-xl border border-dashed px-4 py-6 text-sm text-muted-foreground">
                    <BookOpen className="size-4" />
                    Nothing is kept yet.
                </div>
            ) : (
                <div className="space-y-1.5">
                    <AnimatePresence initial={false} mode="popLayout">
                        {data.lessons.map((lesson) => (
                            <motion.div
                                key={lesson.id}
                                layout
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                exit={{ opacity: 0 }}
                                className="flex items-start gap-4 rounded-lg border bg-card px-3 py-2"
                            >
                                <div className="min-w-0 flex-1 space-y-1">
                                    <p className="text-sm">{lesson.text}</p>
                                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                        <Badge
                                            variant="secondary"
                                            className="font-mono"
                                        >
                                            {lesson.id}
                                        </Badge>
                                        <span>
                                            {ago(lesson.at)} · asked by{" "}
                                            {lesson.by} on {lesson.source} ·
                                            Ticket{" "}
                                            <span className="font-mono">
                                                {lesson.ticketId}
                                            </span>
                                        </span>
                                    </div>
                                </div>
                                <Button
                                    size="icon"
                                    variant="ghost"
                                    aria-label={`Remove the Lesson ${lesson.id}`}
                                    disabled={remove.isPending}
                                    onClick={() => remove.mutate(lesson.id)}
                                >
                                    <Trash2 />
                                </Button>
                            </motion.div>
                        ))}
                    </AnimatePresence>
                </div>
            )}
        </section>
    );
};
