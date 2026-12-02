// Owns the sandboxed frame that shows a plugin's own HTML document, apart from the dashboard's page, and the
// one-way feed to it: the page's theme and, for a frame that named views, the page's own reads, posted as one
// message.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type Ref } from "react";
import { api } from "@/lib/api";
import {
    frameMessage,
    needsOverview,
    type FrameMessage,
    type FrameViewName,
} from "@/lib/api/frame-message";
import { useFrameTheme } from "@/components/panel-frame/theme";

/** The page reads the overview and the Tickets at this pace elsewhere too, and the frame shares those reads. */
const REFRESH = 3000;

/**
 * Post one message to a frame, after it loads and each time the message changes or `again` does.
 *
 * The feed is one-way. This hook registers no `message` listener, and nothing else in the page listens to a
 * frame: a frame cannot ask the dashboard to do anything.
 *
 * The target origin is "*". A sandboxed frame without `allow-same-origin` has an opaque origin, and no other
 * target can name it. The page's Content-Security-Policy (`default-src 'self'`) keeps the frame on documents
 * of this host, so the message reaches only a document the host served. A frame that received values can send
 * them away only by navigating itself, as it can with the text its plugin rendered. The plugin runs in the
 * server process and can read the same state there, so the feed gives it nothing new.
 */
const usePost = (message: FrameMessage | undefined, again = 0) => {
    const frame = useRef<HTMLIFrameElement>(null);
    const [loads, setLoads] = useState(0);
    // The message as one text: the effect runs again only when a value of it changed.
    const text = message === undefined ? undefined : JSON.stringify(message);

    useEffect(() => {
        // Nothing is posted before the document is there to hear it, or before the reads answered.
        if (loads === 0 || text === undefined) return;

        frame.current?.contentWindow?.postMessage(JSON.parse(text), "*");
    }, [loads, text, again]);

    return {
        frame,
        /** A new load is a new document: it gets the current values again. */
        loaded: () => setLoads((count) => count + 1),
    };
};

/**
 * The feed of a frame that named views: the page's theme and those views, at each refresh of the page's reads.
 * Only such a frame makes the page read the dashboard's state.
 */
const useFrameFeed = (views: readonly FrameViewName[]) => {
    const theme = useFrameTheme();

    const overview = useQuery({
        queryKey: ["overview"],
        queryFn: api.overview,
        refetchInterval: REFRESH,
        enabled: needsOverview(views),
    });

    const tickets = useQuery({
        queryKey: ["tickets", "open"],
        queryFn: () => api.tickets("open"),
        refetchInterval: REFRESH,
        enabled: views.includes("tickets"),
    });

    return usePost(
        frameMessage(
            views,
            { overview: overview.data, tickets: tickets.data },
            theme
        ),
        // A refresh posts again, also when its answer is the same: the frame knows that the page still reads.
        overview.dataUpdatedAt + tickets.dataUpdatedAt
    );
};

/** No view: the message of a frame that named none holds the theme and nothing of haumea. */
const NO_VIEWS: readonly FrameViewName[] = [];

/** The only addresses a frame may load: the host's frame documents. */
const FRAME_PATH = "/api/plugin-frame?";

interface FrameProps {
    path: string;
    height: number;
    title: string;
}

/**
 * `sandbox="allow-scripts"` and nothing else: the document may run its scripts, but it gets an origin of its
 * own. So it cannot read this page's DOM, cookies or storage, and a request it makes to the dashboard's API
 * carries the origin `null`, which the API's guard refuses: it cannot act as the operator. Without
 * `allow-forms`, `allow-popups` and `allow-top-navigation` it cannot send a form, open a window or replace this
 * page. Never add `allow-same-origin`: with it the document would be this page's equal.
 */
const Frame = ({
    path,
    height,
    title,
    frame,
    loaded,
}: FrameProps & { frame?: Ref<HTMLIFrameElement>; loaded?: () => void }) => (
    <iframe
        ref={frame}
        onLoad={loaded}
        src={path}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        loading="lazy"
        title={title}
        style={{ height }}
        className="w-full rounded-md border border-line bg-canvas"
    />
);

// A frame that named views in `data`. Only this one reads the dashboard's state.
const FedFrame = ({
    views,
    ...props
}: FrameProps & { views: readonly FrameViewName[] }) => (
    <Frame {...props} {...useFrameFeed(views)} />
);

// A frame that named no view: it gets the page's theme, and the page makes no read for it.
const ThemedFrame = (props: FrameProps) => (
    <Frame
        {...props}
        {...usePost(frameMessage(NO_VIEWS, {}, useFrameTheme()))}
    />
);

/**
 * Show one frame document of a plugin.
 *
 * The host serves the document with a Content-Security-Policy that lets it load nothing from a network. A
 * frame without `data` gets the page's theme and nothing of haumea. A frame with `data` gets the same read-only
 * message with the views it named (`useFrameFeed`). This page never listens to a frame.
 */
export const PanelFrame = ({
    data,
    ...props
}: FrameProps & { data?: readonly FrameViewName[] | undefined }) => {
    // The host makes the address. Any other address is not shown at all.
    if (!props.path.startsWith(FRAME_PATH)) return null;

    return data === undefined || data.length === 0 ? (
        <ThemedFrame {...props} />
    ) : (
        <FedFrame {...props} views={data} />
    );
};
