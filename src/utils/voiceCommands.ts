export type VoiceCommandAction =
  | 'start'
  | 'pause'
  | 'resume'
  | 'stop'
  | 'add_note'
  | 'discard'
  | 'status'
  | 'create'
  | 'unknown';

export interface VoiceCommandIntent {
  action: VoiceCommandAction;
  projectId?: string;
  projectName?: string;
  unmatchedProjectQuery?: string;
  createProjectName?: string;
  categoryId?: string;
  categoryName?: string;
  unmatchedCategoryQuery?: string;
  createCategoryName?: string;
  startTimerAfterCreate?: boolean;
  timerId?: string;
  applyToAll?: boolean;
  note?: string;
  appendNote?: boolean;
  confidence: 'high' | 'medium' | 'low';
  source: 'local' | 'ai';
  rawTranscript: string;
  explanation?: string;
}

export interface VoiceProjectOption {
  id: string;
  name: string;
}

export interface VoiceCategoryOption {
  id: string;
  name: string;
}

export interface VoiceTimerOption {
  id: string;
  projectId?: string;
  projectName?: string;
  categoryId?: string;
  categoryName?: string;
  isPaused: boolean;
}

export interface VoiceCommandContext {
  activeProjects: VoiceProjectOption[];
  categories: VoiceCategoryOption[];
  runningTimers: VoiceTimerOption[];
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[„“"‚‘'()[\]{}]/g, ' ')
    .replace(/[.,!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function foldGerman(value: string): string {
  return normalizeText(value)
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) {
      prev[j] = curr[j];
    }
  }
  return prev[b.length];
}

function similarityScore(queryRaw: string, candidateRaw: string): number {
  const q = normalizeText(queryRaw);
  const c = normalizeText(candidateRaw);
  if (!q || !c) return 0;
  if (q === c) return 1;

  const qFold = foldGerman(q);
  const cFold = foldGerman(c);
  if (qFold === cFold) return 0.98;

  if (cFold.startsWith(qFold) || qFold.startsWith(cFold)) {
    const ratio = Math.min(qFold.length, cFold.length) / Math.max(qFold.length, cFold.length);
    if (ratio >= 0.45) return 0.84 + ratio * 0.12;
  }

  if (cFold.includes(qFold) && qFold.length >= 3) {
    const ratio = qFold.length / cFold.length;
    return 0.78 + ratio * 0.14;
  }

  if (qFold.includes(cFold) && cFold.length >= 3) {
    const ratio = cFold.length / qFold.length;
    return 0.76 + ratio * 0.14;
  }

  const qTokens = qFold.split(' ').filter((t) => t.length >= 2);
  const cTokens = cFold.split(' ').filter((t) => t.length >= 2);
  if (qTokens.length > 0 && cTokens.length > 0) {
    let matched = 0;
    for (const qt of qTokens) {
      const bestTokenSim = cTokens.reduce((best, ct) => {
        if (ct === qt) return 1;
        if (ct.includes(qt) || qt.includes(ct)) return Math.max(best, 0.85);
        const dist = levenshtein(qt, ct);
        const sim = 1 - dist / Math.max(qt.length, ct.length);
        return Math.max(best, sim);
      }, 0);
      if (bestTokenSim >= 0.75) {
        matched += bestTokenSim;
      }
    }
    const tokenScore = matched / Math.max(qTokens.length, cTokens.length);
    if (tokenScore >= 0.72) {
      return Math.min(0.92, tokenScore);
    }
  }

  const dist = levenshtein(qFold, cFold);
  const maxLen = Math.max(qFold.length, cFold.length);
  const levSim = maxLen > 0 ? 1 - dist / maxLen : 0;
  return levSim;
}

export function findBestNamedMatch<T extends { id: string; name: string }>(
  query: string,
  options: T[],
  minScore = 0.66,
): { item: T; score: number } | null {
  const cleaned = cleanEntityPhrase(query);
  if (!cleaned || options.length === 0) return null;

  let best: { item: T; score: number } | null = null;
  for (const option of options) {
    const score = similarityScore(cleaned, option.name);
    if (score >= minScore && (!best || score > best.score)) {
      best = { item: option, score };
    }
  }
  return best;
}

function findEntityMentionedInCommand<T extends { id: string; name: string }>(
  commandText: string,
  options: T[],
): { item: T; score: number } | null {
  const cmdFold = foldGerman(commandText);
  if (!cmdFold || options.length === 0) return null;

  let best: { item: T; score: number } | null = null;
  const cmdTokens = cmdFold.split(' ').filter(Boolean);

  for (const option of options) {
    const optFold = foldGerman(option.name);
    if (!optFold || optFold.length < 2) continue;

    // Exact phrase boundary match in command
    const escaped = optFold.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const boundaryRe = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
    if (boundaryRe.test(cmdFold)) {
      const score = 0.96 + Math.min(0.04, optFold.length / 200);
      if (!best || score > best.score) {
        best = { item: option, score };
      }
      continue;
    }

    // Sliding window over command tokens for slight pronunciation/STT typos
    const optTokens = optFold.split(' ').filter(Boolean);
    const windowSize = optTokens.length;
    if (windowSize > 0 && cmdTokens.length >= windowSize) {
      for (let i = 0; i <= cmdTokens.length - windowSize; i += 1) {
        const slice = cmdTokens.slice(i, i + windowSize).join(' ');
        if (slice.length < 3) continue;
        const dist = levenshtein(slice, optFold);
        const sim = 1 - dist / Math.max(slice.length, optFold.length);
        if (sim >= 0.8 && (!best || sim > best.score)) {
          best = { item: option, score: sim };
        }
      }
    }
  }

  return best;
}

function cleanEntityPhrase(raw: string): string {
  return raw
    .replace(/^(?:dem|den|der|die|das|einem|einen|einer|ein)\s+/i, '')
    .replace(/\s+(?:bitte|jetzt|sofort|mal|gerne|danke)$/i, '')
    .replace(/[.,!?;:]+$/g, '')
    .trim();
}

function extractNoteSegment(transcript: string): {
  commandPart: string;
  note?: string;
  isStandaloneNote: boolean;
  appendNote: boolean;
} {
  const trimmed = transcript.trim();

  // Standalone note commands at the start of the sentence
  const standalonePatterns: Array<{ re: RegExp; append: boolean }> = [
    {
      re: /^(?:bitte\s+)?(?:ergänze|ergaenze|füge|fuege)\s+(?:zur\s+(?:laufenden\s+)?zeiterfassung\s+|zum\s+(?:laufenden\s+)?timer\s+|die\s+|eine\s+)?(?:notiz|kommentar)(?:\s+hinzu)?\s*[:,-]?\s*(.+)$/i,
      append: true,
    },
    {
      re: /^(?:bitte\s+)?(?:notiere|notier|schreibe\s+auf|schreib\s+auf|kommentiere)\s*[:,-]?\s*(.+)$/i,
      append: true,
    },
    {
      re: /^(?:bitte\s+)?(?:notiz|kommentar|beschreibung)\s*(?:dazu|hinzufügen|hinzufuegen|setzen|speichern|anlegen|ist|lautet)?\s*[:,-]?\s+(.+)$/i,
      append: false,
    },
  ];

  for (const { re, append } of standalonePatterns) {
    const match = trimmed.match(re);
    if (match && match[1]?.trim()) {
      return {
        commandPart: '',
        note: match[1].trim(),
        isStandaloneNote: true,
        appendNote: append,
      };
    }
  }

  // Inline note clause attached to a start/stop/etc. command
  const inlineMarkers = [
    /\s+(?:und\s+)?(?:gib(?:\s+mir)?(?:\s+entsprechend)?\s+(?:die\s+|eine\s+)?(?:notiz|kommentar)(?:\s+dazu)?(?:\s+an)?|notiere(?:\s+dazu)?|mit\s+(?:der\s+|dem\s+|einer\s+|einem\s+)?(?:notiz|kommentar|beschreibung)|(?:als\s+)?(?:notiz|kommentar|beschreibung)(?:\s+dazu)?)\s*[:,-]?\s+(.+)$/i,
    /[,;]\s*(?:notiz|kommentar|beschreibung|notiere)\s*[:,-]?\s*(.+)$/i,
  ];

  for (const re of inlineMarkers) {
    const match = trimmed.match(re);
    if (match && typeof match.index === 'number' && match[1]?.trim()) {
      const commandPart = trimmed.slice(0, match.index).trim();
      const note = match[1].trim();
      if (commandPart.length > 0) {
        return {
          commandPart,
          note,
          isStandaloneNote: false,
          appendNote: false,
        };
      }
    }
  }

  return {
    commandPart: trimmed,
    note: undefined,
    isStandaloneNote: false,
    appendNote: false,
  };
}

function resolveTargetTimer(
  timers: VoiceTimerOption[],
  action: VoiceCommandAction,
  projectId?: string,
  categoryId?: string,
): VoiceTimerOption | undefined {
  if (timers.length === 0) return undefined;

  let candidates = timers;
  if (action === 'pause') {
    const active = timers.filter((t) => !t.isPaused);
    if (active.length > 0) candidates = active;
  } else if (action === 'resume') {
    const paused = timers.filter((t) => t.isPaused);
    if (paused.length > 0) candidates = paused;
  }

  if (projectId && categoryId) {
    const exact = candidates.find(
      (t) => t.projectId === projectId && t.categoryId === categoryId,
    );
    if (exact) return exact;
  }

  if (projectId) {
    const byProject = candidates.find((t) => t.projectId === projectId);
    if (byProject) return byProject;
  }

  if (categoryId) {
    const byCategory = candidates.find((t) => t.categoryId === categoryId);
    if (byCategory) return byCategory;
  }

  return candidates[0];
}

export function parseVoiceCommandLocal(
  transcript: string,
  context: VoiceCommandContext,
): VoiceCommandIntent {
  const rawTranscript = transcript.trim();
  if (!rawTranscript) {
    return {
      action: 'unknown',
      confidence: 'low',
      source: 'local',
      rawTranscript,
      explanation: 'Kein Sprachbefehl erkannt.',
    };
  }

  const { commandPart, note, isStandaloneNote, appendNote } = extractNoteSegment(rawTranscript);

  if (isStandaloneNote && note) {
    const targetTimer = resolveTargetTimer(context.runningTimers, 'add_note');
    return {
      action: 'add_note',
      timerId: targetTimer?.id,
      note,
      appendNote,
      confidence: 'high',
      source: 'local',
      rawTranscript,
    };
  }

  const lower = normalizeText(commandPart);
  const folded = foldGerman(commandPart);

  const applyToAll = /\b(?:alle|saemtliche|beide)\b/.test(folded);

  const hasCreateVerb =
    /\b(?:lege|leg|anlegen|erstelle|erstell|erstellen|neues projekt|neue kategorie|fuege.*(?:projekt|kategorie).*hinzu)\b/.test(
      folded,
    );
  const hasStartVerb =
    /\b(?:starte|starten|start|beginne|beginnen|beginn|erfasse|erfassen|neue zeiterfassung|zeiterfassung|timer|arbeite an|los)\b/.test(
      folded,
    );

  // Determine action
  let action: VoiceCommandAction = 'unknown';

  if (
    /\b(?:status|was laeuft|welche timer|wie viel|wie lange|heute gearbeitet|uebersicht|zusammenfassung)\b/.test(
      folded,
    )
  ) {
    action = 'status';
  } else if (
    /\b(?:verwirf|verwerfen|verwerfe|loesche|loeschen|loesch|timer abbrechen|zeiterfassung abbrechen)\b/.test(
      folded,
    )
  ) {
    action = 'discard';
  } else if (
    /\b(?:fortsetzen|fortsetz|setze.*fort|setz.*fort|weiter|weitermachen|mach weiter|mach.*weiter|wieder starten|resume|entpausier|pause beenden|weiterlaufen)\b/.test(
      folded,
    )
  ) {
    action = 'resume';
  } else if (
    /\b(?:pausier|pausiere|pausieren|pause|anhalten|halt.*an|halte.*an|unterbrech|unterbrich)\b/.test(
      folded,
    )
  ) {
    action = 'pause';
  } else if (
    /\b(?:stopp|stoppe|stoppen|stop|beende|beenden|beend|fertig|buchen|buche|aufhoeren|hoer auf|hoere auf|schluss|abschliessen|schliesse.*ab)\b/.test(
      folded,
    )
  ) {
    action = 'stop';
  } else if (hasCreateVerb) {
    action = 'create';
  } else if (hasStartVerb) {
    action = 'start';
  } else if (note) {
    action = 'add_note';
  }

  // Extract explicit project & category clauses
  const projectClauseMatch = commandPart.match(
    /(?:(?:auf|für|fuer|im|am|beim|zu|zum|zur)\s+)?(?:(?:ein(?:em|es)?\s+)?neue[rsmn]?\s+)?projekt\s+(.+?)(?=\s+(?:an|hinzu)\b|\s*,|\s+(?:und\s+)?(?:(?:in|mit|als|unter)\s+(?:der\s+|die\s+|einer\s+)?)?(?:(?:eine?\s+)?neue[rsmn]?\s+)?kategorie\b|\s+(?:und\s+)?(?:mit|notiz|kommentar|beschreibung|starte|starten|beginne|erfasse|pausier|stopp|beend|fortsetz|weiter)\b|$)/i,
  );
  const categoryClauseMatch = commandPart.match(
    /(?:(?:in|mit|als|unter|für|fuer)\s+(?:der\s+|die\s+|einer\s+)?)?(?:(?:eine?\s+)?neue[rsmn]?\s+)?kategorie\s+(.+?)(?=\s+(?:an|hinzu)\b|\s*,|\s+(?:und\s+)?(?:(?:auf|für|fuer|im|am)\s+(?:dem\s+|einem\s+)?)?(?:(?:ein\s+)?neue[rsmn]?\s+)?projekt\b|\s+(?:und\s+)?(?:mit|notiz|kommentar|beschreibung|starte|starten|beginne|erfasse|pausier|stopp|beend|fortsetz|weiter)\b|$)/i,
  );

  let projectId: string | undefined;
  let projectName: string | undefined;
  let unmatchedProjectQuery: string | undefined;
  let createProjectName: string | undefined;

  if (projectClauseMatch && projectClauseMatch[1]) {
    const query = cleanEntityPhrase(projectClauseMatch[1]);
    if (action === 'create') {
      const exactMatch =
        findBestNamedMatch(query, context.activeProjects, 0.92) ||
        findBestNamedMatch(`Projekt ${query}`, context.activeProjects, 0.92);
      if (exactMatch) {
        projectId = exactMatch.item.id;
        projectName = exactMatch.item.name;
      } else if (query) {
        createProjectName = query;
      }
    } else {
      const match =
        findBestNamedMatch(query, context.activeProjects, 0.62) ||
        findBestNamedMatch(`Projekt ${query}`, context.activeProjects, 0.62);
      if (match) {
        projectId = match.item.id;
        projectName = match.item.name;
      } else if (query) {
        unmatchedProjectQuery = query;
      }
    }
  } else {
    const implicitProject = findEntityMentionedInCommand(commandPart, context.activeProjects);
    if (implicitProject) {
      projectId = implicitProject.item.id;
      projectName = implicitProject.item.name;
    }
  }

  let categoryId: string | undefined;
  let categoryName: string | undefined;
  let unmatchedCategoryQuery: string | undefined;
  let createCategoryName: string | undefined;

  if (categoryClauseMatch && categoryClauseMatch[1]) {
    const query = cleanEntityPhrase(categoryClauseMatch[1]);
    if (action === 'create') {
      const exactMatch =
        findBestNamedMatch(query, context.categories, 0.92) ||
        findBestNamedMatch(`Kategorie ${query}`, context.categories, 0.92);
      if (exactMatch) {
        categoryId = exactMatch.item.id;
        categoryName = exactMatch.item.name;
      } else if (query) {
        createCategoryName = query;
      }
    } else {
      const match =
        findBestNamedMatch(query, context.categories, 0.62) ||
        findBestNamedMatch(`Kategorie ${query}`, context.categories, 0.62);
      if (match) {
        categoryId = match.item.id;
        categoryName = match.item.name;
      } else if (query) {
        unmatchedCategoryQuery = query;
      }
    }
  } else {
    const implicitCategory = findEntityMentionedInCommand(commandPart, context.categories);
    if (implicitCategory) {
      categoryId = implicitCategory.item.id;
      categoryName = implicitCategory.item.name;
    }
  }

  const startTimerAfterCreate = action === 'create' && hasStartVerb ? true : undefined;

  // If no explicit action keyword was spoken, but a project/category was matched with "auf ..."
  if (action === 'unknown' && (projectId || categoryId) && /\b(?:auf|fuer|für)\b/.test(lower)) {
    action = 'start';
  }

  // Resolve target timer for timer-mutating commands
  let timerId: string | undefined;
  if (
    !applyToAll &&
    (action === 'pause' ||
      action === 'resume' ||
      action === 'stop' ||
      action === 'discard' ||
      action === 'add_note')
  ) {
    const matchedTimer = resolveTargetTimer(
      context.runningTimers,
      action,
      projectId,
      categoryId,
    );
    timerId = matchedTimer?.id;
  }

  const confidence: 'high' | 'medium' | 'low' =
    action === 'unknown'
      ? 'low'
      : unmatchedProjectQuery || unmatchedCategoryQuery
        ? 'medium'
        : 'high';

  return {
    action,
    projectId,
    projectName,
    unmatchedProjectQuery,
    createProjectName,
    categoryId,
    categoryName,
    unmatchedCategoryQuery,
    createCategoryName,
    startTimerAfterCreate,
    timerId,
    applyToAll: applyToAll || undefined,
    note,
    appendNote: appendNote || undefined,
    confidence,
    source: 'local',
    rawTranscript,
  };
}
