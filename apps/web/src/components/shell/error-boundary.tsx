// Owns what the page shows when a view cannot be drawn, or an address leads nowhere: one block that says so, with
// the ways on. The navigation around it stays, so no link and no failure leaves a blank page. When the shell
// itself cannot be drawn, a plain page with the five destinations stands in for it.
import { Component, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/list-states";
import { Page } from "@/components/page";
import { DESTINATIONS } from "@/lib/destinations";
import { href } from "@/lib/route";

/** The block for an address that names no place of the dashboard. */
export const NotFound = () => (
    <Page>
        <EmptyState
            title="This link does not lead anywhere"
            action={
                <a href={href("overview")} className={buttonClass("primary")}>
                    Go to the Overview
                </a>
            }
        >
            The address is cut or mistyped, or it names a place this version of
            the dashboard does not have. The work it meant is still under Work.
        </EmptyState>
    </Page>
);

interface BoundaryProps {
    at: string;
    children: ReactNode;
}

/** The address at which the view failed, if it did. */
interface BoundaryState {
    failedAt: string | undefined;
}

/**
 * Keeps a failure of one view inside that view. `at` is the address: a new address draws the view again, so the
 * navigation is the way out.
 */
export class ViewBoundary extends Component<BoundaryProps, BoundaryState> {
    override state: BoundaryState = { failedAt: undefined };

    static getDerivedStateFromError(): BoundaryState {
        return { failedAt: location.hash };
    }

    // A new address is a new try: the view is drawn again.
    override componentDidUpdate(): void {
        if (
            this.state.failedAt !== undefined &&
            this.state.failedAt !== this.props.at
        )
            this.setState({ failedAt: undefined });
    }

    override render(): ReactNode {
        if (this.state.failedAt !== this.props.at) return this.props.children;

        return (
            <Page>
                <EmptyState
                    title="This page could not be shown"
                    action={
                        <span className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                className={buttonClass("primary")}
                                onClick={() => location.reload()}
                            >
                                Load the page again
                            </button>
                            <a
                                href={href("overview")}
                                className={buttonClass("secondary")}
                            >
                                Go to the Overview
                            </a>
                        </span>
                    }
                >
                    The dashboard failed while it drew this page. haumea itself
                    is not affected: the work goes on. The other pages still
                    open from the navigation.
                </EmptyState>
            </Page>
        );
    }
}

interface ShellProps {
    children: ReactNode;
}

/** Whether the shell failed while it was drawn. */
interface ShellState {
    failed: boolean;
}

/**
 * Keeps a failure of the shell (the navigation, the status line, what stands over the page) from leaving a blank
 * window: a plain page says so, with the way to each destination. A link there loads the dashboard again.
 */
export class ShellBoundary extends Component<ShellProps, ShellState> {
    override state: ShellState = { failed: false };

    static getDerivedStateFromError(): ShellState {
        return { failed: true };
    }

    override render(): ReactNode {
        if (!this.state.failed) return this.props.children;

        return (
            <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 bg-canvas p-6 text-ink">
                <h1 className="text-xl font-semibold tracking-tight">
                    The dashboard could not be shown
                </h1>
                <p className="text-base text-ink-2">
                    The page failed while it drew its frame. haumea itself is
                    not affected: the work goes on. Load the page again, or go
                    to a place of the dashboard.
                </p>
                <div className="flex flex-wrap gap-2">
                    <button
                        type="button"
                        className={buttonClass("primary")}
                        onClick={() => location.reload()}
                    >
                        Load the page again
                    </button>
                    {DESTINATIONS.map((destination) => (
                        <a
                            key={destination.view}
                            href={href(destination.view)}
                            className={buttonClass("secondary")}
                            // The frame is gone: the address alone would change nothing, so the page loads anew.
                            onClick={() =>
                                setTimeout(() => location.reload(), 0)
                            }
                        >
                            {destination.label}
                        </a>
                    ))}
                </div>
            </main>
        );
    }
}
