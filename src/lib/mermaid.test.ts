import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_DARK_PALETTE,
  DEFAULT_LIGHT_PALETTE,
  applyPaletteVariables,
  buildMermaidThemeVariables,
  clearMermaidCache,
  getCachedMermaidHtml,
  isMermaidLanguage,
  mermaidEmptyHtml,
  mermaidErrorHtml,
  renderMermaidWith,
  type MermaidEngine,
} from "./mermaid";

describe("isMermaidLanguage", () => {
  it("accepts the Mermaid aliases used in fenced code blocks", () => {
    for (const language of ["mermaid", "Mermaid", " mmd ", "mermaidjs"]) {
      expect(isMermaidLanguage(language)).toBe(true);
    }
  });

  it("rejects other languages and empty values", () => {
    for (const language of ["js", "mermaid-diagram", "", null, undefined]) {
      expect(isMermaidLanguage(language)).toBe(false);
    }
  });
});

describe("buildMermaidThemeVariables", () => {
  it("maps the Growlog palette onto Mermaid theme variables", () => {
    const vars = buildMermaidThemeVariables(DEFAULT_LIGHT_PALETTE, "light");
    expect(vars.primaryColor).toBe(DEFAULT_LIGHT_PALETTE.surface2);
    expect(vars.primaryTextColor).toBe(DEFAULT_LIGHT_PALETTE.ink);
    expect(vars.lineColor).toBe(DEFAULT_LIGHT_PALETTE.muted);
    expect(vars.background).toBe(DEFAULT_LIGHT_PALETTE.surface);
    expect(vars.darkMode).toBe(false);
  });

  it("marks the dark theme and keeps palette colors", () => {
    const vars = buildMermaidThemeVariables(DEFAULT_DARK_PALETTE, "dark");
    expect(vars.darkMode).toBe(true);
    expect(vars.primaryColor).toBe(DEFAULT_DARK_PALETTE.surface2);
    expect(vars.pie1).toBe(DEFAULT_DARK_PALETTE.accent);
  });
});

describe("applyPaletteVariables", () => {
  it("replaces palette hex values with CSS custom properties", () => {
    const svg =
      '<svg><rect style="fill:#2e7d4f"/><text style="color:#1d231f"/></svg>';
    const result = applyPaletteVariables(svg, DEFAULT_LIGHT_PALETTE);
    expect(result).toContain("fill:var(--growlog-accent)");
    expect(result).toContain("color:var(--growlog-ink)");
    expect(result).not.toContain("#2e7d4f");
  });

  it("is case-insensitive and leaves unknown colors alone", () => {
    const svg = '<rect style="fill:#2E7D4F;stroke:#123456"/>';
    const result = applyPaletteVariables(svg, DEFAULT_LIGHT_PALETTE);
    expect(result).toContain("fill:var(--growlog-accent)");
    expect(result).toContain("#123456");
  });
});

describe("renderMermaidWith", () => {
  function engine(render = vi.fn()) {
    return {
      initialize: vi.fn(),
      render,
    } as unknown as MermaidEngine;
  }

  it("renders an SVG and wraps it in the preview container", async () => {
    clearMermaidCache();
    const fake = engine(
      vi.fn().mockResolvedValue({ svg: '<svg style="fill:#2e7d4f"></svg>' }),
    );
    const result = await renderMermaidWith(fake, "flowchart TD\nA-->B", {
      palette: DEFAULT_LIGHT_PALETTE,
    });
    expect(result.error).toBeUndefined();
    expect(result.html).toContain("mermaid-preview-ready");
    expect(result.html).toContain("var(--growlog-accent)");
  });

  it("initializes Mermaid with strict security and the base theme", async () => {
    clearMermaidCache();
    const fake = engine(vi.fn().mockResolvedValue({ svg: "<svg/>" }));
    await renderMermaidWith(fake, "graph TD\nA-->B", {
      palette: DEFAULT_LIGHT_PALETTE,
    });
    expect(fake.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        securityLevel: "strict",
        startOnLoad: false,
        suppressErrorRendering: true,
        theme: "base",
      }),
    );
  });

  it("caches identical diagrams per theme", async () => {
    clearMermaidCache();
    const render = vi.fn().mockResolvedValue({ svg: "<svg/>" });
    const fake = engine(render);
    await renderMermaidWith(fake, "graph TD\nA-->B", {
      theme: "light",
      palette: DEFAULT_LIGHT_PALETTE,
    });
    await renderMermaidWith(fake, "graph TD\nA-->B", {
      theme: "light",
      palette: DEFAULT_LIGHT_PALETTE,
    });
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("exposes cached diagrams synchronously per theme", async () => {
    clearMermaidCache();
    const fake = engine(
      vi.fn().mockResolvedValue({ svg: '<svg id="cached"/>' }),
    );
    expect(
      getCachedMermaidHtml("graph TD\nA-->B", { theme: "light" }),
    ).toBeNull();

    const result = await renderMermaidWith(fake, "graph TD\nA-->B", {
      theme: "light",
      palette: DEFAULT_LIGHT_PALETTE,
    });
    expect(getCachedMermaidHtml("graph TD\nA-->B", { theme: "light" })).toBe(
      result.html,
    );
    expect(
      getCachedMermaidHtml("graph TD\nA-->B", { theme: "dark" }),
    ).toBeNull();
  });

  it("only initializes Mermaid when the theme configuration changes", async () => {
    clearMermaidCache();
    const fake = engine(vi.fn().mockResolvedValue({ svg: "<svg/>" }));
    await renderMermaidWith(fake, "graph TD\nA-->B", {
      theme: "light",
      palette: DEFAULT_LIGHT_PALETTE,
    });
    await renderMermaidWith(fake, "graph TD\nB-->C", {
      theme: "light",
      palette: DEFAULT_LIGHT_PALETTE,
    });
    expect(fake.initialize).toHaveBeenCalledTimes(1);

    await renderMermaidWith(fake, "graph TD\nC-->D", {
      theme: "dark",
      palette: DEFAULT_DARK_PALETTE,
    });
    expect(fake.initialize).toHaveBeenCalledTimes(2);
  });

  it("returns the parser message instead of throwing on invalid syntax", async () => {
    clearMermaidCache();
    const fake = engine(
      vi.fn().mockRejectedValue(new Error("Parse error on line 2")),
    );
    const result = await renderMermaidWith(fake, "flowchart TD\n  -->", {
      palette: DEFAULT_LIGHT_PALETTE,
    });
    expect(result.error).toContain("Parse error on line 2");
    expect(result.html).toBeUndefined();
  });

  it("returns an empty state for whitespace-only diagrams", async () => {
    clearMermaidCache();
    const render = vi.fn();
    const result = await renderMermaidWith(engine(render), "   \n\t", {
      palette: DEFAULT_LIGHT_PALETTE,
    });
    expect(result.html).toBe(mermaidEmptyHtml());
    expect(render).not.toHaveBeenCalled();
  });
});

describe("mermaid error markup", () => {
  it("escapes diagram error text", () => {
    const html = mermaidErrorHtml('<script>alert("x")</script>');
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
