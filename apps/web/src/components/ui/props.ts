// Owns the styling contract of the dashboard's primitives.
import type { ReactNode } from "react";

/** A primitive takes plain classes and children: its look does not depend on the state of the ui-sdk part. */
export type StyledProps<Props> = Omit<Props, "className" | "children"> & {
    className?: string;
    children?: ReactNode;
};
