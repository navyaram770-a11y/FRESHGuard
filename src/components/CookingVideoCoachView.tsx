import React, { useEffect, useState } from 'react';
import {
  Video,
  Upload,
  Volume2,
  VolumeX,
  ChevronLeft,
  ChevronRight,
  Send,
  Sparkles,
  CheckCircle2,
  Clock,
  ChefHat,
  TrendingUp,
  ExternalLink,
  Link2,
  Search,
  Globe,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  CookCoachLogEntry,
  CookingStep,
  CookingVideo,
  FoodItem,
  User,
  ViralVideoResult,
} from '../types';

interface CookingCoachProps {
  videos: CookingVideo[];
  foods: FoodItem[];
  cookCoachLogs: CookCoachLogEntry[];
  currentUser: User;
  onRefresh: () => Promise<void>;
  onVideoUploaded: (video: CookingVideo) => void;
  onVideoDeleted: (id: string) => Promise<void>;
}

function safeHttpUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function extractYouTubeEmbedId(raw?: string): string | null {
  const safe = safeHttpUrl(raw);
  if (!safe) return null;
  try {
    const u = new URL(safe);
    const host = u.hostname.toLowerCase();
    let candidate = '';
    if (host === 'youtu.be') {
      candidate = u.pathname.split('/').filter(Boolean)[0] || '';
    } else if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com'
    ) {
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') {
        candidate = parts[1] || '';
      } else {
        candidate = u.searchParams.get('v') || '';
      }
    }
    return /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

const PLATFORM_OPTIONS = [
  { id: 'all', label: 'All Social' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'tiktok', label: 'TikTok' },
] as const;

const QUICK_TRENDS = ['Pasta', 'Paneer', 'Chicken', 'Biryani', 'Noodles', 'Soup'] as const;

