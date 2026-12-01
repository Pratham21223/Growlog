import {
  LanguageDescription,
  LanguageSupport,
  StreamLanguage,
} from "@codemirror/language";
import { languages as bundledLanguages } from "@codemirror/language-data";

/**
 * Mermaid has no CodeMirror grammar, but it should still be selectable in the
 * code block language picker so authors can discover and label diagrams.
 * Plain-text highlighting is enough; the real rendering happens in the
 * preview panel.
 */
const mermaidStream = StreamLanguage.define({
  name: "mermaid",
  startState: () => ({}),
  token: (stream) => {
    stream.skipToEnd();
    return null;
  },
});

export const MERMAID_LANGUAGE = LanguageDescription.of({
  name: "Mermaid",
  alias: ["mermaid", "mmd", "mermaidjs"],
  support: new LanguageSupport(mermaidStream),
});

export const CODE_BLOCK_LANGUAGES = [MERMAID_LANGUAGE, ...bundledLanguages];
