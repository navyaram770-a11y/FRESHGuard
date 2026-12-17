import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  User,
  FoodItem,
  HistoryEntry,
  ShoppingItem,
  FeedbackEntry,
  DonationEntry,
  NotificationEntry,
  CookingVideo,
  CookingStep,
  FreshnessScanRecord,
  BarcodeScanRecord,
  CookCoachLogEntry,
  EmailLogEntry,
  ChatMessage,
} from '../src/types.ts';

export interface StoredUser extends User {
  passwordHash?: string;
  passwordSalt?: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const LEGACY_JSON_FILE = path.join(DATA_DIR, 'freshguard-db.json');
export const SQLITE_DB_PATH = path.join(DATA_DIR, 'freshguard.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

export const sqlite = new DatabaseSync(SQLITE_DB_PATH);
sqlite.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL,
    password_hash TEXT,
    password_salt TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS foods (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    qty REAL NOT NULL,
    unit TEXT NOT NULL,
    location TEXT NOT NULL,
    purchase_date TEXT NOT NULL,
    expiry_date TEXT NOT NULL,
    price REAL NOT NULL DEFAULT 0,
    low_stock REAL NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'active',
    barcode TEXT,
    brand TEXT,
    image_data TEXT,
    freshness_verdict TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_foods_user ON foods(user_email);

  CREATE TABLE IF NOT EXISTS history (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL,
    user_name TEXT NOT NULL,
    action TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_history_user_time ON history(user_email, created_at DESC);

  CREATE TABLE IF NOT EXISTS shopping (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    qty REAL NOT NULL,
    unit TEXT NOT NULL,
    estimated_price REAL NOT NULL DEFAULT 0,
    checked INTEGER NOT NULL DEFAULT 0,
    store TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_shopping_user ON shopping(user_email);

  CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL,
    user_name TEXT NOT NULL,
    rating INTEGER NOT NULL,
    category TEXT NOT NULL,
    comment TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS donations (
    id TEXT PRIMARY KEY,
    food_id TEXT NOT NULL,
    food_name TEXT NOT NULL,
    qty REAL NOT NULL,
    unit TEXT NOT NULL,
    location TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    donor_email TEXT NOT NULL,
    donor_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'available',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    preview_url TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_email, created_at DESC);

  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    uploader_email TEXT NOT NULL,
    uploader_name TEXT NOT NULL,
    title TEXT NOT NULL,
    dish_name TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL,
    ingredients_json TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    video_url TEXT NOT NULL DEFAULT '',
    external_url TEXT,
    platform TEXT,
    views_label TEXT,
    steps_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS freshness_scans (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL,
    hint_name TEXT,
    verdict TEXT NOT NULL,
    confidence INTEGER NOT NULL,
    item_guess TEXT NOT NULL,
    category TEXT NOT NULL,
    estimated_shelf_days INTEGER NOT NULL,
    signs_json TEXT NOT NULL,
    storage_advice TEXT NOT NULL,
    safety_note TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_freshness_user_time ON freshness_scans(user_email, created_at DESC);

  CREATE TABLE IF NOT EXISTS barcode_scans (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL,
    barcode TEXT NOT NULL,
    found INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL DEFAULT '',
    brand TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Other',
    unit TEXT NOT NULL DEFAULT 'pack',
    image_url TEXT,
    nutri_score TEXT,
    product_url TEXT,
    store_links_json TEXT NOT NULL,
    suggested_shelf_days INTEGER NOT NULL DEFAULT 30,
    source TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_barcode_user_time ON barcode_scans(user_email, created_at DESC);

  CREATE TABLE IF NOT EXISTS cook_coach_logs (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL,
    video_id TEXT NOT NULL,
    step_number INTEGER NOT NULL,
    sender TEXT NOT NULL,
    text TEXT NOT NULL,
    follow_up_question TEXT,
    quick_replies_json TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_cook_logs_user_vid ON cook_coach_logs(user_email, video_id, created_at ASC);

  CREATE TABLE IF NOT EXISTS email_logs (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL,
    to_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    mode TEXT NOT NULL,
    preview_url TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_email_logs_user_time ON email_logs(user_email, created_at DESC);

  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    user_email TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    action_summary TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_chat_user_time ON chat_messages(user_email, created_at ASC);

  DROP TABLE IF EXISTS message_replies;
  DROP TABLE IF EXISTS messages;
`);

// Safe schema migration for existing SQLite databases
const videoCols = sqlite.prepare('PRAGMA table_info(videos)').all() as Array<{ name: string }>;
const existingVideoColNames = new Set(videoCols.map((c) => c.name));
if (!existingVideoColNames.has('external_url')) sqlite.exec('ALTER TABLE videos ADD COLUMN external_url TEXT');
if (!existingVideoColNames.has('platform')) sqlite.exec('ALTER TABLE videos ADD COLUMN platform TEXT');
if (!existingVideoColNames.has('views_label')) sqlite.exec('ALTER TABLE videos ADD COLUMN views_label TEXT');

function addDaysIso(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}

// Seed or migrate legacy JSON once when SQLite users table is empty
function bootstrapDatabase() {
  const row = sqlite.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  if (row.cnt > 0) return;

  if (fs.existsSync(LEGACY_JSON_FILE)) {
    try {
      const legacy = JSON.parse(fs.readFileSync(LEGACY_JSON_FILE, 'utf8'));
      sqlite.exec('BEGIN');
      for (const u of legacy.users || []) {
        insertUser({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
          passwordHash: u.passwordHash,
          passwordSalt: u.passwordSalt,
          createdAt: u.createdAt,
        });
      }
      for (const f of legacy.foods || []) insertFood(f);
      for (const h of legacy.history || []) insertHistoryEntry(h);
      for (const s of legacy.shopping || []) insertShoppingItem(s);
      for (const fb of legacy.feedback || []) insertFeedbackEntry(fb);
      for (const d of legacy.donations || []) insertDonationEntry(d);
      for (const n of legacy.notifications || []) insertNotificationEntry(n);
      for (const v of legacy.videos || []) insertVideoEntry(v);
      sqlite.exec('COMMIT');
      return;
    } catch (err) {
      sqlite.exec('ROLLBACK');
      console.warn('Legacy JSON migration skipped:', err);
    }
  }

  const now = new Date().toISOString();
  const demoEmail = 'user@freshguard.app';
  sqlite.exec('BEGIN');
  try {
    insertUser({
      id: 'u-demo-user',
      name: 'Demo Home Cook',
      email: demoEmail,
      role: 'user',
      createdAt: now,
    });
    insertUser({
      id: 'u-demo-donor',
      name: 'Community Donor',
      email: 'donor@freshguard.app',
      role: 'donor',
      createdAt: now,
    });

    const seedFoods: FoodItem[] = [
      {
        id: 'food-1',
        userEmail: demoEmail,
        name: 'Fresh Spinach',
        category: 'Vegetables',
        qty: 2,
        unit: 'bunch',
        location: 'Refrigerator',
        purchaseDate: addDaysIso(-2),
        expiryDate: addDaysIso(2),
        price: 50,
        lowStock: 1,
        status: 'active',
        updatedAt: now,
      },
      {
        id: 'food-2',
        userEmail: demoEmail,
        name: 'Organic Milk',
        category: 'Dairy',
        qty: 1,
        unit: 'litre',
        location: 'Refrigerator',
        purchaseDate: addDaysIso(-3),
        expiryDate: addDaysIso(1),
        price: 62,
        lowStock: 1,
        status: 'active',
        updatedAt: now,
      },
      {
        id: 'food-3',
        userEmail: demoEmail,
        name: 'Red Apples',
        category: 'Fruits',
        qty: 6,
        unit: 'pcs',
        location: 'Fruit Basket',
        purchaseDate: addDaysIso(-4),
        expiryDate: addDaysIso(12),
        price: 150,
        lowStock: 2,
        status: 'active',
        updatedAt: now,
      },
      {
        id: 'food-4',
        userEmail: demoEmail,
        name: 'Whole Wheat Bread',
        category: 'Bakery',
        qty: 1,
        unit: 'pack',
        location: 'Pantry',
        purchaseDate: addDaysIso(-5),
        expiryDate: addDaysIso(-1),
        price: 50,
        lowStock: 1,
        status: 'active',
        updatedAt: now,
      },
    ];
    for (const f of seedFoods) insertFood(f);

    insertHistoryEntry({
      id: 'hist-1',
      userEmail: demoEmail,
      userName: 'Demo Home Cook',
      action: 'food_added',
      title: 'Added Fresh Spinach',
      detail: `2 bunch · Refrigerator · Expires ${addDaysIso(2)}`,
      createdAt: now,
    });
    insertHistoryEntry({
      id: 'hist-2',
      userEmail: demoEmail,
      userName: 'Demo Home Cook',
      action: 'food_added',
      title: 'Added Organic Milk',
      detail: `1 litre · Refrigerator · Expires ${addDaysIso(1)}`,
      createdAt: now,
    });

    insertShoppingItem({
      id: 'shop-1',
      userEmail: demoEmail,
      name: 'Tomato',
      category: 'Vegetables',
      qty: 1,
      unit: 'kg',
      estimatedPrice: 35,
      checked: false,
      store: 'BigBasket',
      createdAt: now,
    });
    insertShoppingItem({
      id: 'shop-2',
      userEmail: demoEmail,
      name: 'Eggs',
      category: 'Other',
      qty: 1,
      unit: '6 pcs',
      estimatedPrice: 48,
      checked: false,
      store: 'Blinkit',
      createdAt: now,
    });

    insertFeedbackEntry({
      id: 'fb-1',
      userEmail: demoEmail,
      userName: 'Demo Home Cook',
      rating: 5,
      category: 'Overall experience',
      comment: 'Live sync between my phone in the grocery store and laptop at home makes pantry planning effortless.',
      createdAt: now,
    });

    insertVideoEntry({
      id: 'vid-starter-1',
      uploaderEmail: demoEmail,
      uploaderName: 'Demo Home Cook',
      title: 'Beginner 10-Minute Garlic Spinach Omelette',
      dishName: 'Spinach Omelette',
      difficulty: 'Beginner',
      durationMinutes: 10,
      ingredients: ['2 bunches Fresh Spinach', '3 Eggs', '1 Onion', '1 tbsp Cooking oil', 'Pinch of Salt'],
      description: 'Step-by-step guided omelette using expiring spinach. Upload your own cooking video above to guide beginners with interactive check-in questions.',
      videoUrl: '',
      steps: [
        {
          stepNumber: 1,
          title: 'Wash & chop spinach and onion',
          instruction: 'Rinse spinach leaves under cold water, shake dry, and chop roughly. Finely dice half an onion.',
          checkQuestion: 'Are the spinach leaves clean and mostly dry before hitting the pan?',
          quickAnswers: ['Yes, washed and drained', 'Still very wet', 'No onion on hand'],
          tip: 'Wet greens steam instead of sautéing; shake them well in a colander.',
        },
        {
          stepNumber: 2,
          title: 'Warm the pan & soften onions',
          instruction: 'Heat 1 tablespoon oil on medium heat for 45 seconds. Add chopped onion and stir for 2 minutes.',
          checkQuestion: 'How do your onions look and sound right now?',
          quickAnswers: ['Soft and sizzling gently', 'Browning too fast', 'Not sizzling at all'],
          tip: 'If onions brown fast, lower the flame immediately so they stay sweet.',
        },
        {
          stepNumber: 3,
          title: 'Wilt spinach & pour beaten eggs',
          instruction: 'Toss spinach into the pan for 60 seconds until shrunk. Whisk eggs with salt and pour evenly over the greens.',
          checkQuestion: 'Did the spinach shrink down and are the egg edges starting to set?',
          quickAnswers: ['Yes, edges look white', 'Spinach still bulky', 'Eggs sticking to pan'],
          tip: 'Tilt the pan gently so raw egg flows toward the edges.',
        },
        {
          stepNumber: 4,
          title: 'Fold & serve hot',
          instruction: 'Once the center looks softly set (not runny), fold in half with a spatula and slide onto a plate.',
          checkQuestion: 'Is the center firm enough to fold without breaking?',
          quickAnswers: ['Ready and folded!', 'Center still very liquid', 'Bottom getting dark'],
          tip: 'Turn off heat 20 seconds early—residual pan heat finishes cooking gently.',
        },
      ],
      createdAt: now,
    });
    sqlite.exec('COMMIT');
  } catch (err) {
    sqlite.exec('ROLLBACK');
    throw err;
  }
}

// --- Users ---
export function getUserById(id: string): StoredUser | null {
  const r = sqlite
    .prepare('SELECT id, name, email, role, password_hash, password_salt, created_at FROM users WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return r ? mapUser(r) : null;
}

export function getUserByEmail(email: string): StoredUser | null {
  const r = sqlite
    .prepare('SELECT id, name, email, role, password_hash, password_salt, created_at FROM users WHERE email = ?')
    .get(email.toLowerCase()) as Record<string, unknown> | undefined;
  return r ? mapUser(r) : null;
}

export function listUsers(): StoredUser[] {
  const rows = sqlite
    .prepare('SELECT id, name, email, role, password_hash, password_salt, created_at FROM users ORDER BY created_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapUser);
}

export function hasAnyAdmin(): boolean {
  const row = sqlite.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").get() as { cnt: number };
  return row.cnt > 0;
}

export function insertUser(u: StoredUser) {
  sqlite
    .prepare(
      'INSERT OR IGNORE INTO users (id, name, email, role, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(u.id, u.name, u.email.toLowerCase(), u.role, u.passwordHash ?? null, u.passwordSalt ?? null, u.createdAt);
}

function mapUser(r: Record<string, unknown>): StoredUser {
  return {
    id: String(r.id),
    name: String(r.name),
    email: String(r.email),
    role: r.role as User['role'],
    passwordHash: r.password_hash ? String(r.password_hash) : undefined,
    passwordSalt: r.password_salt ? String(r.password_salt) : undefined,
    createdAt: String(r.created_at),
  };
}

// --- Foods ---
export function listFoods(userEmail?: string): FoodItem[] {
  const rows = userEmail
    ? (sqlite.prepare('SELECT * FROM foods WHERE user_email = ? ORDER BY updated_at DESC').all(userEmail) as Array<Record<string, unknown>>)
    : (sqlite.prepare('SELECT * FROM foods ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>);
  return rows.map(mapFood);
}

export function getFoodById(id: string): FoodItem | null {
  const r = sqlite.prepare('SELECT * FROM foods WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return r ? mapFood(r) : null;
}

export function insertFood(f: FoodItem) {
  sqlite
    .prepare(
      `INSERT INTO foods (
        id, user_email, name, category, qty, unit, location, purchase_date, expiry_date,
        price, low_stock, status, barcode, brand, image_data, freshness_verdict, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      f.id,
      f.userEmail,
      f.name,
      f.category,
      f.qty,
      f.unit,
      f.location,
      f.purchaseDate,
      f.expiryDate,
      f.price,
      f.lowStock,
      f.status,
      f.barcode ?? null,
      f.brand ?? null,
      f.imageData ?? null,
      f.freshnessVerdict ?? null,
      f.updatedAt
    );
}

export function updateFoodRecord(f: FoodItem) {
  sqlite
    .prepare(
      `UPDATE foods SET
        name = ?, category = ?, qty = ?, unit = ?, location = ?,
        purchase_date = ?, expiry_date = ?, price = ?, low_stock = ?,
        status = ?, image_data = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      f.name,
      f.category,
      f.qty,
      f.unit,
      f.location,
      f.purchaseDate,
      f.expiryDate,
      f.price,
      f.lowStock,
      f.status,
      f.imageData ?? null,
      f.updatedAt,
      f.id
    );
}

export function deleteFoodById(id: string) {
  sqlite.prepare('DELETE FROM foods WHERE id = ?').run(id);
}

function mapFood(r: Record<string, unknown>): FoodItem {
  return {
    id: String(r.id),
    userEmail: String(r.user_email),
    name: String(r.name),
    category: String(r.category),
    qty: Number(r.qty),
    unit: String(r.unit),
    location: String(r.location),
    purchaseDate: String(r.purchase_date),
    expiryDate: String(r.expiry_date),
    price: Number(r.price),
    lowStock: Number(r.low_stock),
    status: r.status as FoodItem['status'],
    barcode: r.barcode ? String(r.barcode) : undefined,
    brand: r.brand ? String(r.brand) : undefined,
    imageData: r.image_data ? String(r.image_data) : undefined,
    freshnessVerdict: r.freshness_verdict ? String(r.freshness_verdict) : undefined,
    updatedAt: String(r.updated_at),
  };
}

// --- History ---
export function listHistory(userEmail?: string, limit = 200): HistoryEntry[] {
  const rows = userEmail
    ? (sqlite.prepare('SELECT * FROM history WHERE user_email = ? ORDER BY created_at DESC LIMIT ?').all(userEmail, limit) as Array<Record<string, unknown>>)
    : (sqlite.prepare('SELECT * FROM history ORDER BY created_at DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: String(r.id),
    userEmail: String(r.user_email),
    userName: String(r.user_name),
    action: r.action as HistoryEntry['action'],
    title: String(r.title),
    detail: String(r.detail),
    createdAt: String(r.created_at),
  }));
}

export function insertHistoryEntry(h: HistoryEntry) {
  sqlite
    .prepare('INSERT INTO history (id, user_email, user_name, action, title, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(h.id, h.userEmail, h.userName, h.action, h.title, h.detail, h.createdAt);
}

export function logHistory(user: StoredUser, action: HistoryEntry['action'], title: string, detail: string) {
  insertHistoryEntry({
    id: `hist-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    userEmail: user.email,
    userName: user.name,
    action,
    title: title.slice(0, 120),
    detail: detail.slice(0, 300),
    createdAt: new Date().toISOString(),
  });
}

// --- Shopping ---
export function listShopping(userEmail?: string): ShoppingItem[] {
  const rows = userEmail
    ? (sqlite.prepare('SELECT * FROM shopping WHERE user_email = ? ORDER BY created_at DESC').all(userEmail) as Array<Record<string, unknown>>)
    : (sqlite.prepare('SELECT * FROM shopping ORDER BY created_at DESC').all() as Array<Record<string, unknown>>);
  return rows.map(mapShopping);
}

export function getShoppingById(id: string): ShoppingItem | null {
  const r = sqlite.prepare('SELECT * FROM shopping WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return r ? mapShopping(r) : null;
}

export function insertShoppingItem(s: ShoppingItem) {
  sqlite
    .prepare(
      'INSERT INTO shopping (id, user_email, name, category, qty, unit, estimated_price, checked, store, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(s.id, s.userEmail, s.name, s.category, s.qty, s.unit, s.estimatedPrice, s.checked ? 1 : 0, s.store ?? null, s.createdAt);
}

export function updateShoppingRecord(id: string, checked: boolean, qty: number) {
  sqlite.prepare('UPDATE shopping SET checked = ?, qty = ? WHERE id = ?').run(checked ? 1 : 0, qty, id);
}

export function deleteShoppingById(id: string) {
  sqlite.prepare('DELETE FROM shopping WHERE id = ?').run(id);
}

function mapShopping(r: Record<string, unknown>): ShoppingItem {
  return {
    id: String(r.id),
    userEmail: String(r.user_email),
    name: String(r.name),
    category: String(r.category),
    qty: Number(r.qty),
    unit: String(r.unit),
    estimatedPrice: Number(r.estimated_price),
    checked: Boolean(r.checked),
    store: r.store ? String(r.store) : undefined,
    createdAt: String(r.created_at),
  };
}

// --- Feedback ---
export function listFeedback(): FeedbackEntry[] {
  const rows = sqlite.prepare('SELECT * FROM feedback ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    userEmail: String(r.user_email),
    userName: String(r.user_name),
    rating: Number(r.rating),
    category: String(r.category),
    comment: String(r.comment),
    createdAt: String(r.created_at),
  }));
}

export function insertFeedbackEntry(f: FeedbackEntry) {
  sqlite
    .prepare('INSERT INTO feedback (id, user_email, user_name, rating, category, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(f.id, f.userEmail, f.userName, f.rating, f.category, f.comment, f.createdAt);
}

// --- Donations ---
export function listDonations(): DonationEntry[] {
  const rows = sqlite.prepare('SELECT * FROM donations ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
  return rows.map(mapDonation);
}

export function getDonationById(id: string): DonationEntry | null {
  const r = sqlite.prepare('SELECT * FROM donations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return r ? mapDonation(r) : null;
}

export function insertDonationEntry(d: DonationEntry) {
  sqlite
    .prepare(
      'INSERT INTO donations (id, food_id, food_name, qty, unit, location, notes, donor_email, donor_name, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(d.id, d.foodId, d.foodName, d.qty, d.unit, d.location, d.notes, d.donorEmail, d.donorName, d.status, d.createdAt);
}

export function completeDonationById(id: string) {
  sqlite.prepare("UPDATE donations SET status = 'completed' WHERE id = ?").run(id);
}

function mapDonation(r: Record<string, unknown>): DonationEntry {
  return {
    id: String(r.id),
    foodId: String(r.food_id),
    foodName: String(r.food_name),
    qty: Number(r.qty),
    unit: String(r.unit),
    location: String(r.location),
    notes: String(r.notes || ''),
    donorEmail: String(r.donor_email),
    donorName: String(r.donor_name),
    status: r.status as DonationEntry['status'],
    createdAt: String(r.created_at),
  };
}

// --- Notifications ---
export function listNotifications(userEmail?: string): NotificationEntry[] {
  const rows = userEmail
    ? (sqlite.prepare('SELECT * FROM notifications WHERE user_email = ? ORDER BY created_at DESC LIMIT 100').all(userEmail) as Array<Record<string, unknown>>)
    : (sqlite.prepare('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100').all() as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: String(r.id),
    userEmail: String(r.user_email),
    type: r.type as NotificationEntry['type'],
    title: String(r.title),
    body: String(r.body),
    read: Boolean(r.is_read),
    previewUrl: r.preview_url ? String(r.preview_url) : undefined,
    createdAt: String(r.created_at),
  }));
}

export function insertNotificationEntry(n: NotificationEntry) {
  sqlite
    .prepare(
      'INSERT INTO notifications (id, user_email, type, title, body, is_read, preview_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(n.id, n.userEmail, n.type, n.title, n.body, n.read ? 1 : 0, n.previewUrl ?? null, n.createdAt);
}

export function markNotificationsReadForUser(userEmail?: string) {
  if (userEmail) {
    sqlite.prepare('UPDATE notifications SET is_read = 1 WHERE user_email = ?').run(userEmail);
  } else {
    sqlite.prepare('UPDATE notifications SET is_read = 1').run();
  }
}

// --- Cooking Videos ---
export function listVideos(): CookingVideo[] {
  const rows = sqlite.prepare('SELECT * FROM videos ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    uploaderEmail: String(r.uploader_email),
    uploaderName: String(r.uploader_name),
    title: String(r.title),
    dishName: String(r.dish_name),
    difficulty: r.difficulty as CookingVideo['difficulty'],
    durationMinutes: Number(r.duration_minutes),
    ingredients: JSON.parse(String(r.ingredients_json || '[]')),
    description: String(r.description || ''),
    videoUrl: String(r.video_url || ''),
    externalUrl: r.external_url ? String(r.external_url) : undefined,
    platform: r.platform ? String(r.platform) : undefined,
    viewsLabel: r.views_label ? String(r.views_label) : undefined,
    steps: JSON.parse(String(r.steps_json || '[]')),
    createdAt: String(r.created_at),
  }));
}

export function getVideoById(id: string): CookingVideo | null {
  const r = sqlite.prepare('SELECT * FROM videos WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: String(r.id),
    uploaderEmail: String(r.uploader_email),
    uploaderName: String(r.uploader_name),
    title: String(r.title),
    dishName: String(r.dish_name),
    difficulty: r.difficulty as CookingVideo['difficulty'],
    durationMinutes: Number(r.duration_minutes),
    ingredients: JSON.parse(String(r.ingredients_json || '[]')),
    description: String(r.description || ''),
    videoUrl: String(r.video_url || ''),
    externalUrl: r.external_url ? String(r.external_url) : undefined,
    platform: r.platform ? String(r.platform) : undefined,
    viewsLabel: r.views_label ? String(r.views_label) : undefined,
    steps: JSON.parse(String(r.steps_json || '[]')),
    createdAt: String(r.created_at),
  };
}

export function deleteVideoById(id: string) {
  sqlite.prepare('DELETE FROM videos WHERE id = ?').run(id);
}

export function updateVideoGuide(
  id: string,
  updates: { ingredients: string[]; description: string; steps: CookingStep[] }
) {
  sqlite
    .prepare('UPDATE videos SET ingredients_json = ?, description = ?, steps_json = ? WHERE id = ?')
    .run(JSON.stringify(updates.ingredients), updates.description, JSON.stringify(updates.steps), id);
}

export function insertVideoEntry(v: CookingVideo) {
  sqlite
    .prepare(
      `INSERT INTO videos (
        id, uploader_email, uploader_name, title, dish_name, difficulty,
        duration_minutes, ingredients_json, description, video_url,
        external_url, platform, views_label, steps_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      v.id,
      v.uploaderEmail,
      v.uploaderName,
      v.title,
      v.dishName,
      v.difficulty,
      v.durationMinutes,
      JSON.stringify(v.ingredients),
      v.description,
      v.videoUrl,
      v.externalUrl ?? null,
      v.platform ?? null,
      v.viewsLabel ?? null,
      JSON.stringify(v.steps),
      v.createdAt
    );
}

// --- Freshness Scans ---
export function listFreshnessScans(userEmail?: string, limit = 40): FreshnessScanRecord[] {
  const rows = userEmail
    ? (sqlite.prepare('SELECT * FROM freshness_scans WHERE user_email = ? ORDER BY created_at DESC LIMIT ?').all(userEmail, limit) as Array<Record<string, unknown>>)
    : (sqlite.prepare('SELECT * FROM freshness_scans ORDER BY created_at DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: String(r.id),
    userEmail: String(r.user_email),
    hintName: r.hint_name ? String(r.hint_name) : undefined,
    verdict: r.verdict as FreshnessScanRecord['verdict'],
    confidence: Number(r.confidence),
    itemGuess: String(r.item_guess),
    category: String(r.category),
    estimatedShelfDays: Number(r.estimated_shelf_days),
    signs: JSON.parse(String(r.signs_json || '[]')),
    storageAdvice: String(r.storage_advice),
    safetyNote: String(r.safety_note),
    createdAt: String(r.created_at),
  }));
}

export function getFreshnessScanById(id: string): FreshnessScanRecord | null {
  const r = sqlite.prepare('SELECT * FROM freshness_scans WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: String(r.id),
    userEmail: String(r.user_email),
    hintName: r.hint_name ? String(r.hint_name) : undefined,
    verdict: r.verdict as FreshnessScanRecord['verdict'],
    confidence: Number(r.confidence),
    itemGuess: String(r.item_guess),
    category: String(r.category),
    estimatedShelfDays: Number(r.estimated_shelf_days),
    signs: JSON.parse(String(r.signs_json || '[]')),
    storageAdvice: String(r.storage_advice),
    safetyNote: String(r.safety_note),
    createdAt: String(r.created_at),
  };
}

export function insertFreshnessScan(s: FreshnessScanRecord) {
  sqlite
    .prepare(
      `INSERT INTO freshness_scans (
        id, user_email, hint_name, verdict, confidence, item_guess, category,
        estimated_shelf_days, signs_json, storage_advice, safety_note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      s.id,
      s.userEmail,
      s.hintName ?? null,
      s.verdict,
      s.confidence,
      s.itemGuess,
      s.category,
      s.estimatedShelfDays,
      JSON.stringify(s.signs),
      s.storageAdvice,
      s.safetyNote,
      s.createdAt
    );
}

export function deleteFreshnessScanById(id: string) {
  sqlite.prepare('DELETE FROM freshness_scans WHERE id = ?').run(id);
}

// --- Barcode Scans ---
export function listBarcodeScans(userEmail?: string, limit = 40): BarcodeScanRecord[] {
  const rows = userEmail
    ? (sqlite.prepare('SELECT * FROM barcode_scans WHERE user_email = ? ORDER BY created_at DESC LIMIT ?').all(userEmail, limit) as Array<Record<string, unknown>>)
    : (sqlite.prepare('SELECT * FROM barcode_scans ORDER BY created_at DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: String(r.id),
    userEmail: String(r.user_email),
    barcode: String(r.barcode),
    found: Boolean(r.found),
    name: String(r.name || ''),
    brand: String(r.brand || ''),
    category: String(r.category || 'Other'),
    unit: String(r.unit || 'pack'),
    imageUrl: r.image_url ? String(r.image_url) : undefined,
    nutriScore: r.nutri_score ? String(r.nutri_score) : undefined,
    productUrl: r.product_url ? String(r.product_url) : undefined,
    storeLinks: JSON.parse(String(r.store_links_json || '[]')),
    suggestedShelfDays: Number(r.suggested_shelf_days || 30),
    source: String(r.source || ''),
    createdAt: String(r.created_at),
  }));
}

export function getBarcodeScanById(id: string): BarcodeScanRecord | null {
  const r = sqlite.prepare('SELECT * FROM barcode_scans WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: String(r.id),
    userEmail: String(r.user_email),
    barcode: String(r.barcode),
    found: Boolean(r.found),
    name: String(r.name || ''),
    brand: String(r.brand || ''),
    category: String(r.category || 'Other'),
    unit: String(r.unit || 'pack'),
    imageUrl: r.image_url ? String(r.image_url) : undefined,
    nutriScore: r.nutri_score ? String(r.nutri_score) : undefined,
    productUrl: r.product_url ? String(r.product_url) : undefined,
    storeLinks: JSON.parse(String(r.store_links_json || '[]')),
    suggestedShelfDays: Number(r.suggested_shelf_days || 30),
    source: String(r.source || ''),
    createdAt: String(r.created_at),
  };
}

export function insertBarcodeScan(b: BarcodeScanRecord) {
  sqlite
    .prepare(
      `INSERT INTO barcode_scans (
        id, user_email, barcode, found, name, brand, category, unit,
        image_url, nutri_score, product_url, store_links_json, suggested_shelf_days, source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      b.id,
      b.userEmail,
      b.barcode,
      b.found ? 1 : 0,
      b.name,
      b.brand,
      b.category,
      b.unit,
      b.imageUrl ?? null,
      b.nutriScore ?? null,
      b.productUrl ?? null,
      JSON.stringify(b.storeLinks),
      b.suggestedShelfDays,
      b.source,
      b.createdAt
    );
}

export function deleteBarcodeScanById(id: string) {
  sqlite.prepare('DELETE FROM barcode_scans WHERE id = ?').run(id);
}

// --- Cook Coach Logs ---
export function listCookCoachLogs(userEmail?: string, limit = 120): CookCoachLogEntry[] {
  const rows = userEmail
    ? (sqlite.prepare('SELECT * FROM cook_coach_logs WHERE user_email = ? ORDER BY created_at ASC LIMIT ?').all(userEmail, limit) as Array<Record<string, unknown>>)
    : (sqlite.prepare('SELECT * FROM cook_coach_logs ORDER BY created_at ASC LIMIT ?').all(limit) as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: String(r.id),
    userEmail: String(r.user_email),
    videoId: String(r.video_id),
    stepNumber: Number(r.step_number),
    sender: r.sender as 'user' | 'coach',
    text: String(r.text),
    followUpQuestion: r.follow_up_question ? String(r.follow_up_question) : undefined,
    quickReplies: r.quick_replies_json ? JSON.parse(String(r.quick_replies_json)) : undefined,
    createdAt: String(r.created_at),
  }));
}

export function insertCookCoachLog(entry: CookCoachLogEntry) {
  sqlite
    .prepare(
      `INSERT INTO cook_coach_logs (
        id, user_email, video_id, step_number, sender, text, follow_up_question, quick_replies_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.id,
      entry.userEmail,
      entry.videoId,
      entry.stepNumber,
      entry.sender,
      entry.text,
      entry.followUpQuestion ?? null,
      entry.quickReplies ? JSON.stringify(entry.quickReplies) : null,
      entry.createdAt
    );
}

export function clearCookCoachLogs(userEmail: string, videoId?: string) {
  if (videoId) {
    sqlite.prepare('DELETE FROM cook_coach_logs WHERE user_email = ? AND video_id = ?').run(userEmail, videoId);
  } else {
    sqlite.prepare('DELETE FROM cook_coach_logs WHERE user_email = ?').run(userEmail);
  }
}

// --- Email Logs ---
export function listEmailLogs(userEmail?: string, limit = 50): EmailLogEntry[] {
  const rows = userEmail
    ? (sqlite.prepare('SELECT * FROM email_logs WHERE user_email = ? ORDER BY created_at DESC LIMIT ?').all(userEmail, limit) as Array<Record<string, unknown>>)
    : (sqlite.prepare('SELECT * FROM email_logs ORDER BY created_at DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: String(r.id),
    userEmail: String(r.user_email),
    toEmail: String(r.to_email),
    subject: String(r.subject),
    body: String(r.body),
    mode: r.mode as EmailLogEntry['mode'],
    previewUrl: r.preview_url ? String(r.preview_url) : undefined,
    createdAt: String(r.created_at),
  }));
}

export function insertEmailLog(entry: EmailLogEntry) {
  sqlite
    .prepare(
      'INSERT INTO email_logs (id, user_email, to_email, subject, body, mode, preview_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(entry.id, entry.userEmail, entry.toEmail, entry.subject, entry.body, entry.mode, entry.previewUrl ?? null, entry.createdAt);
}

// --- Chat Assistant History ---
export function listChatMessages(userEmail: string, limit = 80): ChatMessage[] {
  const rows = sqlite
    .prepare('SELECT * FROM chat_messages WHERE user_email = ? ORDER BY created_at ASC LIMIT ?')
    .all(userEmail, limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    userEmail: String(r.user_email),
    role: r.role as 'user' | 'assistant',
    content: String(r.content),
    actionSummary: r.action_summary ? String(r.action_summary) : undefined,
    createdAt: String(r.created_at),
  }));
}

export function insertChatMessage(msg: ChatMessage) {
  sqlite
    .prepare('INSERT INTO chat_messages (id, user_email, role, content, action_summary, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(msg.id, msg.userEmail, msg.role, msg.content, msg.actionSummary ?? null, msg.createdAt);
}

export function clearChatMessages(userEmail: string) {
  sqlite.prepare('DELETE FROM chat_messages WHERE user_email = ?').run(userEmail);
}

export const ALLOWED_DB_TABLES = [
  'users',
  'foods',
  'freshness_scans',
  'barcode_scans',
  'videos',
  'cook_coach_logs',
  'shopping',
  'donations',
  'feedback',
  'notifications',
  'email_logs',
  'history',
  'chat_messages',
] as const;

export type AllowedDbTable = (typeof ALLOWED_DB_TABLES)[number];

export function queryDatabaseRecords(
  table: string,
  userEmail: string,
  isAdmin: boolean,
  limit = 25
): Array<Record<string, unknown>> {
  if (!ALLOWED_DB_TABLES.includes(table as AllowedDbTable)) {
    throw new Error('Invalid database table requested.');
  }
  const safeLimit = Math.min(100, Math.max(1, Math.round(limit)));
  switch (table as AllowedDbTable) {
    case 'users':
      return isAdmin
        ? (sqlite.prepare('SELECT id, name, email, role, created_at FROM users ORDER BY created_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>)
        : (sqlite.prepare('SELECT id, name, email, role, created_at FROM users WHERE email = ? LIMIT ?').all(userEmail, safeLimit) as Array<Record<string, unknown>>);
    case 'foods':
      return isAdmin
        ? (sqlite.prepare('SELECT id, user_email, name, category, qty, unit, location, expiry_date, status, updated_at FROM foods ORDER BY updated_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>)
        : (sqlite.prepare('SELECT id, name, category, qty, unit, location, expiry_date, status, updated_at FROM foods WHERE user_email = ? ORDER BY updated_at DESC LIMIT ?').all(userEmail, safeLimit) as Array<Record<string, unknown>>);
    case 'freshness_scans':
      return isAdmin
        ? (sqlite.prepare('SELECT id, user_email, item_guess, verdict, confidence, category, estimated_shelf_days, created_at FROM freshness_scans ORDER BY created_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>)
        : (sqlite.prepare('SELECT id, item_guess, verdict, confidence, category, estimated_shelf_days, created_at FROM freshness_scans WHERE user_email = ? ORDER BY created_at DESC LIMIT ?').all(userEmail, safeLimit) as Array<Record<string, unknown>>);
    case 'barcode_scans':
      return isAdmin
        ? (sqlite.prepare('SELECT id, user_email, barcode, name, brand, category, nutri_score, source, created_at FROM barcode_scans ORDER BY created_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>)
        : (sqlite.prepare('SELECT id, barcode, name, brand, category, nutri_score, source, created_at FROM barcode_scans WHERE user_email = ? ORDER BY created_at DESC LIMIT ?').all(userEmail, safeLimit) as Array<Record<string, unknown>>);
    case 'videos':
      return sqlite.prepare('SELECT id, title, dish_name, platform, difficulty, duration_minutes, uploader_name, created_at FROM videos ORDER BY created_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>;
    case 'cook_coach_logs':
      return isAdmin
        ? (sqlite.prepare('SELECT id, user_email, video_id, step_number, sender, text, created_at FROM cook_coach_logs ORDER BY created_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>)
        : (sqlite.prepare('SELECT id, video_id, step_number, sender, text, created_at FROM cook_coach_logs WHERE user_email = ? ORDER BY created_at DESC LIMIT ?').all(userEmail, safeLimit) as Array<Record<string, unknown>>);
    case 'shopping':
      return isAdmin
        ? (sqlite.prepare('SELECT id, user_email, name, category, qty, unit, estimated_price, checked, store, created_at FROM shopping ORDER BY created_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>)
        : (sqlite.prepare('SELECT id, name, category, qty, unit, estimated_price, checked, store, created_at FROM shopping WHERE user_email = ? ORDER BY created_at DESC LIMIT ?').all(userEmail, safeLimit) as Array<Record<string, unknown>>);
    case 'donations':
      return sqlite.prepare('SELECT id, food_name, qty, unit, location, donor_name, status, created_at FROM donations ORDER BY created_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>;
    case 'feedback':
      return sqlite.prepare('SELECT id, user_name, rating, category, comment, created_at FROM feedback ORDER BY created_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>;
    case 'notifications':
      return isAdmin
        ? (sqlite.prepare('SELECT id, user_email, type, title, is_read, created_at FROM notifications ORDER BY created_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>)
        : (sqlite.prepare('SELECT id, type, title, is_read, created_at FROM notifications WHERE user_email = ? ORDER BY created_at DESC LIMIT ?').all(userEmail, safeLimit) as Array<Record<string, unknown>>);
    case 'email_logs':
      return isAdmin
        ? (sqlite.prepare('SELECT id, user_email, to_email, subject, mode, created_at FROM email_logs ORDER BY created_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>)
        : (sqlite.prepare('SELECT id, to_email, subject, mode, created_at FROM email_logs WHERE user_email = ? ORDER BY created_at DESC LIMIT ?').all(userEmail, safeLimit) as Array<Record<string, unknown>>);
    case 'history':
      return isAdmin
        ? (sqlite.prepare('SELECT id, user_email, action, title, detail, created_at FROM history ORDER BY created_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>)
        : (sqlite.prepare('SELECT id, action, title, detail, created_at FROM history WHERE user_email = ? ORDER BY created_at DESC LIMIT ?').all(userEmail, safeLimit) as Array<Record<string, unknown>>);
    case 'chat_messages':
      return isAdmin
        ? (sqlite.prepare('SELECT id, user_email, role, content, action_summary, created_at FROM chat_messages ORDER BY created_at DESC LIMIT ?').all(safeLimit) as Array<Record<string, unknown>>)
        : (sqlite.prepare('SELECT id, role, content, action_summary, created_at FROM chat_messages WHERE user_email = ? ORDER BY created_at DESC LIMIT ?').all(userEmail, safeLimit) as Array<Record<string, unknown>>);
  }
}

// --- Database Inspector Stats ---
export function getDatabaseStats() {
  const counts: Record<string, number> = {};
  for (const t of ALLOWED_DB_TABLES) {
    const row = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM ${t}`).get() as { cnt: number };
    counts[t] = row.cnt;
  }

  let fileSizeBytes = 0;
  try {
    fileSizeBytes = fs.statSync(SQLITE_DB_PATH).size;
  } catch {
    fileSizeBytes = 0;
  }

  return {
    engine: 'SQLite (WAL Mode)',
    filePath: 'data/freshguard.db',
    fileSizeBytes,
    tables: counts,
  };
}

function countTableRows(table: AllowedDbTable): number {
  const row = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number };
  return row.cnt;
}

// Ensure every table across the 13-table relational database is populated cleanly on boot
function ensureAllTablesSeeded() {
  const demoEmail = 'user@freshguard.app';
  const donorEmail = 'donor@freshguard.app';
  const now = new Date().toISOString();

  const buildStores = (q: string) => {
    const enc = encodeURIComponent(q);
    return [
      { name: 'BigBasket', url: `https://www.bigbasket.com/ps/?q=${enc}`, note: 'Compare pack prices & fresh stock' },
      { name: 'Blinkit', url: `https://blinkit.com/s/?q=${enc}`, note: '10-minute instant delivery' },
      { name: 'Zepto', url: `https://www.zeptonow.com/search?query=${enc}`, note: 'Express grocery search' },
      { name: 'JioMart', url: `https://www.jiomart.com/search/${enc}`, note: 'Supermarket value packs' },
      { name: 'DMart Ready', url: `https://www.dmart.in/search?searchTerm=${enc}`, note: 'Daily pantry essentials' },
    ];
  };

  sqlite.exec('BEGIN');
  try {
    if (countTableRows('freshness_scans') === 0) {
      insertFreshnessScan({
        id: 'fscan-seed-1',
        userEmail: demoEmail,
        hintName: 'Fresh Spinach',
        verdict: 'Fresh',
        confidence: 94,
        itemGuess: 'Fresh Baby Spinach',
        category: 'Vegetables',
        estimatedShelfDays: 4,
        signs: ['Crisp dark green leaves', 'No yellowing or slimy edges', 'Firm dry stems'],
        storageAdvice: 'Wrap loosely in a dry paper towel inside a breathable refrigerator crisper bag.',
        safetyNote: 'Safe to cook or eat raw after rinsing under cold running water.',
        createdAt: now,
      });
      insertFreshnessScan({
        id: 'fscan-seed-2',
        userEmail: demoEmail,
        hintName: 'Roma Tomatoes',
        verdict: 'Use Soon',
        confidence: 88,
        itemGuess: 'Ripe Tomatoes',
        category: 'Vegetables',
        estimatedShelfDays: 2,
        signs: ['Deep red ripe skin', 'Slightly soft near stem', 'No mold spots visible'],
        storageAdvice: 'Keep stem-side down on the counter or cook into pasta sauce within 48 hours.',
        safetyNote: 'Best used cooked soon; discard if skin breaks with sour odor.',
        createdAt: now,
      });
    }

    if (countTableRows('barcode_scans') === 0) {
      insertBarcodeScan({
        id: 'bscan-seed-1',
        userEmail: demoEmail,
        barcode: '8901262010023',
        found: true,
        name: 'Amul pasteurised butter',
        brand: 'Amul',
        category: 'Dairy',
        unit: '100 g',
        nutriScore: 'E',
        productUrl: 'https://world.openfoodfacts.org/product/8901262010023',
        storeLinks: buildStores('Amul pasteurised butter'),
        suggestedShelfDays: 14,
        source: 'Open Food Facts Live',
        createdAt: now,
      });
      insertBarcodeScan({
        id: 'bscan-seed-2',
        userEmail: demoEmail,
        barcode: '3017620422003',
        found: true,
        name: 'Ferrero Nutella',
        brand: 'Ferrero',
        category: 'Junk Food',
        unit: '400 g',
        nutriScore: 'E',
        productUrl: 'https://world.openfoodfacts.org/product/3017620422003',
        storeLinks: buildStores('Ferrero Nutella'),
        suggestedShelfDays: 90,
        source: 'Open Food Facts Live',
        createdAt: now,
      });
      insertBarcodeScan({
        id: 'bscan-seed-3',
        userEmail: demoEmail,
        barcode: '8901491101837',
        found: true,
        name: 'Lays Classics Salted',
        brand: 'Lays',
        category: 'Junk Food',
        unit: '50 g',
        nutriScore: 'D',
        productUrl: 'https://world.openfoodfacts.org/product/8901491101837',
        storeLinks: buildStores('Lays Classics Salted'),
        suggestedShelfDays: 90,
        source: 'Open Food Facts Live',
        createdAt: now,
      });
    }

    if (countTableRows('cook_coach_logs') === 0) {
      insertCookCoachLog({
        id: 'ccl-seed-1',
        userEmail: demoEmail,
        videoId: 'vid-starter-1',
        stepNumber: 1,
        sender: 'user',
        text: 'Yes, washed and drained',
        createdAt: now,
      });
      insertCookCoachLog({
        id: 'ccl-seed-2',
        userEmail: demoEmail,
        videoId: 'vid-starter-1',
        stepNumber: 1,
        sender: 'coach',
        text: 'Great job! Dry leaves help your spinach wilt cleanly instead of turning watery in the pan. Next, warm 1 tablespoon of oil on medium heat.',
        followUpQuestion: 'Are you ready to heat the pan for Step 2?',
        quickReplies: ['Pan is ready', 'How much oil exactly?'],
        createdAt: now,
      });
    }

    if (countTableRows('donations') === 0) {
      insertDonationEntry({
        id: 'don-seed-1',
        foodId: 'food-3',
        foodName: 'Red Apples',
        qty: 4,
        unit: 'pcs',
        location: 'Community Fridge — Block B Lobby',
        notes: 'Crisp apples ready for pickup before 7 PM today.',
        donorEmail,
        donorName: 'Community Donor',
        status: 'available',
        createdAt: now,
      });
      insertDonationEntry({
        id: 'don-seed-2',
        foodId: 'food-4',
        foodName: 'Whole Wheat Bread',
        qty: 1,
        unit: 'pack',
        location: 'Neighborhood Pantry Counter',
        notes: 'Unopened loaf, great for toast or sandwiches.',
        donorEmail: demoEmail,
        donorName: 'Demo Home Cook',
        status: 'available',
        createdAt: now,
      });
    }

    if (countTableRows('notifications') === 0) {
      insertNotificationEntry({
        id: 'notif-seed-1',
        userEmail: demoEmail,
        type: 'expiry',
        title: 'Organic Milk expires tomorrow',
        body: '1 litre in Refrigerator expires in 1 day. Use for oatmeal, tea, or creamy pasta sauce.',
        read: false,
        createdAt: now,
      });
      insertNotificationEntry({
        id: 'notif-seed-2',
        userEmail: demoEmail,
        type: 'system',
        title: 'Live Database & Cross-Device Sync Ready',
        body: 'All 13 FreshGuard tables are active and synced between phone and laptop.',
        read: false,
        createdAt: now,
      });
    }

    if (countTableRows('email_logs') === 0) {
      insertEmailLog({
        id: 'eml-seed-1',
        userEmail: demoEmail,
        toEmail: demoEmail,
        subject: 'FreshGuard Expiry & Pantry Alert',
        body: 'Organic Milk (1 litre) expires in 1 day and Fresh Spinach (2 bunch) expires in 2 days.',
        mode: 'ethereal',
        createdAt: now,
      });
    }

    if (countTableRows('chat_messages') === 0) {
      insertChatMessage({
        id: 'chat-seed-1',
        userEmail: demoEmail,
        role: 'user',
        content: 'What should I cook tonight using items expiring soon?',
        createdAt: now,
      });
      insertChatMessage({
        id: 'chat-seed-2',
        userEmail: demoEmail,
        role: 'assistant',
        content:
          'You have Organic Milk (1 day left) and Fresh Spinach (2 days left). Try the Beginner 10-Minute Garlic Spinach Omelette in Cooking Videos—I can guide you step by step!',
        actionSummary: 'Checked expiring pantry items',
        createdAt: now,
      });
    }

    sqlite.exec('COMMIT');
  } catch (err) {
    sqlite.exec('ROLLBACK');
    console.warn('Database table fill check skipped:', err);
  }
}

bootstrapDatabase();
ensureAllTablesSeeded();
