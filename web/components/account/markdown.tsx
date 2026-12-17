import { Fragment } from "react";

/**
 * Markdown simples dos textos legais (títulos #, ##, ###, listas com "-", parágrafos e **negrito**).
 * Gera elementos React: o texto nunca é interpretado como HTML.
 */
export function Markdown({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  let paragraph: string[] = [];

  const flush = () => {
    if (list.length) {
      blocks.push(
        <ul key={blocks.length} className="my-3 list-disc space-y-1.5 pl-6 text-slate-300">
          {list.map((item, i) => (
            <li key={i}>{inline(item)}</li>
          ))}
        </ul>,
      );
      list = [];
    }
    if (paragraph.length) {
      blocks.push(
        <p key={blocks.length} className="my-3 text-slate-300">
          {inline(paragraph.join(" "))}
        </p>,
      );
      paragraph = [];
    }
  };

  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (!line) flush();
    else if (heading) {
      flush();
      const level = heading[1].length;
      const content = inline(heading[2]);
      blocks.push(
        level === 1 ? (
          <h1 key={blocks.length} className="mb-4 text-3xl">
            {content}
          </h1>
        ) : level === 2 ? (
          <h2 key={blocks.length} className="mt-8 mb-2 text-xl">
            {content}
          </h2>
        ) : (
          <h3 key={blocks.length} className="mt-6 mb-2 text-lg">
            {content}
          </h3>
        ),
      );
    } else if (/^[-*]\s+/.test(line)) {
      if (paragraph.length) flush();
      list.push(line.replace(/^[-*]\s+/, ""));
    } else {
      if (list.length) flush();
      paragraph.push(line);
    }
  }
  flush();
  return <>{blocks}</>;
}

function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <strong key={i} className="text-white">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}
