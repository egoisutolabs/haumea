// Owns Work: the list of every piece of work, the page of one (`#work/<id>`), and the Activity sub-view
// (`#work/activity`). On a wide screen the list stays beside the work in a split that a person resizes; on a
// narrower one the work is a page of its own.
import {
    Resizable,
    ResizableHandle,
    ResizablePanel,
} from "@ui-sdk/react/resizable";
import {
    ArrowLeft,
    Link2,
    Maximize2,
    MessageSquarePlus,
    X,
} from "lucide-react";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { Hint } from "@/components/hint";
import { Page, PageHeader } from "@/components/page";
import { Button, buttonClass } from "@/components/ui/button";
import { Segmented } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { WorkDetail } from "@/components/work/detail";
import { type Route, go, hrefOf, navigate } from "@/lib/route";
import { useMedia, WIDE } from "@/lib/use-media";
import { Activity } from "@/views/work/activity";
import { WorkList } from "@/views/work/list";

/** The address of the list with the filters the route holds: where closing a work comes back to. */
const listHref = (route: Route): string =>
    hrefOf({
        view: "work",
        query: { ...route.query, view: undefined, step: undefined },
    });

const copyLink = async (): Promise<void> => {
    try {
        await navigator.clipboard.writeText(location.href);
        toast.success("The link is copied");
    } catch {
        toast.error(
            "The browser did not allow the copy. Copy the address of the page."
        );
    }
};

/** The header of the list, with the sub-views of Work. */
const Header = ({ part }: { part: "list" | "activity" }) => (
    <PageHeader
        title="Work"
        description={
            part === "list"
                ? "Every piece of work haumea took on, open and ended."
                : "Every message that reached haumea, and what it decided."
        }
        action={
            <a href="#ask" className={buttonClass("primary")}>
                <MessageSquarePlus /> New request
            </a>
        }
    >
        <Segmented
            aria-label="Part of Work"
            value={part}
            onValueChange={(next) =>
                next === "activity" ? go("work", "activity") : go("work")
            }
            options={[
                { value: "list", label: "Work" },
                { value: "activity", label: "Activity" },
            ]}
        />
    </PageHeader>
);

/** The bar over a work: the way back to the list, the link to the work, and the full page. */
const DetailBar = ({ route, split }: { route: Route; split: boolean }) => (
    <div className="flex items-center gap-1">
        {!split && (
            <a href={listHref(route)} className={buttonClass("ghost", "sm")}>
                <ArrowLeft /> Work
            </a>
        )}
        <span className="flex-1" />
        <Hint
            text="Copy the link to this work"
            render={
                <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Copy the link to this work"
                    onClick={() => void copyLink()}
                />
            }
        >
            <Link2 />
        </Hint>
        {split && (
            <>
                <Hint
                    text="Open as a full page"
                    render={
                        <a
                            href={hrefOf({
                                view: "work",
                                path: route.path,
                                query: { ...route.query, view: "page" },
                            })}
                            aria-label="Open as a full page"
                            className={buttonClass("ghost", "icon-sm")}
                        />
                    }
                >
                    <Maximize2 />
                </Hint>
                <Hint
                    text="Close"
                    render={
                        <a
                            href={listHref(route)}
                            aria-label="Close the work"
                            className={buttonClass("ghost", "icon-sm")}
                        />
                    }
                >
                    <X />
                </Hint>
            </>
        )}
    </div>
);

/** Puts the focus on an element when it is on the page, for a moment after a change of the address. */
const focusWhenThere = (selector: string): void => {
    let tries = 0;

    const look = () => {
        const found = document.querySelector<HTMLElement>(selector);

        if (found !== null) found.focus();
        else if ((tries += 1) < 40) setTimeout(look, 50);
    };

    look();
};

export const Work = ({ route }: { route: Route }) => {
    const wide = useMedia(WIDE);
    const [first] = route.path;
    const selected = first !== undefined && first !== "activity";
    // A work that the keyboard opened takes the focus at its title, and gives it back to its row.
    const byKeys = useRef(false);

    useEffect(() => {
        if (selected && byKeys.current)
            focusWhenThere('[data-slot="work-title"]');
    }, [selected, first]);

    // Escape closes the work and comes back to the list with its filters, as it closes a panel. The focus
    // goes back to the row the work was opened from.
    useShortcut(
        selected ? "escape" : null,
        () => {
            const id = first ?? "";

            byKeys.current = false;
            navigate({
                view: "work",
                query: { ...route.query, view: undefined, step: undefined },
            });
            focusWhenThere(
                `[role=option]:has([data-work="${CSS.escape(id)}"]), [data-work="${CSS.escape(id)}"] a`
            );
        },
        { description: "Close the work and go back to the list" }
    );

    /** Enter on a row of the list opens the work with the keyboard: its title then takes the focus. */
    const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
        if (
            event.key === "Enter" &&
            event.target instanceof HTMLElement &&
            event.target.closest("[role=option], [data-work]") !== null
        ) {
            byKeys.current = true;

            // The same work is open already: its title takes the focus at once.
            if (selected) focusWhenThere('[data-slot="work-title"]');
        }
    };

    if (first === "activity")
        return (
            <Page width="list">
                <Header part="activity" />
                <Activity />
            </Page>
        );

    if (first === undefined)
        return (
            <Page width="list">
                <Header part="list" />
                <div onKeyDownCapture={onListKey}>
                    <WorkList />
                </div>
            </Page>
        );

    // A phone and a tablet show the work alone; so does a person who asked for the full page.
    if (!wide || route.query["view"] === "page")
        return (
            <Page>
                <DetailBar route={route} split={false} />
                <WorkDetail id={first} />
            </Page>
        );

    return (
        <Resizable autoSaveId="haumea.work-split" className="flex h-full">
            <ResizablePanel
                id="work-list"
                defaultSize={44}
                minSize={32}
                className="min-w-0 overflow-y-auto"
            >
                <Page width="list" className="px-6 sm:px-6">
                    <Header part="list" />
                    <div onKeyDownCapture={onListKey}>
                        <WorkList selected={first} />
                    </div>
                </Page>
            </ResizablePanel>
            <ResizableHandle
                aria-label="Resize the list and the work"
                className="group/handle relative w-px shrink-0 cursor-col-resize bg-line transition-colors before:absolute before:top-1/2 before:left-1/2 before:h-8 before:w-1 before:-translate-x-1/2 before:-translate-y-1/2 before:rounded-full before:bg-line-strong before:opacity-0 before:transition-opacity after:absolute after:inset-y-0 after:-left-1.5 after:w-3 hover:bg-line-strong hover:before:opacity-100 focus-visible:before:opacity-100 data-dragging:bg-signal"
            />
            <ResizablePanel
                id="work-detail"
                minSize={34}
                className="min-w-0 overflow-y-auto"
            >
                <aside
                    key={first}
                    aria-label="The selected work"
                    className="mx-auto max-w-3xl animate-arrive space-y-4 px-6 pt-4 pb-16"
                >
                    <DetailBar route={route} split />
                    <WorkDetail id={first} />
                </aside>
            </ResizablePanel>
        </Resizable>
    );
};
