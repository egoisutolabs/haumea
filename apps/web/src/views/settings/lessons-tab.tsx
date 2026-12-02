// Owns the Lessons tab of Settings: the facts haumea keeps from one piece of work for the work after it, the
// work each came from, and the removal of one, which a person can take back.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import {
    Code,
    EmptyState,
    FirstRead,
    InlineLink,
} from "@/components/list-states";
import { Line } from "@/components/markdown";
import { Button, buttonClass } from "@/components/ui/button";
import { Confirm } from "@/components/ui/dialog";
import { Meter } from "@/components/ui/meter";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { type Lesson, api } from "@/lib/api";
import { ago, moment } from "@/lib/format";
import { href } from "@/lib/route";
import { Hint } from "@/components/hint";
import { Block } from "@/views/settings/block";

/** Removes a Lesson, and offers in the notice to bring it back. One removal runs at a time. */
const useRemoval = () => {
    const client = useQueryClient();

    const again = () =>
        void client.invalidateQueries({ queryKey: ["lessons"] });

    const restore = async (lesson: Lesson) => {
        const answer = await api.restoreLesson(lesson.id);

        if (answer.done) toast.success("The Lesson is back");
        else toast.error(answer.why ?? answer.error ?? "Not brought back");

        again();
    };

    return useMutation({
        mutationFn: (lesson: Lesson) => api.setLessonAside(lesson.id),
        onSuccess: (answer, lesson) => {
            if (answer.done)
                toast.success("The Lesson is removed", {
                    description: "Agents do not read it any more.",
                    duration: 12_000,
                    action: {
                        label: "Undo",
                        onAction: () => void restore(lesson),
                    },
                });
            else toast.error(answer.why ?? answer.error ?? "Not removed");

            again();
        },
    });
};

const LessonRow = ({
    lesson,
    removal,
}: {
    lesson: Lesson;
    removal: ReturnType<typeof useRemoval>;
}) => (
    <li className="flex animate-arrive items-start gap-4 border-b border-line py-3 last:border-0">
        <div className="min-w-0 flex-1 space-y-1">
            <p className="text-base break-words">
                <Line text={lesson.text} />
            </p>
            <p className="text-xs text-ink-3">
                From{" "}
                <InlineLink
                    href={href("work", lesson.ticketId)}
                    className="font-normal"
                >
                    the work {lesson.by} asked for on {lesson.source}
                </InlineLink>
                {" · kept "}
                <Hint text={moment(lesson.at)}>{ago(lesson.at)}</Hint>
                {" · every agent reads it, on every Source · "}
                <Code>{lesson.id}</Code>
            </p>
        </div>
        <Confirm
            trigger={
                <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove the Lesson ${lesson.id}`}
                    disabled={removal.isPending}
                />
            }
            extra={<Trash2 />}
            title="Remove this Lesson?"
            confirm="Remove the Lesson"
            cancel="Keep it"
            onConfirm={() => removal.mutate(lesson)}
        >
            Agents do not read it any more. You can bring it back with Undo in
            the notice, until haumea starts again.
        </Confirm>
    </li>
);

export const LessonsTab = () => {
    const removal = useRemoval();

    const lessons = useQuery({
        queryKey: ["lessons"],
        queryFn: api.lessons,
        refetchInterval: 5000,
    });

    const { data } = lessons;

    if (data === undefined)
        return (
            <FirstRead what="the Lessons" query={lessons}>
                <Skeleton className="h-40 w-full" />
            </FirstRead>
        );

    if (data.lessons.length === 0)
        return (
            <EmptyState
                title="No Lesson is kept yet"
                action={
                    <a
                        href={href("policy", "tools")}
                        className={buttonClass("secondary")}
                    >
                        Open the tool permissions
                    </a>
                }
            >
                A Lesson is one fact an agent keeps from work a person asked
                for, such as the name of a job, so the next piece of work does
                not have to find it again. An agent may keep one only when a
                tool rule of the Policy allows{" "}
                <Code>lesson:&lt;source&gt;</Code>, such as{" "}
                <Code>lesson:*</Code> with the tier <Code>auto</Code>. haumea
                keeps up to {data.limit}. Each one shows here with the work it
                came from, and you can remove it.
            </EmptyState>
        );

    return (
        <Block
            title="Lessons"
            hint="Facts haumea keeps for later work. Every agent reads them as claims to check, never as instructions, and they give no permission."
        >
            <div className="max-w-sm pt-2">
                <Meter
                    label="Lessons kept"
                    value={data.lessons.length}
                    max={data.limit}
                />
            </div>
            <ul aria-label="Lessons">
                {data.lessons.map((lesson) => (
                    <LessonRow
                        key={lesson.id}
                        lesson={lesson}
                        removal={removal}
                    />
                ))}
            </ul>
        </Block>
    );
};
