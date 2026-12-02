// Owns the dashboard's notices over ui-sdk's Toast: the one function every action calls to say what came of it,
// and the host that shows the notices above any dialog. A notice of a failure stays until a person closes it.
import { OverlayHost } from "@ui-sdk/react/overlays";
import {
    Toast,
    ToastAction,
    ToastClose,
    ToastDescription,
    ToastTitle,
    createToaster,
} from "@ui-sdk/react/toast";
import { X } from "lucide-react";

/** Says what came of an action: `toast.success("Approved")`, `toast.error(why)`. */
export const toast = createToaster({ duration: 4000 });

/** Shows the notices. Mount it one time, at the root of the app. */
export const Toaster = () => (
    <OverlayHost
        toast={{
            side: "bottom",
            align: "end",
            className: "toaster",
            children: (notice) => (
                <Toast className="toast" data-type={notice.type}>
                    <span className="toast-dot" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                        <ToastTitle className="font-medium" />
                        <ToastDescription className="text-ink-2" />
                    </div>
                    <ToastAction className="rounded-md border border-line-strong px-2 py-0.5 text-sm" />
                    <ToastClose
                        aria-label="Close this notice"
                        className="rounded-sm text-ink-3 hover:text-ink"
                    >
                        <X className="size-3.5" />
                    </ToastClose>
                </Toast>
            ),
        }}
    />
);
