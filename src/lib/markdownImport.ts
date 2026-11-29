import { createNote, createScope, listScopes, type Scope } from "@/lib/api";

export interface MarkdownPayload {
  name: string;
  text: string;
}

function titleFromName(name: string) {
  return (
    name
      .replace(/\.md$/i, "")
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
    if (!/\.md$/i.test(file.name)) continue;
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

export async function importFolderAsScope(
  files: MarkdownPayload[],
  folderName: string,
): Promise<{ scope: Scope; imported: number }> {
  const scopes = await listScopes();
  const name = folderName.trim().slice(0, 60) || "Imported notes";
  let scope = scopes.find(
    (candidate) => candidate.name.toLowerCase() === name.toLowerCase(),
  );
  if (!scope) {
    scope = await createScope({
      name,
      description: `Imported from the folder “${name}”.`,
    });
  }
  const imported = await importMarkdownFiles(files, scope.id);
  return { scope, imported };
}
