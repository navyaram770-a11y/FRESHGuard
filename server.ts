import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import nodemailer from 'nodemailer';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import { createServer as createViteServer } from 'vite';
import * as db from './server/db.ts';
import type { StoredUser } from './server/db.ts';
import type {
  User,
  FoodItem,
  ShoppingItem,
  FeedbackEntry,
  DonationEntry,
  CookingVideo,
  CookingStep,
} from './src/types.ts';

const PORT = Number(process.env.PORT || 3000);
const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

function addDaysIso(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}

// SSE clients for real-time cross-device updates
const sseClients = new Set<Response>();
function broadcastSync(reason: string) {
  const payload = JSON.stringify({ type: 'sync', reason, timestamp: new Date().toISOString() });
  for (const res of sseClients) {
    try {
      res.write(`data: ${payload}\n\n`);
    } catch {
      sseClients.delete(res);
    }
  }
}

function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const usedSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, usedSalt, 64).toString('hex');
  return { hash: derived, salt: usedSalt };
}

function verifyPassword(password: string, hash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(hash, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function signToken(userId: string): string {
  const payload = Buffer.from(JSON.stringify({ uid: userId, iat: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { uid?: string };
    return typeof decoded.uid === 'string' ? decoded.uid : null;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx > 0) {
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

function getAuthenticatedUser(req: Request): StoredUser | null {
  const authHeader = req.headers.authorization;
  let token: string | undefined;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else {
    const cookies = parseCookies(req.headers.cookie);
    token = cookies['fg_session'];
  }
  if (!token) return null;
  const uid = verifyToken(token);
  if (!uid) return null;
  return db.getUserById(uid);
}

function setSessionCookie(res: Response, token: string) {
  res.setHeader(
    'Set-Cookie',
    `fg_session=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${60 * 60 * 24 * 14}`
  );
}

function clearSessionCookie(res: Response) {
  res.setHeader(
    'Set-Cookie',
    'fg_session=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0'
  );
}

function publicUser(u: StoredUser): User {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    createdAt: u.createdAt,
  };
}

interface AuthedRequest extends Request {
  currentUser?: StoredUser;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
    const hasCustomHeader = req.headers['x-requested-with'] === 'XMLHttpRequest';
    if (!hasBearer && !hasCustomHeader) {
      return res.status(403).json({ error: 'Missing required request verification header.' });
    }
  }
  const user = getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Please sign in to continue.' });
  }
  req.currentUser = user;
  next();
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getAudioAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const liveAi =
  process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    ? new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        apiVersion: 'v1beta',
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      })
    : null;

const LIVE_ASSISTANT_TOOLS: FunctionDeclaration[] = [
  {
    name: 'get_all_database_stats',
    description: 'Reads live row counts and SQLite status across all 13 FreshGuard database tables (users, foods, freshness_scans, barcode_scans, videos, cook_coach_logs, shopping, donations, feedback, notifications, email_logs, history, chat_messages).',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'query_database_table',
    description: 'Reads live records from any of the 13 FreshGuard SQLite database tables.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        table: {
          type: Type.STRING,
          description: 'Table name: foods, freshness_scans, barcode_scans, videos, cook_coach_logs, shopping, donations, feedback, notifications, email_logs, history, chat_messages, or users',
        },
        limit: { type: Type.INTEGER, description: 'Number of recent rows to fetch (default 15, max 40)' },
      },
      required: ['table'],
    },
  },
  {
    name: 'list_uploaded_videos',
    description: 'Lists all uploaded and imported cooking videos in the videos database with dish names, ingredients, steps count, and playback URLs.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'get_video_steps',
    description: 'Reads the full step-by-step instructions, check questions, and tips for a specific uploaded or saved cooking video so you can guide the user live.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Video ID, title, or dish name (e.g., Spinach Omelette)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_pantry_status',
    description: 'Reads the user current active pantry items, expiry dates, and shopping list from the SQLite database.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'add_pantry_item',
    description: 'Adds a food item to the user pantry inventory in SQLite.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        itemName: { type: Type.STRING, description: 'Name of the food item (e.g., Tomatoes, Milk)' },
        category: {
          type: Type.STRING,
          description: 'Category: Vegetables, Fruits, Dry Fruits, Junk Food, Dairy, Bakery, Grains, or Other',
        },
        qty: { type: Type.NUMBER, description: 'Quantity amount' },
        unit: { type: Type.STRING, description: 'Unit such as pcs, kg, g, liters, pack' },
        expiryDays: { type: Type.INTEGER, description: 'Estimated days until expiry (default 7)' },
      },
      required: ['itemName'],
    },
  },
  {
    name: 'add_shopping_item',
    description: 'Adds an item to the user FreshGuard shopping list in SQLite.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        itemName: { type: Type.STRING, description: 'Name of the item to buy' },
        category: { type: Type.STRING, description: 'Category' },
        qty: { type: Type.NUMBER, description: 'Quantity' },
        unit: { type: Type.STRING, description: 'Unit' },
      },
      required: ['itemName'],
    },
  },
  {
    name: 'mark_item_consumed',
    description: 'Marks an active pantry item as consumed/used up in SQLite.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        itemName: { type: Type.STRING, description: 'Name of the pantry item consumed' },
      },
      required: ['itemName'],
    },
  },
  {
    name: 'create_donation',
    description: 'Creates a community food donation post in the SQLite donations table from an active pantry item.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        itemName: { type: Type.STRING, description: 'Food item name to donate' },
        qty: { type: Type.NUMBER, description: 'Quantity to donate' },
        location: { type: Type.STRING, description: 'Pickup location' },
        notes: { type: Type.STRING, description: 'Pickup notes' },
      },
      required: ['itemName'],
    },
  },
  {
    name: 'submit_feedback',
    description: 'Saves a user rating and review into the SQLite feedback database table.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        rating: { type: Type.INTEGER, description: 'Star rating 1 to 5' },
        category: { type: Type.STRING, description: 'Feedback category' },
        comment: { type: Type.STRING, description: 'Review text' },
      },
      required: ['rating', 'comment'],
    },
  },
  {
    name: 'mark_notifications_read',
    description: 'Marks all unread expiry and alert notifications as read in SQLite.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'navigate_screen',
    description: 'Navigates the FreshGuard app UI to a requested section.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetTab: {
          type: Type.STRING,
          description: 'One of: dashboard, inventory, history, scanner, barcode, cook, shopping, notifications, feedback, donations, profile, assistant',
        },
      },
      required: ['targetTab'],
    },
  },
];

function buildAllDatabasesContext(user: StoredUser) {
  const todayStr = addDaysIso(0);
  const stats = db.getDatabaseStats();
  const activeFoods = db.listFoods(user.email).filter((f) => f.status === 'active');
  const shoppingList = db.listShopping(user.email);
  const videos = db.listVideos();
  const freshnessScans = db.listFreshnessScans(user.email, 8);
  const barcodeScans = db.listBarcodeScans(user.email, 8);
  const donations = db.listDonations().slice(0, 8);
  const feedback = db.listFeedback().slice(0, 6);
  const notifications = db.listNotifications(user.email).slice(0, 8);
  const emailLogs = db.listEmailLogs(user.email).slice(0, 6);
  const history = db.listHistory(user.email, 10);
  const coachLogs = db.listCookCoachLogs(user.email, 10);

  const pantryText = activeFoods.length
    ? activeFoods
        .slice(0, 20)
        .map((f) => {
          const days = Math.ceil(
            (new Date(f.expiryDate + 'T00:00:00').getTime() - new Date(todayStr + 'T00:00:00').getTime()) /
              86_400_000
          );
          return `${f.name} (${f.qty} ${f.unit}, ${f.category}, ${f.location}, ${days < 0 ? `EXPIRED ${Math.abs(days)}d ago` : `${days}d left`})`;
        })
        .join('; ')
    : 'Empty';

  const shoppingText = shoppingList.length
    ? shoppingList.slice(0, 15).map((s) => `${s.name} (${s.qty} ${s.unit}${s.checked ? ', checked' : ''})`).join('; ')
    : 'Empty';

  const videosText = videos.length
    ? videos
        .slice(0, 12)
        .map(
          (v) =>
            `[${v.id}] "${v.title}" (${v.dishName}, ${v.difficulty}, ${v.durationMinutes}m, ${v.steps.length} steps, ${
              v.videoUrl ? `uploaded file ${v.videoUrl}` : v.externalUrl ? `link ${v.externalUrl}` : 'AI guide'
            })`
        )
        .join(' | ')
    : 'None';

  const freshnessText = freshnessScans.length
    ? freshnessScans.map((s) => `${s.itemGuess}: ${s.verdict} (${s.confidence}%, ${s.estimatedShelfDays}d left)`).join('; ')
    : 'None';

  const barcodeText = barcodeScans.length
    ? barcodeScans.map((b) => `${b.barcode} -> ${b.name || 'Unknown'} (${b.brand || b.category})`).join('; ')
    : 'None';

  const donationsText = donations.length
    ? donations.map((d) => `${d.foodName} (${d.qty} ${d.unit} @ ${d.location}, ${d.status})`).join('; ')
    : 'None';

  const feedbackText = feedback.length
    ? feedback.map((fb) => `${fb.rating}/5 ${fb.category}: "${fb.comment.slice(0, 80)}"`).join('; ')
    : 'None';

  const notificationsText = notifications.length
    ? notifications.map((n) => `${n.title}${n.read ? ' (read)' : ' (UNREAD)'}`).join('; ')
    : 'None';

  const emailText = emailLogs.length
    ? emailLogs.map((e) => `To ${e.toEmail}: ${e.subject} [${e.mode}]`).join('; ')
    : 'None';

  const historyText = history.length
    ? history.map((h) => `${h.title} (${h.detail})`).join('; ')
    : 'None';

  const tableCountsText = Object.entries(stats.tables)
    .map(([t, c]) => `${t}:${c}`)
    .join(', ');

  const fullSummary = `SQLite Engine: ${stats.engine} (${stats.filePath})
Live Table Counts (All 13 Databases): ${tableCountsText}
1. Active Pantry (foods=${activeFoods.length}): ${pantryText}
2. Shopping List (shopping=${shoppingList.length}): ${shoppingText}
3. Cooking & Uploaded Videos (videos=${videos.length}): ${videosText}
4. Freshness Photo Scans (freshness_scans=${freshnessScans.length}): ${freshnessText}
5. Barcode Scans (barcode_scans=${barcodeScans.length}): ${barcodeText}
6. Community Donations (donations=${donations.length}): ${donationsText}
7. Feedback & Ratings (feedback=${feedback.length}): ${feedbackText}
8. Notifications (notifications=${notifications.length}): ${notificationsText}
9. Email Dispatch Logs (email_logs=${emailLogs.length}): ${emailText}
10. Recent Activity History (history=${history.length}): ${historyText}
11. Cooking Coach Logs (cook_coach_logs=${coachLogs.length} recent turns)`;

  return {
    stats,
    activeFoods,
    shoppingList,
    videos,
    pantryText,
    shoppingText,
    fullSummary,
  };
}

let hydrogenCooldownUntil = 0;

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /429|rate limit|resource_exhausted|quota/i.test(msg);
}

function sendAiError(res: Response, err: unknown, fallbackMsg: string) {
  if (isRateLimitError(err)) {
    return res.status(429).json({
      error:
        'AI request rate limit reached on the current API tier. Please wait briefly or select a paid API key in Settings > Secrets.',
    });
  }
  return res.status(502).json({
    error: err instanceof Error ? err.message : fallbackMsg,
  });
}

type InteractionCreateParams = Parameters<GoogleGenAI['interactions']['create']>[0];

async function runGeminiInteraction(
  ai: GoogleGenAI,
  params: Omit<InteractionCreateParams, 'model' | 'stream'> & { preferLite?: boolean }
) {
  const { preferLite, ...rest } = params;
  const primaryModel =
    preferLite || Date.now() < hydrogenCooldownUntil ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';
  try {
    return await ai.interactions.create({
      ...(rest as InteractionCreateParams),
      stream: false,
      model: primaryModel,
    });
  } catch (err) {
    if (primaryModel === 'gemini-4-hydrogen' && isRateLimitError(err)) {
      hydrogenCooldownUntil = Date.now() + 15 * 60_000;
      return await ai.interactions.create({
        ...(rest as InteractionCreateParams),
        stream: false,
        model: 'gemini-3.5-flash-lite',
      });
    }
    throw err;
  }
}

const viralCache = new Map<string, { expiresAt: number; data: { videos: unknown[]; overviewText: string } }>();

