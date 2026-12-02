// Owns the placeholder of content whose first read has no answer yet.
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** A block in the place of content that is being read. Give it the height of what it stands for. */
export const Skeleton = ({ className, ...props }: ComponentProps<"div">) => (
    <div
        data-slot="skeleton"
        className={cn(
            "animate-shimmer rounded-md bg-[linear-gradient(90deg,var(--sunken)_25%,var(--line)_50%,var(--sunken)_75%)] bg-[length:200%_100%]",
            className
        )}
        {...props}
    />
);
