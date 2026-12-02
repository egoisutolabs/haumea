// Owns the dashboard's plain table: rows divided by lines, headings in the third text level.
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** A table that scrolls sideways inside its own box, so a wide one never moves the page. */
export const Table = ({ className, ...props }: ComponentProps<"table">) => (
    <div className="w-full overflow-x-auto">
        <table
            className={cn("w-full border-collapse text-sm", className)}
            {...props}
        />
    </div>
);

export const TableHeader = (props: ComponentProps<"thead">) => (
    <thead {...props} />
);

export const TableBody = ({ className, ...props }: ComponentProps<"tbody">) => (
    <tbody className={cn("[&_tr:last-child]:border-0", className)} {...props} />
);

export const TableRow = ({ className, ...props }: ComponentProps<"tr">) => (
    <tr className={cn("border-b border-line", className)} {...props} />
);

export const TableHead = ({ className, ...props }: ComponentProps<"th">) => (
    <th
        scope="col"
        className={cn(
            "h-8 px-2 text-left text-xs font-medium whitespace-nowrap text-ink-3",
            className
        )}
        {...props}
    />
);

export const TableCell = ({ className, ...props }: ComponentProps<"td">) => (
    <td className={cn("px-2 py-2 align-top", className)} {...props} />
);
