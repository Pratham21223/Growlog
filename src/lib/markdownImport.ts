import { createNote } from "@/lib/api";

export interface MarkdownPayload {
  name: string;
  text: string;
}

function titleFromName(name: string) {
  return (
    name
      .replace(/\.(md|markdown)$/i, "")
      .replace(/[-_]+/g, " ")
      .trim()
      .slice(0, 200) || "Imported note"
  );
}

function splitFrontmatter(content: string) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { title: "", body: content };

  const frontmatter = match[1] ?? "";
  const body = content.slice(match[0].length);
  const line = frontmatter
    .split(/\r?\n/)
    .find((entry) => entry.trimStart().startsWith("title:"));
  let title = line?.trimStart().slice("title:".length).trim() ?? "";
  if (title.startsWith('"') && title.endsWith('"')) {
    try {
      title = JSON.parse(title) as string;
    } catch {
      // Keep the raw title if it is not valid JSON.
    }
  } else if (title.startsWith("'") && title.endsWith("'")) {
    title = title.slice(1, -1);
  }
  return { title: title.trim().slice(0, 200), body };
}

export async function importMarkdownFiles(
  files: MarkdownPayload[],
  scopeId: string | null,
) {
  let imported = 0;
  for (const file of files) {
    if (!/\.(md|markdown)$/i.test(file.name)) continue;
    const { title, body } = splitFrontmatter(file.text);
    await createNote({
      title: title || titleFromName(file.name),
      scopeId,
      body,
    });
    imported += 1;
  }
  return imported;
}
