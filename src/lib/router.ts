import { useEffect, useState } from "react";

export type PageKey =
  | "today"
  | "calendar"
  | "activity"
  | "vault"
  | "scopes"
  | "recurring"
  | "settings";

const PAGES: PageKey[] = [
  "today",
  "calendar",
  "activity",
  "vault",
  "scopes",
  "recurring",
  "settings",
];

function parseHash(hash: string): { page: PageKey; query: URLSearchParams } {
  const raw = hash.replace(/^#\/?/, "");
  const [path, queryString = ""] = raw.split("?");
  const page = PAGES.includes(path as PageKey) ? (path as PageKey) : "today";
  return { page, query: new URLSearchParams(queryString) };
}

export function navigate(page: PageKey, query?: Record<string, string>) {
  const search = query ? `?${new URLSearchParams(query).toString()}` : "";
  window.location.hash = `#/${page}${search}`;
}

export function useHashRoute() {
  const [state, setState] = useState(() => parseHash(window.location.hash));

  useEffect(() => {
    const onChange = () => setState(parseHash(window.location.hash));
    window.addEventListener("hashchange", onChange);
    if (!window.location.hash) {
      window.location.replace("#/today");
    }
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  return state;
}
