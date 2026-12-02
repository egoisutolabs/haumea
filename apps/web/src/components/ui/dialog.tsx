// Owns the dashboard's dialogs over ui-sdk's Dialog and Alert Dialog: a task over the page, and a question a
// person answers before an action goes on. Each opens in the browser's top layer.
import * as Alert from "@ui-sdk/react/alert-dialog";
import * as Part from "@ui-sdk/react/dialog";
import { X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button, buttonClass, type ButtonVariant } from "./button";
import type { StyledProps } from "./props";

const BACKDROP =
    "fixed inset-0 bg-scrim transition-opacity duration-(--base) data-starting-style:opacity-0 data-ending-style:opacity-0";

const BOX =
    "fixed top-[18vh] left-1/2 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 rounded-lg border border-line bg-surface text-ink shadow-pop outline-none transition-[opacity,scale] duration-(--base) data-starting-style:scale-[0.97] data-starting-style:opacity-0 data-ending-style:scale-[0.97] data-ending-style:opacity-0";

/** Holds the open state of a dialog. Pass `open` and `onOpenChange` to control it. */
export const Dialog = Part.Dialog;

/** The control that opens its dialog. `render` makes it a `Button`. */
export const DialogTrigger = Part.DialogTrigger;

/** A control inside a dialog that closes it. */
export const DialogClose = Part.DialogClose;

const CloseButton = () => (
    <Part.DialogClose
        render={
            <Button
                variant="ghost"
                size="icon-sm"
                className="absolute top-3 right-3"
            />
        }
        aria-label="Close"
    >
        <X />
    </Part.DialogClose>
);

/** The box of a dialog, in the middle of the page, with its backdrop and a close button. */
export const DialogContent = ({
    className,
    children,
    closeButton = true,
    ...props
}: StyledProps<ComponentProps<typeof Part.DialogContent>> & {
    closeButton?: boolean;
}) => (
    <>
        <Part.DialogBackdrop className={BACKDROP} />
        <Part.DialogContent className={cn(BOX, "p-5", className)} {...props}>
            {children}
            {closeButton && <CloseButton />}
        </Part.DialogContent>
    </>
);

/** The name of a dialog. Every dialog has one: hide it with `sr-only` when the content says it already. */
export const DialogTitle = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof Part.DialogTitle>>) => (
    <Part.DialogTitle
        className={cn("pr-8 text-lg font-semibold", className)}
        {...props}
    />
);

export const DialogDescription = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof Part.DialogDescription>>) => (
    <Part.DialogDescription
        className={cn("mt-1 text-sm text-ink-2", className)}
        {...props}
    />
);

/** The row of a dialog's actions, the main one last. On a phone they stack. */
export const DialogActions = ({
    className,
    ...props
}: ComponentProps<"div">) => (
    <div
        className={cn(
            "mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
            className
        )}
        {...props}
    />
);

/**
 * A question before an action that cannot be taken back. The safe answer has the focus when it opens, so Enter
 * never confirms by accident. `onConfirm` runs when the person agrees.
 */
export const Confirm = ({
    trigger,
    title,
    children,
    confirm,
    cancel = "Cancel",
    variant = "danger",
    onConfirm,
    open,
    onOpenChange,
    extra,
}: {
    /** The control that asks, such as `<Button variant="danger" />` with its label as children. */
    trigger?: ComponentProps<typeof Alert.AlertDialogTrigger>["render"];
    title: string;
    /** What happens when the person agrees. */
    children: ReactNode;
    confirm: string;
    cancel?: string;
    variant?: ButtonVariant;
    onConfirm: () => void;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    /** The label of the trigger. */
    extra?: ReactNode;
}) => (
    <Alert.AlertDialog
        {...(open === undefined ? {} : { open })}
        {...(onOpenChange === undefined ? {} : { onOpenChange })}
    >
        {trigger !== undefined && (
            <Alert.AlertDialogTrigger render={trigger}>
                {extra}
            </Alert.AlertDialogTrigger>
        )}
        <Alert.AlertDialogBackdrop className={BACKDROP} />
        <Alert.AlertDialogContent className={cn(BOX, "p-5")}>
            <Alert.AlertDialogTitle className="text-lg font-semibold">
                {title}
            </Alert.AlertDialogTitle>
            <Alert.AlertDialogDescription
                render={<div />}
                className="mt-1 text-sm text-ink-2"
            >
                {children}
            </Alert.AlertDialogDescription>
            <DialogActions>
                <Alert.AlertDialogClose className={buttonClass("secondary")}>
                    {cancel}
                </Alert.AlertDialogClose>
                <Alert.AlertDialogClose
                    value="confirm"
                    className={buttonClass(variant)}
                    onClick={onConfirm}
                >
                    {confirm}
                </Alert.AlertDialogClose>
            </DialogActions>
        </Alert.AlertDialogContent>
    </Alert.AlertDialog>
);
