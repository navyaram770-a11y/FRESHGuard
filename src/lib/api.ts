import type {
  AppSnapshot,
  BarcodeProduct,
  CookingStep,
  CookingVideo,
  DonationEntry,
  FeedbackEntry,
  FoodItem,
  FoodStatus,
  FreshnessAnalysis,
  ShoppingItem,
  User,
} from '../types';

let memoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (!(init.body instanceof FormData) && !headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function daysUntil(expiryDate: string): number {
  const today = new Date().toISOString().slice(0, 10);
  const diff = new Date(`${expiryDate}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime();
  return Math.ceil(diff / 86_400_000);
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDaysIso(days: number, baseDate?: string): string {
  const d = baseDate ? new Date(`${baseDate}T12:00:00`) : new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function freshnessBadge(expiryDate: string): { label: string; tone: 'fresh' | 'soon' | 'expired'; deltaText: string } {
  const d = daysUntil(expiryDate);
  if (d < 0) return { label: 'Expired', tone: 'expired', deltaText: `${Math.abs(d)}d ago` };
  if (d <= 7) return { label: 'Expiring soon', tone: 'soon', deltaText: d === 0 ? 'Today' : `${d}d left` };
  return { label: 'Fresh', tone: 'fresh', deltaText: `${d}d left` };
}

export const api = {
  authStatus: () => apiFetch<{ user: User | null; hasAdmin: boolean }>('/api/auth/status'),
  login: (email: string, password: string) =>
    apiFetch<{ user: User; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  register: (name: string, email: string, password: string, role: 'user' | 'donor') =>
    apiFetch<{ user: User; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password, role }),
    }),
  demoLogin: (role: 'user' | 'donor') =>
    apiFetch<{ user: User; token: string }>('/api/auth/demo', {
      method: 'POST',
      body: JSON.stringify({ role }),
    }),
  claimAdmin: (name: string, email: string, password: string) =>
    apiFetch<{ user: User; token: string }>('/api/auth/claim-admin', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    }),
  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  snapshot: () => apiFetch<AppSnapshot>('/api/snapshot'),

  createFood: (payload: Partial<FoodItem>) =>
    apiFetch<FoodItem>('/api/foods', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateFood: (id: string, payload: Partial<FoodItem> & { status?: FoodStatus }) =>
    apiFetch<FoodItem>(`/api/foods/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteFood: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/foods/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  addShoppingItem: (payload: Partial<ShoppingItem>) =>
    apiFetch<ShoppingItem>('/api/shopping', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateShoppingItem: (id: string, payload: { checked?: boolean; qty?: number }) =>
    apiFetch<ShoppingItem>(`/api/shopping/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteShoppingItem: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/shopping/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  submitFeedback: (rating: number, category: string, comment: string) =>
    apiFetch<FeedbackEntry>('/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ rating, category, comment }),
    }),

  createDonation: (foodId: string, qty: number, location: string, notes: string) =>
    apiFetch<DonationEntry>('/api/donations', {
      method: 'POST',
      body: JSON.stringify({ foodId, qty, location, notes }),
    }),
  completeDonation: (id: string) =>
    apiFetch<DonationEntry>(`/api/donations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'completed' }),
    }),

  markAllNotificationsRead: () =>
    apiFetch<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),

  sendEmailAlert: (toEmail: string, subject: string, customMessage: string) =>
    apiFetch<{
      ok: boolean;
      mode: 'smtp' | 'ethereal' | 'mailto';
      previewUrl?: string;
      mailtoUrl: string;
      deliveryNote: string;
    }>('/api/notifications/send-email', {
      method: 'POST',
      body: JSON.stringify({ toEmail, subject, customMessage }),
    }),

  lookupBarcode: (code: string) =>
    apiFetch<BarcodeProduct>(`/api/barcode/${encodeURIComponent(code)}`),

  readBarcodeFromImage: (imageData: string) =>
    apiFetch<{ found: boolean; barcode: string; itemGuess?: string }>('/api/barcode/read-image', {
      method: 'POST',
      body: JSON.stringify({ imageData }),
    }),

  analyzeFreshness: (imageData: string, hintName?: string) =>
    apiFetch<FreshnessAnalysis>('/api/ai/freshness', {
      method: 'POST',
      body: JSON.stringify({ imageData, hintName }),
    }),

  deleteFreshnessScan: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/freshness-scans/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  deleteBarcodeScan: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/barcode-scans/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  uploadCookingVideo: (formData: FormData) =>
    apiFetch<CookingVideo>('/api/videos', {
      method: 'POST',
      body: formData,
    }),

  deleteCookingVideo: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/videos/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  analyzeVideoWithGemini: (id: string) =>
    apiFetch<CookingVideo>(`/api/videos/${encodeURIComponent(id)}/analyze-live`, {
      method: 'POST',
    }),

  askCookCoach: (payload: {
    videoId?: string;
    dishName: string;
    currentStep: number;
    stepInstruction: string;
    stepQuestion: string;
    userMessage: string;
  }) =>
    apiFetch<{
      reply: string;
      readyForNextStep: boolean;
      followUpQuestion: string;
      quickReplies: string[];
    }>('/api/ai/cook-coach', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  clearCookLogs: (videoId: string) =>
    apiFetch<{ ok: boolean }>(`/api/cook-logs/${encodeURIComponent(videoId)}`, {
      method: 'DELETE',
    }),

  generatePantryRecipe: (ingredients: string[]) =>
    apiFetch<CookingVideo>('/api/ai/pantry-recipe', {
      method: 'POST',
      body: JSON.stringify({ ingredients }),
    }),

  sendChatMessage: (message: string) =>
    apiFetch<{
      message: import('../types').ChatMessage;
      spokenSummary: string;
      actionSummary?: string;
      navigateTo?: string;
      suggestedPrompts: string[];
    }>('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),

  clearChat: () =>
    apiFetch<{ ok: boolean }>('/api/ai/chat', {
      method: 'DELETE',
    }),

  transcribeAudio: (audioBase64: string, mimeType: string) =>
    apiFetch<{ text: string }>('/api/ai/transcribe', {
      method: 'POST',
      body: JSON.stringify({ audioBase64, mimeType }),
    }),

  speakText: (text: string) =>
    apiFetch<{ audioBase64: string; mimeType: string }>('/api/ai/speak', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),

  databaseStats: () =>
    apiFetch<import('../types').DatabaseStats>('/api/database/stats'),

  databaseRecords: (table: string, limit = 25) =>
    apiFetch<{ table: string; rows: Array<Record<string, unknown>> }>(
      `/api/database/records?table=${encodeURIComponent(table)}&limit=${limit}`
    ),

  askDatabaseGemini: (question: string) =>
    apiFetch<{ answer: string; tablesReferenced: string[]; highlights: string[] }>('/api/ai/database-query', {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  fetchViralVideos: (q: string, platform: string) =>
    apiFetch<{ videos: import('../types').ViralVideoResult[]; overviewText: string }>(
      `/api/videos/viral?q=${encodeURIComponent(q)}&platform=${encodeURIComponent(platform)}`
    ),

  importVideoFromLink: (payload: {
    externalUrl: string;
    title?: string;
    dishName?: string;
    creator?: string;
    viewsLabel?: string;
  }) =>
    apiFetch<CookingVideo>('/api/videos/from-link', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
