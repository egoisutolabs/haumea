// Owns the joining of class names: later classes win over earlier ones of the same kind.
import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/** Joins class names. A class of a caller replaces the component's class for the same property. */
export const cn = (...classes: ClassValue[]): string => twMerge(clsx(classes));
