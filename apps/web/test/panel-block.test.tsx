// @vitest-environment jsdom
// Owns checks of all panel block kinds and safe plain text rendering.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PanelBlock } from "@/components/plugin-panel";

afterEach(cleanup);

it("renders text literally without interpreting HTML or markdown", () => {
    render(
        <PanelBlock
            block={{
                kind: "text",
                text: "<script>alert(1)</script> **bold** [link](javascript:run)",
            }}
        />
    );
    expect(
        screen.getByText(
            "<script>alert(1)</script> **bold** [link](javascript:run)"
        )
    ).toBeTruthy();
    expect(document.querySelector("script, strong, a")).toBeNull();
});

it("renders labeled rows and a table with column headings and cells", () => {
    render(
        <>
            <PanelBlock
                block={{
                    kind: "rows",
                    rows: [{ label: "Queue depth", value: "7" }],
                }}
            />
            <PanelBlock
                block={{
                    kind: "table",
                    columns: ["Service", "State"],
                    rows: [
                        ["payments", "healthy"],
                        ["<b>worker</b>", "idle"],
                    ],
                }}
            />
        </>
    );
    expect(screen.getByText("Queue depth").tagName).toBe("DT");
    expect(screen.getByText("7").tagName).toBe("DD");
    const table = within(screen.getByRole("table"));
    expect(
        table.getAllByRole("columnheader").map((cell) => cell.textContent)
    ).toEqual(["Service", "State"]);
    expect(table.getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
        "payments",
        "healthy",
        "<b>worker</b>",
        "idle",
    ]);
    expect(document.querySelector("b")).toBeNull();
});

it("renders a meter with its accessible label, range and value", () => {
    render(
        <PanelBlock
            block={{ kind: "meter", label: "Capacity", value: 3, max: 10 }}
        />
    );
    const meter = screen.getByRole("meter", { name: "Capacity" });
    expect(meter.getAttribute("aria-valuemin")).toBe("0");
    expect(meter.getAttribute("aria-valuemax")).toBe("10");
    expect(meter.getAttribute("aria-valuenow")).toBe("3");
    expect(screen.getByText("3 / 10")).toBeTruthy();
});

it("opens a link in a separate tab without access to the dashboard window", () => {
    render(
        <PanelBlock
            block={{
                kind: "link",
                label: "Open service",
                href: "https://example.test",
            }}
        />
    );
    const link = screen.getByRole("link", { name: "Open service" });
    expect(link.getAttribute("href")).toBe("https://example.test");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")?.split(" ")).toContain("noopener");
    expect(link.getAttribute("rel")?.split(" ")).toContain("noreferrer");
});
