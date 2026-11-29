import { Fragment } from "react";

/**
 * Renders an FTS snippet with the matched terms highlighted. The backend wraps
 * matches in \u0001 and \u0002 so note content cannot collide with markup.
 */
export function SearchSnippet({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const parts = text.split(/(\u0001[\s\S]*?\u0002)/g);
  return (
    <span className={className}>
      {parts.map((part, index) => {
        if (part.startsWith("\u0001") && part.endsWith("\u0002")) {
          return (
            <mark
              key={index}
              className="rounded-sm bg-accent-soft px-0.5 text-accent-strong"
            >
              {part.slice(1, -1)}
            </mark>
          );
        }
        return <Fragment key={index}>{part}</Fragment>;
      })}
    </span>
  );
}
