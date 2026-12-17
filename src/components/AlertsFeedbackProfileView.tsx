import React, { useEffect, useState } from 'react';
import {
  Mail,
  Bell,
  Star,
  Send,
  Copy,
  Check,
  ExternalLink,
  Smartphone,
  Shield,
  Database,
  Sparkles,
} from 'lucide-react';
import { api, daysUntil } from '../lib/api';
import type {
  DatabaseStats,
  EmailLogEntry,
  FeedbackEntry,
  FoodItem,
  NotificationEntry,
  User,
} from '../types';

interface AlertsFeedbackProps {
  mode: 'notifications' | 'feedback' | 'profile';
  currentUser: User;
  foods: FoodItem[];
  notifications: NotificationEntry[];
  emailLogs: EmailLogEntry[];
  feedback: FeedbackEntry[];
  allUsers?: User[];
  databaseStats?: DatabaseStats;
  smtpConfigured: boolean;
  appUrl: string;
  onMarkAllRead: () => Promise<void>;
  onSendEmail: (toEmail: string, subject: string, customMessage: string) => Promise<{
    previewUrl?: string;
    mailtoUrl: string;
    deliveryNote: string;
    mode: string;
  }>;
  onSubmitFeedback: (rating: number, category: string, comment: string) => Promise<void>;
}

