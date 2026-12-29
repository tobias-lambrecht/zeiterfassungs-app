import type { ReactNode } from 'react';

function renderInlineMarkup(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key++} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key++} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key++}
          className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.85em] text-indigo-700"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else {
      nodes.push(token);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

interface MarkupContentProps {
  text: string;
  className?: string;
}

export function MarkupContent({ text, className = '' }: MarkupContentProps) {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  let listItems: { key: number; content: ReactNode; checked?: boolean }[] = [];
  let blockKey = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    const isChecklist = listItems.some((item) => item.checked !== undefined);
    blocks.push(
      <ul
        key={`list-${blockKey++}`}
        className={isChecklist ? 'my-1 space-y-1' : 'my-1 list-disc space-y-0.5 pl-5'}
      >
        {listItems.map((item) =>
          item.checked !== undefined ? (
            <li key={item.key} className="flex items-start gap-2">
              <span
                className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-bold ${
                  item.checked
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                    : 'border-slate-300 bg-white text-transparent'
                }`}
              >
                ✓
              </span>
              <span className={item.checked ? 'text-slate-400 line-through' : ''}>
                {item.content}
              </span>
            </li>
          ) : (
            <li key={item.key}>{item.content}</li>
          ),
        )}
      </ul>,
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trimEnd();
    const checkMatch = /^[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
    if (checkMatch) {
      listItems.push({
        key: idx,
        checked: checkMatch[1].toLowerCase() === 'x',
        content: renderInlineMarkup(checkMatch[2]),
      });
      return;
    }

    const bulletMatch = /^[-*]\s+(.*)$/.exec(line);
    if (bulletMatch) {
      listItems.push({
        key: idx,
        content: renderInlineMarkup(bulletMatch[1]),
      });
      return;
    }

    flushList();

    if (!line.trim()) {
      blocks.push(<div key={`sp-${blockKey++}`} className="h-2" />);
      return;
    }

    const h3Match = /^###\s+(.*)$/.exec(line);
    if (h3Match) {
      blocks.push(
        <h4 key={`h3-${blockKey++}`} className="mt-1.5 text-sm font-semibold text-slate-900">
          {renderInlineMarkup(h3Match[1])}
        </h4>,
      );
      return;
    }

    const h2Match = /^##\s+(.*)$/.exec(line);
    if (h2Match) {
      blocks.push(
        <h3 key={`h2-${blockKey++}`} className="mt-1.5 text-base font-semibold text-slate-900">
          {renderInlineMarkup(h2Match[1])}
        </h3>,
      );
      return;
    }

    const h1Match = /^#\s+(.*)$/.exec(line);
    if (h1Match) {
      blocks.push(
        <h3 key={`h1-${blockKey++}`} className="mt-1.5 text-base font-bold text-slate-900">
          {renderInlineMarkup(h1Match[1])}
        </h3>,
      );
      return;
    }

    blocks.push(
      <p key={`p-${blockKey++}`} className="leading-relaxed">
        {renderInlineMarkup(line)}
      </p>,
    );
  });

  flushList();

  return <div className={`space-y-1 text-sm text-slate-700 ${className}`}>{blocks}</div>;
}
