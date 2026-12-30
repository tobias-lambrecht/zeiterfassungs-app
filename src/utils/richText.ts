/**
 * Bidirectional converter between the app's Markdown note format and
 * clean semantic HTML for the direct WYSIWYG editor in NoteEditorModal.
 *
 * Supported syntax (kept in sync with src/utils/markup.tsx):
 * - Headings: # / ## / ###
 * - Bullet lists: - item / * item
 * - Checklists: - [ ] task / - [x] task
 * - Inline: **bold**, *italic*, `code`
 */

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInlineMarkdownToHtml(text: string): string {
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      result += `<strong>${escapeHtml(token.slice(2, -2))}</strong>`;
    } else if (token.startsWith('*') && token.endsWith('*')) {
      result += `<em>${escapeHtml(token.slice(1, -1))}</em>`;
    } else if (token.startsWith('`') && token.endsWith('`')) {
      result += `<code>${escapeHtml(token.slice(1, -1))}</code>`;
    } else {
      result += escapeHtml(token);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    result += escapeHtml(text.slice(lastIndex));
  }

  return result;
}

export function buildTaskItemHtml(contentHtml: string, checked = false): string {
  const inner = contentHtml || '<br>';
  return `<li data-type="task-item" data-checked="${checked ? 'true' : 'false'}"><span data-task-checkbox="true" contenteditable="false" role="checkbox" aria-checked="${checked ? 'true' : 'false'}" tabindex="-1">✓</span><span data-task-text="true">${inner}</span></li>`;
}

export function markdownToEditorHtml(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, '\n');
  if (!normalized.trim()) {
    return '';
  }

  const lines = normalized.split('\n');
  const htmlParts: string[] = [];
  let listMode: 'bullet' | 'task' | null = null;
  let listItems: string[] = [];

  const flushList = () => {
    if (!listMode || listItems.length === 0) return;
    if (listMode === 'task') {
      htmlParts.push(`<ul data-type="task-list">${listItems.join('')}</ul>`);
    } else {
      htmlParts.push(`<ul>${listItems.join('')}</ul>`);
    }
    listMode = null;
    listItems = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();

    const checkMatch = /^[-*]\s+\[([ xX])\]\s*(.*)$/.exec(line);
    if (checkMatch) {
      if (listMode && listMode !== 'task') flushList();
      listMode = 'task';
      const checked = checkMatch[1].toLowerCase() === 'x';
      const contentHtml = renderInlineMarkdownToHtml(checkMatch[2]);
      listItems.push(buildTaskItemHtml(contentHtml, checked));
      continue;
    }

    const bulletMatch = /^[-*]\s+(.*)$/.exec(line);
    if (bulletMatch) {
      if (listMode && listMode !== 'bullet') flushList();
      listMode = 'bullet';
      const contentHtml = renderInlineMarkdownToHtml(bulletMatch[1]) || '<br>';
      listItems.push(`<li>${contentHtml}</li>`);
      continue;
    }

    flushList();

    if (!line.trim()) {
      htmlParts.push('<p><br></p>');
      continue;
    }

    const h3Match = /^###\s+(.*)$/.exec(line);
    if (h3Match) {
      htmlParts.push(`<h3>${renderInlineMarkdownToHtml(h3Match[1]) || '<br>'}</h3>`);
      continue;
    }

    const h2Match = /^##\s+(.*)$/.exec(line);
    if (h2Match) {
      htmlParts.push(`<h2>${renderInlineMarkdownToHtml(h2Match[1]) || '<br>'}</h2>`);
      continue;
    }

    const h1Match = /^#\s+(.*)$/.exec(line);
    if (h1Match) {
      htmlParts.push(`<h1>${renderInlineMarkdownToHtml(h1Match[1]) || '<br>'}</h1>`);
      continue;
    }

    htmlParts.push(`<p>${renderInlineMarkdownToHtml(line)}</p>`);
  }

  flushList();

  return htmlParts.join('');
}

const ZERO_WIDTH_RE = /[\u200B\uFEFF]/g;

function cleanText(text: string): string {
  return text.replace(/\u00A0/g, ' ').replace(ZERO_WIDTH_RE, '');
}

function wrapInline(content: string, marker: string): string {
  const leading = /^(\s*)/.exec(content)?.[1] ?? '';
  const trailing = /(\s*)$/.exec(content)?.[1] ?? '';
  const core = content.trim();
  if (!core) return content;
  return `${leading}${marker}${core}${marker}${trailing}`;
}

function serializeInlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return cleanText(node.textContent || '');
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as HTMLElement;
  if (el.getAttribute('data-task-checkbox') === 'true') {
    return '';
  }

  const tag = el.tagName.toLowerCase();

  if (tag === 'br') {
    return '\n';
  }

  const childrenText = Array.from(el.childNodes).map(serializeInlineNode).join('');

  if (tag === 'strong' || tag === 'b') {
    return wrapInline(childrenText, '**');
  }

  if (tag === 'em' || tag === 'i') {
    return wrapInline(childrenText, '*');
  }

  if (tag === 'code') {
    const core = childrenText.replace(/`/g, '').trim();
    if (!core) return '';
    return wrapInline(childrenText.replace(/`/g, ''), '`');
  }

  // Handle inline styles Chrome/Safari may generate via execCommand
  const fontWeight = el.style?.fontWeight;
  const fontStyle = el.style?.fontStyle;
  let styled = childrenText;
  if (fontStyle === 'italic') {
    styled = wrapInline(styled, '*');
  }
  if (fontWeight === 'bold' || fontWeight === '600' || fontWeight === '700') {
    styled = wrapInline(styled, '**');
  }

  return styled;
}

function serializeInlineChildren(el: HTMLElement): string {
  const raw = Array.from(el.childNodes).map(serializeInlineNode).join('');
  // A single trailing <br> in an empty block is just a placeholder
  return raw.replace(/\n$/, '');
}

function serializeListItem(li: HTMLElement): string[] {
  const isTaskItem =
    li.getAttribute('data-type') === 'task-item' ||
    li.parentElement?.getAttribute('data-type') === 'task-list';

  if (isTaskItem) {
    const checked = li.getAttribute('data-checked') === 'true';
    const textContainer = li.querySelector<HTMLElement>('[data-task-text="true"]') || li;
    const text = serializeInlineChildren(textContainer).replace(/\n+/g, ' ').trim();
    return [`- [${checked ? 'x' : ' '}] ${text}`.trimEnd()];
  }

  // Check if there are nested lists inside this <li>
  const inlineParts: string[] = [];
  const nestedLines: string[] = [];
  for (const child of Array.from(li.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const childTag = (child as HTMLElement).tagName.toLowerCase();
      if (childTag === 'ul' || childTag === 'ol') {
        nestedLines.push(...serializeBlockNode(child));
        continue;
      }
    }
    inlineParts.push(serializeInlineNode(child));
  }

  const itemText = inlineParts.join('').replace(/\n$/, '').replace(/\n+/g, ' ').trim();
  const lines: string[] = [];
  if (itemText || nestedLines.length === 0) {
    lines.push(itemText ? `- ${itemText}` : '- ');
  }
  lines.push(...nestedLines);
  return lines;
}

function serializeBlockNode(node: Node): string[] {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = cleanText(node.textContent || '');
    if (!text) return [];
    return text.split('\n');
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return [];
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === 'ul' || tag === 'ol') {
    const lines: string[] = [];
    for (const child of Array.from(el.children)) {
      if (child.tagName.toLowerCase() === 'li') {
        lines.push(...serializeListItem(child as HTMLElement));
      } else {
        lines.push(...serializeBlockNode(child));
      }
    }
    return lines;
  }

  if (tag === 'li') {
    return serializeListItem(el);
  }

  if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
    const prefix = tag === 'h1' ? '# ' : tag === 'h3' ? '### ' : '## ';
    const content = serializeInlineChildren(el).replace(/\n+/g, ' ').trim();
    return content ? [`${prefix}${content}`] : [''];
  }

  if (tag === 'p' || tag === 'div' || tag === 'blockquote') {
    // Check if this div wraps other block elements
    const hasBlockChildren = Array.from(el.children).some((child) =>
      ['p', 'div', 'ul', 'ol', 'h1', 'h2', 'h3', 'blockquote'].includes(
        child.tagName.toLowerCase(),
      ),
    );
    if (hasBlockChildren) {
      const lines: string[] = [];
      for (const child of Array.from(el.childNodes)) {
        lines.push(...serializeBlockNode(child));
      }
      return lines;
    }

    const content = serializeInlineChildren(el);
    if (!content.trim()) {
      return [''];
    }
    return content.split('\n');
  }

  if (tag === 'br') {
    return [''];
  }

  const inline = serializeInlineNode(el);
  return inline ? inline.split('\n') : [];
}

export function editorDomToMarkdown(root: HTMLElement): string {
  const lines: string[] = [];
  let inlineBuffer = '';

  const flushInlineBuffer = () => {
    if (inlineBuffer) {
      lines.push(...inlineBuffer.split('\n'));
      inlineBuffer = '';
    }
  };

  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      inlineBuffer += cleanText(child.textContent || '');
      continue;
    }
    if (child.nodeType === Node.ELEMENT_NODE) {
      const tag = (child as HTMLElement).tagName.toLowerCase();
      if (['strong', 'b', 'em', 'i', 'code', 'span'].includes(tag)) {
        inlineBuffer += serializeInlineNode(child);
        continue;
      }
    }
    flushInlineBuffer();
    lines.push(...serializeBlockNode(child));
  }
  flushInlineBuffer();

  // Trim trailing completely empty lines unless user only has empty editor
  const joined = lines.join('\n').replace(/\n+$/g, '');
  if (!joined.trim()) {
    return '';
  }
  return joined;
}
