import { describe, expect, it } from "vitest";
import { parseCalloutMarker } from "./calloutMarker";

describe("parseCalloutMarker", () => {
  it("recognises every supported callout kind", () => {
    const kinds = [
      "note",
      "tip",
      "important",
      "warning",
      "caution",
      "info",
      "success",
      "danger",
    ];
    for (const kind of kinds) {
      expect(parseCalloutMarker(`[!${kind.toUpperCase()}] Body`)).toMatchObject({
        kind,
      });
    }
  });

  it("is case-insensitive and trims trailing spaces from the marker", () => {
    const result = parseCalloutMarker("[!warning]   Watch out");
    expect(result).toEqual({
      kind: "warning",
      markerLength: "[!warning]   ".length,
      rest: "Watch out",
    });
  });

  it("allows a marker with no body yet", () => {
    expect(parseCalloutMarker("[!NOTE]")).toEqual({
      kind: "note",
      markerLength: "[!NOTE]".length,
      rest: "",
    });
  });

  it("ignores markers that are not at the start of the block", () => {
    expect(parseCalloutMarker("See [!NOTE] in the docs")).toBeNull();
    expect(parseCalloutMarker(">[!NOTE] not a blockquote body")).toBeNull();
  });

  it("ignores unknown callout types", () => {
    expect(parseCalloutMarker("[!QUESTION] Hmm")).toBeNull();
    expect(parseCalloutMarker("[!]")).toBeNull();
  });
});
