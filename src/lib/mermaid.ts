import type { MermaidConfig } from "mermaid";

/**
 * Mermaid rendering for Growlog's Markdown editor.
 *
 * Diagrams are rendered through Crepe's built-in code block preview so the
 * existing DOMPurify sanitizer (including its SVG-aware foreignObject rules)
 * and editor lifecycle are reused. The module is dynamically imported: notes
 * without diagrams never pay for the Mermaid bundle.
 */

export type MermaidTheme = "light" | "dark";

export const GROWLOG_PALETTE_VARS = {
  canvas: "--growlog-canvas",
  surface: "--growlog-surface",
  surface2: "--growlog-surface-2",
  ink: "--growlog-ink",
  muted: "--growlog-muted",
  faint: "--growlog-faint",
  line: "--growlog-line",
  lineStrong: "--growlog-line-strong",
  accent: "--growlog-accent",
  accentStrong: "--growlog-accent-strong",
  accentSoft: "--growlog-accent-soft",
  danger: "--growlog-danger",
  warning: "--growlog-warning",
} as const;

export type GrowlogPaletteKey = keyof typeof GROWLOG_PALETTE_VARS;
export type GrowlogPalette = Record<GrowlogPaletteKey, string>;

export const DEFAULT_LIGHT_PALETTE: GrowlogPalette = {
  canvas: "#f4f3ee",
  surface: "#fbfaf6",
  surface2: "#eeede6",
  ink: "#1d231f",
  muted: "#667068",
  faint: "#8d958e",
  line: "#e0ded5",
  lineStrong: "#cdcbc0",
  accent: "#2e7d4f",
  accentStrong: "#21633d",
  accentSoft: "#e2efe6",
  danger: "#b0453c",
  warning: "#9a6b1f",
};

export const DEFAULT_DARK_PALETTE: GrowlogPalette = {
  canvas: "#0e1210",
  surface: "#151a16",
  surface2: "#1c221d",
  ink: "#e8ece7",
  muted: "#99a29a",
  faint: "#707a71",
  line: "#252c26",
  lineStrong: "#343c35",
  accent: "#74d19a",
  accentStrong: "#9ae3b8",
  accentSoft: "#1b2b21",
  danger: "#e27b72",
  warning: "#d6a24a",
};

const MERMAID_LANGUAGES = new Set(["mermaid", "mmd", "mermaidjs"]);

/** Whether a fenced code block's language tag should render as a diagram. */
export function isMermaidLanguage(language: string | null | undefined): boolean {
  return MERMAID_LANGUAGES.has((language ?? "").trim().toLowerCase());
}

export function currentMermaidTheme(): MermaidTheme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

/** Read the live Growlog palette so diagrams match the active theme. */
export function readGrowlogPalette(
  theme: MermaidTheme = currentMermaidTheme(),
): GrowlogPalette {
  const fallback =
    theme === "dark" ? DEFAULT_DARK_PALETTE : DEFAULT_LIGHT_PALETTE;

  if (typeof window === "undefined" || typeof document === "undefined") {
    return fallback;
  }

  try {
    const styles = window.getComputedStyle(document.documentElement);
    const palette = { ...fallback };
    for (const [key, cssVar] of Object.entries(GROWLOG_PALETTE_VARS) as [
      GrowlogPaletteKey,
      string,
    ][]) {
      const value = styles.getPropertyValue(cssVar).trim();
      if (value) palette[key] = value;
    }
    return palette;
  } catch {
    return fallback;
  }
}

export function readFontFamily(): string {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return "Inter, system-ui, sans-serif";
  }
  try {
    const value = window
      .getComputedStyle(document.documentElement)
      .getPropertyValue("--font-sans")
      .trim();
    return value || "Inter, system-ui, sans-serif";
  } catch {
    return "Inter, system-ui, sans-serif";
  }
}

