import type { Node } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { parseCalloutMarker } from "./calloutMarker";

const calloutKey = new PluginKey("growlog-callouts");

/**
 * Decorations are visual only. The blockquote keeps its literal `[!NOTE]`
 * marker text, which means saving the note writes valid, portable Markdown
 * without needing a custom node schema or serializer.
 */
export function buildCalloutDecorations(doc: Node): DecorationSet {
  const decorations: Decoration[] = [];

  doc.descendants((node, pos) => {
    if (node.type.name !== "blockquote") return;
    const paragraph = node.firstChild;
    if (!paragraph || paragraph.type.name !== "paragraph") return;

    const marker = parseCalloutMarker(paragraph.textContent);
    if (!marker) return;

    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, {
        class: `growlog-callout growlog-callout-${marker.kind}`,
      }),
    );

    // blockquote(open) + paragraph(open) = first character of the body.
    const start = pos + 2;
    decorations.push(
      Decoration.inline(start, start + marker.markerLength, {
        class: "growlog-callout-marker",
      }),
    );
  });

  return DecorationSet.create(doc, decorations);
}

export const callouts = $prose(
  () =>
    new Plugin({
      key: calloutKey,
      state: {
        init: (_config, state) => buildCalloutDecorations(state.doc),
        apply: (transaction, previous) =>
          transaction.docChanged
            ? buildCalloutDecorations(transaction.doc)
            : previous,
      },
      props: {
        decorations: (state) => calloutKey.getState(state) ?? null,
      },
    }),
);
