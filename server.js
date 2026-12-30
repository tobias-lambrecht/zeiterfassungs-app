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

app.post('/api/polish-note', async (req, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Anmeldung erforderlich.' });
    }

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(token);
    } catch {
      return res.status(401).json({ error: 'Ungültige oder abgelaufene Sitzung.' });
    }

    const approved = await isApprovedEmail(decoded.email, decoded.email_verified);
    if (!approved) {
      return res.status(403).json({ error: 'Dein Konto ist für diese App nicht freigegeben.' });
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

    const usageMeta = response.usageMetadata || {};
    const promptTokens = Number(usageMeta.promptTokenCount || 0);
    const thoughtsTokens = Number(usageMeta.thoughtsTokenCount || 0);
    const candidateTokens = Number(usageMeta.candidatesTokenCount || 0) + thoughtsTokens;
    const totalTokens = Number(usageMeta.totalTokenCount || promptTokens + candidateTokens);

    // Gemini 3.5 Flash-Lite API rates: $0.30 / 1M input tokens, $2.50 / 1M output tokens (incl. thinking tokens)
    const estimatedCostUsd =
      (promptTokens / 1_000_000) * 0.3 + (candidateTokens / 1_000_000) * 2.5;

    try {
      await adminDb.collection('aiUsage').add({
        ownerId: decoded.uid,
        userEmail: (decoded.email || '').trim().toLowerCase(),
        model: modelName,
        promptTokens,
        candidateTokens,
        totalTokens,
        estimatedCostUsd,
        createdAt: Date.now(),
      });
    } catch (logErr) {
      console.error('Failed to record AI usage:', logErr);
    }

    return res.status(200).json({
      polishedText,
      usage: {
        model: modelName,
        promptTokens,
        candidateTokens,
        totalTokens,
        estimatedCostUsd,
      },
    });
  } catch (err) {
    console.error('Error in /api/polish-note:', err);
    return res.status(500).json({
      error: 'KI-Glättung ist momentan nicht verfügbar. Bitte später erneut versuchen.',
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