/**
 * Theme variables for Mermaid's `base` theme, expressed with the Growlog
 * palette. Keeping Mermaid on the base theme gives us one consistent look
 * across all diagram types instead of Mermaid's stock purple palette.
 */
export function buildMermaidThemeVariables(
  palette: GrowlogPalette,
  theme: MermaidTheme = "light",
): Record<string, string | boolean> {
  const surfaceText = theme === "dark" ? palette.ink : palette.ink;
  return {
    darkMode: theme === "dark",
    background: palette.surface,
    fontFamily: "inherit",
    fontSize: "14px",
    primaryColor: palette.surface2,
    primaryTextColor: surfaceText,
    primaryBorderColor: palette.accent,
    secondaryColor: palette.accentSoft,
    secondaryTextColor: palette.ink,
    secondaryBorderColor: palette.accent,
    tertiaryColor: palette.surface,
    tertiaryTextColor: palette.ink,
    tertiaryBorderColor: palette.line,
    mainBkg: palette.surface2,
    nodeBkg: palette.surface2,
    nodeBorder: palette.accent,
    nodeTextColor: palette.ink,
    textColor: palette.ink,
    titleColor: palette.ink,
    lineColor: palette.muted,
    defaultLinkColor: palette.muted,
    arrowheadColor: palette.muted,
    border1: palette.lineStrong,
    border2: palette.line,
    edgeLabelBackground: palette.surface,
    clusterBkg: palette.surface,
    clusterBorder: palette.line,
    // Sequence diagrams
    actorBkg: palette.surface2,
    actorBorder: palette.accent,
    actorTextColor: palette.ink,
    actorLineColor: palette.lineStrong,
    signalColor: palette.ink,
    signalTextColor: palette.ink,
    labelBoxBkgColor: palette.accentSoft,
    labelBoxBorderColor: palette.accent,
    labelTextColor: palette.ink,
    loopTextColor: palette.ink,
    noteBkgColor: palette.accentSoft,
    noteBorderColor: palette.accent,
    noteTextColor: palette.ink,
    activationBkgColor: palette.surface2,
    activationBorderColor: palette.accent,
    sequenceNumberColor: palette.surface,
    // State and class diagrams
    labelBackgroundColor: palette.surface,
    classText: palette.ink,
    // Gantt and timeline
    sectionBkgColor: palette.surface2,
    altSectionBkgColor: palette.surface,
    sectionBkgColor2: palette.surface,
    taskBkgColor: palette.accentSoft,
    taskBorderColor: palette.accent,
    taskTextColor: palette.ink,
    taskTextDarkColor: palette.ink,
    taskTextOutsideColor: palette.ink,
    taskTextClickableColor: palette.accentStrong,
    activeTaskBkgColor: palette.accent,
    activeTaskBorderColor: palette.accentStrong,
    doneTaskBkgColor: palette.surface2,
    doneTaskBorderColor: palette.lineStrong,
    critBkgColor: palette.danger,
    critBorderColor: palette.danger,
    todayLineColor: palette.accent,
    gridColor: palette.line,
    // Pie charts
    pie1: palette.accent,
    pie2: palette.warning,
    pie3: palette.accentStrong,
    pie4: palette.danger,
    pie5: palette.muted,
    pie6: palette.faint,
    pie7: palette.lineStrong,
    pie8: palette.accentSoft,
    pie9: palette.line,
    pie10: palette.surface2,
    pie11: palette.canvas,
    pie12: palette.surface,
    pieTitleTextSize: "18px",
    pieTitleTextColor: palette.ink,
    pieSectionTextColor: palette.ink,
    pieLegendTextColor: palette.ink,
    pieStrokeColor: palette.surface,
    pieOuterStrokeColor: palette.line,
    // Git graphs
    git0: palette.accent,
    git1: palette.warning,
    git2: palette.accentStrong,
    git3: palette.danger,
    git4: palette.muted,
    git5: palette.faint,
    git6: palette.lineStrong,
    git7: palette.line,
    gitBranchLabel0: palette.surface,
    gitBranchLabel1: palette.surface,
    gitBranchLabel2: palette.surface,
    gitBranchLabel3: palette.surface,
    gitBranchLabel4: palette.surface,
    gitBranchLabel5: palette.surface,
    gitBranchLabel6: palette.ink,
    gitBranchLabel7: palette.ink,
    commitLabelColor: palette.ink,
    commitLabelBackground: palette.surface2,
    tagLabelColor: palette.ink,
    tagLabelBackground: palette.accentSoft,
    tagLabelBorder: palette.accent,
    // Journey / quadrant / requirement / mindmap accents
    fillType0: palette.accentSoft,
    fillType1: palette.surface2,
    fillType2: palette.surface,
    fillType3: palette.accent,
    fillType4: palette.surface2,
    fillType5: palette.surface,
    fillType6: palette.accentSoft,
    fillType7: palette.surface2,
  };
}