function buildFallbackSteps(dishName: string, ingredients: string[]): CookingStep[] {
  const ingText = ingredients.length ? ingredients.join(', ') : 'your main ingredients';
  return [
    {
      stepNumber: 1,
      title: 'Prepare and inspect ingredients',
      instruction: `Wash, peel, and chop ${ingText}. Check every ingredient for freshness and measure out spices/oil before turning on the stove.`,
      checkQuestion: `Are all ingredients for ${dishName} washed, chopped, and lined up near the stove?`,
      quickAnswers: ['Yes, prepped and ready', 'Missing an ingredient', 'Not sure how small to chop'],
      tip: 'Preparing everything first prevents burning food while you search for an ingredient.',
    },
    {
      stepNumber: 2,
      title: 'Heat pan and build base flavor',
      instruction: 'Warm your pan over medium heat with 1 tablespoon oil or butter for 45 seconds, then cook aromatics (onion/garlic/spices) gently.',
      checkQuestion: 'Does the oil shimmer gently and smell fragrant without smoking?',
      quickAnswers: ['Yes, sizzling gently', 'Smoking heavily!', 'Nothing is sizzling yet'],
      tip: 'If the pan smokes, lift it off the burner for 10 seconds and turn heat to low.',
    },
    {
      stepNumber: 3,
      title: 'Cook main ingredients evenly',
      instruction: `Add the primary ingredients for ${dishName} and stir every 1–2 minutes until tender and cooked through.`,
      checkQuestion: 'Is the food cooking evenly without sticking or scorching at the bottom?',
      quickAnswers: ['Cooking evenly', 'Sticking to the pan', 'Too watery'],
      tip: 'If sticking, add a splash (1–2 tbsp) of warm water and scrape gently with a spatula.',
    },
    {
      stepNumber: 4,
      title: 'Taste, season, and plate safely',
      instruction: 'Taste a small piece (let it cool first), adjust salt or lemon juice, turn off heat, and serve warm.',
      checkQuestion: 'Does it taste balanced and look fully cooked all the way through?',
      quickAnswers: ['Tastes great and ready!', 'Too salty', 'Needs more flavor'],
      tip: 'If too salty, squeeze fresh lemon juice or add cooked rice/unsalted yogurt.',
    },
  ];
}

const videoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const mimeBase = (file.mimetype || '').split(';')[0].trim().toLowerCase();
      const extMap: Record<string, string> = {
        'video/mp4': '.mp4',
        'video/x-m4v': '.mp4',
        'video/webm': '.webm',
        'video/quicktime': '.mov',
        'video/ogg': '.ogv',
        'video/3gpp': '.3gp',
        'video/x-matroska': '.mkv',
      };
      const origExt = path.extname(file.originalname || '').toLowerCase();
      const safeOrigExt = ['.mp4', '.webm', '.mov', '.ogv', '.m4v', '.3gp', '.mkv'].includes(origExt) ? origExt : '';
      const ext = extMap[mimeBase] || safeOrigExt || '.mp4';
      cb(null, `fg-vid-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 60 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const mimeBase = (file.mimetype || '').split(';')[0].trim().toLowerCase();
    const origExt = path.extname(file.originalname || '').toLowerCase();
    const allowedMimes = [
      'video/mp4',
      'video/x-m4v',
      'video/webm',
      'video/quicktime',
      'video/ogg',
      'video/3gpp',
      'video/x-matroska',
    ];
    const allowedExts = ['.mp4', '.webm', '.mov', '.ogv', '.m4v', '.3gp', '.mkv'];
    if (allowedMimes.includes(mimeBase) || (mimeBase.startsWith('video/') && allowedExts.includes(origExt)) || allowedExts.includes(origExt)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported video format. Please upload MP4, WebM, MOV, M4V, or 3GP.'));
    }
  },
});

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16mb' }));

  app.get('/uploads/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
      return res.status(400).json({ error: 'Invalid filename.' });
    }
    const resolvedPath = path.resolve(UPLOADS_DIR, filename);
    if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
      return res.status(403).json({ error: 'Forbidden path.' });
    }
    if (!fs.existsSync(resolvedPath)) {
      return res.status(404).json({ error: 'Video not found.' });
    }
    res.sendFile(resolvedPath);
  });

  app.get('/api/stream', (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!user) return res.status(401).end();
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: new Date().toISOString() })}\n\n`);
    sseClients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 25000);
    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // Auth routes
  app.get('/api/auth/status', (req, res) => {
    const user = getAuthenticatedUser(req);
    res.json({
      user: user ? publicUser(user) : null,
      hasAdmin: db.hasAnyAdmin(),
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const role = req.body?.role === 'donor' ? 'donor' : 'user';
    if (!name || name.length > 80) return res.status(400).json({ error: 'Enter a valid full name.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (password.length < 6 || password.length > 128) return res.status(400).json({ error: 'Password must be 6–128 characters.' });
    if (db.getUserByEmail(email)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    const { hash, salt } = hashPassword(password);
    const newUser: StoredUser = {
      id: `u-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      name,
      email,
      role,
      passwordHash: hash,
      passwordSalt: salt,
      createdAt: new Date().toISOString(),
    };
    db.insertUser(newUser);
    const token = signToken(newUser.id);
    setSessionCookie(res, token);
    res.json({ user: publicUser(newUser), token });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const user = db.getUserByEmail(email);
    if (!user || !user.passwordHash || !user.passwordSalt || !verifyPassword(password, user.passwordHash, user.passwordSalt)) {
      return res.status(401).json({ error: 'Incorrect email or password.' });
    }
    const token = signToken(user.id);
    setSessionCookie(res, token);
    res.json({ user: publicUser(user), token });
  });

  app.post('/api/auth/demo', (req, res) => {
    const mode = req.body?.role === 'donor' ? 'donor' : 'user';
    const targetEmail = mode === 'donor' ? 'donor@freshguard.app' : 'user@freshguard.app';
    let user = db.getUserByEmail(targetEmail);
    if (!user) {
      user = {
        id: mode === 'donor' ? 'u-demo-donor' : 'u-demo-user',
        name: mode === 'donor' ? 'Community Donor' : 'Demo Home Cook',
        email: targetEmail,
        role: mode,
        createdAt: new Date().toISOString(),
      };
      db.insertUser(user);
    }
    const token = signToken(user.id);
    setSessionCookie(res, token);
    res.json({ user: publicUser(user), token });
  });

  app.post('/api/auth/claim-admin', (req, res) => {
    if (db.hasAnyAdmin()) {
      return res.status(409).json({ error: 'An administrator account has already been claimed.' });
    }
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) {
      return res.status(400).json({ error: 'Provide valid name, email, and password (8+ chars).' });
    }
    const { hash, salt } = hashPassword(password);
    const adminUser: StoredUser = {
      id: `admin-${Date.now()}`,
      name,
      email,
      role: 'admin',
      passwordHash: hash,
      passwordSalt: salt,
      createdAt: new Date().toISOString(),
    };
    db.insertUser(adminUser);
    const token = signToken(adminUser.id);
    setSessionCookie(res, token);
    res.json({ user: publicUser(adminUser), token });
  });

  app.post('/api/auth/logout', (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // Database snapshot & stats
  app.get('/api/snapshot', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const isAdmin = user.role === 'admin';
    const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
    const appUrl = process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
      ? process.env.APP_URL
      : `${req.protocol}://${req.get('host')}`;

    res.json({
      foods: isAdmin ? db.listFoods() : db.listFoods(user.email),
      history: isAdmin ? db.listHistory() : db.listHistory(user.email),
      shopping: isAdmin ? db.listShopping() : db.listShopping(user.email),
      feedback: db.listFeedback(),
      donations: db.listDonations(),
      notifications: isAdmin ? db.listNotifications() : db.listNotifications(user.email),
      videos: db.listVideos(),
      freshnessScans: isAdmin ? db.listFreshnessScans() : db.listFreshnessScans(user.email),
      barcodeScans: isAdmin ? db.listBarcodeScans() : db.listBarcodeScans(user.email),
      cookCoachLogs: isAdmin ? db.listCookCoachLogs() : db.listCookCoachLogs(user.email),
      emailLogs: isAdmin ? db.listEmailLogs() : db.listEmailLogs(user.email),
      chatMessages: db.listChatMessages(user.email),
      databaseStats: db.getDatabaseStats(),
      users: isAdmin ? db.listUsers().map(publicUser) : undefined,
      smtpConfigured,
      appUrl,
    });
  });

  app.get('/api/database/stats', requireAuth, (_req, res) => {
    res.json(db.getDatabaseStats());
  });

  app.get('/api/database/records', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const table = String(req.query.table || 'foods');
    const limit = Number(req.query.limit || 25);
    if (!db.ALLOWED_DB_TABLES.includes(table as db.AllowedDbTable)) {
      return res.status(400).json({ error: 'Unknown database table.' });
    }
    const rows = db.queryDatabaseRecords(table, user.email, user.role === 'admin', limit);
    res.json({ table, rows });
  });

  // Food CRUD
  app.post('/api/foods', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const b = req.body || {};
    const name = String(b.name || '').trim().slice(0, 100);
    if (!name) return res.status(400).json({ error: 'Food name is required.' });
    const qty = Math.max(0.01, Number(b.qty || 1));
    const item: FoodItem = {
      id: `food-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      userEmail: user.email,
      name,
      category: String(b.category || 'Other').slice(0, 40),
      qty,
      unit: String(b.unit || 'pcs').slice(0, 25),
      location: String(b.location || 'Refrigerator').slice(0, 60),
      purchaseDate: String(b.purchaseDate || addDaysIso(0)).slice(0, 10),
      expiryDate: String(b.expiryDate || addDaysIso(7)).slice(0, 10),
      price: Math.max(0, Number(b.price || 0)),
      lowStock: Math.max(0, Number(b.lowStock ?? 1)),
      status: 'active',
      barcode: b.barcode ? String(b.barcode).slice(0, 40) : undefined,
      brand: b.brand ? String(b.brand).slice(0, 60) : undefined,
      imageData: typeof b.imageData === 'string' && b.imageData.startsWith('data:image/') && b.imageData.length < 2_000_000 ? b.imageData : undefined,
      freshnessVerdict: b.freshnessVerdict ? String(b.freshnessVerdict).slice(0, 30) : undefined,
      updatedAt: new Date().toISOString(),
    };
    db.insertFood(item);
    db.logHistory(user, 'food_added', `Added ${item.name}`, `${item.qty} ${item.unit} · ${item.location} · Expires ${item.expiryDate}`);
    broadcastSync('food_added');
    res.json(item);
  });

  app.patch('/api/foods/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const item = db.getFoodById(String(req.params.id));
    if (!item) return res.status(404).json({ error: 'Food item not found.' });
    if (item.userEmail !== user.email && user.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized to modify this item.' });
    }
    const b = req.body || {};
    if (typeof b.name === 'string' && b.name.trim()) item.name = b.name.trim().slice(0, 100);
    if (typeof b.category === 'string') item.category = b.category.slice(0, 40);
    if (b.qty !== undefined) item.qty = Math.max(0.01, Number(b.qty));
    if (typeof b.unit === 'string') item.unit = b.unit.slice(0, 25);
    if (typeof b.location === 'string') item.location = b.location.slice(0, 60);
    if (typeof b.purchaseDate === 'string') item.purchaseDate = b.purchaseDate.slice(0, 10);
    if (typeof b.expiryDate === 'string') item.expiryDate = b.expiryDate.slice(0, 10);
    if (b.price !== undefined) item.price = Math.max(0, Number(b.price));
    if (b.lowStock !== undefined) item.lowStock = Math.max(0, Number(b.lowStock));
    if (['active', 'consumed', 'wasted', 'donated'].includes(b.status)) {
      const prevStatus = item.status;
      item.status = b.status;
      if (prevStatus !== b.status) {
        db.logHistory(user, 'food_status', `Marked ${item.name} as ${b.status}`, `${item.qty} ${item.unit} (${item.category})`);
      }
    } else {
      db.logHistory(user, 'food_updated', `Updated ${item.name}`, `${item.qty} ${item.unit} · Expires ${item.expiryDate}`);
    }
    if (typeof b.imageData === 'string' && b.imageData.startsWith('data:image/') && b.imageData.length < 2_000_000) {
      item.imageData = b.imageData;
    }
    item.updatedAt = new Date().toISOString();
    db.updateFoodRecord(item);
    broadcastSync('food_updated');
    res.json(item);
  });

  app.delete('/api/foods/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const item = db.getFoodById(String(req.params.id));
    if (!item) return res.status(404).json({ error: 'Food item not found.' });
    if (item.userEmail !== user.email && user.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized to delete this item.' });
    }
    db.deleteFoodById(item.id);
    db.logHistory(user, 'food_deleted', `Deleted ${item.name}`, `${item.qty} ${item.unit}`);
    broadcastSync('food_deleted');
    res.json({ ok: true });
  });

  // Shopping list CRUD
  app.post('/api/shopping', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const b = req.body || {};
    const name = String(b.name || '').trim().slice(0, 100);
    if (!name) return res.status(400).json({ error: 'Item name is required.' });
    const entry: ShoppingItem = {
      id: `shop-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      userEmail: user.email,
      name,
      category: String(b.category || 'Other').slice(0, 40),
      qty: Math.max(1, Number(b.qty || 1)),
      unit: String(b.unit || 'pcs').slice(0, 25),
      estimatedPrice: Math.max(0, Number(b.estimatedPrice || 0)),
      checked: false,
      store: b.store ? String(b.store).slice(0, 40) : undefined,
      createdAt: new Date().toISOString(),
    };
    db.insertShoppingItem(entry);
    db.logHistory(user, 'shopping_added', `Added ${entry.name} to shopping list`, `${entry.qty} ${entry.unit}`);
    broadcastSync('shopping_added');
    res.json(entry);
  });

  app.patch('/api/shopping/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const item = db.getShoppingById(String(req.params.id));
    if (!item) return res.status(404).json({ error: 'Shopping item not found.' });
    if (item.userEmail !== user.email && user.role !== 'admin') return res.status(403).json({ error: 'Forbidden.' });
    const nextChecked = typeof req.body?.checked === 'boolean' ? req.body.checked : item.checked;
    const nextQty = req.body?.qty !== undefined ? Math.max(1, Number(req.body.qty)) : item.qty;
    db.updateShoppingRecord(item.id, nextChecked, nextQty);
    broadcastSync('shopping_updated');
    res.json({ ...item, checked: nextChecked, qty: nextQty });
  });

  app.delete('/api/shopping/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const item = db.getShoppingById(String(req.params.id));
    if (!item) return res.status(404).json({ error: 'Not found.' });
    if (item.userEmail !== user.email && user.role !== 'admin') return res.status(403).json({ error: 'Forbidden.' });
    db.deleteShoppingById(item.id);
    broadcastSync('shopping_deleted');
    res.json({ ok: true });
  });

  // Feedback & Ratings
  app.post('/api/feedback', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const rating = Math.min(5, Math.max(1, Math.round(Number(req.body?.rating || 5))));
    const category = String(req.body?.category || 'Overall experience').slice(0, 60);
    const comment = String(req.body?.comment || '').trim().slice(0, 1200);
    if (comment.length < 3) return res.status(400).json({ error: 'Please write a short comment.' });
    const entry: FeedbackEntry = {
      id: `fb-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      userEmail: user.email,
      userName: user.name,
      rating,
      category,
      comment,
      createdAt: new Date().toISOString(),
    };
    db.insertFeedbackEntry(entry);
    db.logHistory(user, 'feedback_submitted', `Rated FreshGuard ${rating}/5`, `${category}: ${comment.slice(0, 90)}`);
    broadcastSync('feedback_submitted');
    res.json(entry);
  });

  // Donations
  app.post('/api/donations', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const food = db.getFoodById(String(req.body?.foodId || ''));
    if (!food) return res.status(404).json({ error: 'Food item not found.' });
    if (food.userEmail !== user.email && user.role !== 'admin') return res.status(403).json({ error: 'Forbidden.' });
    const location = String(req.body?.location || '').trim().slice(0, 140);
    if (!location) return res.status(400).json({ error: 'Pickup location is required.' });
    const donation: DonationEntry = {
      id: `don-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      foodId: food.id,
      foodName: food.name,
      qty: Math.max(0.01, Number(req.body?.qty || food.qty)),
      unit: food.unit,
      location,
      notes: String(req.body?.notes || '').trim().slice(0, 300),
      donorEmail: user.email,
      donorName: user.name,
      status: 'available',
      createdAt: new Date().toISOString(),
    };
    food.status = 'donated';
    food.updatedAt = new Date().toISOString();
    db.updateFoodRecord(food);
    db.insertDonationEntry(donation);
    db.logHistory(user, 'donation_created', `Shared ${donation.foodName} for donation`, `${donation.qty} ${donation.unit} at ${donation.location}`);
    broadcastSync('donation_created');
    res.json(donation);
  });

  app.patch('/api/donations/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const d = db.getDonationById(String(req.params.id));
    if (!d) return res.status(404).json({ error: 'Donation not found.' });
    if (d.donorEmail !== user.email && user.role !== 'admin') return res.status(403).json({ error: 'Forbidden.' });
    if (req.body?.status === 'completed') {
      db.completeDonationById(d.id);
      d.status = 'completed';
    }
    broadcastSync('donation_updated');
    res.json(d);
  });

  // Notifications
  app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    db.markNotificationsReadForUser(user.role === 'admin' ? undefined : user.email);
    broadcastSync('notifications_read');
    res.json({ ok: true });
  });

  // Email Notification Sender
  app.post('/api/notifications/send-email', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const toEmail = String(req.body?.toEmail || user.email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
      return res.status(400).json({ error: 'Please provide a valid recipient email address.' });
    }
    const subject = String(req.body?.subject || 'FreshGuard Pantry & Expiry Alert').trim().slice(0, 140);
    const customMessage = String(req.body?.customMessage || '').trim().slice(0, 1000);

    const userFoods = db.listFoods(user.email).filter((f) => f.status === 'active');
    const todayStr = addDaysIso(0);
    const urgent = userFoods
      .map((f) => {
        const diff = Math.ceil((new Date(f.expiryDate + 'T00:00:00').getTime() - new Date(todayStr + 'T00:00:00').getTime()) / 86400000);
        return { ...f, daysLeft: diff };
      })
      .filter((f) => f.daysLeft <= 7)
      .sort((a, b) => a.daysLeft - b.daysLeft);

    const lines = urgent.length
      ? urgent.map((f) => `• ${f.name} (${f.qty} ${f.unit}): ${f.daysLeft < 0 ? `EXPIRED ${Math.abs(f.daysLeft)}d ago` : `expires in ${f.daysLeft}d`} (${f.expiryDate})`)
      : ['• All active pantry items currently have more than 7 days of shelf life.'];

    const textBody = [
      `Hello ${user.name},`,
      '',
      customMessage || 'Here is your live FreshGuard pantry status and expiry reminder:',
      '',
      ...lines,
      '',
      `Total active pantry items: ${userFoods.length}`,
      'Open FreshGuard on your phone or laptop to log cooking, scan freshness, or share surplus.',
    ].join('\n');

    const escHtml = (s: string) =>
      s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));

    const htmlBody = `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2eae4; border-radius: 12px;">
        <h2 style="color: #157A45; margin-top: 0;">FreshGuard Pantry Notification</h2>
        <p>Hello <strong>${escHtml(user.name)}</strong>,</p>
        <p>${escHtml(customMessage || 'Here is your live FreshGuard pantry status and expiry reminder:')}</p>
        <ul style="line-height: 1.7; padding-left: 18px;">
          ${urgent.length
            ? urgent.map((f) => `<li><strong>${escHtml(f.name)}</strong> (${escHtml(String(f.qty))} ${escHtml(f.unit)}) — ${f.daysLeft < 0 ? `<span style="color:#dc2626">Expired ${Math.abs(f.daysLeft)} day(s) ago</span>` : `<span style="color:#d97706">Expires in ${f.daysLeft} day(s)</span>`} (${escHtml(f.expiryDate)})</li>`).join('')
            : '<li>All active pantry items have more than 7 days remaining.</li>'}
        </ul>
        <p style="font-size: 13px; color: #52635a;">Sent via FreshGuard live web app.</p>
      </div>
    `;

    const mailtoUrl = `mailto:${encodeURIComponent(toEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(textBody)}`;

    let mode: 'smtp' | 'ethereal' | 'mailto' = 'mailto';
    let previewUrl: string | undefined;
    let deliveryNote = '';

    try {
      if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
        const transporter = nodemailer.createTransport({
          host: process.env.SMTP_HOST,
          port: Number(process.env.SMTP_PORT || 587),
          secure: Number(process.env.SMTP_PORT || 587) === 465,
          auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        });
        await transporter.sendMail({
          from: process.env.SMTP_FROM || process.env.SMTP_USER,
          to: toEmail,
          subject,
          text: textBody,
          html: htmlBody,
        });
        mode = 'smtp';
        deliveryNote = `Real email delivered to ${toEmail} via configured SMTP.`;
      } else {
        const testAccount = await nodemailer.createTestAccount();
        const transporter = nodemailer.createTransport({
          host: testAccount.smtp.host,
          port: testAccount.smtp.port,
          secure: testAccount.smtp.secure,
          auth: { user: testAccount.user, pass: testAccount.pass },
        });
        const info = await transporter.sendMail({
          from: '"FreshGuard Alerts" <alerts@freshguard.app>',
          to: toEmail,
          subject,
          text: textBody,
          html: htmlBody,
        });
        previewUrl = nodemailer.getTestMessageUrl(info) || undefined;
        mode = 'ethereal';
        deliveryNote = `Email preview generated for ${toEmail}. Add SMTP_HOST, SMTP_USER, and SMTP_PASS in Settings > Secrets for direct inbox delivery, or click "Open Device Mail App".`;
      }
    } catch (err) {
      console.warn('Email transport fallback to mailto:', err);
      mode = 'mailto';
      deliveryNote = `Prepared email for ${toEmail}. Configure SMTP secrets for background sending, or open your device mail app directly.`;
    }

    const nowIso = new Date().toISOString();
    db.insertEmailLog({
      id: `eml-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      userEmail: user.email,
      toEmail,
      subject,
      body: textBody.slice(0, 1200),
      mode,
      previewUrl,
      createdAt: nowIso,
    });
    db.insertNotificationEntry({
      id: `notif-${Date.now()}`,
      userEmail: user.email,
      type: 'email',
      title: `Email alert: ${subject}`,
      body: `To ${toEmail} — ${deliveryNote}`,
      read: false,
      previewUrl,
      createdAt: nowIso,
    });
    db.logHistory(user, 'email_sent', `Sent email alert to ${toEmail}`, subject);
    broadcastSync('email_sent');

    res.json({ ok: true, mode, previewUrl, mailtoUrl, deliveryNote });
  });

  // Barcode Product Lookup + Real Store Website Connections
  app.get('/api/barcode/:code', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const rawCode = String(req.params.code || '').trim();
    if (!/^[0-9A-Za-z\-]{4,32}$/.test(rawCode)) {
      return res.status(400).json({ error: 'Barcode must be 4–32 letters or digits.' });
    }

    const buildStoreLinks = (queryTerm: string, barcode: string) => {
      const q = encodeURIComponent(queryTerm || barcode);
      return [
        { name: 'BigBasket', url: `https://www.bigbasket.com/ps/?q=${q}`, note: 'Compare pack prices & fresh stock' },
        { name: 'Blinkit', url: `https://blinkit.com/s/?q=${q}`, note: '10-minute instant delivery' },
        { name: 'Zepto', url: `https://www.zeptonow.com/search?query=${q}`, note: 'Express grocery search' },
        { name: 'JioMart', url: `https://www.jiomart.com/search/${q}`, note: 'Supermarket value packs' },
        { name: 'DMart Ready', url: `https://www.dmart.in/search?searchTerm=${q}`, note: 'Daily pantry essentials' },
      ];
    };

    type OffProduct = {
      product_name?: string;
      product_name_en?: string;
      brands?: string;
      categories?: string;
      quantity?: string;
      ingredients_text?: string;
      image_front_small_url?: string;
      image_url?: string;
      nutriscore_grade?: string;
    };

    const queryOffHost = async (host: string): Promise<{ product: OffProduct; sourceLabel: string; pageUrl: string } | null> => {
      try {
        const response = await fetch(
          `https://${host}/api/v2/product/${encodeURIComponent(rawCode)}.json`,
          {
            headers: { 'User-Agent': 'FreshGuard/1.0 (food-waste-tracker)' },
            signal: AbortSignal.timeout(7000),
          }
        );
        if (!response.ok) return null;
        const data = (await response.json()) as { status?: number; product?: OffProduct };
        if (data.status === 1 && data.product) {
          const isProducts = host.includes('openproductsfacts');
          return {
            product: data.product,
            sourceLabel: isProducts ? 'Open Products Facts Live' : 'Open Food Facts Live',
            pageUrl: `https://${host}/product/${encodeURIComponent(rawCode)}`,
          };
        }
        return null;
      } catch {
        return null;
      }
    };

    try {
      const hit =
        (await queryOffHost('world.openfoodfacts.org')) ||
        (await queryOffHost('world.openproductsfacts.org'));

      if (!hit) {
        const uncataloguedResult = {
          found: false,
          barcode: rawCode,
          name: '',
          brand: '',
          category: 'Other',
          unit: 'pack',
          qty: 1,
          productUrl: `https://world.openfoodfacts.org/product/${encodeURIComponent(rawCode)}`,
          storeLinks: buildStoreLinks(rawCode, rawCode),
          suggestedShelfDays: 30,
          source: 'Not yet catalogued in Open Food Facts',
        };
        db.insertBarcodeScan({
          id: `bscan-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          userEmail: user.email,
          ...uncataloguedResult,
          createdAt: new Date().toISOString(),
        });
        db.logHistory(user, 'barcode_scanned', `Scanned barcode ${rawCode}`, 'Ready to connect stores or enter details');
        broadcastSync('barcode_scanned');
        return res.json(uncataloguedResult);
      }

      const p = hit.product;
      const catsLower = (p.categories || '').toLowerCase();
      let category = 'Other';
      let shelfDays = 30;
      if (catsLower.includes('milk') || catsLower.includes('dairy') || catsLower.includes('cheese') || catsLower.includes('yogurt') || catsLower.includes('butter')) {
        category = 'Dairy';
        shelfDays = 14;
      } else if (catsLower.includes('bread') || catsLower.includes('bakery') || catsLower.includes('pastry')) {
        category = 'Bakery';
        shelfDays = 5;
      } else if (catsLower.includes('vegetable') || catsLower.includes('produce')) {
        category = 'Vegetables';
        shelfDays = 6;
      } else if (catsLower.includes('fruit') && !catsLower.includes('dried')) {
        category = 'Fruits';
        shelfDays = 7;
      } else if (catsLower.includes('nut') || catsLower.includes('dried') || catsLower.includes('seed')) {
        category = 'Dry Fruits';
        shelfDays = 180;
      } else if (catsLower.includes('rice') || catsLower.includes('grain') || catsLower.includes('cereal') || catsLower.includes('flour') || catsLower.includes('pasta') || catsLower.includes('noodle')) {
        category = 'Grains';
        shelfDays = 180;
      } else if (catsLower.includes('snack') || catsLower.includes('chocolate') || catsLower.includes('biscuit') || catsLower.includes('chip') || catsLower.includes('beverage') || catsLower.includes('soda') || catsLower.includes('spread')) {
        category = 'Junk Food';
        shelfDays = 90;
      }

      const rawName = (p.product_name_en || p.product_name || `Product ${rawCode}`).trim();
      const brand = (p.brands || '').split(',')[0].trim();
      const fullName = brand && !rawName.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${rawName}` : rawName;
      const unit = p.quantity ? p.quantity.slice(0, 20) : 'pack';

      const productPayload = {
        found: true,
        barcode: rawCode,
        name: fullName,
        brand,
        category,
        unit,
        qty: 1,
        ingredients: p.ingredients_text ? p.ingredients_text.slice(0, 300) : undefined,
        imageUrl: p.image_front_small_url || p.image_url,
        nutriScore: p.nutriscore_grade ? p.nutriscore_grade.toUpperCase() : undefined,
        productUrl: hit.pageUrl,
        storeLinks: buildStoreLinks(fullName, rawCode),
        suggestedShelfDays: shelfDays,
        source: hit.sourceLabel,
      };

      db.insertBarcodeScan({
        id: `bscan-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        userEmail: user.email,
        barcode: productPayload.barcode,
        found: productPayload.found,
        name: productPayload.name,
        brand: productPayload.brand,
        category: productPayload.category,
        unit: productPayload.unit,
        imageUrl: productPayload.imageUrl,
        nutriScore: productPayload.nutriScore,
        productUrl: productPayload.productUrl,
        storeLinks: productPayload.storeLinks,
        suggestedShelfDays: productPayload.suggestedShelfDays,
        source: productPayload.source,
        createdAt: new Date().toISOString(),
      });
      db.logHistory(user, 'barcode_scanned', `Scanned ${fullName}`, `Barcode ${rawCode} · ${category}`);
      broadcastSync('barcode_scanned');

      res.json(productPayload);
    } catch (err) {
      console.error('Barcode lookup error:', err);
      res.status(502).json({ error: 'Could not reach barcode product database right now. Try manual entry.' });
    }
  });

  app.delete('/api/barcode-scans/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const scan = db.getBarcodeScanById(String(req.params.id));
    if (!scan) return res.status(404).json({ error: 'Barcode scan record not found.' });
    if (scan.userEmail !== user.email && user.role !== 'admin') {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    db.deleteBarcodeScanById(scan.id);
    broadcastSync('barcode_scan_deleted');
    res.json({ ok: true });
  });

  // AI Vision Barcode & Printed Digits Reader (fallback when local bar decoding fails on curved/glare photos)
  app.post('/api/barcode/read-image', requireAuth, async (req: AuthedRequest, res) => {
    const ai = getAiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Gemini AI is unavailable because GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
    }

    const rawDataUrl = String(req.body?.imageData || '');
    const match = rawDataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      return res.status(400).json({ error: 'Please provide a valid barcode photo (JPEG, PNG, or WebP).' });
    }
    const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
    const base64Data = match[2];
    if (base64Data.length > 10_000_000) {
      return res.status(400).json({ error: 'Image is too large. Please upload a smaller photo.' });
    }

    try {
      const prompt = `Inspect this product photo carefully for the printed barcode digits directly underneath or beside the barcode bars (EAN-13, EAN-8, UPC-A, UPC-E, Code 128, or QR payload).
CRITICAL RULES:
1. Read ONLY clearly visible human-readable printed digits or clearly visible QR/text code. Do NOT guess or invent digits from black stripes alone if no numbers are printed or legible.
2. Never output placeholder sequences like 012345678905 or 123456789012.
3. Remove all spaces between barcode digits.
4. If a product name or brand is clearly visible on the package, include a short itemGuess (or empty string if not visible).
5. If no barcode digits are clearly readable in the image, set found to false and barcode to an empty string.`;

      const interaction = await runGeminiInteraction(ai, {
        preferLite: true,
        input: [
          { type: 'image', mime_type: mimeType, data: base64Data },
          { type: 'text', text: prompt },
        ],
        system_instruction:
          'You are a strict retail barcode OCR assistant. Never guess digits from stripes without legible printed numbers. Return found=false whenever digits are absent or illegible.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              found: { type: 'boolean' },
              barcode: { type: 'string' },
              itemGuess: { type: 'string' },
            },
            required: ['found', 'barcode', 'itemGuess'],
          },
        },
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        return res.json({ found: false, barcode: '', itemGuess: '' });
      }
      const parsed = JSON.parse(rawJson) as { found?: boolean; barcode?: string; itemGuess?: string };
      const cleanCode = String(parsed.barcode || '')
        .replace(/\s+/g, '')
        .trim();
      const itemGuess = String(parsed.itemGuess || '')
        .trim()
        .slice(0, 120);

      const isPlaceholder = /^(012345678905|123456789012|0000000000000?|1111111111111?)$/.test(cleanCode);
      const isValidGtin = (digits: string): boolean => {
        if (!/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(digits)) return true;
        const arr = digits.split('').map(Number);
        const check = arr[arr.length - 1];
        let sum = 0;
        for (let i = arr.length - 2, pos = 0; i >= 0; i--, pos++) {
          sum += arr[i] * (pos % 2 === 0 ? 3 : 1);
        }
        return (10 - (sum % 10)) % 10 === check;
      };

      if (!parsed.found || isPlaceholder || !/^[0-9A-Za-z\-]{4,32}$/.test(cleanCode) || !isValidGtin(cleanCode)) {
        return res.json({ found: false, barcode: '', itemGuess });
      }

      return res.json({ found: true, barcode: cleanCode, itemGuess });
    } catch (err) {
      return sendAiError(res, err, 'Could not read barcode from photo.');
    }
  });

  // AI Freshness Picture Analyzer
  app.post('/api/ai/freshness', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const ai = getAiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Gemini AI is unavailable because GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
    }

    const rawDataUrl = String(req.body?.imageData || '');
    const hintName = String(req.body?.hintName || '').trim().slice(0, 80);
    const match = rawDataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      return res.status(400).json({ error: 'Please provide a valid food photo (JPEG, PNG, or WebP).' });
    }
    const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
    const base64Data = match[2];
    if (base64Data.length > 10_000_000) {
      return res.status(400).json({ error: 'Image is too large. Please capture or upload a smaller photo.' });
    }

    try {
      const prompt = `Inspect this food photo carefully for freshness and safety.${hintName ? ` The user believes this is "${hintName}".` : ''}
Evaluate visible cues: surface color, firmness/wilting, bruising, dark spots, slime, mold, dryness, or packaging condition.
Be cautious about food safety: if uncertain or any mold/spoilage appears, advise checking smell/discarding rather than guessing fresh.
Respond with JSON matching the schema.`;

      const interaction = await runGeminiInteraction(ai, {
        input: [
          { type: 'image', mime_type: mimeType, data: base64Data },
          { type: 'text', text: prompt },
        ],
        system_instruction: 'You are a food safety and produce freshness inspector. Provide clear, practical verdicts for everyday home cooks.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              verdict: { type: 'string', enum: ['Fresh', 'Use Soon', 'Spoiled', 'Uncertain'] },
              confidence: { type: 'integer' },
              itemGuess: { type: 'string' },
              category: { type: 'string', enum: ['Vegetables', 'Fruits', 'Dry Fruits', 'Junk Food', 'Dairy', 'Bakery', 'Grains', 'Other'] },
              estimatedShelfDays: { type: 'integer' },
              signs: { type: 'array', items: { type: 'string' } },
              storageAdvice: { type: 'string' },
              safetyNote: { type: 'string' },
            },
            required: ['verdict', 'confidence', 'itemGuess', 'category', 'estimatedShelfDays', 'signs', 'storageAdvice', 'safetyNote'],
          },
        },
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) throw new Error('Empty response from Gemini freshness analyzer.');
      const parsed = JSON.parse(rawJson);

      db.insertFreshnessScan({
        id: `fscan-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        userEmail: user.email,
        hintName: hintName || undefined,
        verdict: parsed.verdict,
        confidence: Number(parsed.confidence || 0),
        itemGuess: String(parsed.itemGuess || hintName || 'Analyzed Food'),
        category: String(parsed.category || 'Other'),
        estimatedShelfDays: Number(parsed.estimatedShelfDays || 0),
        signs: Array.isArray(parsed.signs) ? parsed.signs : [],
        storageAdvice: String(parsed.storageAdvice || ''),
        safetyNote: String(parsed.safetyNote || ''),
        createdAt: new Date().toISOString(),
      });
      db.logHistory(
        user,
        'freshness_checked',
        `AI Freshness: ${parsed.itemGuess} — ${parsed.verdict}`,
        `${parsed.confidence}% confidence · Est. ${parsed.estimatedShelfDays}d · ${parsed.safetyNote}`
      );
      broadcastSync('freshness_checked');

      res.json(parsed);
    } catch (err) {
      console.error('Gemini freshness analysis failed:', err);
      sendAiError(res, err, 'Unable to analyze food photo right now.');
    }
  });

  app.delete('/api/freshness-scans/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const scan = db.getFreshnessScanById(String(req.params.id));
    if (!scan) return res.status(404).json({ error: 'Freshness scan record not found.' });
    if (scan.userEmail !== user.email && user.role !== 'admin') {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    db.deleteFreshnessScanById(scan.id);
    broadcastSync('freshness_scan_deleted');
    res.json({ ok: true });
  });

  // Upload cooking video
  app.post('/api/videos', requireAuth, (req: AuthedRequest, res) => {
    videoUpload.single('video')(req, res, async (uploadErr) => {
      if (uploadErr) {
        return res.status(400).json({ error: uploadErr.message || 'Video upload failed.' });
      }
      const user = req.currentUser!;
      const title = String(req.body?.title || '').trim().slice(0, 120);
      const dishName = String(req.body?.dishName || title).trim().slice(0, 80);
      const difficulty = ['Beginner', 'Easy', 'Intermediate'].includes(req.body?.difficulty)
        ? req.body.difficulty
        : 'Beginner';
      const durationMinutes = Math.max(1, Math.min(240, Number(req.body?.durationMinutes || 15)));
      const description = String(req.body?.description || '').trim().slice(0, 600);
      const ingredientsRaw = String(req.body?.ingredients || '');
      const ingredients = ingredientsRaw
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 30);

      if (!title || !dishName) {
        if (req.file) fs.unlink(req.file.path, () => {});
        return res.status(400).json({ error: 'Video title and dish name are required.' });
      }

      const videoUrl = req.file ? `/uploads/${req.file.filename}` : '';
      let steps: CookingStep[] = buildFallbackSteps(dishName, ingredients);
      let analyzedByVideo = false;

      const ai = getAiClient();
      if (ai) {
        const stepsSchema = {
          type: 'array' as const,
          items: {
            type: 'object' as const,
            properties: {
              stepNumber: { type: 'integer' as const },
              title: { type: 'string' as const },
              instruction: { type: 'string' as const },
              checkQuestion: { type: 'string' as const },
              quickAnswers: { type: 'array' as const, items: { type: 'string' as const } },
              tip: { type: 'string' as const },
            },
            required: ['stepNumber', 'title', 'instruction', 'checkQuestion', 'quickAnswers', 'tip'],
          },
        };

        const textPrompt = `Create a 4 to 6 step beginner cooking guide for "${dishName}" (video title: "${title}").
Ingredients: ${ingredients.join(', ') || 'Standard pantry ingredients'}.
Notes: ${description || 'Designed for someone who has never cooked before or cannot see small details clearly.'}`;

        // Try direct multimodal video understanding when uploaded clip <= 14 MB
        if (req.file && req.file.size <= 14_000_000) {
          try {
            const videoBase64 = fs.readFileSync(req.file.path).toString('base64');
            const videoMime = req.file.mimetype?.startsWith('video/') ? req.file.mimetype : 'video/mp4';
            const interaction = await runGeminiInteraction(ai, {
              preferLite: true,
              input: [
                { type: 'video', mime_type: videoMime, data: videoBase64 },
                {
                  type: 'text',
                  text: `Watch and listen carefully to this uploaded cooking video for "${dishName}" (title: "${title}").
Extract the exact visible cooking actions, heat cues, and step-by-step instructions with beginner check-in questions so someone who cannot see clearly can cook it step by step.
${textPrompt}`,
                },
              ],
              system_instruction:
                'You are a patient culinary teacher watching an uploaded cooking video and creating interactive step-by-step coaching questions.',
              store: false,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: stepsSchema,
              },
            });
            const text = interaction.output_text?.trim();
            if (text) {
              const generated = JSON.parse(text) as CookingStep[];
              if (Array.isArray(generated) && generated.length > 0) {
                steps = generated;
                analyzedByVideo = true;
              }
            }
          } catch (vidErr) {
            console.warn('Direct uploaded video Gemini analysis skipped, trying text metadata:', vidErr);
          }
        }

        if (!analyzedByVideo) {
          try {
            const interaction = await runGeminiInteraction(ai, {
              input: textPrompt,
              system_instruction:
                'You are a patient culinary teacher helping people who do not know how to cook follow a recipe video with interactive step-by-step check-in questions.',
              store: false,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: stepsSchema,
              },
            });
            const text = interaction.output_text?.trim();
            if (text) {
              const generated = JSON.parse(text) as CookingStep[];
              if (Array.isArray(generated) && generated.length > 0) steps = generated;
            }
          } catch (err) {
            console.warn('Gemini step generation fallback used:', err);
          }
        }
      }

      const newVideo: CookingVideo = {
        id: `vid-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        uploaderEmail: user.email,
        uploaderName: user.name,
        title,
        dishName,
        difficulty,
        durationMinutes,
        ingredients,
        description: analyzedByVideo
          ? `${description ? `${description} · ` : ''}AI-analyzed directly from uploaded video frames.`
          : description,
        videoUrl,
        steps,
        createdAt: new Date().toISOString(),
      };

      db.insertVideoEntry(newVideo);
      db.logHistory(
        user,
        'video_uploaded',
        `Uploaded cooking video: ${newVideo.title}`,
        `${newVideo.dishName} · ${steps.length} guided steps${analyzedByVideo ? ' (Gemini Video Vision)' : ''}`
      );
      broadcastSync('video_uploaded');
      res.json(newVideo);
    });
  });

  // Live Gemini Re-Analyzer for Any Uploaded or Imported Video in SQLite
  app.post('/api/videos/:id/analyze-live', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const ai = getAiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Gemini AI is unavailable because GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
    }

    const video = db.getVideoById(String(req.params.id));
    if (!video) return res.status(404).json({ error: 'Video not found.' });

    const pantryItems = db
      .listFoods(user.email)
      .filter((f) => f.status === 'active')
      .slice(0, 12)
      .map((f) => `${f.name} (${f.qty} ${f.unit})`)
      .join(', ');

    const schema = {
      type: 'object' as const,
      properties: {
        description: { type: 'string' as const },
        ingredients: { type: 'array' as const, items: { type: 'string' as const } },
        steps: {
          type: 'array' as const,
          items: {
            type: 'object' as const,
            properties: {
              stepNumber: { type: 'integer' as const },
              title: { type: 'string' as const },
              instruction: { type: 'string' as const },
              checkQuestion: { type: 'string' as const },
              quickAnswers: { type: 'array' as const, items: { type: 'string' as const } },
              tip: { type: 'string' as const },
            },
            required: ['stepNumber', 'title', 'instruction', 'checkQuestion', 'quickAnswers', 'tip'],
          },
        },
      },
      required: ['description', 'ingredients', 'steps'],
    };

    try {
      let resultJson: { description: string; ingredients: string[]; steps: CookingStep[] } | null = null;
      let usedVideoStream = false;

      if (video.videoUrl && video.videoUrl.startsWith('/uploads/')) {
        const localFile = path.join(UPLOADS_DIR, path.basename(video.videoUrl));
        if (fs.existsSync(localFile)) {
          const stat = fs.statSync(localFile);
          if (stat.size > 0 && stat.size <= 14_000_000) {
            try {
              const ext = path.extname(localFile).toLowerCase();
              const mimeType = ext === '.webm' ? 'video/webm' : ext === '.mov' ? 'video/quicktime' : 'video/mp4';
              const base64Video = fs.readFileSync(localFile).toString('base64');
              const interaction = await runGeminiInteraction(ai, {
                preferLite: true,
                input: [
                  { type: 'video', mime_type: mimeType, data: base64Video },
                  {
                    type: 'text',
                    text: `Watch this uploaded cooking video ("${video.title}" — ${video.dishName}) and generate clear beginner-friendly ingredients, summary, and 4–6 step-by-step instructions with sensory check-in questions. User pantry: ${pantryItems || 'Not listed'}.`,
                  },
                ],
                system_instruction:
                  'You are a patient culinary coach analyzing an uploaded cooking video in real time for beginners.',
                store: false,
                response_format: { type: 'text', mime_type: 'application/json', schema },
              });
              const txt = interaction.output_text?.trim();
              if (txt) {
                resultJson = JSON.parse(txt);
                usedVideoStream = true;
              }
            } catch (e) {
              console.warn('Uploaded video frame read fell back to metadata:', e);
            }
          }
        }
      }

      if (!resultJson) {
        const interaction = await runGeminiInteraction(ai, {
          preferLite: true,
          input: `Analyze this saved recipe video "${video.title}" (${video.dishName}) and upgrade its beginner ingredients list, description, and 4–6 step-by-step guided instructions with visual/audio check-in questions.
Current ingredients: ${video.ingredients.join(', ') || 'Standard'}
Current notes: ${video.description || 'None'}
${video.externalUrl ? `Source link: ${video.externalUrl}` : ''}
User pantry items: ${pantryItems || 'Not listed'}`,
          system_instruction:
            'You are a patient culinary coach turning saved cooking videos into crystal-clear interactive beginner guides.',
          store: false,
          response_format: { type: 'text', mime_type: 'application/json', schema },
        });
        const txt = interaction.output_text?.trim();
        if (!txt) throw new Error('Empty response from Gemini video analyzer.');
        resultJson = JSON.parse(txt);
      }

      const updatedIngredients =
        Array.isArray(resultJson?.ingredients) && resultJson.ingredients.length
          ? resultJson.ingredients
          : video.ingredients;
      const updatedDescription = resultJson?.description?.trim() || video.description;
      const updatedSteps =
        Array.isArray(resultJson?.steps) && resultJson.steps.length ? resultJson.steps : video.steps;

      db.updateVideoGuide(video.id, {
        ingredients: updatedIngredients,
        description: updatedDescription,
        steps: updatedSteps,
      });

      const updated = db.getVideoById(video.id)!;
      db.logHistory(
        user,
        'video_uploaded',
        `Gemini analyzed video: ${updated.title}`,
        `${updated.steps.length} interactive steps${usedVideoStream ? ' from video frames' : ''}`
      );
      broadcastSync('video_analyzed_live');
      res.json(updated);
    } catch (err) {
      sendAiError(res, err, 'Could not analyze this video with Gemini right now.');
    }
  });

  // Live Viral & Most-Viewed Social Media Cooking Video Finder (Google Search Grounding + YouTube oEmbed + Live Recipe Fallback)
  app.get('/api/videos/viral', requireAuth, async (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim().slice(0, 100);
    const platform = String(req.query.platform || 'all').toLowerCase();
    const userFoods = db
      .listFoods(req.currentUser!.email)
      .filter((f) => f.status === 'active')
      .slice(0, 4)
      .map((f) => f.name)
      .join(', ');

    const topic = q || (userFoods ? `viral popular easy cooking recipe video ${userFoods}` : 'most viewed viral easy cooking recipe video');
    const platformHint =
      platform === 'youtube'
        ? 'Focus on popular high-view YouTube cooking videos and YouTube Shorts.'
        : platform === 'instagram'
        ? 'Focus on viral Instagram Reels cooking and food videos.'
        : platform === 'tiktok'
        ? 'Focus on viral TikTok food and cooking recipe videos.'
        : 'Include top viral high-view cooking videos across YouTube, Instagram Reels, and TikTok.';

    const detectPlatform = (u: string) => {
      const lower = u.toLowerCase();
      if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'YouTube';
      if (lower.includes('instagram.com')) return 'Instagram';
      if (lower.includes('tiktok.com')) return 'TikTok';
      if (lower.includes('facebook.com') || lower.includes('fb.watch')) return 'Facebook';
      return 'Social Web';
    };

    const getYouTubeThumb = (u: string): string | undefined => {
      try {
        const parsed = new URL(u);
        const h = parsed.hostname.toLowerCase();
        let vid = '';
        if (h === 'youtu.be') vid = parsed.pathname.split('/').filter(Boolean)[0] || '';
        else if (h.includes('youtube.com')) {
          const parts = parsed.pathname.split('/').filter(Boolean);
          vid = ['shorts', 'embed', 'live'].includes(parts[0] || '') ? parts[1] || '' : parsed.searchParams.get('v') || '';
        }
        return /^[A-Za-z0-9_-]{11}$/.test(vid) ? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` : undefined;
      } catch {
        return undefined;
      }
    };

    const fetchYouTubeMeta = async (url: string) => {
      try {
        const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`, {
          signal: AbortSignal.timeout(4000),
        });
        if (!r.ok) return null;
        return (await r.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
      } catch {
        return null;
      }
    };

    const fetchLiveMealDbVideos = async (searchSeed: string) => {
      const candidateTerms = searchSeed ? [searchSeed, 'pasta', 'chicken', 'paneer', 'curry'] : ['chicken', 'pasta', 'rice', 'soup'];
      const seenUrls = new Set<string>();
      const collected: Array<{
        title: string;
        dishName: string;
        platform: string;
        url: string;
        creator: string;
        viewsNote: string;
        summary: string;
        thumbnailUrl?: string;
      }> = [];

      for (const term of candidateTerms) {
        if (collected.length >= 6) break;
        try {
          const mealRes = await fetch(
            `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(term)}`,
            { signal: AbortSignal.timeout(5000) }
          );
          if (!mealRes.ok) continue;
          const mealData = (await mealRes.json()) as {
            meals?: Array<{
              strMeal?: string;
              strCategory?: string;
              strArea?: string;
              strYoutube?: string;
              strMealThumb?: string;
            }> | null;
          };
          for (const m of mealData.meals || []) {
            if (!m.strYoutube || !/^https?:\/\//i.test(m.strYoutube) || seenUrls.has(m.strYoutube)) continue;
            seenUrls.add(m.strYoutube);
            collected.push({
              title: `${m.strMeal || 'Popular Recipe'} — Step-by-Step Cooking Video`,
              dishName: (m.strMeal || term).slice(0, 70),
              platform: 'YouTube',
              url: m.strYoutube,
              creator: `${m.strArea || 'World'} Kitchen`,
              viewsNote: `${m.strCategory || 'Popular'} Recipe`,
              summary: `Real YouTube cooking demonstration for ${m.strMeal || term}, ready to watch inline with beginner step-by-step check-in questions.`,
              thumbnailUrl: getYouTubeThumb(m.strYoutube) || m.strMealThumb || undefined,
            });
            if (collected.length >= 6) break;
          }
        } catch {
          // Continue to next term
        }
      }
      return collected;
    };

    const cacheKey = `${platform}:${q.toLowerCase()}`;
    const cached = viralCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json(cached.data);
    }

    const ai = getAiClient();
    if (ai) {
      try {
        const interaction = await runGeminiInteraction(ai, {
          preferLite: true,
          input: `Find 6 real, popular, most-viewed or viral social media cooking and food recipe videos for: "${topic}".
${platformHint}
For each video you find, state the exact title, dish name, creator/channel, platform (YouTube, Instagram, or TikTok), why it is popular/viral (view count or trend), and a 1-sentence summary.`,
          tools: [{ type: 'google_search' }],
          store: false,
        });

        const groundedUrls: Array<{ url: string; title: string }> = [];
        for (const step of interaction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url && /^https?:\/\//i.test(ann.url)) {
                    if (!groundedUrls.some((x) => x.url === ann.url)) {
                      groundedUrls.push({
                        url: ann.url,
                        title: ann.title || 'Viral Cooking Video',
                      });
                    }
                  }
                }
              }
            }
          }
        }

        const sortedCitations = [...groundedUrls].sort((a, b) => {
          const isSocial = (u: string) => /youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com/i.test(u);
          return Number(isSocial(b.url)) - Number(isSocial(a.url));
        });

        const filtered = sortedCitations
          .filter((item) => platform === 'all' || detectPlatform(item.url).toLowerCase() === platform)
          .slice(0, 8);

        const enriched = await Promise.all(
          filtered.map(async (item) => {
            const plat = detectPlatform(item.url);
            const ytMeta = plat === 'YouTube' ? await fetchYouTubeMeta(item.url) : null;
            const resolvedTitle = ytMeta?.title || (item.title && item.title.length > 14 ? item.title : `${q || 'Trending Dish'} (${plat})`);
            return {
              title: resolvedTitle,
              dishName: resolvedTitle.split(/[|\-–:]/)[0].trim().slice(0, 70) || q || 'Cooking Recipe',
              platform: plat,
              url: item.url,
              creator: ytMeta?.author_name || `${plat} Creator`,
              viewsNote: 'Trending / Popular',
              summary: 'Verified live social cooking link ready to watch or import into step-by-step coaching.',
              thumbnailUrl: ytMeta?.thumbnail_url || getYouTubeThumb(item.url),
            };
          })
        );

        if (enriched.length > 0) {
          const payload = {
            videos: enriched,
            overviewText: (interaction.output_text || '').trim(),
          };
          viralCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, data: payload });
          return res.json(payload);
        }
      } catch (err) {
        console.warn('Gemini viral video search unavailable, trying live YouTube recipe directory:', err);
      }
    }

    const fallbackVideos = await fetchLiveMealDbVideos(q);
    if (fallbackVideos.length > 0) {
      return res.json({
        videos: fallbackVideos,
        overviewText: `Showing live playable YouTube cooking videos${q ? ` matching "${q}"` : ''}. You can also paste any Instagram Reel, TikTok, or YouTube link below.`,
      });
    }

    res.status(502).json({ error: 'Could not fetch live cooking videos right now. Try pasting a video link below.' });
  });

  // Delete cooking guide/video (owner or admin)
  app.delete('/api/videos/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const vid = db.getVideoById(String(req.params.id));
    if (!vid) return res.status(404).json({ error: 'Cooking guide not found.' });
    if (vid.uploaderEmail !== user.email && user.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized to remove this guide.' });
    }
    if (vid.videoUrl && vid.videoUrl.startsWith('/uploads/')) {
      const fileName = vid.videoUrl.replace('/uploads/', '');
      const target = path.resolve(UPLOADS_DIR, fileName);
      if (target.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(target)) {
        fs.unlink(target, () => {});
      }
    }
    db.deleteVideoById(vid.id);
    broadcastSync('video_deleted');
    res.json({ ok: true });
  });

  // Import Viral / Social Media Cooking Video Link + Auto-Generate Beginner Step Questions
  app.post('/api/videos/from-link', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const rawUrl = String(req.body?.externalUrl || '').trim();
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return res.status(400).json({ error: 'Please paste a valid https:// video link.' });
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return res.status(400).json({ error: 'Only http:// and https:// video links are allowed.' });
    }
    const hostLower = parsedUrl.hostname.toLowerCase();
    if (
      hostLower === 'localhost' ||
      hostLower === '127.0.0.1' ||
      hostLower.startsWith('10.') ||
      hostLower.startsWith('192.168.') ||
      hostLower === '169.254.169.254'
    ) {
      return res.status(400).json({ error: 'Invalid external video host.' });
    }

    let platform = 'Social Web';
    if (hostLower.includes('youtube.com') || hostLower.includes('youtu.be')) platform = 'YouTube';
    else if (hostLower.includes('instagram.com')) platform = 'Instagram';
    else if (hostLower.includes('tiktok.com')) platform = 'TikTok';
    else if (hostLower.includes('facebook.com') || hostLower.includes('fb.watch')) platform = 'Facebook';

    let resolvedTitle = String(req.body?.title || '').trim().slice(0, 120);
    let resolvedCreator = String(req.body?.creator || '').trim().slice(0, 80);

    // Fetch real metadata via YouTube oEmbed when link is YouTube
    if (platform === 'YouTube') {
      try {
        const oembedRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(parsedUrl.toString())}&format=json`,
          { signal: AbortSignal.timeout(5000) }
        );
        if (oembedRes.ok) {
          const meta = (await oembedRes.json()) as { title?: string; author_name?: string };
          if (!resolvedTitle && meta.title) resolvedTitle = meta.title.slice(0, 120);
          if (!resolvedCreator && meta.author_name) resolvedCreator = meta.author_name.slice(0, 80);
        }
      } catch {
        // Proceed with user-provided or fallback title
      }
    }

    const dishName = String(req.body?.dishName || resolvedTitle || 'Viral Cooking Recipe').trim().slice(0, 80);
    const title = resolvedTitle || `${dishName} (${platform})`;
    const viewsLabel = String(req.body?.viewsLabel || 'Viral Social Video').slice(0, 40);
    const difficulty = ['Beginner', 'Easy', 'Intermediate'].includes(req.body?.difficulty)
      ? req.body.difficulty
      : 'Beginner';

    let durationMinutes = 15;
    let ingredients: string[] = Array.isArray(req.body?.ingredients)
      ? req.body.ingredients.map((x: unknown) => String(x).trim()).filter(Boolean)
      : [];
    let steps: CookingStep[] = buildFallbackSteps(dishName, ingredients);

    const ai = getAiClient();
    if (ai) {
      try {
        const interaction = await runGeminiInteraction(ai, {
          input: `Analyze this social media cooking recipe video link or title:
Title: "${title}"
Dish: "${dishName}"
Platform: ${platform}
Link: ${parsedUrl.toString()}

Extract the key ingredients and create 4 to 6 beginner-friendly step-by-step cooking instructions with interactive check-in questions for someone who has never cooked or cannot see all details clearly.`,
          system_instruction: 'You are a culinary coach helping beginners cook viral social media recipes step by step.',
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                dishName: { type: 'string' },
                durationMinutes: { type: 'integer' },
                ingredients: { type: 'array', items: { type: 'string' } },
                description: { type: 'string' },
                steps: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      stepNumber: { type: 'integer' },
                      title: { type: 'string' },
                      instruction: { type: 'string' },
                      checkQuestion: { type: 'string' },
                      quickAnswers: { type: 'array', items: { type: 'string' } },
                      tip: { type: 'string' },
                    },
                    required: ['stepNumber', 'title', 'instruction', 'checkQuestion', 'quickAnswers', 'tip'],
                  },
                },
              },
              required: ['dishName', 'durationMinutes', 'ingredients', 'description', 'steps'],
            },
          },
        });
        const text = interaction.output_text?.trim();
        if (text) {
          const gen = JSON.parse(text) as {
            dishName?: string;
            durationMinutes?: number;
            ingredients?: string[];
            description?: string;
            steps?: CookingStep[];
          };
          if (typeof gen.durationMinutes === 'number' && gen.durationMinutes > 0) {
            durationMinutes = Math.min(240, Math.round(gen.durationMinutes));
          }
          if (Array.isArray(gen.ingredients) && gen.ingredients.length) ingredients = gen.ingredients;
          if (Array.isArray(gen.steps) && gen.steps.length) steps = gen.steps;
        }
      } catch (err) {
        console.warn('Gemini social link step fallback used:', err);
      }
    }

    const newVideo: CookingVideo = {
      id: `vid-link-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      uploaderEmail: user.email,
      uploaderName: resolvedCreator || user.name,
      title,
      dishName,
      difficulty,
      durationMinutes,
      ingredients,
      description: `Imported from ${platform} (${parsedUrl.toString()})`,
      videoUrl: '',
      externalUrl: parsedUrl.toString(),
      platform,
      viewsLabel,
      steps,
      createdAt: new Date().toISOString(),
    };

    db.insertVideoEntry(newVideo);
    db.logHistory(user, 'video_uploaded', `Imported ${platform} video: ${newVideo.title}`, parsedUrl.toString());
    broadcastSync('video_imported');
    res.json(newVideo);
  });

  // Cooking Coach Q&A (saved to SQLite cook_coach_logs)
  app.post('/api/ai/cook-coach', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const ai = getAiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Gemini AI is unavailable because GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
    }

    const videoId = String(req.body?.videoId || '').trim().slice(0, 80);
    const dishName = String(req.body?.dishName || 'Home Meal').slice(0, 100);
    const currentStep = Number(req.body?.currentStep || 1);
    const stepInstruction = String(req.body?.stepInstruction || '').slice(0, 400);
    const stepQuestion = String(req.body?.stepQuestion || '').slice(0, 300);
    const userMessage = String(req.body?.userMessage || '').trim().slice(0, 800);
    const pantryItems = db
      .listFoods(user.email)
      .filter((f) => f.status === 'active')
      .slice(0, 12)
      .map((f) => `${f.name} (${f.qty} ${f.unit})`)
      .join(', ');

    if (!userMessage) return res.status(400).json({ error: 'Please ask a question or tap an answer.' });

    try {
      const interaction = await runGeminiInteraction(ai, {
        preferLite: true,
        input: `Dish: ${dishName}
Current Step #${currentStep}: ${stepInstruction}
Check-in Question asked to cook: "${stepQuestion}"
Cook's answer or question: "${userMessage}"
User's available pantry items: ${pantryItems || 'Not listed'}`,
        system_instruction: 'You are an encouraging, clear cooking coach helping beginners and people who could not see all details of a cooking video. Give short, sensory, actionable instructions.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              reply: { type: 'string' },
              readyForNextStep: { type: 'boolean' },
              followUpQuestion: { type: 'string' },
              quickReplies: { type: 'array', items: { type: 'string' } },
            },
            required: ['reply', 'readyForNextStep', 'followUpQuestion', 'quickReplies'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) throw new Error('Empty response from cooking coach.');
      const parsed = JSON.parse(raw) as {
        reply: string;
        readyForNextStep: boolean;
        followUpQuestion: string;
        quickReplies: string[];
      };

      if (videoId) {
        const tsUser = new Date().toISOString();
        db.insertCookCoachLog({
          id: `ccl-u-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          userEmail: user.email,
          videoId,
          stepNumber: currentStep,
          sender: 'user',
          text: userMessage,
          createdAt: tsUser,
        });
        db.insertCookCoachLog({
          id: `ccl-a-${Date.now() + 1}-${crypto.randomBytes(2).toString('hex')}`,
          userEmail: user.email,
          videoId,
          stepNumber: currentStep,
          sender: 'coach',
          text: parsed.reply,
          followUpQuestion: parsed.followUpQuestion,
          quickReplies: parsed.quickReplies,
          createdAt: new Date(Date.now() + 10).toISOString(),
        });
        broadcastSync('cook_coach_logged');
      }

      res.json(parsed);
    } catch (err) {
      console.error('Cook coach error:', err);
      sendAiError(res, err, 'Cooking coach could not respond right now.');
    }
  });

  app.delete('/api/cook-logs/:videoId', requireAuth, (req: AuthedRequest, res) => {
    const videoId = String(req.params.videoId || '').trim();
    db.clearCookCoachLogs(req.currentUser!.email, videoId);
    broadcastSync('cook_logs_cleared');
    res.json({ ok: true });
  });

  // Pantry Recipe Generator (persists saved recipe guide to SQLite videos table)
  app.post('/api/ai/pantry-recipe', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const ai = getAiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Gemini AI is unavailable because GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
    }

    const active = db.listFoods(user.email).filter((f) => f.status === 'active');
    const selectedNames = Array.isArray(req.body?.ingredients) && req.body.ingredients.length
      ? req.body.ingredients.map((x: unknown) => String(x).slice(0, 60))
      : active.slice(0, 8).map((f) => f.name);

    try {
      const interaction = await runGeminiInteraction(ai, {
        input: `Suggest a delicious beginner-friendly dish using these pantry ingredients: ${selectedNames.join(', ') || 'eggs, bread, vegetables'}.
Include step-by-step cooking instructions with interactive check-in questions for each step.`,
        system_instruction: 'You are a zero-waste chef creating simple, waste-reducing recipes with step-by-step beginner check-in questions.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              dishName: { type: 'string' },
              durationMinutes: { type: 'integer' },
              ingredients: { type: 'array', items: { type: 'string' } },
              description: { type: 'string' },
              steps: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    stepNumber: { type: 'integer' },
                    title: { type: 'string' },
                    instruction: { type: 'string' },
                    checkQuestion: { type: 'string' },
                    quickAnswers: { type: 'array', items: { type: 'string' } },
                    tip: { type: 'string' },
                  },
                  required: ['stepNumber', 'title', 'instruction', 'checkQuestion', 'quickAnswers', 'tip'],
                },
              },
            },
            required: ['dishName', 'durationMinutes', 'ingredients', 'description', 'steps'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) throw new Error('Empty recipe response.');
      const recipe = JSON.parse(raw) as {
        dishName: string;
        durationMinutes: number;
        ingredients: string[];
        description: string;
        steps: CookingStep[];
      };

      const savedVideo: CookingVideo = {
        id: `vid-pantry-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        uploaderEmail: user.email,
        uploaderName: `${user.name} (Pantry Chef)`,
        title: `${recipe.dishName} (From Your Pantry)`,
        dishName: recipe.dishName,
        difficulty: 'Beginner',
        durationMinutes: Math.max(5, Math.min(240, Number(recipe.durationMinutes || 15))),
        ingredients: Array.isArray(recipe.ingredients) ? recipe.ingredients : selectedNames,
        description: recipe.description || 'Generated from your live FreshGuard pantry inventory.',
        videoUrl: '',
        steps: Array.isArray(recipe.steps) && recipe.steps.length ? recipe.steps : buildFallbackSteps(recipe.dishName, selectedNames),
        createdAt: new Date().toISOString(),
      };

      db.insertVideoEntry(savedVideo);
      db.logHistory(user, 'video_uploaded', `Created pantry recipe: ${savedVideo.dishName}`, `${savedVideo.steps.length} guided steps`);
      broadcastSync('pantry_recipe_created');

      res.json(savedVideo);
    } catch (err) {
      console.error('Pantry recipe error:', err);
      sendAiError(res, err, 'Could not generate recipe right now.');
    }
  });

  // NEW: Full-Context AI Chatbot & Voice Assistant Endpoint (with real SQLite database actions!)
  app.post('/api/ai/chat', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const ai = getAiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Gemini AI is unavailable because GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
    }

    const message = String(req.body?.message || '').trim().slice(0, 1200);
    if (!message) return res.status(400).json({ error: 'Please type or speak a message.' });

    const now = new Date().toISOString();
    db.insertChatMessage({
      id: `chat-u-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      userEmail: user.email,
      role: 'user',
      content: message,
      createdAt: now,
    });

    const dbCtx = buildAllDatabasesContext(user);
    const activeFoods = dbCtx.activeFoods;
    const recentChat = db.listChatMessages(user.email, 12);

    const chatContext = recentChat
      .slice(-8)
      .map((c) => `${c.role === 'user' ? 'User' : 'Assistant'}: ${c.content}`)
      .join('\n');

    try {
      const interaction = await runGeminiInteraction(ai, {
        preferLite: true,
        input: `User (${user.name}, role: ${user.role}) says: "${message}"

LIVE RELATIONAL DATABASE SNAPSHOT (ALL 13 SQLITE TABLES CONNECTED):
${dbCtx.fullSummary}

Recent Conversation:
${chatContext}

Help the user accurately using data from ALL 13 SQLite database tables above (pantry foods, freshness scans, barcode scans, uploaded/imported cooking videos, cooking coach logs, shopping list, community donations, user feedback, notifications, email logs, and history).
If the user explicitly asks to perform an action (add pantry food, add shopping item, mark item consumed, donate food, submit feedback rating, mark notifications read, or open a screen), populate the structured "action" object so the server executes it in SQLite immediately.`,
        system_instruction:
          'You are FreshGuard Live AI & Database Assistant with full real-time read/write access to all 13 FreshGuard SQLite databases and uploaded cooking videos. Be accurate, warm, and concise.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              reply: { type: 'string' },
              spokenSummary: { type: 'string' },
              action: {
                type: 'object',
                properties: {
                  type: {
                    type: 'string',
                    enum: [
                      'none',
                      'add_food',
                      'add_shopping',
                      'mark_consumed',
                      'create_donation',
                      'submit_feedback',
                      'mark_notifications_read',
                      'navigate',
                    ],
                  },
                  itemName: { type: 'string' },
                  category: {
                    type: 'string',
                    enum: ['Vegetables', 'Fruits', 'Dry Fruits', 'Junk Food', 'Dairy', 'Bakery', 'Grains', 'Other'],
                  },
                  qty: { type: 'number' },
                  unit: { type: 'string' },
                  expiryDays: { type: 'integer' },
                  location: { type: 'string' },
                  notes: { type: 'string' },
                  rating: { type: 'integer' },
                  targetTab: {
                    type: 'string',
                    enum: [
                      'dashboard',
                      'inventory',
                      'history',
                      'scanner',
                      'barcode',
                      'cook',
                      'shopping',
                      'notifications',
                      'feedback',
                      'donations',
                      'profile',
                    ],
                  },
                },
                required: ['type'],
              },
              suggestedPrompts: { type: 'array', items: { type: 'string' } },
            },
            required: ['reply', 'spokenSummary', 'action', 'suggestedPrompts'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) throw new Error('Empty response from FreshGuard assistant.');
      const parsed = JSON.parse(raw) as {
        reply: string;
        spokenSummary: string;
        action?: {
          type:
            | 'none'
            | 'add_food'
            | 'add_shopping'
            | 'mark_consumed'
            | 'create_donation'
            | 'submit_feedback'
            | 'mark_notifications_read'
            | 'navigate';
          itemName?: string;
          category?: string;
          qty?: number;
          unit?: string;
          expiryDays?: number;
          location?: string;
          notes?: string;
          rating?: number;
          targetTab?: string;
        };
        suggestedPrompts?: string[];
      };

      let actionSummary: string | undefined;
      let navigateTo: string | undefined;

      if (parsed.action?.type === 'add_food' && parsed.action.itemName) {
        const days = Math.max(0, Number(parsed.action.expiryDays ?? 7));
        const item: FoodItem = {
          id: `food-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          userEmail: user.email,
          name: parsed.action.itemName.slice(0, 100),
          category: parsed.action.category || 'Other',
          qty: Math.max(0.1, Number(parsed.action.qty || 1)),
          unit: (parsed.action.unit || 'pcs').slice(0, 20),
          location: 'Refrigerator',
          purchaseDate: addDaysIso(0),
          expiryDate: addDaysIso(days),
          price: 0,
          lowStock: 1,
          status: 'active',
          updatedAt: new Date().toISOString(),
        };
        db.insertFood(item);
        db.logHistory(user, 'food_added', `Assistant added ${item.name}`, `${item.qty} ${item.unit} · Expires ${item.expiryDate}`);
        actionSummary = `Added ${item.qty} ${item.unit} ${item.name} to pantry`;
        broadcastSync('assistant_add_food');
      } else if (parsed.action?.type === 'add_shopping' && parsed.action.itemName) {
        const shopItem: ShoppingItem = {
          id: `shop-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          userEmail: user.email,
          name: parsed.action.itemName.slice(0, 100),
          category: parsed.action.category || 'Other',
          qty: Math.max(1, Number(parsed.action.qty || 1)),
          unit: (parsed.action.unit || 'pcs').slice(0, 20),
          estimatedPrice: 0,
          checked: false,
          createdAt: new Date().toISOString(),
        };
        db.insertShoppingItem(shopItem);
        db.logHistory(user, 'shopping_added', `Assistant added ${shopItem.name} to shopping list`, `${shopItem.qty} ${shopItem.unit}`);
        actionSummary = `Added ${shopItem.name} to shopping list`;
        broadcastSync('assistant_add_shopping');
      } else if (parsed.action?.type === 'mark_consumed' && parsed.action.itemName) {
        const q = parsed.action.itemName.toLowerCase();
        const matchFood = activeFoods.find((f) => f.name.toLowerCase().includes(q));
        if (matchFood) {
          matchFood.status = 'consumed';
          matchFood.updatedAt = new Date().toISOString();
          db.updateFoodRecord(matchFood);
          db.logHistory(user, 'food_status', `Assistant marked ${matchFood.name} as consumed`, `${matchFood.qty} ${matchFood.unit}`);
          actionSummary = `Marked ${matchFood.name} as consumed`;
          broadcastSync('assistant_mark_consumed');
        }
      } else if (parsed.action?.type === 'create_donation' && parsed.action.itemName) {
        const q = parsed.action.itemName.toLowerCase();
        const matchFood = activeFoods.find((f) => f.name.toLowerCase().includes(q));
        const donEntry: DonationEntry = {
          id: `don-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          foodId: matchFood?.id || `adhoc-${Date.now()}`,
          foodName: matchFood?.name || parsed.action.itemName.slice(0, 100),
          qty: Math.max(0.1, Number(parsed.action.qty || matchFood?.qty || 1)),
          unit: matchFood?.unit || parsed.action.unit || 'pcs',
          location: (parsed.action.location || 'Community Pantry Counter').slice(0, 120),
          notes: (parsed.action.notes || 'Posted via FreshGuard AI assistant').slice(0, 200),
          donorEmail: user.email,
          donorName: user.name,
          status: 'available',
          createdAt: new Date().toISOString(),
        };
        db.insertDonationEntry(donEntry);
        db.logHistory(user, 'donation_created', `Assistant posted donation: ${donEntry.foodName}`, `${donEntry.qty} ${donEntry.unit} @ ${donEntry.location}`);
        actionSummary = `Posted ${donEntry.foodName} to donations`;
        broadcastSync('assistant_donation_created');
      } else if (parsed.action?.type === 'submit_feedback' && (parsed.action.notes || parsed.action.itemName)) {
        const fbEntry: FeedbackEntry = {
          id: `fb-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          userEmail: user.email,
          userName: user.name,
          rating: Math.max(1, Math.min(5, Math.round(Number(parsed.action.rating || 5)))),
          category: parsed.action.category || 'Overall experience',
          comment: (parsed.action.notes || parsed.action.itemName || 'Great experience').slice(0, 400),
          createdAt: new Date().toISOString(),
        };
        db.insertFeedbackEntry(fbEntry);
        db.logHistory(user, 'feedback_submitted', `Assistant saved ${fbEntry.rating}/5 feedback`, fbEntry.category);
        actionSummary = `Saved ${fbEntry.rating}/5 rating to feedback`;
        broadcastSync('assistant_feedback_saved');
      } else if (parsed.action?.type === 'mark_notifications_read') {
        db.markNotificationsReadForUser(user.email);
        actionSummary = 'Marked all notifications as read';
        broadcastSync('assistant_notifications_read');
      } else if (parsed.action?.type === 'navigate' && parsed.action.targetTab) {
        navigateTo = parsed.action.targetTab;
        actionSummary = `Opened ${parsed.action.targetTab}`;
      }

      const assistantMsg = {
        id: `chat-a-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        userEmail: user.email,
        role: 'assistant' as const,
        content: parsed.reply,
        actionSummary,
        createdAt: new Date().toISOString(),
      };
      db.insertChatMessage(assistantMsg);
      broadcastSync('chat_message');

      res.json({
        message: assistantMsg,
        spokenSummary: parsed.spokenSummary || parsed.reply,
        actionSummary,
        navigateTo,
        suggestedPrompts: parsed.suggestedPrompts || [],
      });
    } catch (err) {
      console.error('Assistant chat error:', err);
      sendAiError(res, err, 'Assistant could not respond right now.');
    }
  });

  // Live Gemini AI Query Over All 13 SQLite Databases
  app.post('/api/ai/database-query', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.currentUser!;
    const ai = getAiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Gemini AI is unavailable because GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
    }
    const question = String(req.body?.question || '').trim().slice(0, 600);
    if (!question) {
      return res.status(400).json({ error: 'Please enter a question about your database.' });
    }

    const dbCtx = buildAllDatabasesContext(user);
    const isAdmin = user.role === 'admin';
    const tableSnapshots: Record<string, unknown[]> = {};
    for (const tbl of db.ALLOWED_DB_TABLES) {
      tableSnapshots[tbl] = db.queryDatabaseRecords(tbl, user.email, isAdmin, 10);
    }

    try {
      const interaction = await runGeminiInteraction(ai, {
        preferLite: true,
        input: `Question: "${question}"

SQLite Engine: ${dbCtx.stats.engine}
Row Counts Across All 13 Tables: ${JSON.stringify(dbCtx.stats.tables)}
Recent Records Per Table:
${JSON.stringify(tableSnapshots)}`,
        system_instruction:
          'You are FreshGuard Live Database Analyst. Answer accurately from the real SQLite rows across all 13 tables, mention specific items/videos/scans when relevant, and keep the answer clear and concise.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              answer: { type: 'string' },
              tablesReferenced: { type: 'array', items: { type: 'string' } },
              highlights: { type: 'array', items: { type: 'string' } },
            },
            required: ['answer', 'tablesReferenced', 'highlights'],
          },
        },
      });
      const txt = interaction.output_text?.trim();
      if (!txt) throw new Error('Empty response from Gemini database analyst.');
      res.json(JSON.parse(txt));
    } catch (err) {
      sendAiError(res, err, 'Could not analyze database records right now.');
    }
  });

  app.delete('/api/ai/chat', requireAuth, (req: AuthedRequest, res) => {
    db.clearChatMessages(req.currentUser!.email);
    broadcastSync('chat_cleared');
    res.json({ ok: true });
  });

  // NEW: Audio Transcription for Voice Assistant (gemini-3.5-transcribe on v1beta)
  app.post('/api/ai/transcribe', requireAuth, async (req, res) => {
    const audioAi = getAudioAiClient();
    if (!audioAi) {
      return res.status(503).json({
        error: 'Gemini AI is unavailable because GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
    }
    const audioBase64 = String(req.body?.audioBase64 || '').replace(/^data:audio\/[^;]+;base64,/, '');
    const mimeType = String(req.body?.mimeType || 'audio/webm').split(';')[0];
    if (!audioBase64 || audioBase64.length > 8_000_000) {
      return res.status(400).json({ error: 'Invalid or oversized audio recording.' });
    }

    try {
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          { type: 'audio', data: audioBase64, mime_type: mimeType },
          { type: 'text', text: 'Transcribe this spoken user request accurately as plain text.' },
        ],
        store: false,
      });
      res.json({ text: (interaction.output_text || '').trim() });
    } catch (err) {
      console.error('Audio transcription error:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Could not transcribe voice input.',
      });
    }
  });

  // NEW: Natural Voice Output for Voice Assistant (gemini-3.8-flash-lite-tts on v1beta)
  app.post('/api/ai/speak', requireAuth, async (req, res) => {
    const audioAi = getAudioAiClient();
    if (!audioAi) {
      return res.status(503).json({
        error: 'Gemini TTS unavailable without GEMINI_API_KEY.',
      });
    }
    const text = String(req.body?.text || '').trim().slice(0, 600);
    if (!text) return res.status(400).json({ error: 'Text is required.' });

    try {
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text,
            annotations: [
              { type: 'speech_metadata', style: 'Warm, helpful kitchen assistant' },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [{ language: 'en-US', voice: 'Kore' }],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
        return res.status(502).json({ error: 'No audio returned from TTS model.' });
      }
      res.json({ audioBase64: audio.data, mimeType: audio.mime_type || 'audio/wav' });
    } catch (err) {
      console.error('TTS error:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Voice generation failed.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const parsed = new URL(req.url || '/', 'http://localhost');
    if (parsed.pathname !== '/api/live-gemini') {
      return;
    }
    const queryToken = parsed.searchParams.get('token');
    const cookies = parseCookies(req.headers.cookie);
    const token = queryToken || cookies['fg_session'];
    const uid = token ? verifyToken(token) : null;
    const user = uid ? db.getUserById(uid) : null;

    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, user);
    });
  });

  wss.on('connection', async (clientWs: WebSocket, _req: http.IncomingMessage, user: StoredUser) => {
    if (!liveAi) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          message: 'Gemini Live AI is unavailable because GEMINI_API_KEY is not configured in Settings > Secrets.',
        })
      );
      clientWs.close();
      return;
    }

    const sendJson = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const buildLivePantryContext = () => {
      const todayStr = addDaysIso(0);
      const activeFoods = db.listFoods(user.email).filter((f) => f.status === 'active');
      const shoppingList = db.listShopping(user.email);
      const pantryText = activeFoods.length
        ? activeFoods
            .slice(0, 20)
            .map((f) => {
              const days = Math.ceil(
                (new Date(f.expiryDate + 'T00:00:00').getTime() - new Date(todayStr + 'T00:00:00').getTime()) /
                  86_400_000
              );
              return `${f.name} (${f.qty} ${f.unit}, ${days < 0 ? `EXPIRED ${Math.abs(days)}d ago` : `${days}d left`})`;
            })
            .join('; ')
        : 'Empty';
      const shoppingText = shoppingList.length
        ? shoppingList.slice(0, 15).map((s) => `${s.name} (${s.qty} ${s.unit})`).join('; ')
        : 'Empty';
      return { activeFoods, shoppingList, pantryText, shoppingText };
    };

    const initialCtx = buildAllDatabasesContext(user);
    let inputTranscriptBuf = '';
    let outputTranscriptBuf = '';
    let lastActionSummary = '';
    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let closed = false;

    const flushTurnTranscripts = () => {
      const userLine = inputTranscriptBuf.trim();
      const botLine = outputTranscriptBuf.trim();
      const actionNote = lastActionSummary.trim();
      inputTranscriptBuf = '';
      outputTranscriptBuf = '';
      lastActionSummary = '';

      if (userLine) {
        db.insertChatMessage({
          id: `chat-lu-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          userEmail: user.email,
          role: 'user',
          content: userLine,
          createdAt: new Date().toISOString(),
        });
      }
      if (botLine) {
        db.insertChatMessage({
          id: `chat-la-${Date.now() + 1}-${crypto.randomBytes(2).toString('hex')}`,
          userEmail: user.email,
          role: 'assistant',
          content: botLine,
          actionSummary: actionNote || undefined,
          createdAt: new Date(Date.now() + 5).toISOString(),
        });
      }
      if (userLine || botLine) {
        broadcastSync('live_chat_turn');
      }
    };

    try {
      session = await liveAi.live.connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [{ functionDeclarations: LIVE_ASSISTANT_TOOLS }],
          systemInstruction: `You are FreshGuard Live AI — a warm, concise real-time voice and camera assistant speaking with ${user.name}, connected live to ALL 13 SQLite databases and uploaded cooking videos.
${initialCtx.fullSummary}
You can inspect live camera frames if the user shares their camera and call tools anytime to read/write any of the 13 database tables or guide the user step by step through uploaded cooking videos. Keep spoken answers crisp and natural (2-4 sentences).`,
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            if (closed) return;

            if (message.setupComplete) {
              sendJson({ type: 'ready' });
            }

            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              inputTranscriptBuf += content.inputTranscription.text;
              sendJson({ type: 'input_transcript', text: inputTranscriptBuf });
            }
            if (content?.outputTranscription?.text) {
              outputTranscriptBuf += content.outputTranscription.text;
              sendJson({ type: 'output_transcript', text: outputTranscriptBuf });
            }

            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                sendJson({ type: 'audio', data: part.inlineData.data });
              }
            }

            if (content?.interrupted) {
              sendJson({ type: 'interrupted' });
            }

            if (message.toolCall?.functionCalls?.length && session) {
              const responses = message.toolCall.functionCalls.map((call) => {
                const args = (call.args || {}) as Record<string, unknown>;
                let resultPayload: Record<string, unknown> = { ok: true };

                if (call.name === 'get_all_database_stats') {
                  const stats = db.getDatabaseStats();
                  resultPayload = { engine: stats.engine, tables: stats.tables };
                } else if (call.name === 'query_database_table') {
                  const tbl = String(args.table || 'foods').trim();
                  const limit = Math.min(40, Math.max(1, Number(args.limit || 15)));
                  try {
                    const rows = db.queryDatabaseRecords(tbl, user.email, user.role === 'admin', limit);
                    resultPayload = { ok: true, table: tbl, count: rows.length, rows };
                  } catch (e) {
                    resultPayload = { ok: false, error: e instanceof Error ? e.message : 'Invalid table' };
                  }
                } else if (call.name === 'list_uploaded_videos') {
                  const vids = db.listVideos().map((v) => ({
                    id: v.id,
                    title: v.title,
                    dishName: v.dishName,
                    difficulty: v.difficulty,
                    durationMinutes: v.durationMinutes,
                    ingredients: v.ingredients,
                    stepsCount: v.steps.length,
                    hasUploadedFile: Boolean(v.videoUrl),
                    videoUrl: v.videoUrl || v.externalUrl || '',
                  }));
                  resultPayload = { ok: true, count: vids.length, videos: vids };
                } else if (call.name === 'get_video_steps') {
                  const q = String(args.query || '').trim().toLowerCase();
                  const vids = db.listVideos();
                  const match =
                    vids.find((v) => v.id === q) ||
                    vids.find((v) => v.title.toLowerCase().includes(q) || v.dishName.toLowerCase().includes(q)) ||
                    vids[0];
                  resultPayload = match
                    ? {
                        ok: true,
                        title: match.title,
                        dishName: match.dishName,
                        ingredients: match.ingredients,
                        steps: match.steps,
                      }
                    : { ok: false, message: 'No videos found in database.' };
                } else if (call.name === 'get_pantry_status') {
                  const fresh = buildAllDatabasesContext(user);
                  resultPayload = {
                    activeCount: fresh.activeFoods.length,
                    pantry: fresh.pantryText,
                    shopping: fresh.shoppingText,
                  };
                } else if (call.name === 'add_pantry_item') {
                  const itemName = String(args.itemName || '').trim().slice(0, 100);
                  if (itemName) {
                    const days = Math.max(0, Number(args.expiryDays ?? 7));
                    const food: FoodItem = {
                      id: `food-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
                      userEmail: user.email,
                      name: itemName,
                      category: String(args.category || 'Other'),
                      qty: Math.max(0.1, Number(args.qty || 1)),
                      unit: String(args.unit || 'pcs').slice(0, 20),
                      location: 'Refrigerator',
                      purchaseDate: addDaysIso(0),
                      expiryDate: addDaysIso(days),
                      price: 0,
                      lowStock: 1,
                      status: 'active',
                      updatedAt: new Date().toISOString(),
                    };
                    db.insertFood(food);
                    db.logHistory(user, 'food_added', `Live AI added ${food.name}`, `${food.qty} ${food.unit}`);
                    broadcastSync('live_add_food');
                    lastActionSummary = `Added ${food.qty} ${food.unit} ${food.name} to pantry`;
                    sendJson({ type: 'action', actionSummary: lastActionSummary });
                    resultPayload = { ok: true, added: food.name, expiryDate: food.expiryDate };
                  }
                } else if (call.name === 'add_shopping_item') {
                  const itemName = String(args.itemName || '').trim().slice(0, 100);
                  if (itemName) {
                    const shopItem: ShoppingItem = {
                      id: `shop-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
                      userEmail: user.email,
                      name: itemName,
                      category: String(args.category || 'Other'),
                      qty: Math.max(1, Number(args.qty || 1)),
                      unit: String(args.unit || 'pcs').slice(0, 20),
                      estimatedPrice: 0,
                      checked: false,
                      createdAt: new Date().toISOString(),
                    };
                    db.insertShoppingItem(shopItem);
                    db.logHistory(user, 'shopping_added', `Live AI added ${shopItem.name} to shopping list`, `${shopItem.qty} ${shopItem.unit}`);
                    broadcastSync('live_add_shopping');
                    lastActionSummary = `Added ${shopItem.name} to shopping list`;
                    sendJson({ type: 'action', actionSummary: lastActionSummary });
                    resultPayload = { ok: true, added: shopItem.name };
                  }
                } else if (call.name === 'mark_item_consumed') {
                  const query = String(args.itemName || '').trim().toLowerCase();
                  const active = db.listFoods(user.email).filter((f) => f.status === 'active');
                  const match = active.find((f) => f.name.toLowerCase().includes(query));
                  if (match) {
                    match.status = 'consumed';
                    match.updatedAt = new Date().toISOString();
                    db.updateFoodRecord(match);
                    db.logHistory(user, 'food_status', `Live AI marked ${match.name} as consumed`, `${match.qty} ${match.unit}`);
                    broadcastSync('live_mark_consumed');
                    lastActionSummary = `Marked ${match.name} as consumed`;
                    sendJson({ type: 'action', actionSummary: lastActionSummary });
                    resultPayload = { ok: true, consumed: match.name };
                  } else {
                    resultPayload = { ok: false, message: 'No matching active item found in pantry.' };
                  }
                } else if (call.name === 'create_donation') {
                  const itemName = String(args.itemName || '').trim().slice(0, 100);
                  if (itemName) {
                    const active = db.listFoods(user.email).filter((f) => f.status === 'active');
                    const matchFood = active.find((f) => f.name.toLowerCase().includes(itemName.toLowerCase()));
                    const donEntry: DonationEntry = {
                      id: `don-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
                      foodId: matchFood?.id || `adhoc-${Date.now()}`,
                      foodName: matchFood?.name || itemName,
                      qty: Math.max(0.1, Number(args.qty || matchFood?.qty || 1)),
                      unit: matchFood?.unit || 'pcs',
                      location: String(args.location || 'Community Fridge').slice(0, 120),
                      notes: String(args.notes || 'Posted via Gemini Live AI').slice(0, 200),
                      donorEmail: user.email,
                      donorName: user.name,
                      status: 'available',
                      createdAt: new Date().toISOString(),
                    };
                    db.insertDonationEntry(donEntry);
                    db.logHistory(user, 'donation_created', `Live AI posted donation: ${donEntry.foodName}`, `${donEntry.qty} ${donEntry.unit}`);
                    broadcastSync('live_donation_created');
                    lastActionSummary = `Posted ${donEntry.foodName} donation`;
                    sendJson({ type: 'action', actionSummary: lastActionSummary });
                    resultPayload = { ok: true, donated: donEntry.foodName };
                  }
                } else if (call.name === 'submit_feedback') {
                  const comment = String(args.comment || '').trim().slice(0, 400);
                  if (comment) {
                    const fbEntry: FeedbackEntry = {
                      id: `fb-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
                      userEmail: user.email,
                      userName: user.name,
                      rating: Math.max(1, Math.min(5, Math.round(Number(args.rating || 5)))),
                      category: String(args.category || 'Overall experience'),
                      comment,
                      createdAt: new Date().toISOString(),
                    };
                    db.insertFeedbackEntry(fbEntry);
                    db.logHistory(user, 'feedback_submitted', `Live AI saved ${fbEntry.rating}/5 feedback`, fbEntry.category);
                    broadcastSync('live_feedback_saved');
                    lastActionSummary = `Saved ${fbEntry.rating}/5 feedback rating`;
                    sendJson({ type: 'action', actionSummary: lastActionSummary });
                    resultPayload = { ok: true, rating: fbEntry.rating };
                  }
                } else if (call.name === 'mark_notifications_read') {
                  db.markNotificationsReadForUser(user.email);
                  broadcastSync('live_notifications_read');
                  lastActionSummary = 'Marked all alerts read';
                  sendJson({ type: 'action', actionSummary: lastActionSummary });
                  resultPayload = { ok: true };
                } else if (call.name === 'navigate_screen') {
                  const tab = String(args.targetTab || 'dashboard');
                  lastActionSummary = `Opened ${tab}`;
                  sendJson({ type: 'action', actionSummary: lastActionSummary, navigateTo: tab });
                  resultPayload = { ok: true, navigatedTo: tab };
                }

                return {
                  id: call.id,
                  name: call.name,
                  response: resultPayload,
                };
              });

              session.sendToolResponse({ functionResponses: responses });
            }

            if (content?.turnComplete) {
              flushTurnTranscripts();
              sendJson({ type: 'turn_complete' });
            }
          },
          onerror: (err: unknown) => {
            const msg = err instanceof Error ? err.message : 'Gemini Live session error.';
            sendJson({ type: 'error', message: msg });
          },
          onclose: () => {
            flushTurnTranscripts();
            sendJson({ type: 'closed' });
            if (clientWs.readyState === clientWs.OPEN) {
              clientWs.close();
            }
          },
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not connect to Gemini Live.';
      sendJson({ type: 'error', message: msg });
      clientWs.close();
      return;
    }

    clientWs.on('message', (raw) => {
      if (!session || closed) return;
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; data?: string; text?: string };
        if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
          session.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'video' && typeof msg.data === 'string' && msg.data.length > 0) {
          session.sendRealtimeInput({
            video: { data: msg.data, mimeType: 'image/jpeg' },
          });
        } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
          inputTranscriptBuf = msg.text.trim();
          session.sendRealtimeInput({ text: msg.text.trim() });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    clientWs.on('close', () => {
      closed = true;
      flushTurnTranscripts();
      try {
        session?.close();
      } catch {
        // Ignore close error
      }
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`FreshGuard live server + SQLite DB running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed starting server:', err);
  process.exit(1);
});
