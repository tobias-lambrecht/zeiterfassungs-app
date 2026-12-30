import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  Mic,
  MicOff,
  Sparkles,
  RotateCcw,
  Save,
  X,
  Clock,
  AlertCircle,
  Loader2,
  Bold,
  Italic,
  Heading2,
  List,
  CheckSquare,
  Code,
} from 'lucide-react';
import type { Category, Project, TimeEntry } from '../types';
import { formatDurationCompact, formatTimeOfDay } from '../utils/time';
import {
  buildTaskItemHtml,
  editorDomToMarkdown,
  markdownToEditorHtml,
} from '../utils/richText';

const MAX_NOTE_LENGTH = 4000;

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

interface ActiveFormats {
  bold: boolean;
  italic: boolean;
  heading: boolean;
  bulletList: boolean;
  taskList: boolean;
  code: boolean;
}

const EMPTY_FORMATS: ActiveFormats = {
  bold: false,
  italic: false,
  heading: false,
  bulletList: false,
  taskList: false,
  code: false,
};

function findAncestor(
  node: Node | null,
  root: HTMLElement,
  predicate: (el: HTMLElement) => boolean,
): HTMLElement | null {
  let current: Node | null = node;
  while (current && current !== root) {
    if (current.nodeType === Node.ELEMENT_NODE && predicate(current as HTMLElement)) {
      return current as HTMLElement;
    }
    current = current.parentNode;
  }
  return null;
}

