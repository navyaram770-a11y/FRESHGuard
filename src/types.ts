export type UserRole = 'user' | 'donor' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export type FoodStatus = 'active' | 'consumed' | 'wasted' | 'donated';

export interface FoodItem {
  id: string;
  userEmail: string;
  name: string;
  category: string;
  qty: number;
  unit: string;
  location: string;
  purchaseDate: string;
  expiryDate: string;
  price: number;
  lowStock: number;
  status: FoodStatus;
  barcode?: string;
  brand?: string;
  imageData?: string;
  freshnessVerdict?: string;
  updatedAt: string;
}

export interface HistoryEntry {
  id: string;
  userEmail: string;
  userName: string;
  action:
    | 'food_added'
    | 'food_updated'
    | 'food_status'
    | 'food_deleted'
    | 'barcode_scanned'
    | 'freshness_checked'
    | 'email_sent'
    | 'video_uploaded'
    | 'shopping_added'
    | 'donation_created'
    | 'feedback_submitted';
  title: string;
  detail: string;
  createdAt: string;
}

export interface ShoppingItem {
  id: string;
  userEmail: string;
  name: string;
  category: string;
  qty: number;
  unit: string;
  estimatedPrice: number;
  checked: boolean;
  store?: string;
  createdAt: string;
}

export interface FeedbackEntry {
  id: string;
  userEmail: string;
  userName: string;
  rating: number;
  category: string;
  comment: string;
  createdAt: string;
}

export interface DonationEntry {
  id: string;
  foodId: string;
  foodName: string;
  qty: number;
  unit: string;
  location: string;
  notes: string;
  donorEmail: string;
  donorName: string;
  status: 'available' | 'completed';
  createdAt: string;
}

export interface NotificationEntry {
  id: string;
  userEmail: string;
  type: 'expiry' | 'lowstock' | 'email' | 'feedback' | 'system';
  title: string;
  body: string;
  read: boolean;
  previewUrl?: string;
  createdAt: string;
}

export interface CookingStep {
  stepNumber: number;
  title: string;
  instruction: string;
  checkQuestion: string;
  quickAnswers: string[];
  tip: string;
}

export interface CookingVideo {
  id: string;
  uploaderEmail: string;
  uploaderName: string;
  title: string;
  dishName: string;
  difficulty: 'Beginner' | 'Easy' | 'Intermediate';
  durationMinutes: number;
  ingredients: string[];
  description: string;
  videoUrl: string;
  externalUrl?: string;
  platform?: string;
  viewsLabel?: string;
  steps: CookingStep[];
  createdAt: string;
}

export interface ViralVideoResult {
  title: string;
  dishName: string;
  platform: string;
  url: string;
  creator: string;
  viewsNote: string;
  summary: string;
  thumbnailUrl?: string;
}

export interface FreshnessAnalysis {
  verdict: 'Fresh' | 'Use Soon' | 'Spoiled' | 'Uncertain';
  confidence: number;
  itemGuess: string;
  category: string;
  estimatedShelfDays: number;
  signs: string[];
  storageAdvice: string;
  safetyNote: string;
}

export interface BarcodeStoreLink {
  name: string;
  url: string;
  note: string;
}

export interface BarcodeProduct {
  found: boolean;
  barcode: string;
  name: string;
  brand: string;
  category: string;
  unit: string;
  qty: number;
  ingredients?: string;
  imageUrl?: string;
  nutriScore?: string;
  productUrl?: string;
  storeLinks: BarcodeStoreLink[];
  suggestedShelfDays: number;
  source: string;
}

export interface FreshnessScanRecord {
  id: string;
  userEmail: string;
  hintName?: string;
  verdict: FreshnessAnalysis['verdict'];
  confidence: number;
  itemGuess: string;
  category: string;
  estimatedShelfDays: number;
  signs: string[];
  storageAdvice: string;
  safetyNote: string;
  createdAt: string;
}

export interface BarcodeScanRecord {
  id: string;
  userEmail: string;
  barcode: string;
  found: boolean;
  name: string;
  brand: string;
  category: string;
  unit: string;
  imageUrl?: string;
  nutriScore?: string;
  productUrl?: string;
  storeLinks: BarcodeStoreLink[];
  suggestedShelfDays: number;
  source: string;
  createdAt: string;
}

export interface CookCoachLogEntry {
  id: string;
  userEmail: string;
  videoId: string;
  stepNumber: number;
  sender: 'user' | 'coach';
  text: string;
  followUpQuestion?: string;
  quickReplies?: string[];
  createdAt: string;
}

export interface EmailLogEntry {
  id: string;
  userEmail: string;
  toEmail: string;
  subject: string;
  body: string;
  mode: 'smtp' | 'ethereal' | 'mailto';
  previewUrl?: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  userEmail: string;
  role: 'user' | 'assistant';
  content: string;
  actionSummary?: string;
  createdAt: string;
}

export interface DatabaseStats {
  engine: string;
  filePath: string;
  fileSizeBytes: number;
  tables: Record<string, number>;
}

export interface AppSnapshot {
  foods: FoodItem[];
  history: HistoryEntry[];
  shopping: ShoppingItem[];
  feedback: FeedbackEntry[];
  donations: DonationEntry[];
  notifications: NotificationEntry[];
  videos: CookingVideo[];
  freshnessScans: FreshnessScanRecord[];
  barcodeScans: BarcodeScanRecord[];
  cookCoachLogs: CookCoachLogEntry[];
  emailLogs: EmailLogEntry[];
  chatMessages: ChatMessage[];
  databaseStats: DatabaseStats;
  users?: User[];
  smtpConfigured: boolean;
  appUrl: string;
}
