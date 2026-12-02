// Owns the dashboard's meter over ui-sdk's Meter: a measurement inside a known range, with its label and value.
import * as Part from "@ui-sdk/react/meter";
import { cn } from "@/lib/utils";

/** A labeled bar that shows `value` out of `max`. Screen readers hear the label and the value. */
export const Meter = ({
    label,
    value,
    max,
    className,
}: {
    label: string;
    value: number;
    max: number;
    className?: string;
}) => (
    <Part.Meter
        value={value}
        max={max}
        getValueLabel={(current) => `${current} of ${max}`}
        className={cn("space-y-1.5", className)}
    >
        <div className="flex items-baseline justify-between gap-3 text-sm">
            <Part.MeterLabel className="text-ink-2">{label}</Part.MeterLabel>
            <span className="font-mono text-xs tabular-nums">
                {value} / {max}
            </span>
        </div>
        <Part.MeterTrack className="block h-1 overflow-hidden rounded-full bg-line">
            <Part.MeterIndicator className="block h-full rounded-full bg-ink transition-[width] duration-(--slow)" />
        </Part.MeterTrack>
    </Part.Meter>
);
