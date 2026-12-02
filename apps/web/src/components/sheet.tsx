// Owns the dashboard's sheet over ui-sdk's Drawer: a list or a short task that rises from the bottom edge of a
// phone, closes with a swipe, Escape or a press outside, and gives the focus back to what opened it.
import * as Part from "@ui-sdk/react/drawer";
import type { ReactElement, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A sheet from the bottom edge. `trigger` is the control that opens it; `title` names it for everyone and
 * `description` says what it is for. Pass `open` and `onOpenChange` to close it from inside, as after a choice.
 */
export const Sheet = ({
    trigger,
    title,
    description,
    open,
    onOpenChange,
    children,
    className,
}: {
    trigger: ReactElement;
    title: string;
    description?: string;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    children: ReactNode;
    className?: string;
}) => (
    <Part.Drawer open={open} onOpenChange={onOpenChange} side="bottom">
        <Part.DrawerTrigger render={trigger} />
        <Part.DrawerBackdrop className="fixed inset-0 bg-scrim" />
        <Part.DrawerContent
            initialFocus="content"
            className={cn(
                "flex max-h-[80dvh] w-full flex-col rounded-t-lg border-t border-line bg-surface text-ink shadow-pop outline-none",
                className
            )}
        >
            <div
                aria-hidden="true"
                className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong"
            />
            <div className="px-4 pt-3 pb-2">
                <Part.DrawerTitle className="text-lg font-semibold">
                    {title}
                </Part.DrawerTitle>
                {description !== undefined && (
                    <Part.DrawerDescription className="text-sm text-ink-2">
                        {description}
                    </Part.DrawerDescription>
                )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                {children}
            </div>
        </Part.DrawerContent>
    </Part.Drawer>
);
