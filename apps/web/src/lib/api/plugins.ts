// Owns the plugin contracts: a loaded plugin's parts and the display-only panels it shows.
import { type FrameViewName } from "@/lib/api/frame-message";

/**
 * One block validated and redacted by the host. A frame holds the address of its document, never the HTML: the
 * page loads that address in a sandboxed frame.
 */
export type PanelBlock =
    | { kind: "text"; text: string }
    | { kind: "rows"; rows: { label: string; value: string }[] }
    | { kind: "table"; columns: string[]; rows: string[][] }
    | { kind: "meter"; label: string; value: number; max: number }
    | { kind: "link"; label: string; href: string }
    | {
          kind: "frame";
          path: string;
          height: number;
          /** The dashboard views the page posts to this frame. Absent: the frame gets nothing. */
          data?: FrameViewName[];
      };

/** A heading and host-generated read path from the plugin inventory. */
export interface PanelHeading {
    id: string;
    title: string;
    pin: boolean;
    path: string;
}

/** A panel failure never contains a plugin's raw diagnostic. */
export type PanelResponse = { blocks: PanelBlock[] } | { error: string };

/** What the setup gives a plugin: the settings of the config, and what its Schema takes that the config lacks. */
export interface PluginSettingsView {
    given: { name: string; value: string; env?: string }[];
    notGiven: { name: string; required: boolean }[];
    /** Every fault of the settings against the plugin's Schema, in sentences. */
    faults: string[];
}

/**
 * Names a loaded plugin's parts and its display-only status rows. An answer of an older host has no `skills`,
 * `models`, `hasStart`, `bundled` and `originShort`: the page reads each as absent.
 */
export interface PluginView {
    name: string;
    /** The file or the package the plugin came from. */
    origin?: string;
    /** The origin with the home directory as `~` and the config directory as `…`. */
    originShort?: string;
    /** The plugin comes with haumea. */
    bundled?: boolean;
    sources: string[];
    tools: string[];
    hooks: string[];
    commands: string[];
    skills?: string[];
    agents: string[];
    models?: string[];
    hasNotes: boolean;
    /** The plugin opens a client when haumea starts to serve. */
    hasStart?: boolean;
    status: { label: string; value: string }[];
    panels?: PanelHeading[];
    /** Whether a person accepted the plugin's files, and the setup's `pluginTrust`. */
    trust?: { state: "bundled" | "trusted" | "unchecked"; mode: string };
    /** Where the plugin keeps its own files. */
    dataDir?: string;
    dataDirShort?: string;
    settings?: PluginSettingsView;
}