function placeCaret(el: HTMLElement, atEnd = false) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  if (el.childNodes.length === 1 && el.firstChild?.nodeName === 'BR') {
    range.setStart(el, 0);
    range.collapse(true);
  } else {
    range.selectNodeContents(el);
    range.collapse(!atEnd);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

function createTaskItemElement(contentHtml: string, checked = false): HTMLLIElement {
  const template = document.createElement('template');
  template.innerHTML = buildTaskItemHtml(contentHtml, checked);
  return template.content.firstElementChild as HTMLLIElement;
}

function extractListItemToBlock(
  li: HTMLLIElement,
  list: HTMLElement,
  replacement: HTMLElement,
) {
  const followingItems: Element[] = [];
  let sibling = li.nextElementSibling;
  while (sibling) {
    const next = sibling.nextElementSibling;
    followingItems.push(sibling);
    sibling = next;
  }

  li.remove();

  if (list.children.length === 0) {
    list.replaceWith(replacement);
  } else {
    list.insertAdjacentElement('afterend', replacement);
  }

  if (followingItems.length > 0) {
    const newList = list.cloneNode(false) as HTMLElement;
    for (const item of followingItems) {
      newList.appendChild(item);
    }
    replacement.insertAdjacentElement('afterend', newList);
  }
}

function isCaretAtStartOf(container: HTMLElement, range: Range): boolean {
  if (!range.collapsed) return false;
  const preRange = document.createRange();
  preRange.selectNodeContents(container);
  preRange.setEnd(range.startContainer, range.startOffset);
  return preRange.toString().replace(/[\u200B\uFEFF]/g, '').length === 0;
}

interface NoteEditorModalProps {
  entry: TimeEntry | null;
  project?: Project;
  category?: Category;
  isNewBooking?: boolean;
  isOnline: boolean;
  onSave: (entryId: string, note: string) => Promise<void>;
  onPolishWithAi: (input: {
    text: string;
    projectName?: string;
    categoryName?: string;
  }) => Promise<string>;
  onClose: () => void;
  isBusy: boolean;
}

export function NoteEditorModal({
  entry,
  project,
  category,
  isNewBooking = false,
  isOnline,
  onSave,
  onPolishWithAi,
  onClose,
  isBusy,
}: NoteEditorModalProps) {
  const [text, setText] = useState('');
  const [activeFormats, setActiveFormats] = useState<ActiveFormats>(EMPTY_FORMATS);
  const [interimText, setInterimText] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isPolishing, setIsPolishing] = useState(false);
  const [previousTextBeforeAi, setPreviousTextBeforeAi] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const editorRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechSupported = typeof window !== 'undefined' && getSpeechRecognitionCtor() !== null;

  const refreshActiveFormats = useCallback(() => {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection || selection.rangeCount === 0) {
      setActiveFormats(EMPTY_FORMATS);
      return;
    }

    const anchor = selection.anchorNode;
    if (!anchor || !editor.contains(anchor)) {
      setActiveFormats(EMPTY_FORMATS);
      return;
    }

    const headingEl = findAncestor(anchor, editor, (el) =>
      ['H1', 'H2', 'H3'].includes(el.tagName),
    );
    const taskListEl = findAncestor(
      anchor,
      editor,
      (el) => el.tagName === 'UL' && el.getAttribute('data-type') === 'task-list',
    );
    const bulletListEl = findAncestor(
      anchor,
      editor,
      (el) => el.tagName === 'UL' && el.getAttribute('data-type') !== 'task-list',
    );
    const codeEl = findAncestor(anchor, editor, (el) => el.tagName === 'CODE');

    let bold = false;
    let italic = false;
    try {
      bold = document.queryCommandState('bold');
      italic = document.queryCommandState('italic');
    } catch {
      bold = Boolean(findAncestor(anchor, editor, (el) => el.tagName === 'STRONG' || el.tagName === 'B'));
      italic = Boolean(findAncestor(anchor, editor, (el) => el.tagName === 'EM' || el.tagName === 'I'));
    }

    setActiveFormats({
      bold,
      italic,
      heading: Boolean(headingEl),
      bulletList: Boolean(bulletListEl),
      taskList: Boolean(taskListEl),
      code: Boolean(codeEl),
    });
  }, []);

  const syncFromDom = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const md = editorDomToMarkdown(editor);
    setText(md);
    if (md.length <= MAX_NOTE_LENGTH) {
      setLocalError((prev) =>
        prev?.includes('maximal 4000 Zeichen') ? null : prev,
      );
    }
    refreshActiveFormats();
  }, [refreshActiveFormats]);

  const setEditorMarkdown = useCallback(
    (markdown: string, focusAtEnd = false) => {
      const editor = editorRef.current;
      setText(markdown);
      if (!editor) return;
      editor.innerHTML = markdownToEditorHtml(markdown);
      if (focusAtEnd) {
        editor.focus();
        const selection = window.getSelection();
        if (selection) {
          const range = document.createRange();
          range.selectNodeContents(editor);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        editor.scrollTop = editor.scrollHeight;
      }
      refreshActiveFormats();
    },
    [refreshActiveFormats],
  );

  useEffect(() => {
    if (!entry) return;
    const initial = entry.note || '';
    setInterimText('');
    setPreviousTextBeforeAi(null);
    setLocalError(null);
    setIsListening(false);
    setActiveFormats(EMPTY_FORMATS);

    // Populate the contentEditable editor once the modal mounts/updates for this entry
    window.requestAnimationFrame(() => {
      setEditorMarkdown(initial, true);
    });
  }, [entry, setEditorMarkdown]);

  useEffect(() => {
    if (!entry) return;
    const onSelectionChange = () => refreshActiveFormats();
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [entry, refreshActiveFormats]);

  const stopDictation = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore already-stopped errors
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
    setInterimText('');
  }, []);

  useEffect(() => {
    if (!entry) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopDictation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      recognitionRef.current?.stop();
      recognitionRef.current = null;
    };
  }, [entry, onClose, stopDictation]);

  const ensureEditorSelection = (): Selection | null => {
    const editor = editorRef.current;
    if (!editor) return null;
    editor.focus();
    const selection = window.getSelection();
    if (!selection) return null;
    if (selection.rangeCount === 0 || !editor.contains(selection.anchorNode)) {
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return selection;
  };

  const getCurrentBlock = (editor: HTMLElement, node: Node | null): HTMLElement | null => {
    if (!node || !editor.contains(node)) return null;
    return findAncestor(node, editor, (el) =>
      ['P', 'DIV', 'H1', 'H2', 'H3', 'LI'].includes(el.tagName),
    );
  };

  const toggleBold = () => {
    if (!ensureEditorSelection()) return;
    document.execCommand('bold');
    syncFromDom();
  };

  const toggleItalic = () => {
    if (!ensureEditorSelection()) return;
    document.execCommand('italic');
    syncFromDom();
  };

  const toggleHeading = () => {
    const editor = editorRef.current;
    const selection = ensureEditorSelection();
    if (!editor || !selection) return;

    const block = getCurrentBlock(editor, selection.anchorNode);

    if (!block) {
      const h2 = document.createElement('h2');
      if (editor.childNodes.length > 0) {
        while (editor.firstChild) h2.appendChild(editor.firstChild);
      } else {
        h2.appendChild(document.createElement('br'));
      }
      editor.appendChild(h2);
      placeCaret(h2, true);
      syncFromDom();
      return;
    }

    if (['H1', 'H2', 'H3'].includes(block.tagName)) {
      const p = document.createElement('p');
      p.innerHTML = block.innerHTML || '<br>';
      block.replaceWith(p);
      placeCaret(p, true);
      syncFromDom();
      return;
    }

    if (block.tagName === 'LI') {
      const list = block.parentElement;
      const textSource =
        block.querySelector<HTMLElement>('[data-task-text="true"]') || block;
      const h2 = document.createElement('h2');
      h2.innerHTML = textSource.innerHTML || '<br>';
      if (list && (list.tagName === 'UL' || list.tagName === 'OL')) {
        extractListItemToBlock(block as HTMLLIElement, list, h2);
      } else {
        block.replaceWith(h2);
      }
      placeCaret(h2, true);
      syncFromDom();
      return;
    }

    const h2 = document.createElement('h2');
    h2.innerHTML = block.innerHTML || '<br>';
    block.replaceWith(h2);
    placeCaret(h2, true);
    syncFromDom();
  };

  const toggleBulletList = () => {
    const editor = editorRef.current;
    const selection = ensureEditorSelection();
    if (!editor || !selection) return;

    const taskItem = findAncestor(
      selection.anchorNode,
      editor,
      (el) => el.tagName === 'LI' && el.getAttribute('data-type') === 'task-item',
    ) as HTMLLIElement | null;

    if (taskItem) {
      const taskList = taskItem.parentElement;
      const textSource =
        taskItem.querySelector<HTMLElement>('[data-task-text="true"]') || taskItem;
      const ul = document.createElement('ul');
      const li = document.createElement('li');
      li.innerHTML = textSource.innerHTML || '<br>';
      ul.appendChild(li);

      if (taskList && taskList.tagName === 'UL') {
        extractListItemToBlock(taskItem, taskList, ul);
      } else {
        taskItem.replaceWith(ul);
      }
      placeCaret(li, true);
      syncFromDom();
      return;
    }

    document.execCommand('insertUnorderedList');
    syncFromDom();
  };

  const toggleTaskList = () => {
    const editor = editorRef.current;
    const selection = ensureEditorSelection();
    if (!editor || !selection) return;

    const taskItem = findAncestor(
      selection.anchorNode,
      editor,
      (el) => el.tagName === 'LI' && el.getAttribute('data-type') === 'task-item',
    ) as HTMLLIElement | null;

    if (taskItem) {
      const taskList = taskItem.parentElement;
      const textSource =
        taskItem.querySelector<HTMLElement>('[data-task-text="true"]') || taskItem;
      const p = document.createElement('p');
      p.innerHTML = textSource.innerHTML || '<br>';
      if (taskList && taskList.tagName === 'UL') {
        extractListItemToBlock(taskItem, taskList, p);
      } else {
        taskItem.replaceWith(p);
      }
      placeCaret(p, true);
      syncFromDom();
      return;
    }

    const block = getCurrentBlock(editor, selection.anchorNode);

    if (!block) {
      const ul = document.createElement('ul');
      ul.setAttribute('data-type', 'task-list');
      const existingHtml = editor.innerHTML;
      editor.innerHTML = '';
      const li = createTaskItemElement(existingHtml, false);
      ul.appendChild(li);
      editor.appendChild(ul);
      const textEl = li.querySelector<HTMLElement>('[data-task-text="true"]');
      if (textEl) placeCaret(textEl, true);
      syncFromDom();
      return;
    }

    if (block.tagName === 'LI') {
      const list = block.parentElement;
      const ul = document.createElement('ul');
      ul.setAttribute('data-type', 'task-list');
      const li = createTaskItemElement(block.innerHTML, false);
      ul.appendChild(li);
      if (list && (list.tagName === 'UL' || list.tagName === 'OL')) {
        extractListItemToBlock(block as HTMLLIElement, list, ul);
      } else {
        block.replaceWith(ul);
      }
      const textEl = li.querySelector<HTMLElement>('[data-task-text="true"]');
      if (textEl) placeCaret(textEl, true);
      syncFromDom();
      return;
    }

    const prevSibling = block.previousElementSibling;
    const li = createTaskItemElement(block.innerHTML, false);
    if (
      prevSibling &&
      prevSibling.tagName === 'UL' &&
      prevSibling.getAttribute('data-type') === 'task-list'
    ) {
      prevSibling.appendChild(li);
      block.remove();
    } else {
      const ul = document.createElement('ul');
      ul.setAttribute('data-type', 'task-list');
      ul.appendChild(li);
      block.replaceWith(ul);
    }

    const textEl = li.querySelector<HTMLElement>('[data-task-text="true"]');
    if (textEl) placeCaret(textEl, true);
    syncFromDom();
  };

  const toggleInlineCode = () => {
    const editor = editorRef.current;
    const selection = ensureEditorSelection();
    if (!editor || !selection || selection.rangeCount === 0) return;

    const range = selection.getRangeAt(0);
    const existingCode = findAncestor(
      range.commonAncestorContainer,
      editor,
      (el) => el.tagName === 'CODE',
    );

    if (existingCode) {
      const parent = existingCode.parentNode;
      if (!parent) return;
      const textNode = document.createTextNode(existingCode.textContent || '');
      parent.replaceChild(textNode, existingCode);
      const nextRange = document.createRange();
      nextRange.setStart(textNode, textNode.length);
      nextRange.collapse(true);
      selection.removeAllRanges();
      selection.addRange(nextRange);
      syncFromDom();
      return;
    }

    if (range.collapsed) {
      const code = document.createElement('code');
      const placeholder = document.createTextNode('Code');
      code.appendChild(placeholder);
      range.insertNode(code);
      const nextRange = document.createRange();
      nextRange.selectNodeContents(code);
      selection.removeAllRanges();
      selection.addRange(nextRange);
      syncFromDom();
      return;
    }

    const selectedText = range.toString();
    if (!selectedText) return;
    range.deleteContents();
    const code = document.createElement('code');
    code.textContent = selectedText;
    range.insertNode(code);
    const afterRange = document.createRange();
    afterRange.setStartAfter(code);
    afterRange.collapse(true);
    selection.removeAllRanges();
    selection.addRange(afterRange);
    syncFromDom();
  };

  const handleEditorMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const checkbox = target.closest<HTMLElement>('[data-task-checkbox="true"]');
    if (!checkbox) return;

    e.preventDefault();
    const taskItem = checkbox.closest<HTMLElement>('li[data-type="task-item"]');
    if (!taskItem) return;

    const nextChecked = taskItem.getAttribute('data-checked') !== 'true';
    taskItem.setAttribute('data-checked', nextChecked ? 'true' : 'false');
    checkbox.setAttribute('aria-checked', nextChecked ? 'true' : 'false');
    syncFromDom();
  };

  const handleEditorKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const editor = editorRef.current;
    if (!editor) return;

    // Formatting keyboard shortcuts
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'b') {
        e.preventDefault();
        toggleBold();
        return;
      }
      if (key === 'i') {
        e.preventDefault();
        toggleItalic();
        return;
      }
      if (key === 'e') {
        e.preventDefault();
        toggleInlineCode();
        return;
      }
    }

    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);

    // Handle Enter & Backspace inside checklist items
    const taskItem = findAncestor(
      range.startContainer,
      editor,
      (el) => el.tagName === 'LI' && el.getAttribute('data-type') === 'task-item',
    ) as HTMLLIElement | null;

    if (taskItem) {
      const taskTextEl =
        taskItem.querySelector<HTMLElement>('[data-task-text="true"]') || taskItem;
      const taskList = taskItem.parentElement;

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const plainText = (taskTextEl.textContent || '').replace(/[\u200B\uFEFF]/g, '').trim();
        if (!plainText) {
          const p = document.createElement('p');
          p.appendChild(document.createElement('br'));
          if (taskList && taskList.tagName === 'UL') {
            extractListItemToBlock(taskItem, taskList, p);
          } else {
            taskItem.replaceWith(p);
          }
          placeCaret(p, false);
          syncFromDom();
          return;
        }

        // Split current task item at caret into a new unchecked item
        const tailRange = document.createRange();
        tailRange.setStart(range.endContainer, range.endOffset);
        tailRange.setEnd(taskTextEl, taskTextEl.childNodes.length);
        const tailFragment = tailRange.extractContents();
        if (!taskTextEl.textContent?.trim() && !taskTextEl.querySelector('br')) {
          taskTextEl.appendChild(document.createElement('br'));
        }

        const temp = document.createElement('div');
        temp.appendChild(tailFragment);
        const newLi = createTaskItemElement(temp.innerHTML, false);
        taskItem.insertAdjacentElement('afterend', newLi);
        const newTextEl = newLi.querySelector<HTMLElement>('[data-task-text="true"]');
        if (newTextEl) placeCaret(newTextEl, false);
        syncFromDom();
        return;
      }

      if (e.key === 'Backspace' && isCaretAtStartOf(taskTextEl, range)) {
        e.preventDefault();
        const p = document.createElement('p');
        p.innerHTML = taskTextEl.innerHTML || '<br>';
        if (taskList && taskList.tagName === 'UL') {
          extractListItemToBlock(taskItem, taskList, p);
        } else {
          taskItem.replaceWith(p);
        }
        placeCaret(p, false);
        syncFromDom();
        return;
      }
    }

    // Enter inside a heading creates a normal paragraph below
    const headingEl = findAncestor(range.startContainer, editor, (el) =>
      ['H1', 'H2', 'H3'].includes(el.tagName),
    );
    if (headingEl && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const tailRange = document.createRange();
      tailRange.setStart(range.endContainer, range.endOffset);
      tailRange.setEnd(headingEl, headingEl.childNodes.length);
      const tailFragment = tailRange.extractContents();
      if (!headingEl.textContent?.trim() && !headingEl.querySelector('br')) {
        headingEl.appendChild(document.createElement('br'));
      }
      const p = document.createElement('p');
      p.appendChild(tailFragment);
      if (!p.textContent?.trim() && !p.querySelector('br')) {
        p.appendChild(document.createElement('br'));
      }
      headingEl.insertAdjacentElement('afterend', p);
      placeCaret(p, false);
      syncFromDom();
      return;
    }

    // Live Markdown shortcuts on Space at the start of a line
    if (e.key === ' ' && range.collapsed) {
      const block = getCurrentBlock(editor, range.startContainer);
      const container = block && ['P', 'DIV'].includes(block.tagName) ? block : !block ? editor : null;
      if (container) {
        const preRange = document.createRange();
        preRange.selectNodeContents(container);
        preRange.setEnd(range.startContainer, range.startOffset);
        const beforeCursor = preRange.toString().replace(/\u00A0/g, ' ');

        const replacePrefixAndConvert = (convert: (remainingHtml: string) => HTMLElement) => {
          e.preventDefault();
          preRange.deleteContents();
          const remainingHtml = block ? block.innerHTML : editor.innerHTML;
          const nextEl = convert(remainingHtml);
          if (block) {
            block.replaceWith(nextEl);
          } else {
            editor.innerHTML = '';
            editor.appendChild(nextEl);
          }
          const focusTarget =
            nextEl.querySelector<HTMLElement>('[data-task-text="true"]') ||
            nextEl.querySelector<HTMLElement>('li') ||
            nextEl;
          placeCaret(focusTarget, false);
          syncFromDom();
        };

        if (beforeCursor === '#' || beforeCursor === '##' || beforeCursor === '###') {
          const tag = beforeCursor === '#' ? 'h1' : beforeCursor === '###' ? 'h3' : 'h2';
          replacePrefixAndConvert((rem) => {
            const h = document.createElement(tag);
            h.innerHTML = rem || '<br>';
            return h;
          });
          return;
        }

        if (beforeCursor === '-' || beforeCursor === '*') {
          replacePrefixAndConvert((rem) => {
            const ul = document.createElement('ul');
            const li = document.createElement('li');
            li.innerHTML = rem || '<br>';
            ul.appendChild(li);
            return ul;
          });
          return;
        }

        if (beforeCursor === '- [ ]' || beforeCursor === '[]') {
          replacePrefixAndConvert((rem) => {
            const ul = document.createElement('ul');
            ul.setAttribute('data-type', 'task-list');
            ul.appendChild(createTaskItemElement(rem, false));
            return ul;
          });
          return;
        }

        if (
          beforeCursor === '- [x]' ||
          beforeCursor === '- [X]' ||
          beforeCursor === '[x]' ||
          beforeCursor === '[X]'
        ) {
          replacePrefixAndConvert((rem) => {
            const ul = document.createElement('ul');
            ul.setAttribute('data-type', 'task-list');
            ul.appendChild(createTaskItemElement(rem, true));
            return ul;
          });
          return;
        }
      }
    }
  };

  const handleEditorPaste = (e: ReactClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const plain = e.clipboardData.getData('text/plain');
    if (!plain) return;

    const looksLikeMarkdown =
      plain.includes('\n') ||
      /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|^#{1,3}\s|^[-*]\s)/m.test(plain);

    if (looksLikeMarkdown) {
      const html = markdownToEditorHtml(plain);
      document.execCommand('insertHTML', false, html);
    } else {
      document.execCommand('insertText', false, plain);
    }
    syncFromDom();
  };

  const toggleDictation = () => {
    if (isListening) {
      stopDictation();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setLocalError(
        'Spracheingabe wird von diesem Browser leider nicht unterstützt. Nutze Chrome, Edge oder Safari.',
      );
      return;
    }

    setLocalError(null);
    try {
      const recognition = new Ctor();
      recognition.lang = 'de-DE';
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const transcript = result[0]?.transcript || '';
          if (result.isFinal) {
            finalChunk += transcript;
          } else {
            interimChunk += transcript;
          }
        }
        if (finalChunk.trim()) {
          const currentMd = editorRef.current ? editorDomToMarkdown(editorRef.current) : '';
          const sep = currentMd.trim() ? ' ' : '';
          const next = `${currentMd.trimEnd()}${sep}${finalChunk.trim()}`.slice(0, MAX_NOTE_LENGTH);
          setEditorMarkdown(next, true);
        }
        setInterimText(interimChunk.trim());
      };

      recognition.onerror = (event) => {
        if (event.error === 'not-allowed') {
          setLocalError('Mikrofonzugriff wurde verweigert. Bitte erlaube das Mikrofon im Browser.');
        } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
          setLocalError('Spracheingabe unterbrochen. Bitte erneut starten.');
        }
        setIsListening(false);
        setInterimText('');
      };

      recognition.onend = () => {
        setIsListening(false);
        setInterimText('');
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
    } catch {
      setLocalError('Spracheingabe konnte nicht gestartet werden.');
      setIsListening(false);
    }
  };

  const handlePolish = async () => {
    stopDictation();
    const currentMd = editorRef.current ? editorDomToMarkdown(editorRef.current) : text;
    const trimmed = currentMd.trim();
    if (!trimmed) {
      setLocalError('Bitte gib zuerst einen Kommentar ein oder diktiere ihn.');
      return;
    }
    if (trimmed.length > MAX_NOTE_LENGTH) {
      setLocalError(
        `Der Text ist mit ${trimmed.length} Zeichen zu lang (maximal ${MAX_NOTE_LENGTH} Zeichen).`,
      );
      return;
    }
    if (!isOnline) {
      setLocalError(
        'Offline: Die KI-Glättung benötigt eine Internetverbindung. Du kannst deinen Text jetzt lokal speichern und später glätten.',
      );
      return;
    }

    setLocalError(null);
    setIsPolishing(true);
    try {
      const original = currentMd;
      const polished = await onPolishWithAi({
        text: trimmed,
        projectName: project?.name || entry?.projectName,
        categoryName: category?.name || entry?.categoryName,
      });
      setPreviousTextBeforeAi(original);
      setEditorMarkdown(polished.slice(0, MAX_NOTE_LENGTH), false);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'KI-Glättung fehlgeschlagen. Bitte später erneut versuchen.',
      );
    } finally {
      setIsPolishing(false);
    }
  };

  const handleSave = async () => {
    if (!entry) return;
    stopDictation();
    const currentMd = (editorRef.current ? editorDomToMarkdown(editorRef.current) : text).trim();
    if (currentMd.length > MAX_NOTE_LENGTH) {
      setLocalError(
        `Der Text darf maximal ${MAX_NOTE_LENGTH} Zeichen lang sein (aktuell ${currentMd.length}).`,
      );
      return;
    }
    await onSave(entry.id, currentMd);
    onClose();
  };

  if (!entry) return null;

  const projectLabel = project?.name || entry.projectName;
  const projectColor = project?.color || '#4f46e5';
  const categoryColor = category?.color || '#0d9488';
  const isOverLimit = text.length > MAX_NOTE_LENGTH;

  const formatButtonClass = (active: boolean) =>
    `rounded-md p-1.5 transition ${
      active
        ? 'bg-indigo-100 text-indigo-700'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
    }`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-xs sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Kommentar zur Zeitbuchung"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopDictation();
          onClose();
        }
      }}
    >
      <div className="flex h-[88vh] max-h-[780px] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Top bar */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">
              {isNewBooking ? 'Zeit gebucht — Was wurde gemacht?' : 'Tätigkeitsbericht bearbeiten'}
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
              {projectLabel ? (
                <span
                  className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-semibold"
                  style={{ backgroundColor: `${projectColor}15`, color: projectColor }}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: projectColor }}
                  />
                  {projectLabel}
                </span>
              ) : (
                <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-600">
                  Ohne Projekt
                </span>
              )}

              {(category?.name || entry.categoryName) && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-semibold"
                  style={{ backgroundColor: `${categoryColor}15`, color: categoryColor }}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: categoryColor }}
                  />
                  {category?.name || entry.categoryName}
                </span>
              )}

              <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                <Clock className="h-3.5 w-3.5 text-slate-400" />
                {formatDurationCompact(entry.durationSeconds)} ({formatTimeOfDay(entry.startTime)} –{' '}
                {formatTimeOfDay(entry.endTime)})
              </span>
              {entry.totalPauseSeconds && entry.totalPauseSeconds > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                  Pause: {Math.round(entry.totalPauseSeconds / 60)} Min.
                </span>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopDictation();
              onClose();
            }}
            aria-label="Schließen"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Voice & AI Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleDictation}
              disabled={!speechSupported || isPolishing}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                isListening
                  ? 'bg-rose-600 text-white shadow-xs hover:bg-rose-700'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              } disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {isListening ? (
                <>
                  <MicOff className="h-3.5 w-3.5 animate-pulse" />
                  Diktat stoppen
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5 text-indigo-600" />
                  Diktieren
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handlePolish}
              disabled={isPolishing || !text.trim() || isOverLimit}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPolishing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  KI glättet…
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  Mit KI glätten
                </>
              )}
            </button>

            {previousTextBeforeAi !== null && (
              <button
                type="button"
                onClick={() => {
                  setEditorMarkdown(previousTextBeforeAi, false);
                  setPreviousTextBeforeAi(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200/70"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Original
              </button>
            )}
          </div>
        </div>

        {/* Direct WYSIWYG Formatting Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-white px-5 py-2">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleBold}
              title="Fett (Strg+B)"
              aria-label="Fett"
              aria-pressed={activeFormats.bold}
              className={formatButtonClass(activeFormats.bold)}
            >
              <Bold className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleItalic}
              title="Kursiv (Strg+I)"
              aria-label="Kursiv"
              aria-pressed={activeFormats.italic}
              className={formatButtonClass(activeFormats.italic)}
            >
              <Italic className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleHeading}
              title="Überschrift"
              aria-label="Überschrift"
              aria-pressed={activeFormats.heading}
              className={formatButtonClass(activeFormats.heading)}
            >
              <Heading2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleBulletList}
              title="Aufzählung"
              aria-label="Aufzählung"
              aria-pressed={activeFormats.bulletList}
              className={formatButtonClass(activeFormats.bulletList)}
            >
              <List className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleTaskList}
              title="Checkliste"
              aria-label="Checkliste"
              aria-pressed={activeFormats.taskList}
              className={formatButtonClass(activeFormats.taskList)}
            >
              <CheckSquare className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleInlineCode}
              title="Inline-Code (Strg+E)"
              aria-label="Inline-Code"
              aria-pressed={activeFormats.code}
              className={formatButtonClass(activeFormats.code)}
            >
              <Code className="h-3.5 w-3.5" />
            </button>
          </div>

          <span
            className={`text-[11px] ${
              isOverLimit ? 'font-semibold text-rose-600' : 'text-slate-400'
            }`}
          >
            {text.length} / {MAX_NOTE_LENGTH}
          </span>
        </div>

        {/* Alerts */}
        {localError && (
          <div
            role="alert"
            className="mx-5 mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{localError}</span>
          </div>
        )}

        {isListening && (
          <div className="mx-5 mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 py-2 text-xs text-rose-800">
            <span className="h-2 w-2 animate-ping rounded-full bg-rose-600" />
            <span className="font-medium">Hört zu (Deutsch)…</span>
            {interimText && <span className="truncate italic text-rose-700">{interimText}</span>}
          </div>
        )}

        {/* Direct WYSIWYG Rich-Text Editor */}
        <div className="flex flex-1 flex-col overflow-hidden p-5">
          <div className="relative flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50/50 transition focus-within:border-indigo-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-indigo-100">
            {!text.trim() && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-4 top-4 text-sm leading-relaxed text-slate-400"
              >
                Beschreibe oder diktiere, was du in dieser Zeit erledigt hast…
              </div>
            )}
            <div
              ref={editorRef}
              contentEditable={!isPolishing}
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label="Tätigkeitsbericht"
              onInput={syncFromDom}
              onMouseDown={handleEditorMouseDown}
              onKeyDown={handleEditorKeyDown}
              onKeyUp={refreshActiveFormats}
              onMouseUp={refreshActiveFormats}
              onPaste={handleEditorPaste}
              className="note-wysiwyg-editor h-full min-h-[220px] w-full flex-1 overflow-y-auto p-4 focus:outline-none"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-5 py-3.5">
          <button
            type="button"
            onClick={() => {
              stopDictation();
              onClose();
            }}
            className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
          >
            {isNewBooking ? 'Ohne Kommentar schließen' : 'Abbrechen'}
          </button>

          <button
            type="button"
            disabled={isBusy || isPolishing || isOverLimit}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            Kommentar speichern
          </button>
        </div>
      </div>
    </div>
  );
}