export const AlertsFeedbackProfileView: React.FC<AlertsFeedbackProps> = ({
  mode,
  currentUser,
  foods,
  notifications,
  emailLogs,
  feedback,
  allUsers,
  databaseStats,
  smtpConfigured,
  appUrl,
  onMarkAllRead,
  onSendEmail,
  onSubmitFeedback,
}) => {
  // Email form
  const [toEmail, setToEmail] = useState(currentUser.email);
  const [emailSubject, setEmailSubject] = useState('FreshGuard Expiry & Pantry Alert');
  const [emailNote, setEmailNote] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailResult, setEmailResult] = useState<{
    previewUrl?: string;
    mailtoUrl: string;
    deliveryNote: string;
  } | null>(null);

  // Feedback form
  const [rating, setRating] = useState(5);
  const [fbCategory, setFbCategory] = useState('Overall experience');
  const [fbComment, setFbComment] = useState('');
  const [submittingFb, setSubmittingFb] = useState(false);

  // Profile share & Live Database Explorer
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [selectedTable, setSelectedTable] = useState<string>('foods');
  const [tableRows, setTableRows] = useState<Array<Record<string, unknown>>>([]);
  const [loadingTable, setLoadingTable] = useState(false);
  const [dbQuestion, setDbQuestion] = useState('');
  const [askingDbAi, setAskingDbAi] = useState(false);
  const [dbAiError, setDbAiError] = useState('');
  const [dbAiAnswer, setDbAiAnswer] = useState<{
    answer: string;
    tablesReferenced: string[];
    highlights: string[];
  } | null>(null);

  useEffect(() => {
    if (mode !== 'profile') return;
    let cancelled = false;
    setLoadingTable(true);
    api
      .databaseRecords(selectedTable, 25)
      .then((res) => {
        if (!cancelled) setTableRows(res.rows || []);
      })
      .catch(() => {
        if (!cancelled) setTableRows([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingTable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, selectedTable, databaseStats]);

  const enableBrowserPush = async () => {
    if (!('Notification' in window)) return;
    await Notification.requestPermission();
  };

  if (mode === 'notifications') {
    const urgent = foods
      .filter((f) => f.status === 'active' && daysUntil(f.expiryDate) <= 7)
      .sort((a, b) => daysUntil(a.expiryDate) - daysUntil(b.expiryDate));

    const handleSend = async (e: React.FormEvent) => {
      e.preventDefault();
      setSendingEmail(true);
      try {
        const res = await onSendEmail(toEmail, emailSubject, emailNote);
        setEmailResult(res);
      } finally {
        setSendingEmail(false);
      }
    };

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#14291E]">
              Notifications &amp; Email Alerts
            </h1>
            <p className="text-sm text-[#5A6D62] mt-1">
              Send real expiry digest emails and review live alerts across devices.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={enableBrowserPush}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D7E2DA] bg-white hover:bg-[#F3F7F4] text-sm font-semibold inline-flex items-center gap-2"
            >
              <Bell className="w-4 h-4 text-[#157A45]" />
              <span>Enable Browser Alerts</span>
            </button>
            <button
              type="button"
              onClick={onMarkAllRead}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D7E2DA] bg-white hover:bg-[#F3F7F4] text-sm font-semibold"
            >
              Mark All Read
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section className="lg:col-span-6 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-[#14291E] flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#157A45]" />
                <span>Send Email Notification</span>
              </h2>
              <span className="text-xs font-medium text-[#5A6D62]">
                {smtpConfigured ? 'SMTP Live' : 'Preview + Mail App Ready'}
              </span>
            </div>

            <form onSubmit={handleSend} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#31473B] mb-1">Recipient Email *</label>
                <input
                  type="email"
                  required
                  value={toEmail}
                  onChange={(e) => setToEmail(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#31473B] mb-1">Subject *</label>
                <input
                  type="text"
                  required
                  value={emailSubject}
                  onChange={(e) => setEmailSubject(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#31473B] mb-1">
                  Note (urgent expiring pantry items are attached automatically)
                </label>
                <textarea
                  rows={3}
                  value={emailNote}
                  onChange={(e) => setEmailNote(e.target.value)}
                  placeholder="Optional reminder for family or kitchen team..."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#D7E2DA] text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={sendingEmail}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60"
              >
                <Send className="w-4 h-4" />
                <span>{sendingEmail ? 'Sending Email...' : 'Send Email Alert'}</span>
              </button>
            </form>

            {emailResult && (
              <div className="p-3.5 rounded-lg bg-[#F3F8F5] border border-[#DCEAE0] text-xs space-y-2">
                <div className="font-semibold text-[#14291E]">{emailResult.deliveryNote}</div>
                <div className="flex flex-wrap gap-3">
                  {emailResult.previewUrl && (
                    <a
                      href={emailResult.previewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#157A45] font-semibold inline-flex items-center gap-1 hover:underline"
                    >
                      <span>View Rendered Email</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                  <a
                    href={emailResult.mailtoUrl}
                    className="text-[#14291E] font-semibold inline-flex items-center gap-1 hover:underline"
                  >
                    <span>Open Device Mail App</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            )}
          </section>

          <section className="lg:col-span-6 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-[#14291E]">
              Live Expiry &amp; Alert Log ({urgent.length + notifications.length})
            </h2>

            {urgent.length === 0 && notifications.length === 0 ? (
              <div className="py-10 text-center text-sm text-[#5A6D62]">No urgent alerts right now.</div>
            ) : (
              <ul className="divide-y divide-[#F0F4F1] max-h-[420px] overflow-y-auto">
                {urgent.map((f) => {
                  const d = daysUntil(f.expiryDate);
                  return (
                    <li key={`exp-${f.id}`} className="py-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-[#14291E]">{f.name}</div>
                        <div className="text-xs text-[#5A6D62]">
                          {f.qty} {f.unit} · {f.location}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-semibold tabular-nums ${
                          d < 0 ? 'text-[#DC2626]' : 'text-[#D97706]'
                        }`}
                      >
                        {d < 0 ? `Expired ${Math.abs(d)}d ago` : `Expires in ${d}d`}
                      </span>
                    </li>
                  );
                })}
                {notifications.map((n) => (
                  <li key={n.id} className="py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#14291E]">{n.title}</span>
                      <span className="text-[11px] font-mono text-[#6B7D72]">
                        {new Date(n.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-xs text-[#5A6D62] mt-1">{n.body}</p>
                    {n.previewUrl && (
                      <a
                        href={n.previewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-semibold text-[#157A45] hover:underline inline-flex items-center gap-1 mt-1"
                      >
                        <span>Open email preview</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-[#14291E]">
            Sent Email Database Log ({emailLogs.length})
          </h2>
          {emailLogs.length === 0 ? (
            <div className="py-6 text-center text-sm text-[#5A6D62]">
              No emails dispatched yet. Send an expiry alert above to record it in the database.
            </div>
          ) : (
            <ul className="divide-y divide-[#F0F4F1]">
              {emailLogs.map((eml) => (
                <li key={eml.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#14291E] truncate">
                      {eml.subject} → {eml.toEmail}
                    </div>
                    <div className="text-xs text-[#5A6D62] mt-0.5 line-clamp-1">{eml.body}</div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 text-xs font-mono text-[#6B7D72]">
                    <span className="uppercase">{eml.mode}</span>
                    <span>{new Date(eml.createdAt).toLocaleString()}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    );
  }

  if (mode === 'feedback') {
    const avg = feedback.length
      ? (feedback.reduce((sum, f) => sum + f.rating, 0) / feedback.length).toFixed(1)
      : '5.0';

    const handleFb = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!fbComment.trim()) return;
      setSubmittingFb(true);
      try {
        await onSubmitFeedback(rating, fbCategory, fbComment);
        setFbComment('');
        setRating(5);
      } finally {
        setSubmittingFb(false);
      }
    };

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#14291E]">
              Feedback &amp; Community Ratings
            </h1>
            <p className="text-sm text-[#5A6D62] mt-1">
              Rate your experience and view synced reviews from all devices.
            </p>
          </div>
          <div className="text-sm font-semibold text-[#14291E] tabular-nums">
            Average rating: <span className="font-display text-xl text-[#157A45]">{avg}</span> / 5 ({feedback.length} reviews)
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section className="lg:col-span-5 bg-white border border-[#E2EAE4] rounded-xl p-5">
            <h2 className="font-display text-base font-bold text-[#14291E] mb-3">
              Submit Your Rating
            </h2>
            <form onSubmit={handleFb} className="space-y-4">
              <div>
                <div className="text-xs font-semibold text-[#31473B] mb-2">Tap stars (1–5)</div>
                <div className="flex gap-2">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRating(star)}
                      aria-label={`${star} stars`}
                      className={`min-h-[44px] min-w-[44px] rounded-lg border flex items-center justify-center transition-colors ${
                        star <= rating
                          ? 'bg-[#FEF9C3] border-[#FACC15] text-[#CA8A04]'
                          : 'bg-white border-[#D7E2DA] text-[#9CA3AF]'
                      }`}
                    >
                      <Star className="w-5 h-5 fill-current" />
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Category</label>
                <select
                  value={fbCategory}
                  onChange={(e) => setFbCategory(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] text-sm bg-white"
                >
                  <option>Overall experience</option>
                  <option>AI freshness photo analyzer</option>
                  <option>Barcode scanner</option>
                  <option>Cooking videos &amp; step questions</option>
                  <option>Supermarket &amp; shopping list</option>
                  <option>Email notifications</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#31473B] mb-1.5">Your review *</label>
                <textarea
                  rows={4}
                  required
                  minLength={3}
                  value={fbComment}
                  onChange={(e) => setFbComment(e.target.value)}
                  placeholder="Share what helped you cook or reduce food waste..."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#D7E2DA] text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submittingFb}
                className="w-full min-h-[44px] px-4 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold"
              >
                {submittingFb ? 'Submitting...' : 'Submit Rating & Feedback'}
              </button>
            </form>
          </section>

          <section className="lg:col-span-7 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-[#14291E]">
              Recent Feedback ({feedback.length})
            </h2>
            {feedback.length === 0 ? (
              <div className="py-10 text-center text-sm text-[#5A6D62]">No reviews submitted yet.</div>
            ) : (
              <ul className="divide-y divide-[#F0F4F1]">
                {feedback.map((f) => (
                  <li key={f.id} className="py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-sm text-[#14291E]">
                        {f.userName} · <span className="text-[#5A6D62] font-normal">{f.category}</span>
                      </div>
                      <div className="flex items-center gap-1 text-[#CA8A04]">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star
                            key={i}
                            className={`w-3.5 h-3.5 ${i < f.rating ? 'fill-current' : 'text-[#D1D5DB]'}`}
                          />
                        ))}
                      </div>
                    </div>
                    <p className="text-sm text-[#31473B] mt-1.5 leading-relaxed">{f.comment}</p>
                    <div className="text-xs font-mono text-[#7D8E84] mt-1.5">
                      {new Date(f.createdAt).toLocaleString()}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    );
  }

  // Profile + Live Phone/Laptop URL + Admin View
  const copyLiveUrl = async () => {
    await navigator.clipboard?.writeText(appUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#14291E]">
          My Profile &amp; Cross-Device Sync
        </h1>
        <p className="text-sm text-[#5A6D62] mt-1">
          Open the exact same live FreshGuard webpage on your phone and laptop simultaneously.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-xl bg-[#EAF5EE] text-[#157A45] font-display text-2xl font-bold flex items-center justify-center">
              {currentUser.name[0]?.toUpperCase() || 'U'}
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-[#14291E]">{currentUser.name}</h2>
              <div className="text-sm text-[#5A6D62]">{currentUser.email}</div>
              <div className="text-xs font-semibold text-[#157A45] uppercase mt-1">
                {currentUser.role} account
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-[#EDF2EE] space-y-2 text-xs text-[#4A5D52]">
            <div>
              <strong className="text-[#14291E]">Real-time sync:</strong> Changes saved on one device stream automatically to all open browser sessions.
            </div>
            <div>
              <strong className="text-[#14291E]">Email delivery:</strong>{' '}
              {smtpConfigured ? 'Live SMTP active' : 'Preview mode (add SMTP secrets for direct inbox delivery)'}
            </div>
          </div>
        </section>

        <section className="lg:col-span-7 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-[#157A45]" />
            <h2 className="font-display text-base font-bold text-[#14291E]">
              Use on Phone &amp; Laptop Together
            </h2>
          </div>
          <p className="text-sm text-[#5A6D62]">
            Open this live website link on your mobile browser and sign in with <span className="font-mono text-[#14291E]">{currentUser.email}</span> to sync camera scans, shopping lists, and cooking videos in real time.
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              readOnly
              value={appUrl}
              className="flex-1 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] bg-[#F8FAF8] text-xs font-mono text-[#14291E]"
            />
            <button
              type="button"
              onClick={copyLiveUrl}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shrink-0"
            >
              {copiedUrl ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedUrl ? 'Copied Link' : 'Copy Live URL'}</span>
            </button>
          </div>
        </section>
      </div>

      {databaseStats && (
        <section className="bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-[#157A45]" />
              <h2 className="font-display text-base font-bold text-[#14291E]">
                Full Live Relational Database ({Object.keys(databaseStats.tables).length} Tables)
              </h2>
            </div>
            <div className="text-xs font-mono text-[#5A6D62] tabular-nums">
              {databaseStats.engine} · {databaseStats.filePath} ·{' '}
              {(databaseStats.fileSizeBytes / 1024).toFixed(1)} KB
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2.5">
            {Object.entries(databaseStats.tables).map(([tableName, rowCount]) => {
              const active = selectedTable === tableName;
              return (
                <button
                  key={tableName}
                  type="button"
                  onClick={() => setSelectedTable(tableName)}
                  className={`p-3 rounded-lg border text-left transition-colors ${
                    active
                      ? 'bg-[#EAF5EE] border-[#157A45]'
                      : 'bg-[#F6F8F6] border-[#E8EFEA] hover:border-[#BFD4C5]'
                  }`}
                >
                  <div className="text-xs font-mono text-[#5A6D62] truncate">{tableName}</div>
                  <div className="font-display text-xl font-bold text-[#14291E] tabular-nums mt-1">
                    {rowCount}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Live Gemini AI Query Across All 13 Databases */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!dbQuestion.trim() || askingDbAi) return;
              setDbAiError('');
              setAskingDbAi(true);
              try {
                const res = await api.askDatabaseGemini(dbQuestion.trim());
                setDbAiAnswer(res);
              } catch (err) {
                setDbAiError(err instanceof Error ? err.message : 'Database AI query failed.');
              } finally {
                setAskingDbAi(false);
              }
            }}
            className="pt-3 border-t border-[#EDF2EE] space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-[#14291E]">
              <Sparkles className="w-4 h-4 text-[#157A45]" />
              <span>Ask Gemini AI Live Across All 13 Databases</span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={dbQuestion}
                onChange={(e) => setDbQuestion(e.target.value)}
                placeholder="Ask e.g. 'Summarize expiring pantry items, uploaded videos, and recent scans'..."
                className="flex-1 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
              />
              <button
                type="submit"
                disabled={askingDbAi || !dbQuestion.trim()}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-60"
              >
                <Sparkles className="w-4 h-4" />
                <span>{askingDbAi ? 'Querying Live DB...' : 'Ask Gemini AI'}</span>
              </button>
            </div>
            {dbAiError && (
              <div className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
                {dbAiError}
              </div>
            )}
            {dbAiAnswer && (
              <div className="p-3.5 rounded-lg bg-[#EAF5EE] border border-[#C6E4D1] space-y-2 text-xs">
                <div className="text-sm text-[#14291E] leading-relaxed">{dbAiAnswer.answer}</div>
                {dbAiAnswer.highlights.length > 0 && (
                  <ul className="list-disc pl-5 text-[#31473B] space-y-0.5">
                    {dbAiAnswer.highlights.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                )}
                {dbAiAnswer.tablesReferenced.length > 0 && (
                  <div className="font-mono text-[11px] text-[#157A45]">
                    Tables queried: {dbAiAnswer.tablesReferenced.join(', ')}
                  </div>
                )}
              </div>
            )}
          </form>

          <div className="pt-3 border-t border-[#EDF2EE] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-mono font-semibold text-[#14291E]">
                TABLE: {selectedTable} ({tableRows.length} rows shown)
              </h3>
              {loadingTable && <span className="text-xs text-[#5A6D62]">Loading rows...</span>}
            </div>

            {tableRows.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#5A6D62] bg-[#FAFDFB] rounded-lg border border-[#EDF2EE]">
                No records in <span className="font-mono">{selectedTable}</span> for this account yet.
              </div>
            ) : (
              <div className="overflow-x-auto border border-[#E2EAE4] rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F6F8F6] text-[#4A5D52] border-b border-[#E2EAE4]">
                      {Object.keys(tableRows[0]).map((col) => (
                        <th key={col} className="py-2 px-3 font-mono font-semibold whitespace-nowrap">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F4F1]">
                    {tableRows.map((row, idx) => (
                      <tr key={String(row.id || idx)} className="hover:bg-[#FAFDFB]">
                        {Object.keys(tableRows[0]).map((col) => (
                          <td key={col} className="py-2 px-3 text-[#14291E] max-w-[240px] truncate">
                            {row[col] === null || row[col] === undefined ? '—' : String(row[col])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {currentUser.role === 'admin' && allUsers && (
        <section className="bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#157A45]" />
            <h2 className="font-display text-base font-bold text-[#14291E]">
              Administrator User Directory ({allUsers.length})
            </h2>
          </div>
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="text-xs text-[#6B7D72] border-b border-[#EDF2EE]">
                  <th className="py-2.5 font-semibold">Name</th>
                  <th className="py-2.5 font-semibold">Email</th>
                  <th className="py-2.5 font-semibold">Role</th>
                  <th className="py-2.5 font-semibold">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F4F1]">
                {allUsers.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-3 font-medium text-[#14291E]">{u.name}</td>
                    <td className="py-2.5 pr-3 text-[#4A5D52]">{u.email}</td>
                    <td className="py-2.5 pr-3 text-xs uppercase font-semibold text-[#157A45]">{u.role}</td>
                    <td className="py-2.5 font-mono text-xs text-[#6B7D72]">
                      {new Date(u.createdAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
