// Owns checks of the short form of a path that the dashboard shows.
import { expect, it } from "vitest";
import { homeShort, shortPath } from "../../src/admin/short-path.ts";

const places = { home: "/home/ada", config: "/home/ada/.config/haumea" };

it("shows a plugin file of the config directory from that directory", () => {
    expect(shortPath("/home/ada/.config/haumea/plugins/rota.mjs", places)).toBe(
        "…/plugins/rota.mjs"
    );
});

it("shows another file of the home directory from `~`", () => {
    expect(shortPath("/home/ada/work/queue.mjs", places)).toBe(
        "~/work/queue.mjs"
    );
});

it("keeps a package name and a path outside both directories whole", () => {
    expect(shortPath("@team/queue", places)).toBe("@team/queue");
    expect(shortPath("/opt/haumea/plugins/a.mjs", places)).toBe(
        "/opt/haumea/plugins/a.mjs"
    );
    // A directory with the home directory's name as a prefix is not inside it.
    expect(shortPath("/home/adam/a.mjs", places)).toBe("/home/adam/a.mjs");
});

it("shows the config file from `~`, never as a bare file name", () => {
    expect(homeShort("/home/ada/.config/haumea/haumea.json", "/home/ada")).toBe(
        "~/.config/haumea/haumea.json"
    );
    expect(homeShort("/srv/haumea.json", "/home/ada")).toBe("/srv/haumea.json");
});
