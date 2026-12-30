import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfig = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf-8'),
);

const ADMIN_EMAIL = 'tobias.lambrecht82@googlemail.com';

const adminApp =
  getApps().length > 0
    ? getApps()[0]
    : initializeApp({ projectId: firebaseConfig.projectId });

const adminAuth = getAuth(adminApp);
const adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();
const genai = geminiApiKey ? new GoogleGenAI({ apiKey: geminiApiKey }) : null;

const app = express();
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const distDir = path.join(__dirname, 'dist');

app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.get('/healthz', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

async function isApprovedEmail(email, emailVerified) {
  if (!email || !emailVerified) return false;
  const normalized = email.trim().toLowerCase();
  if (normalized === ADMIN_EMAIL) return true;
  const snap = await adminDb.collection('allowedUsers').doc(normalized).get();
  return snap.exists;
}

async function verifyApprovedUser(req, res) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Anmeldung erforderlich.' });
    return null;
  }

  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch {
    res.status(401).json({ error: 'Ungültige oder abgelaufene Sitzung.' });
    return null;
  }

  const approved = await isApprovedEmail(decoded.email, decoded.email_verified);
  if (!approved) {
    res.status(403).json({ error: 'Dein Konto ist für diese App nicht freigegeben.' });
    return null;
  }

  return decoded;
}

async function recordAiUsage(decoded, modelName, usageMeta, feature = 'polish_note') {
  const promptTokens = Number(usageMeta?.promptTokenCount || 0);
  const thoughtsTokens = Number(usageMeta?.thoughtsTokenCount || 0);
  const candidateTokens = Number(usageMeta?.candidatesTokenCount || 0) + thoughtsTokens;
  const totalTokens = Number(usageMeta?.totalTokenCount || promptTokens + candidateTokens);

  // Gemini 3.5 Flash-Lite API rates: $0.30 / 1M input tokens, $2.50 / 1M output tokens (incl. thinking tokens)
  const estimatedCostUsd =
    (promptTokens / 1_000_000) * 0.3 + (candidateTokens / 1_000_000) * 2.5;

  try {
    await adminDb.collection('aiUsage').add({
      ownerId: decoded.uid,
      userEmail: (decoded.email || '').trim().toLowerCase(),
      model: modelName,
      feature,
      promptTokens,
      candidateTokens,
      totalTokens,
      estimatedCostUsd,
      createdAt: Date.now(),
    });
  } catch (logErr) {
    console.error('Failed to record AI usage:', logErr);
  }

  return {
    model: modelName,
    feature,
    promptTokens,
    candidateTokens,
    totalTokens,
    estimatedCostUsd,
  };
}

