// Owns the jsdom gap of the prompt input: jsdom has no layout, so a Range has no box. ui-sdk's trigger menu asks
// for the box of the caret to place its list; an empty one is enough for a test.
const box = () => ({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    toJSON: () => ({}),
});

/** No boxes: jsdom has none to give. The list has the shape a caller walks. */
const noBoxes = (): DOMRectList =>
    Object.assign([], { item: () => null }) satisfies DOMRectList;

Range.prototype.getBoundingClientRect ??= box;

Range.prototype.getClientRects ??= noBoxes;