export const CookingVideoCoachView: React.FC<CookingCoachProps> = ({
  videos,
  foods,
  cookCoachLogs,
  currentUser,
  onRefresh,
  onVideoUploaded,
  onVideoDeleted,
}) => {
  const [selectedVideo, setSelectedVideo] = useState<CookingVideo | null>(videos[0] || null);
  const [showUpload, setShowUpload] = useState(false);
  const [showViralFinder, setShowViralFinder] = useState(true);

  // Viral social video discovery state
  const [viralQuery, setViralQuery] = useState('');
  const [viralPlatform, setViralPlatform] = useState<'all' | 'youtube' | 'instagram' | 'tiktok'>('all');
  const [fetchingViral, setFetchingViral] = useState(false);
  const [viralResults, setViralResults] = useState<ViralVideoResult[]>([]);
  const [viralOverview, setViralOverview] = useState('');
  const [viralError, setViralError] = useState('');
  const [importingUrl, setImportingUrl] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [analyzingVideoId, setAnalyzingVideoId] = useState<string | null>(null);

  // Direct link paste form
  const [pasteUrl, setPasteUrl] = useState('');
  const [pasteDishName, setPasteDishName] = useState('');
  const [pastingLink, setPastingLink] = useState(false);

  // Upload form
  const [title, setTitle] = useState('');
  const [dishName, setDishName] = useState('');
  const [difficulty, setDifficulty] = useState<'Beginner' | 'Easy' | 'Intermediate'>('Beginner');
  const [durationMinutes, setDurationMinutes] = useState('15');
  const [ingredientsText, setIngredientsText] = useState('');
  const [description, setDescription] = useState('');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');

  // Interactive step coach state
  const [stepIdx, setStepIdx] = useState(0);
  const [questionInput, setQuestionInput] = useState('');
  const [askingCoach, setAskingCoach] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [generatingPantry, setGeneratingPantry] = useState(false);
  const [coachError, setCoachError] = useState('');

  useEffect(() => {
    if (!selectedVideo && videos.length > 0) {
      setSelectedVideo(videos[0]);
    } else if (selectedVideo && !selectedVideo.id.startsWith('pantry-guide-')) {
      const stillExists = videos.find((v) => v.id === selectedVideo.id);
      if (!stillExists) {
        setSelectedVideo(videos[0] || null);
      }
    }
  }, [videos, selectedVideo]);

  useEffect(() => {
    return () => {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const loadViral = async (queryOverride?: string, platformOverride?: 'all' | 'youtube' | 'instagram' | 'tiktok') => {
    const q = queryOverride !== undefined ? queryOverride : viralQuery;
    const plat = platformOverride !== undefined ? platformOverride : viralPlatform;
    setViralError('');
    setFetchingViral(true);
    try {
      const res = await api.fetchViralVideos(q.trim(), plat);
      setViralResults(res.videos || []);
      setViralOverview(res.overviewText || '');
      if (!res.videos?.length && !res.overviewText) {
        setViralError('No live social links matched that query. Try a broader dish name or paste a link below.');
      }
    } catch (err) {
      setViralError(err instanceof Error ? err.message : 'Could not fetch viral cooking videos right now.');
    } finally {
      setFetchingViral(false);
    }
  };

  // Auto-load live cooking videos once when the screen mounts
  useEffect(() => {
    loadViral('', 'all');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectGuide = (v: CookingVideo) => {
    setSelectedVideo(v);
    setStepIdx(0);
    setCoachError('');
  };

  const currentSteps: CookingStep[] = selectedVideo?.steps || [];
  const activeStep = currentSteps[stepIdx] || null;
  const coachLog = selectedVideo && activeStep
    ? cookCoachLogs.filter(
        (l) => l.videoId === selectedVideo.id && l.stepNumber === activeStep.stepNumber
      )
    : [];

  const speakText = (text: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    if (speaking) {
      setSpeaking(false);
      return;
    }
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.96;
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  const handleFetchViral = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    await loadViral();
  };

  const handleImportViralResult = async (item: ViralVideoResult) => {
    const safeUrl = safeHttpUrl(item.url);
    if (!safeUrl) {
      setViralError('This link has an unsupported URL scheme.');
      return;
    }
    setViralError('');
    setImportingUrl(item.url);
    try {
      const imported = await api.importVideoFromLink({
        externalUrl: safeUrl,
        title: item.title,
        dishName: item.dishName,
        creator: item.creator,
        viewsLabel: item.viewsNote,
      });
      onVideoUploaded(imported);
      selectGuide(imported);
    } catch (err) {
      setViralError(err instanceof Error ? err.message : 'Could not import viral video link.');
    } finally {
      setImportingUrl(null);
    }
  };

  const handlePasteLinkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const safeUrl = safeHttpUrl(pasteUrl);
    if (!safeUrl) {
      setViralError('Please paste a valid https:// YouTube, Instagram, or TikTok cooking video URL.');
      return;
    }
    setViralError('');
    setPastingLink(true);
    try {
      const imported = await api.importVideoFromLink({
        externalUrl: safeUrl,
        dishName: pasteDishName.trim() || undefined,
        viewsLabel: 'Direct Social Link',
      });
      onVideoUploaded(imported);
      selectGuide(imported);
      setPasteUrl('');
      setPasteDishName('');
    } catch (err) {
      setViralError(err instanceof Error ? err.message : 'Failed to import social video link.');
    } finally {
      setPastingLink(false);
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError('');
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('title', title.trim());
      fd.append('dishName', (dishName || title).trim());
      fd.append('difficulty', difficulty);
      fd.append('durationMinutes', durationMinutes);
      fd.append('ingredients', ingredientsText);
      fd.append('description', description);
      if (videoFile) {
        fd.append('video', videoFile);
      }
      const created = await api.uploadCookingVideo(fd);
      onVideoUploaded(created);
      selectGuide(created);
      setShowUpload(false);
      setTitle('');
      setDishName('');
      setIngredientsText('');
      setDescription('');
      setVideoFile(null);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed uploading cooking video.');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteGuide = async (vid: CookingVideo) => {
    setDeletingId(vid.id);
    try {
      await onVideoDeleted(vid.id);
    } finally {
      setDeletingId(null);
    }
  };

  const handleAnalyzeSelectedVideo = async (vid: CookingVideo) => {
    setCoachError('');
    setAnalyzingVideoId(vid.id);
    try {
      const updated = await api.analyzeVideoWithGemini(vid.id);
      setSelectedVideo(updated);
      setStepIdx(0);
      await onRefresh();
    } catch (err) {
      setCoachError(err instanceof Error ? err.message : 'Could not analyze video with Gemini right now.');
    } finally {
      setAnalyzingVideoId(null);
    }
  };

  const handleAskCoach = async (userMessage: string) => {
    if (!selectedVideo || !activeStep || !userMessage.trim()) return;
    setCoachError('');
    setAskingCoach(true);
    const cleanMsg = userMessage.trim();
    setQuestionInput('');

    try {
      await api.askCookCoach({
        videoId: selectedVideo.id,
        dishName: selectedVideo.dishName,
        currentStep: activeStep.stepNumber,
        stepInstruction: activeStep.instruction,
        stepQuestion: activeStep.checkQuestion,
        userMessage: cleanMsg,
      });
      await onRefresh();
    } catch (err) {
      setCoachError(err instanceof Error ? err.message : 'Cooking coach could not respond.');
    } finally {
      setAskingCoach(false);
    }
  };

  const handlePantryRecipe = async () => {
    setGeneratingPantry(true);
    setCoachError('');
    try {
      const activeNames = foods.filter((f) => f.status === 'active').map((f) => f.name);
      const savedGuide = await api.generatePantryRecipe(activeNames);
      onVideoUploaded(savedGuide);
      selectGuide(savedGuide);
    } catch (err) {
      setCoachError(err instanceof Error ? err.message : 'Could not generate pantry recipe.');
    } finally {
      setGeneratingPantry(false);
    }
  };

  const activeSafeExternalUrl = safeHttpUrl(selectedVideo?.externalUrl);
  const activeYouTubeId = extractYouTubeEmbedId(selectedVideo?.externalUrl);
  const canDeleteSelected =
    selectedVideo &&
    !selectedVideo.id.startsWith('pantry-guide-') &&
    selectedVideo.id !== 'vid-starter-1' &&
    (selectedVideo.uploaderEmail === currentUser.email || currentUser.role === 'admin');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#14291E]">
            Cooking Videos &amp; Step-by-Step Question Coach
          </h1>
          <p className="text-sm text-[#5A6D62] mt-1">
            Fetch live viral cooking videos, paste any YouTube, Instagram Reel, or TikTok recipe link, or upload your own video with beginner step-by-step check-in questions.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowViralFinder((v) => !v)}
            className={`min-h-[44px] px-4 py-2 rounded-lg border text-sm font-semibold inline-flex items-center gap-2 ${
              showViralFinder
                ? 'border-[#157A45] bg-[#EAF5EE] text-[#157A45]'
                : 'border-[#D7E2DA] bg-white hover:bg-[#F3F7F4] text-[#14291E]'
            }`}
          >
            <TrendingUp className="w-4 h-4" />
            <span>{showViralFinder ? 'Hide Viral Finder' : 'Viral Social Videos'}</span>
          </button>
          <button
            type="button"
            disabled={generatingPantry}
            onClick={handlePantryRecipe}
            className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D7E2DA] bg-white hover:bg-[#F3F7F4] text-sm font-semibold text-[#14291E] inline-flex items-center gap-2"
          >
            <Sparkles className="w-4 h-4 text-[#157A45]" />
            <span>{generatingPantry ? 'Building Guide...' : 'Cook From My Pantry'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowUpload((v) => !v)}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center gap-2"
          >
            <Upload className="w-4 h-4" />
            <span>{showUpload ? 'Close Uploader' : 'Upload Cooking Video'}</span>
          </button>
        </div>
      </div>

      {/* Viral & Famous Social Media Cooking Video Fetcher + Direct Link Import */}
      {showViralFinder && (
        <section className="bg-white border border-[#E2EAE4] rounded-xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-[#14291E] flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-[#157A45]" />
                <span>Viral &amp; Most-Viewed Social Media Food Videos</span>
              </h2>
              <p className="text-xs text-[#5A6D62] mt-0.5">
                Live cooking videos fetched automatically — watch directly on the original platform or import into beginner step-by-step coaching.
              </p>
            </div>
          </div>

          <form onSubmit={handleFetchViral} className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#5A6D62] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={viralQuery}
                  onChange={(e) => setViralQuery(e.target.value)}
                  placeholder="Search dish or trend (e.g. pasta, paneer, biryani, noodles)..."
                  className="w-full min-h-[44px] pl-10 pr-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={fetchingViral}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60 shrink-0"
              >
                <TrendingUp className="w-4 h-4" />
                <span>{fetchingViral ? 'Fetching Videos...' : 'Fetch Viral Videos'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {PLATFORM_OPTIONS.map((opt) => {
                  const active = viralPlatform === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setViralPlatform(opt.id);
                        loadViral(viralQuery, opt.id);
                      }}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        active
                          ? 'bg-[#EAF5EE] border-[#157A45] text-[#157A45]'
                          : 'bg-white border-[#E2EAE4] text-[#4A5D52] hover:bg-[#F5F8F6]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {QUICK_TRENDS.map((dish) => (
                  <button
                    key={dish}
                    type="button"
                    onClick={() => {
                      setViralQuery(dish);
                      loadViral(dish, viralPlatform);
                    }}
                    className="min-h-[34px] px-3 py-1 rounded-md border border-[#E2EAE4] bg-[#FAFDFB] hover:border-[#157A45] text-xs font-medium text-[#31473B]"
                  >
                    {dish}
                  </button>
                ))}
              </div>
            </div>
          </form>

          {viralError && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
              {viralError}
            </div>
          )}

          {fetchingViral && viralResults.length === 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {[1, 2].map((n) => (
                <div
                  key={n}
                  className="h-32 rounded-xl border border-[#E2EAE4] bg-[#FAFDFB] animate-pulse"
                />
              ))}
            </div>
          )}

          {viralResults.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {viralResults.map((item) => {
                const safeLink = safeHttpUrl(item.url);
                const safeThumb = safeHttpUrl(item.thumbnailUrl);
                const isImporting = importingUrl === item.url;
                return (
                  <div
                    key={item.url}
                    className="p-4 rounded-xl border border-[#E2EAE4] bg-[#FAFDFB] flex flex-col justify-between gap-3"
                  >
                    <div className="flex gap-3">
                      {safeThumb && (
                        <img
                          src={safeThumb}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-24 h-16 rounded-lg object-cover border border-[#E2EAE4] bg-[#14291E] shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[#157A45]">
                          {item.platform} · {item.creator} · {item.viewsNote}
                        </div>
                        <h3 className="font-display text-sm font-bold text-[#14291E] mt-1 line-clamp-2">
                          {item.title}
                        </h3>
                        <p className="text-xs text-[#5A6D62] mt-1 line-clamp-2">{item.summary}</p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      {safeLink && (
                        <a
                          href={safeLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[#D7E2DA] bg-white hover:bg-[#F3F7F4] text-xs font-semibold text-[#14291E] inline-flex items-center gap-1.5"
                        >
                          <span>Watch on {item.platform}</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        disabled={isImporting || !safeLink}
                        onClick={() => handleImportViralResult(item)}
                        className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{isImporting ? 'Building Steps...' : 'Watch Inline & Step Questions'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {viralOverview && viralResults.length === 0 && !fetchingViral && (
            <div className="p-3.5 rounded-lg bg-[#F5F8F6] border border-[#E2EAE4] text-xs text-[#31473B] whitespace-pre-line">
              {viralOverview}
            </div>
          )}

          {/* Direct Paste Social Link Form */}
          <form
            onSubmit={handlePasteLinkImport}
            className="pt-4 border-t border-[#EDF2EE] space-y-2.5"
          >
            <div className="text-xs font-semibold text-[#31473B] flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-[#157A45]" />
              <span>Already have a famous cooking video link? Paste it directly:</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="url"
                required
                value={pasteUrl}
                onChange={(e) => setPasteUrl(e.target.value)}
                placeholder="https://youtube.com/watch?v=... or Instagram Reel / TikTok link"
                className="sm:col-span-6 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
              />
              <input
                type="text"
                value={pasteDishName}
                onChange={(e) => setPasteDishName(e.target.value)}
                placeholder="Dish name (optional, auto-detected)"
                className="sm:col-span-3 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
              />
              <button
                type="submit"
                disabled={pastingLink || !pasteUrl.trim()}
                className="sm:col-span-3 min-h-[44px] px-4 py-2 rounded-lg border border-[#157A45] bg-[#EAF5EE] hover:bg-[#DCEFE2] text-[#157A45] text-sm font-semibold disabled:opacity-60"
              >
                {pastingLink ? 'Importing Link...' : 'Import Link & Build Steps'}
              </button>
            </div>
          </form>
        </section>
      )}

      {showUpload && (
        <section className="bg-white border border-[#E2EAE4] rounded-xl p-5 sm:p-6">
          <h2 className="font-display text-base font-bold text-[#14291E] mb-4">
            Upload Cooking Video &amp; Auto-Generate Step Questions
          </h2>
          {uploadError && (
            <div className="mb-4 p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
              {uploadError}
            </div>
          )}

          <form onSubmit={handleUploadSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1">Video title *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. How to Make Simple Tomato Dal"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1">Dish name *</label>
              <input
                type="text"
                required
                value={dishName}
                onChange={(e) => setDishName(e.target.value)}
                placeholder="e.g. Tomato Dal"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1">Skill level</label>
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as 'Beginner' | 'Easy' | 'Intermediate')}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] text-sm bg-white"
              >
                <option value="Beginner">Beginner (Never cooked)</option>
                <option value="Easy">Easy</option>
                <option value="Intermediate">Intermediate</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#31473B] mb-1">Cooking time (minutes)</label>
              <input
                type="number"
                min="1"
                max="240"
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm tabular-nums"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#31473B] mb-1">
                Ingredients (comma or line separated)
              </label>
              <input
                type="text"
                value={ingredientsText}
                onChange={(e) => setIngredientsText(e.target.value)}
                placeholder="1 cup toor dal, 2 tomatoes, 1 onion, turmeric, salt, 1 tbsp oil"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#31473B] mb-1">
                Video file (MP4, WebM, MOV — record on phone or pick from device)
              </label>
              <input
                type="file"
                accept="video/*"
                capture="environment"
                onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
                className="w-full min-h-[44px] text-xs file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-[#EAF5EE] file:text-[#157A45] file:font-semibold"
              />
              {videoFile && (
                <div className="text-xs text-[#157A45] mt-1">
                  Selected: {videoFile.name} ({(videoFile.size / (1024 * 1024)).toFixed(1)} MB)
                </div>
              )}
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#31473B] mb-1">Notes for beginners</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Explain anything tricky or visual cues to watch out for..."
                className="w-full px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
              />
            </div>

            <div className="sm:col-span-2 flex gap-2">
              <button
                type="submit"
                disabled={uploading}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold disabled:opacity-60"
              >
                {uploading ? 'Uploading & Creating Step Questions...' : 'Publish Video & Step Guide'}
              </button>
              <button
                type="button"
                onClick={() => setShowUpload(false)}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D7E2DA] text-sm text-[#5A6D62]"
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Video Library Sidebar */}
        <aside className="lg:col-span-4 bg-white border border-[#E2EAE4] rounded-xl p-4 space-y-3">
          <h2 className="font-display text-base font-bold text-[#14291E] px-1">
            Cooking Guides ({videos.length})
          </h2>
          <div className="space-y-2 max-h-[580px] overflow-y-auto">
            {videos.map((v) => {
              const active = selectedVideo?.id === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => selectGuide(v)}
                  className={`w-full text-left p-3.5 rounded-xl border transition-colors ${
                    active
                      ? 'bg-[#EAF5EE] border-[#157A45]'
                      : 'bg-white border-[#E2EAE4] hover:bg-[#FAFDFB]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-semibold text-sm text-[#14291E]">{v.title}</div>
                    {v.videoUrl ? (
                      <Video className="w-4 h-4 text-[#157A45] shrink-0 mt-0.5" />
                    ) : v.externalUrl ? (
                      <Globe className="w-4 h-4 text-[#157A45] shrink-0 mt-0.5" />
                    ) : (
                      <ChefHat className="w-4 h-4 text-[#5A6D62] shrink-0 mt-0.5" />
                    )}
                  </div>
                  <div className="text-xs text-[#5A6D62] mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {v.platform && (
                      <>
                        <span className="font-semibold text-[#157A45]">{v.platform}</span>
                        <span>·</span>
                      </>
                    )}
                    <span>{v.difficulty}</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Clock className="w-3 h-3" /> {v.durationMinutes}m
                    </span>
                    <span>·</span>
                    <span className="tabular-nums">{v.steps.length} steps</span>
                    {v.viewsLabel && (
                      <>
                        <span>·</span>
                        <span>{v.viewsLabel}</span>
                      </>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Active Video + Interactive Step-by-Step Question Coach */}
        <section className="lg:col-span-8 space-y-5">
          {!selectedVideo ? (
            <div className="bg-white border border-[#E2EAE4] rounded-xl p-10 text-center text-sm text-[#5A6D62]">
              Select a cooking guide, pick a live video above, or upload your own cooking video to start step-by-step coaching.
            </div>
          ) : (
            <>
              <div className="bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-xl font-bold text-[#14291E]">
                      {selectedVideo.title}
                    </h2>
                    <div className="text-xs text-[#5A6D62] mt-1">
                      By {selectedVideo.uploaderName}
                      {selectedVideo.platform ? ` · ${selectedVideo.platform}` : ''} · {selectedVideo.difficulty} ·{' '}
                      <span className="tabular-nums">{selectedVideo.durationMinutes} min</span>
                      {selectedVideo.viewsLabel ? ` · ${selectedVideo.viewsLabel}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={analyzingVideoId === selectedVideo.id}
                      onClick={() => handleAnalyzeSelectedVideo(selectedVideo)}
                      className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#EAF5EE] hover:bg-[#D8EDE0] border border-[#BFDDC9] text-xs font-semibold text-[#157A45] inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        {analyzingVideoId === selectedVideo.id ? 'Analyzing Video...' : 'Analyze Video with Gemini'}
                      </span>
                    </button>
                    {activeSafeExternalUrl && (
                      <a
                        href={activeSafeExternalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[40px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] bg-white hover:bg-[#EAF5EE] text-xs font-semibold text-[#157A45] inline-flex items-center gap-1.5"
                      >
                        <span>Open on {selectedVideo.platform || 'Original Site'}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                    {canDeleteSelected && (
                      <button
                        type="button"
                        disabled={deletingId === selectedVideo.id}
                        onClick={() => handleDeleteGuide(selectedVideo)}
                        className="min-h-[40px] px-3 py-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{deletingId === selectedVideo.id ? 'Removing...' : 'Remove'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {selectedVideo.videoUrl ? (
                  <video
                    key={selectedVideo.videoUrl}
                    src={selectedVideo.videoUrl}
                    controls
                    playsInline
                    className="w-full max-h-[380px] rounded-xl bg-black"
                  />
                ) : activeYouTubeId ? (
                  <div className="w-full overflow-hidden rounded-xl border border-[#E2EAE4] bg-black">
                    <iframe
                      key={activeYouTubeId}
                      src={`https://www.youtube.com/embed/${activeYouTubeId}?rel=0`}
                      title={selectedVideo.title}
                      className="w-full aspect-video"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      referrerPolicy="strict-origin-when-cross-origin"
                    />
                  </div>
                ) : activeSafeExternalUrl ? (
                  <div className="p-4 rounded-xl bg-[#F5F8F6] border border-[#E2EAE4] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-xs text-[#4A5D52] leading-relaxed">
                      Direct social media link saved from <strong className="text-[#14291E]">{selectedVideo.platform || 'Social Web'}</strong>. Open the viral clip directly while keeping your step-by-step check-in questions open here.
                    </div>
                    <a
                      href={activeSafeExternalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-4 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
                    >
                      <span>Watch {selectedVideo.platform || 'Video'} Directly</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-[#F5F8F6] border border-[#E2EAE4] text-xs text-[#4A5D52]">
                    Audio/Text Beginner Guide Mode — follow the step-by-step instructions and interactive questions below, click any live YouTube video above to watch inline, or upload your own clip.
                  </div>
                )}

                {selectedVideo.ingredients.length > 0 && (
                  <div>
                    <div className="text-xs font-semibold text-[#5A6D62] mb-1.5">Ingredients needed:</div>
                    <div className="text-sm text-[#14291E] leading-relaxed">
                      {selectedVideo.ingredients.join(' · ')}
                    </div>
                  </div>
                )}
              </div>

              {activeStep && (
                <div className="bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#EDF2EE]">
                    <div>
                      <div className="text-xs font-mono font-semibold text-[#157A45]">
                        STEP {activeStep.stepNumber} OF {currentSteps.length}
                      </div>
                      <h3 className="font-display text-lg font-bold text-[#14291E] mt-0.5">
                        {activeStep.title}
                      </h3>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        speakText(
                          `Step ${activeStep.stepNumber}: ${activeStep.title}. ${activeStep.instruction}. Check-in question: ${activeStep.checkQuestion}`
                        )
                      }
                      className="min-h-[40px] px-3.5 py-1.5 rounded-lg border border-[#D7E2DA] hover:bg-[#EAF5EE] text-xs font-semibold text-[#157A45] inline-flex items-center gap-1.5"
                    >
                      {speaking ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                      <span>{speaking ? 'Stop Voice' : 'Read Step Aloud'}</span>
                    </button>
                  </div>

                  <p className="text-base text-[#14291E] leading-relaxed">{activeStep.instruction}</p>

                  <div className="text-xs text-[#4A5D52] bg-[#F6F8F6] rounded-lg p-3">
                    <strong className="text-[#14291E]">Visual &amp; safety tip:</strong> {activeStep.tip}
                  </div>

                  {/* Step-by-step interactive check-in question */}
                  <div className="p-4 rounded-xl bg-[#F2F8F4] border border-[#CBE4D3] space-y-3">
                    <div className="text-xs font-semibold text-[#157A45]">
                      Step {activeStep.stepNumber} Check-In Question
                    </div>
                    <div className="font-display text-base font-bold text-[#14291E]">
                      {activeStep.checkQuestion}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {activeStep.quickAnswers.map((ans) => (
                        <button
                          key={ans}
                          type="button"
                          disabled={askingCoach}
                          onClick={() => handleAskCoach(ans)}
                          className="min-h-[40px] px-3.5 py-2 rounded-lg bg-white border border-[#C6DEC9] hover:border-[#157A45] text-xs font-semibold text-[#14291E] transition-colors"
                        >
                          {ans}
                        </button>
                      ))}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleAskCoach(questionInput);
                      }}
                      className="flex gap-2 pt-1"
                    >
                      <input
                        type="text"
                        value={questionInput}
                        onChange={(e) => setQuestionInput(e.target.value)}
                        placeholder="Ask anything about this step (e.g. 'How do I know it is cooked?')..."
                        className="flex-1 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#C6DEC9] bg-white text-sm"
                      />
                      <button
                        type="submit"
                        disabled={askingCoach || !questionInput.trim()}
                        className="min-h-[44px] px-4 py-2 rounded-lg bg-[#157A45] text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                      >
                        <Send className="w-4 h-4" />
                        <span>{askingCoach ? '...' : 'Ask'}</span>
                      </button>
                    </form>

                    {coachError && (
                      <div className="text-xs text-[#B91C1C] font-medium">{coachError}</div>
                    )}

                    {coachLog.length > 0 && (
                      <div className="space-y-2.5 pt-2">
                        <div className="flex items-center justify-between text-[11px] text-[#5A6D62]">
                          <span>Saved Q&amp;A for Step {activeStep.stepNumber}</span>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.clearCookLogs(selectedVideo.id);
                              await onRefresh();
                            }}
                            className="font-semibold text-[#B91C1C] hover:underline"
                          >
                            Clear Guide Q&amp;A
                          </button>
                        </div>
                        {coachLog.map((entry) => (
                          <div
                            key={entry.id}
                            className={`p-3 rounded-lg text-sm ${
                              entry.sender === 'user'
                                ? 'bg-white border border-[#DCEAE0] text-[#31473B] ml-6'
                                : 'bg-[#157A45] text-white mr-4'
                            }`}
                          >
                            <p className="leading-relaxed">{entry.text}</p>
                            {entry.followUpQuestion && (
                              <p className="mt-2 text-xs text-[#D8EFE2] font-semibold">
                                Next check: {entry.followUpQuestion}
                              </p>
                            )}
                            {entry.quickReplies && entry.quickReplies.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 mt-2">
                                {entry.quickReplies.map((qr) => (
                                  <button
                                    key={qr}
                                    type="button"
                                    onClick={() => handleAskCoach(qr)}
                                    className="px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 text-xs text-white font-medium"
                                  >
                                    {qr}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      disabled={stepIdx === 0}
                      onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                      className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D7E2DA] text-sm font-semibold text-[#14291E] inline-flex items-center gap-1.5 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>Previous Step</span>
                    </button>

                    {stepIdx < currentSteps.length - 1 ? (
                      <button
                        type="button"
                        onClick={() => setStepIdx((i) => Math.min(currentSteps.length - 1, i + 1))}
                        className="min-h-[44px] px-5 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center gap-1.5"
                      >
                        <span>Next Step</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#16A34A]">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Dish Complete!</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
};