app.post('/api/polish-note', async (req, res) => {
  try {
    const decoded = await verifyApprovedUser(req, res);
    if (!decoded) return;

    if (!genai) {
      return res.status(503).json({
        error: 'KI-Glättung ist auf diesem Server aktuell nicht konfiguriert.',
      });
    }

    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const projectName =
      typeof req.body?.projectName === 'string' ? req.body.projectName.trim().slice(0, 100) : '';
    const categoryName =
      typeof req.body?.categoryName === 'string' ? req.body.categoryName.trim().slice(0, 80) : '';

    if (!rawText) {
      return res.status(400).json({ error: 'Bitte gib zuerst einen Text ein oder diktiere ihn.' });
    }
    if (rawText.length > 4000) {
      return res.status(400).json({ error: 'Der Text darf maximal 4000 Zeichen lang sein.' });
    }

    const contextLine = [
      projectName ? `Projekt: ${projectName}` : '',
      categoryName ? `Kategorie: ${categoryName}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    const prompt = [
      'Du bist ein präziser Assistent für Arbeitszeit-Tätigkeitsberichte auf Deutsch.',
      'Glätte den folgenden diktierten oder schnell getippten Kommentar:',
      '- Korrigiere Rechtschreibung, Grammatik und Zeichensetzung.',
      '- Entferne Füllwörter, Wiederholungen und Versprecher.',
      '- Formuliere klar, professionell und kompakt in der gleichen Sprache (Deutsch).',
      '- Behalte vorhandene Markdown-Formatierungen (z. B. **fett**, *kursiv*, - Listen, - [ ] Checklisten, ## Überschriften) bei oder gliedere mehrere Punkte sinnvoll mit Listenpunkten.',
      '- Erfinde KEINE neuen Fakten oder Details.',
      '- Gib ausschließlich den geglätteten Text zurück, ohne Einleitung oder umschließende Anführungszeichen.',
      contextLine ? `\nKontext: ${contextLine}` : '',
      `\nOriginaltext:\n${rawText}`,
    ].join('\n');

    const modelName = 'gemini-3.5-flash-lite';
    const response = await genai.models.generateContent({
      model: modelName,
      contents: prompt,
      config: {
        temperature: 0.2,
        maxOutputTokens: 1024,
      },
    });

    const polishedText = (response.text || '').trim();
    if (!polishedText) {
      return res.status(502).json({ error: 'KI konnte keinen geglätteten Text erzeugen.' });
    }

    const usage = await recordAiUsage(decoded, modelName, response.usageMetadata, 'polish_note');

    return res.status(200).json({
      polishedText,
      usage,
    });
  } catch (err) {
    console.error('Error in /api/polish-note:', err);
    return res.status(500).json({
      error: 'KI-Glättung ist momentan nicht verfügbar. Bitte später erneut versuchen.',
    });
  }
});

const ALLOWED_VOICE_ACTIONS = new Set([
  'start',
  'pause',
  'resume',
  'stop',
  'add_note',
  'discard',
  'status',
  'create',
  'unknown',
]);

app.post('/api/voice-command', async (req, res) => {
  try {
    const decoded = await verifyApprovedUser(req, res);
    if (!decoded) return;

    if (!genai) {
      return res.status(503).json({
        error: 'KI-Sprachverständnis ist auf diesem Server aktuell nicht konfiguriert.',
      });
    }

    const transcript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
    if (!transcript) {
      return res.status(400).json({ error: 'Kein Sprachbefehl übermittelt.' });
    }
    if (transcript.length > 1500) {
      return res.status(400).json({ error: 'Der Sprachbefehl ist zu lang (max. 1500 Zeichen).' });
    }

    const projects = Array.isArray(req.body?.projects)
      ? req.body.projects
          .filter((p) => typeof p?.id === 'string' && typeof p?.name === 'string')
          .slice(0, 100)
          .map((p) => ({ id: p.id.slice(0, 100), name: p.name.slice(0, 100) }))
      : [];

    const categories = Array.isArray(req.body?.categories)
      ? req.body.categories
          .filter((c) => typeof c?.id === 'string' && typeof c?.name === 'string')
          .slice(0, 100)
          .map((c) => ({ id: c.id.slice(0, 100), name: c.name.slice(0, 80) }))
      : [];

    const runningTimers = Array.isArray(req.body?.runningTimers)
      ? req.body.runningTimers
          .filter((t) => typeof t?.id === 'string')
          .slice(0, 30)
          .map((t) => ({
            id: t.id.slice(0, 100),
            projectId: typeof t.projectId === 'string' ? t.projectId.slice(0, 100) : null,
            projectName: typeof t.projectName === 'string' ? t.projectName.slice(0, 100) : null,
            categoryId: typeof t.categoryId === 'string' ? t.categoryId.slice(0, 100) : null,
            categoryName: typeof t.categoryName === 'string' ? t.categoryName.slice(0, 80) : null,
            isPaused: Boolean(t.isPaused),
          }))
      : [];

    const prompt = [
      'Du bist der Sprachsteuerungs-Parser einer deutschen Zeiterfassungs-App ("Zeitwerk").',
      'Analysiere den gesprochenen Befehl des Nutzers und gib AUSSCHLIESSLICH ein gültiges JSON-Objekt mit genau diesem Schema zurück:',
      '{',
      '  "action": "start" | "pause" | "resume" | "stop" | "add_note" | "discard" | "status" | "create" | "unknown",',
      '  "projectId": string | null,',
      '  "unmatchedProjectQuery": string | null,',
      '  "createProjectName": string | null,',
      '  "categoryId": string | null,',
      '  "unmatchedCategoryQuery": string | null,',
      '  "createCategoryName": string | null,',
      '  "startTimerAfterCreate": boolean,',
      '  "timerId": string | null,',
      '  "applyToAll": boolean,',
      '  "note": string | null,',
      '  "appendNote": boolean,',
      '  "explanation": string | null',
      '}',
      '',
      'Regeln:',
      '- Wenn der Nutzer ein neues Projekt und/oder eine neue Kategorie anlegen will (z. B. "Lege Projekt XY an", "Erstelle Kategorie Z", "Lege Kategorie Z und Projekt XY an und starte darauf die Zeiterfassung"), nutze action="create".',
      '- Setze dabei createProjectName bzw. createCategoryName auf den gewünschten Namen (falls noch nicht in der Liste vorhanden). Wenn eines davon schon exakt existiert, nutze dessen projectId/categoryId statt es neu anzulegen.',
      '- Wenn im selben Befehl danach auch die Zeiterfassung gestartet werden soll ("und starte darauf die Zeiterfassung" / "und starte den Timer"), setze startTimerAfterCreate=true.',
      '- Bei action="start": matche genannte Projekte/Kategorien fehlertolerant auf vorhandene IDs. Wenn der Nutzer ein nicht existierendes Projekt/Kategorie nur starten will (ohne "anlegen"/"erstellen"/"neu"), setze unmatchedProjectQuery/unmatchedCategoryQuery.',
      '- Bei "pause", "resume", "stop", "discard" oder "add_note": wähle die passende timerId aus runningTimers (bei "pause" bevorzugt nicht pausiert, bei "resume" bevorzugt pausiert). Wenn "alle" gemeint sind, setze applyToAll=true und timerId=null.',
      '- Wenn beim Starten, Stoppen, Anlegen+Starten oder als eigener Befehl ("add_note") eine Notiz / ein Kommentar / eine Tätigkeit genannt wird, schreibe den Notiztext in "note" (ohne Einleitungsphrasen wie "Notiz:" oder "mit der Notiz").',
      '- Erfinde niemals Projekt-IDs, Kategorie-IDs oder Timer-IDs, die nicht in den Listen stehen.',
      '',
      `Aktive Projekte: ${JSON.stringify(projects)}`,
      `Kategorien: ${JSON.stringify(categories)}`,
      `Laufende Timer: ${JSON.stringify(runningTimers)}`,
      `Gesprochener Befehl: ${JSON.stringify(transcript)}`,
    ].join('\n');

    const modelName = 'gemini-3.5-flash-lite';
    const response = await genai.models.generateContent({
      model: modelName,
      contents: prompt,
      config: {
        temperature: 0.1,
        maxOutputTokens: 512,
        responseMimeType: 'application/json',
      },
    });

    const rawJson = (response.text || '').trim();
    let parsed;
    try {
      const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      parsed = JSON.parse(cleaned);
    } catch {
      return res.status(502).json({ error: 'KI-Antwort konnte nicht interpretiert werden.' });
    }

    const action = ALLOWED_VOICE_ACTIONS.has(parsed?.action) ? parsed.action : 'unknown';

    const matchedProject =
      typeof parsed?.projectId === 'string'
        ? projects.find((p) => p.id === parsed.projectId)
        : undefined;
    const matchedCategory =
      typeof parsed?.categoryId === 'string'
        ? categories.find((c) => c.id === parsed.categoryId)
        : undefined;
    const matchedTimer =
      typeof parsed?.timerId === 'string'
        ? runningTimers.find((t) => t.id === parsed.timerId)
        : undefined;

    const createProjectName =
      !matchedProject &&
      typeof parsed?.createProjectName === 'string' &&
      parsed.createProjectName.trim()
        ? parsed.createProjectName.trim().slice(0, 100)
        : undefined;

    const createCategoryName =
      !matchedCategory &&
      typeof parsed?.createCategoryName === 'string' &&
      parsed.createCategoryName.trim()
        ? parsed.createCategoryName.trim().slice(0, 80)
        : undefined;

    const startTimerAfterCreate = Boolean(parsed?.startTimerAfterCreate) || undefined;

    const note =
      typeof parsed?.note === 'string' && parsed.note.trim()
        ? parsed.note.trim().slice(0, 4000)
        : undefined;

    const unmatchedProjectQuery =
      !matchedProject &&
      !createProjectName &&
      typeof parsed?.unmatchedProjectQuery === 'string' &&
      parsed.unmatchedProjectQuery.trim()
        ? parsed.unmatchedProjectQuery.trim().slice(0, 100)
        : undefined;

    const unmatchedCategoryQuery =
      !matchedCategory &&
      !createCategoryName &&
      typeof parsed?.unmatchedCategoryQuery === 'string' &&
      parsed.unmatchedCategoryQuery.trim()
        ? parsed.unmatchedCategoryQuery.trim().slice(0, 80)
        : undefined;

    const explanation =
      typeof parsed?.explanation === 'string' && parsed.explanation.trim()
        ? parsed.explanation.trim().slice(0, 300)
        : undefined;

    const usage = await recordAiUsage(decoded, modelName, response.usageMetadata, 'voice_command');

    return res.status(200).json({
      intent: {
        action,
        projectId: matchedProject?.id,
        projectName: matchedProject?.name,
        unmatchedProjectQuery,
        createProjectName,
        categoryId: matchedCategory?.id,
        categoryName: matchedCategory?.name,
        unmatchedCategoryQuery,
        createCategoryName,
        startTimerAfterCreate,
        timerId: matchedTimer?.id,
        applyToAll: Boolean(parsed?.applyToAll) || undefined,
        note,
        appendNote: Boolean(parsed?.appendNote) || undefined,
        confidence:
          action === 'unknown'
            ? 'low'
            : unmatchedProjectQuery || unmatchedCategoryQuery
              ? 'medium'
              : 'high',
        source: 'ai',
        rawTranscript: transcript,
        explanation,
      },
      usage,
    });
  } catch (err) {
    console.error('Error in /api/voice-command:', err);
    return res.status(500).json({
      error: 'KI-Sprachverständnis ist momentan nicht verfügbar.',
    });
  }
});

app.use(
  express.static(distDir, {
    maxAge: '1h',
    setHeaders(res, filePath) {
      if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
      if (filePath.endsWith('.webmanifest')) {
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      }
    },
  }),
);

app.get('/{*splat}', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(distDir, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
