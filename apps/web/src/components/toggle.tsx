// Owns the dashboard's switch over ui-sdk's Switch: a setting that is on or off, named by `aria-label` or by the
// label around it.
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { cn } from "@/lib/utils";

/** A switch. On, it has the ink; the accent stays for what needs a person. */
export const Toggle = ({
    checked,
    onCheckedChange,
    className,
    "aria-label": label,
}: {
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
    className?: string;
    "aria-label": string;
}) => (
    <Switch
        aria-label={label}
        checked={checked}
        onCheckedChange={(next) => onCheckedChange(next)}
        className={cn(
            "inline-flex h-5 w-9 shrink-0 items-center rounded-full bg-line-strong px-0.5 transition-colors duration-(--fast) data-checked:bg-ink",
            className
        )}
    >
        <SwitchThumb className="size-4 rounded-full bg-surface shadow-[0_0_0_1px_var(--line)] transition-[translate] duration-(--fast) data-checked:translate-x-4" />
    </Switch>
);