export function createMermaidConfig(
  palette: GrowlogPalette,
  theme: MermaidTheme,
  fontFamily: string,
): MermaidConfig {
  return {
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    theme: "base",
    fontFamily,
    themeVariables: buildMermaidThemeVariables(palette, theme),
    flowchart: { htmlLabels: true, curve: "basis", padding: 14, useMaxWidth: true },
    sequence: { useMaxWidth: true, wrap: true, diagramMarginX: 16 },
    gantt: { useMaxWidth: true },
    er: { useMaxWidth: true },
    journey: { useMaxWidth: true },
    gitGraph: { useMaxWidth: true },
    mindmap: { useMaxWidth: true },
    timeline: { useMaxWidth: true },
    pie: { useMaxWidth: true },
    state: { useMaxWidth: true },
    class: { useMaxWidth: true },
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * Replace palette hex values in Mermaid's output with CSS custom properties.
 * The SVG then recolors automatically when Growlog switches themes, without
 * having to tear down and rebuild the editor (and lose undo history).
 */
export function applyPaletteVariables(
  svg: string,
  palette: GrowlogPalette,
): string {
  let result = svg;
  const seen = new Set<string>();
  for (const [key, cssVar] of Object.entries(GROWLOG_PALETTE_VARS) as [
    GrowlogPaletteKey,
    string,
  ][]) {
    const value = palette[key];
    if (!value || !HEX_COLOR.test(value) || seen.has(value.toLowerCase())) {
      continue;
    }
    seen.add(value.toLowerCase());
    result = result.replace(
      new RegExp(escapeRegExp(value), "gi"),
      `var(${cssVar})`,
    );
  }
  return result;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function mermaidLoadingHtml(): string {
  return (
    '<div class="mermaid-preview mermaid-preview-loading" role="status" aria-live="polite">' +
    '<span class="mermaid-preview-spinner" aria-hidden="true"></span>' +
    "<span>Rendering diagram…</span>" +
    "</div>"
  );
}

export function mermaidEmptyHtml(): string {
  return (
    '<div class="mermaid-preview mermaid-preview-empty">' +
    "<span>Empty diagram. Add Mermaid syntax to this block.</span>" +
    "</div>"
  );
}

export function mermaidErrorHtml(message: string): string {
  const detail = message.trim() || "The diagram could not be rendered.";
  return (
    '<div class="mermaid-preview mermaid-preview-error" role="alert">' +
    '<div class="mermaid-preview-error-title">Diagram error</div>' +
    `<pre>${escapeHtml(detail)}</pre>` +
    "</div>"
  );
}

export interface MermaidEngine {
  initialize(config: MermaidConfig): void;
  render(
    id: string,
    text: string,
  ): Promise<{ svg: string; bindFunctions?: (element: Element) => void }>;
}

export interface MermaidRenderOptions {
  theme?: MermaidTheme;
  palette?: GrowlogPalette;
  fontFamily?: string;
}

export type MermaidRenderResult =
  | { html: string; error?: undefined }
  | { html?: undefined; error: string };

let mermaidEnginePromise: Promise<MermaidEngine> | null = null;
let renderCounter = 0;
const renderCache = new Map<string, string>();
const initializedConfigs = new WeakMap<MermaidEngine, string>();
const MAX_CACHE_ENTRIES = 80;

async function loadMermaidEngine(): Promise<MermaidEngine> {
  mermaidEnginePromise ??= import("mermaid").then(
    (module) => module.default as unknown as MermaidEngine,
  );
  return mermaidEnginePromise;
}

function cacheKey(theme: MermaidTheme, source: string): string {
  return `${theme}\u0000${source}`;
}

function cacheGet(key: string): string | undefined {
  const html = renderCache.get(key);
  if (html === undefined) return undefined;
  // Refresh insertion order so frequently opened notes keep their diagrams.
  renderCache.delete(key);
  renderCache.set(key, html);
  return html;
}

function cacheSet(key: string, html: string) {
  if (renderCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = renderCache.keys().next().value;
    if (oldest !== undefined) renderCache.delete(oldest);
  }
  renderCache.set(key, html);
}

/**
 * Return an already-rendered diagram synchronously. The editor uses this to
 * show a cached diagram immediately (without the loading state or debounce)
 * when a note is reopened, a preview is toggled, or an edit is undone.
 */
export function getCachedMermaidHtml(
  code: string,
  options: MermaidRenderOptions = {},
): string | null {
  const source = code.trim();
  if (!source) return mermaidEmptyHtml();
  const theme = options.theme ?? currentMermaidTheme();
  return cacheGet(cacheKey(theme, source)) ?? null;
}

function removeMermaidArtifacts(id: string) {
  if (typeof document === "undefined") return;
  document.getElementById(`d${id}`)?.remove();
}

/**
 * Render a diagram with an injected engine. Split out from `renderMermaid` so
 * the renderer can be tested without a browser or the full Mermaid bundle.
 */
export async function renderMermaidWith(
  engine: MermaidEngine,
  code: string,
  options: MermaidRenderOptions = {},
): Promise<MermaidRenderResult> {
  const source = code.trim();
  if (!source) return { html: mermaidEmptyHtml() };

  const theme = options.theme ?? currentMermaidTheme();
  const palette =
    options.palette ??
    (theme === "dark" ? DEFAULT_DARK_PALETTE : DEFAULT_LIGHT_PALETTE);
  const fontFamily = options.fontFamily ?? "Inter, system-ui, sans-serif";
  const key = cacheKey(theme, source);
  const cached = cacheGet(key);
  if (cached) return { html: cached };

  const config = createMermaidConfig(palette, theme, fontFamily);
  const configSignature = `${theme}\u0000${fontFamily}\u0000${Object.values(palette).join("\u0000")}`;
  if (initializedConfigs.get(engine) !== configSignature) {
    engine.initialize(config);
    initializedConfigs.set(engine, configSignature);
  }

  renderCounter += 1;
  const id = `growlog-mermaid-${renderCounter}`;
  try {
    const { svg } = await engine.render(id, source);
    const html =
      '<div class="mermaid-preview mermaid-preview-ready">' +
      applyPaletteVariables(svg, palette) +
      "</div>";
    cacheSet(key, html);
    return { html };
  } catch (cause) {
    const message =
      cause instanceof Error
        ? cause.message
        : typeof cause === "string"
          ? cause
          : "The diagram could not be rendered.";
    return { error: message };
  } finally {
    removeMermaidArtifacts(id);
  }
}

/** Render a Mermaid diagram, lazily loading the Mermaid bundle. */
export async function renderMermaid(
  code: string,
  options: MermaidRenderOptions = {},
): Promise<MermaidRenderResult> {
  const engine = await loadMermaidEngine();
  return renderMermaidWith(engine, code, options);
}

/** @internal Test helper. */
export function clearMermaidCache() {
  renderCache.clear();
}
