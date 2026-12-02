// Owns the first thing a new setup shows: the three steps to a haumea that does something (a model that answers,
// a Source that receives, a tool that may run), each with its state from haumea and the one command or place that
// does it. It steps aside when all three are done.
import { Check } from "lucide-react";
import { CopyBlock } from "@/components/copy";
import { buttonClass } from "@/components/ui/button";
import { type SetupStep } from "@/lib/api/inbox";
import { type View, VIEWS, href } from "@/lib/route";
import { cn } from "@/lib/utils";

/** The link of a step's place: a destination of the dashboard and its part. */
const placeHref = (place: string[]): string => {
    const [first, ...rest] = place;
    const view: View = VIEWS.find((each) => each === first) ?? "overview";

    return href(view, ...rest);
};

/** Whether the setup still has a step to do: the Overview then leads with the steps. */
export const setupOpen = (steps: SetupStep[] | undefined): boolean =>
    steps !== undefined && steps.some((step) => !step.done);

/** The three steps with their state. The first one that is not done is the one a person does next. */
export const Setup = ({ steps }: { steps: SetupStep[] }) => {
    const next = steps.find((step) => !step.done);
    const done = steps.filter((step) => step.done).length;

    return (
        <section aria-label="Set haumea up" className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <h2 className="text-md font-medium">
                    Three steps to a haumea that works
                </h2>
                <p className="text-sm text-ink-3">
                    {done} of {steps.length} done
                </p>
            </div>
            <ol className="rounded-lg border border-line">
                {steps.map((step, index) => (
                    <li
                        key={step.id}
                        data-step={step.id}
                        data-done={step.done ? "" : undefined}
                        aria-current={step === next ? "step" : undefined}
                        className={cn(
                            "flex gap-4 border-b border-line px-4 py-4 last:border-0",
                            step === next && "bg-surface"
                        )}
                    >
                        <span
                            aria-hidden="true"
                            className={cn(
                                "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                                step.done
                                    ? "bg-ink text-canvas"
                                    : step === next
                                      ? "bg-signal text-signal-ink"
                                      : "border border-edge text-ink-3"
                            )}
                        >
                            {step.done ? (
                                <Check className="size-3.5" />
                            ) : (
                                index + 1
                            )}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1.5">
                            <h3
                                className={cn(
                                    "text-md font-medium",
                                    step.done && "text-ink-2"
                                )}
                            >
                                {step.title}
                                <span className="sr-only">
                                    {step.done ? ": done" : ": not done"}
                                </span>
                            </h3>
                            <p className="max-w-measure text-base text-ink-2">
                                {step.said}
                            </p>
                            {!step.done && (
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
                                    <a
                                        href={placeHref(step.place)}
                                        className={buttonClass(
                                            step === next
                                                ? "primary"
                                                : "secondary"
                                        )}
                                    >
                                        {step.placeLabel}
                                    </a>
                                    {step.command !== undefined && (
                                        <span className="flex min-w-0 items-center gap-2 text-sm text-ink-3">
                                            or in a terminal
                                            <CopyBlock
                                                value={step.command}
                                                label={`Copy the command ${step.command}`}
                                            />
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>
                    </li>
                ))}
            </ol>
        </section>
    );
};
