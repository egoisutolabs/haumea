// Owns the preview of a piece of work on a pause of the pointer over its row (ui-sdk's HoverCard): the story of
// the work in one line, read when the preview opens. Everything in it is also on the page of the work.
import { useQuery } from "@tanstack/react-query";
import * as Part from "@ui-sdk/react/hover-card";
import { type ReactNode, useState } from "react";
import { Story } from "@/components/story";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";

/** The story of the work `id`, read while the preview is open. */
const Preview = ({ id }: { id: string }) => {
    const detail = useQuery({
        queryKey: ["ticket", id],
        queryFn: () => api.ticket(id),
        staleTime: 5000,
        retry: false,
    });

    const story = detail.data?.story;

    if (detail.data === undefined)
        return detail.isError ? (
            <p className="text-xs text-ink-3">The story could not be read.</p>
        ) : (
            // The size of the story, so the card does not change its size when the story comes.
            <Skeleton className="h-9 w-72" />
        );

    return story === undefined || story.length === 0 ? (
        <p className="text-xs text-ink-3">No story is recorded yet.</p>
    ) : (
        <Story stops={story} />
    );
};

/** `children` with the story of the work `id` as its preview. The trigger is no control: the row is the link. */
export const WorkPreview = ({
    id,
    children,
}: {
    id: string;
    children: ReactNode;
}) => {
    const [open, setOpen] = useState(false);

    return (
        <Part.HoverCard
            delay={450}
            closeDelay={100}
            open={open}
            onOpenChange={setOpen}
        >
            <Part.HoverCardTrigger render={<span />}>
                {children}
            </Part.HoverCardTrigger>
            <Part.HoverCardContent
                side="bottom"
                align="start"
                sideOffset={8}
                className="z-50 max-w-[min(36rem,calc(100vw-2rem))] origin-(--transform-origin) rounded-lg border border-line bg-surface p-3 shadow-pop transition-[opacity,scale] duration-(--fast) data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:opacity-0"
            >
                {open && <Preview id={id} />}
            </Part.HoverCardContent>
        </Part.HoverCard>
    );
};
