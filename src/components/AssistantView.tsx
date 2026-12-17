import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  Square,
  Send,
  Volume2,
  VolumeX,
  Trash2,
  Bot,
  CheckCircle2,
  Sparkles,
  Radio,
  Video,
  VideoOff,
  PhoneOff,
} from 'lucide-react';
import { api, getAuthToken } from '../lib/api';
import type { ChatMessage } from '../types';

interface AssistantViewProps {
  messages: ChatMessage[];
  onRefresh: () => Promise<void>;
  onNavigate: (tab: string) => void;
  compact?: boolean;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function float32ToPcm16Base64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function pcm16Base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 0x8000;
  }
  return float32;
}

export const AssistantView: React.FC<AssistantViewProps> = ({
  messages,
  onRefresh,
  onNavigate,
  compact = false,
}) => {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState('');
  const [suggestedPrompts, setSuggestedPrompts] = useState<string[]>([
    'What food is expiring soon?',
    'What can I cook right now?',
    'Add 2 kg Tomatoes to my pantry',
    'Put Milk on my shopping list',
  ]);

  // Gemini Live real-time state
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'connected'>('idle');
  const [liveCameraOn, setLiveCameraOn] = useState(false);
  const [liveUserTranscript, setLiveUserTranscript] = useState('');
  const [liveBotTranscript, setLiveBotTranscript] = useState('');
  const [liveActionNotice, setLiveActionNotice] = useState('');

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);

  // Refs for real-time audio/video/WebSocket callbacks
  const wsRef = useRef<WebSocket | null>(null);
  const liveReadyRef = useRef(false);
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const camIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending, liveUserTranscript, liveBotTranscript]);

  const stopQueuedLiveAudio = () => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  };

  const stopLiveCamera = () => {
    if (camIntervalRef.current) {
      clearInterval(camIntervalRef.current);
      camIntervalRef.current = null;
    }
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
    }
    setLiveCameraOn(false);
  };

  const stopLiveSession = () => {
    liveReadyRef.current = false;
    stopLiveCamera();
    stopQueuedLiveAudio();

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
    setLiveStatus('idle');
    setLiveUserTranscript('');
    setLiveBotTranscript('');
  };

  useEffect(() => {
    return () => {
      stopLiveSession();
      recognitionRef.current?.stop();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      activeAudioRef.current?.pause();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    };
  }, []);

  const schedulePcmPlayback = (base64Audio: string) => {
    const ctx = outputAudioCtxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const samples = pcm16Base64ToFloat32(base64Audio);
    if (!samples.length) return;
    const buffer = ctx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.02, nextStartTimeRef.current);
    nextStartTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.add(source);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
    };
    source.start(startAt);
  };

  const startLiveSession = async () => {
    if (liveStatus !== 'idle') {
      stopLiveSession();
      return;
    }
    setError('');
    setLiveActionNotice('');
    setLiveUserTranscript('');
    setLiveBotTranscript('');
    setLiveStatus('connecting');

    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      micStreamRef.current = micStream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      inputAudioCtxRef.current = inputCtx;
      outputAudioCtxRef.current = outputCtx;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = getAuthToken();
      const wsUrl = token
        ? `${proto}//${window.location.host}/api/live-gemini?token=${encodeURIComponent(token)}`
        : `${proto}//${window.location.host}/api/live-gemini`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        const source = inputCtx.createMediaStreamSource(micStream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;
        source.connect(processor);
        processor.connect(inputCtx.destination);

        processor.onaudioprocess = (ev) => {
          if (!liveReadyRef.current || ws.readyState !== WebSocket.OPEN) return;
          const channel = ev.inputBuffer.getChannelData(0);
          const base64 = float32ToPcm16Base64(channel);
          ws.send(JSON.stringify({ type: 'audio', data: base64 }));
        };
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            data?: string;
            text?: string;
            message?: string;
            actionSummary?: string;
            navigateTo?: string;
          };
          if (msg.type === 'ready') {
            liveReadyRef.current = true;
            setLiveStatus('connected');
          } else if (msg.type === 'audio' && msg.data) {
            schedulePcmPlayback(msg.data);
          } else if (msg.type === 'interrupted') {
            stopQueuedLiveAudio();
          } else if (msg.type === 'input_transcript') {
            setLiveUserTranscript(msg.text || '');
          } else if (msg.type === 'output_transcript') {
            setLiveBotTranscript(msg.text || '');
          } else if (msg.type === 'action') {
            if (msg.actionSummary) setLiveActionNotice(msg.actionSummary);
            if (msg.navigateTo) onNavigate(msg.navigateTo);
            onRefresh();
          } else if (msg.type === 'turn_complete') {
            setLiveUserTranscript('');
            setLiveBotTranscript('');
            onRefresh();
          } else if (msg.type === 'error') {
            setError(msg.message || 'Gemini Live session encountered an error.');
            stopLiveSession();
          } else if (msg.type === 'closed') {
            stopLiveSession();
            onRefresh();
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onerror = () => {
        setError('Could not connect to Gemini Live voice stream. Please check your connection and try again.');
        stopLiveSession();
      };

      ws.onclose = () => {
        stopLiveSession();
      };
    } catch {
      stopLiveSession();
      setError('Microphone permission is required for Live Gemini Voice AI.');
    }
  };

  const toggleLiveCamera = async () => {
    if (liveCameraOn) {
      stopLiveCamera();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      camStreamRef.current = stream;
      setLiveCameraOn(true);

      setTimeout(() => {
        if (liveVideoRef.current) {
          liveVideoRef.current.srcObject = stream;
          liveVideoRef.current.play().catch(() => {});
        }
      }, 60);

      // Stream video frames at max 1 FPS per Gemini Live API guidelines
      camIntervalRef.current = setInterval(() => {
        const video = liveVideoRef.current;
        const ws = wsRef.current;
        if (!video || !ws || !liveReadyRef.current || ws.readyState !== WebSocket.OPEN) return;
        if (!video.videoWidth || !video.videoHeight) return;

        const maxW = 640;
        const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const jpegBase64 = canvas.toDataURL('image/jpeg', 0.72).split(',')[1];
        if (jpegBase64) {
          ws.send(JSON.stringify({ type: 'video', data: jpegBase64 }));
        }
      }, 1000);
    } catch {
      setError('Camera permission blocked or unavailable on this device.');
      stopLiveCamera();
    }
  };

  const speakResponse = async (text: string) => {
    if (!voiceEnabled || !text.trim()) return;
    activeAudioRef.current?.pause();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();

    try {
      const tts = await api.speakText(text);
      const audio = new Audio(`data:${tts.mimeType};base64,${tts.audioBase64}`);
      activeAudioRef.current = audio;
      await audio.play();
    } catch {
      if ('speechSynthesis' in window) {
        const utter = new SpeechSynthesisUtterance(text);
        utter.rate = 1.0;
        window.speechSynthesis.speak(utter);
      }
    }
  };

  const sendMessage = async (textToSend: string) => {
    const clean = textToSend.trim();
    if (!clean || sending) return;
    setError('');
    setInput('');

    if (liveStatus === 'connected' && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      setLiveUserTranscript(clean);
      wsRef.current.send(JSON.stringify({ type: 'text', text: clean }));
      return;
    }

    setSending(true);
    try {
      const res = await api.sendChatMessage(clean);
      if (res.suggestedPrompts?.length) {
        setSuggestedPrompts(res.suggestedPrompts);
      }
      await onRefresh();
      if (res.navigateTo) {
        onNavigate(res.navigateTo);
      }
      await speakResponse(res.spokenSummary || res.message.content);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assistant could not respond right now.');
    } finally {
      setSending(false);
    }
  };

  const startVoiceInput = async () => {
    setError('');
    if (listening) {
      recognitionRef.current?.stop();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = 'en-US';
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        rec.onresult = (ev) => {
          const transcript = ev.results?.[0]?.[0]?.transcript || '';
          setListening(false);
          if (transcript.trim()) {
            sendMessage(transcript);
          }
        };
        rec.onerror = () => {
          setListening(false);
          setError('Could not capture speech. Check microphone permission or type below.');
        };
        rec.onend = () => setListening(false);
        recognitionRef.current = rec;
        setListening(true);
        rec.start();
        return;
      } catch {
        // Fallback to MediaRecorder + Gemini audio transcription
      }
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setListening(false);
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 200) return;
        setTranscribing(true);
        try {
          const base64 = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.readAsDataURL(blob);
          });
          const result = await api.transcribeAudio(base64, blob.type || 'audio/webm');
          if (result.text) {
            await sendMessage(result.text);
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Voice transcription failed.');
        } finally {
          setTranscribing(false);
        }
      };
      mediaRecorderRef.current = recorder;
      setListening(true);
      recorder.start();
    } catch {
      setListening(false);
      setError('Microphone permission denied or unavailable on this device.');
    }
  };

  const handleClear = async () => {
    await api.clearChat();
    await onRefresh();
  };

  return (
    <div className={compact ? 'flex flex-col h-full' : 'space-y-5'}>
      {!compact && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#14291E]">
              Live Gemini AI Voice &amp; Chat Assistant
            </h1>
            <p className="text-sm text-[#5A6D62] mt-1">
              Start a real-time hands-free Gemini Live call with mic + optional camera, or chat anytime to manage your pantry.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {liveStatus === 'idle' ? (
              <button
                type="button"
                onClick={startLiveSession}
                className="min-h-[42px] px-4 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-xs font-semibold inline-flex items-center gap-2"
              >
                <Radio className="w-4 h-4" />
                <span>Start Live Gemini AI</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={toggleLiveCamera}
                  className={`min-h-[42px] px-3.5 py-2 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 ${
                    liveCameraOn
                      ? 'bg-[#14291E] border-[#14291E] text-white'
                      : 'bg-white border-[#D7E2DA] text-[#14291E]'
                  }`}
                >
                  {liveCameraOn ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4 text-[#157A45]" />}
                  <span>{liveCameraOn ? 'Hide Camera' : 'Share Camera'}</span>
                </button>
                <button
                  type="button"
                  onClick={stopLiveSession}
                  className="min-h-[42px] px-3.5 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <PhoneOff className="w-4 h-4" />
                  <span>{liveStatus === 'connecting' ? 'Cancel' : 'End Live Call'}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setVoiceEnabled((v) => !v)}
              className={`min-h-[42px] px-3.5 py-2 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 ${
                voiceEnabled
                  ? 'bg-[#EAF5EE] border-[#157A45] text-[#157A45]'
                  : 'bg-white border-[#D7E2DA] text-[#5A6D62]'
              }`}
            >
              {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              <span>{voiceEnabled ? 'Voice Reply On' : 'Voice Muted'}</span>
            </button>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleClear}
                className="min-h-[42px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] hover:bg-[#FEF2F2] text-xs font-semibold text-[#5A6D62] hover:text-[#DC2626] inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                <span>Clear Chat</span>
              </button>
            )}
          </div>
        </div>
      )}

      <section
        className={`bg-white border border-[#E2EAE4] rounded-xl flex flex-col ${
          compact ? 'flex-1 min-h-0 border-0' : 'h-[calc(100vh-270px)] min-h-[460px]'
        }`}
      >
        {compact && (
          <div className="px-4 py-3 border-b border-[#EDF2EE] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-[#157A45]" />
              <span className="font-display font-bold text-sm text-[#14291E]">FreshGuard Gemini AI</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={liveStatus === 'idle' ? startLiveSession : stopLiveSession}
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                  liveStatus !== 'idle'
                    ? 'bg-[#DC2626] text-white'
                    : 'bg-[#157A45] text-white'
                }`}
              >
                {liveStatus !== 'idle' ? <PhoneOff className="w-3.5 h-3.5" /> : <Radio className="w-3.5 h-3.5" />}
                <span>{liveStatus === 'idle' ? 'Live AI' : liveStatus === 'connecting' ? 'Connecting' : 'End'}</span>
              </button>
              <button
                type="button"
                onClick={() => setVoiceEnabled((v) => !v)}
                className="min-h-[36px] min-w-[36px] rounded-lg border border-[#D7E2DA] flex items-center justify-center text-[#157A45]"
                title={voiceEnabled ? 'Mute voice replies' : 'Enable voice replies'}
              >
                {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="min-h-[36px] min-w-[36px] rounded-lg border border-[#D7E2DA] flex items-center justify-center text-[#5A6D62]"
                  title="Clear conversation"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Live Session Banner + Optional Camera Preview */}
        {liveStatus !== 'idle' && (
          <div className="px-4 py-3 bg-[#EAF5EE] border-b border-[#C6E4D1] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-2.5 h-2.5 rounded-full bg-[#157A45] animate-pulse shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#14291E]">
                  {liveStatus === 'connecting'
                    ? 'Connecting real-time Gemini Live voice...'
                    : 'Gemini Live Connected — Speak naturally anytime'}
                </div>
                {liveActionNotice && (
                  <div className="text-[11px] font-semibold text-[#157A45] truncate">
                    Updated: {liveActionNotice}
                  </div>
                )}
              </div>
            </div>

            {compact && liveStatus === 'connected' && (
              <button
                type="button"
                onClick={toggleLiveCamera}
                className="min-h-[34px] px-2.5 rounded-lg border border-[#B5DAC2] bg-white text-xs font-semibold text-[#14291E] inline-flex items-center gap-1"
              >
                {liveCameraOn ? <VideoOff className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5 text-[#157A45]" />}
                <span>{liveCameraOn ? 'Hide Cam' : 'Show Cam'}</span>
              </button>
            )}

            {liveCameraOn && (
              <video
                ref={liveVideoRef}
                playsInline
                muted
                className="w-28 h-20 rounded-lg object-cover bg-black border border-[#B5DAC2]"
              />
            )}
          </div>
        )}

        {/* Messages Thread */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
          {messages.length === 0 && !liveUserTranscript && !liveBotTranscript ? (
            <div className="py-10 text-center max-w-md mx-auto space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-[#EAF5EE] text-[#157A45] mx-auto flex items-center justify-center">
                <Sparkles className="w-6 h-6" />
              </div>
              <h2 className="font-display text-lg font-bold text-[#14291E]">
                Ask or speak live with Gemini AI
              </h2>
              <p className="text-sm text-[#5A6D62]">
                Tap <strong>Start Live Gemini AI</strong> for real-time two-way voice &amp; camera guidance while cooking or checking groceries, or send a message below.
              </p>
            </div>
          ) : (
            <>
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-[#157A45] text-white'
                        : 'bg-[#F3F7F4] text-[#14291E] border border-[#E2EAE4]'
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{m.content}</p>
                    {m.actionSummary && (
                      <div className="mt-2 pt-2 border-t border-[#D7E2DA] text-xs font-semibold text-[#157A45] flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{m.actionSummary}</span>
                      </div>
                    )}
                  </div>
                  <span className="text-[11px] font-mono text-[#7D8E84] mt-1 px-1">
                    {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              ))}

              {liveUserTranscript && (
                <div className="flex flex-col items-end">
                  <div className="max-w-[85%] rounded-2xl px-4 py-3 text-sm bg-[#157A45]/90 text-white">
                    {liveUserTranscript}
                  </div>
                  <span className="text-[11px] font-mono text-[#7D8E84] mt-1 px-1">Live voice</span>
                </div>
              )}

              {liveBotTranscript && (
                <div className="flex flex-col items-start">
                  <div className="max-w-[85%] rounded-2xl px-4 py-3 text-sm bg-[#EAF5EE] text-[#14291E] border border-[#C6E4D1]">
                    {liveBotTranscript}
                  </div>
                  <span className="text-[11px] font-mono text-[#157A45] mt-1 px-1">Gemini Live speaking...</span>
                </div>
              )}
            </>
          )}

          {(sending || transcribing) && (
            <div className="text-xs font-medium text-[#5A6D62]">
              {transcribing ? 'Transcribing your voice...' : 'FreshGuard Gemini AI is thinking...'}
            </div>
          )}
          <div ref={listEndRef} />
        </div>

        {/* Suggested Prompts */}
        <div className="px-4 py-2 border-t border-[#EDF2EE] flex gap-2 overflow-x-auto">
          {suggestedPrompts.map((p) => (
            <button
              key={p}
              type="button"
              disabled={sending}
              onClick={() => sendMessage(p)}
              className="min-h-[36px] px-3 py-1 rounded-lg bg-[#F6F8F6] hover:bg-[#EAF5EE] border border-[#E2EAE4] text-xs font-medium text-[#14291E] whitespace-nowrap shrink-0"
            >
              {p}
            </button>
          ))}
        </div>

        {error && (
          <div className="mx-4 mb-2 p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
            {error}
          </div>
        )}

        {/* Voice + Text Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="p-3 sm:p-4 border-t border-[#E2EAE4] flex items-center gap-2"
        >
          {liveStatus === 'idle' && (
            <button
              type="button"
              onClick={startVoiceInput}
              disabled={sending || transcribing}
              title={listening ? 'Stop listening' : 'Record single voice prompt'}
              className={`min-h-[46px] min-w-[46px] px-3.5 rounded-xl font-semibold text-xs inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors ${
                listening
                  ? 'bg-[#DC2626] text-white'
                  : 'bg-[#EAF5EE] hover:bg-[#D8EDE0] text-[#157A45]'
              }`}
            >
              {listening ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span className="hidden sm:inline">{listening ? 'Stop' : 'Speak'}</span>
            </button>
          )}

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              liveStatus === 'connected'
                ? 'Speak aloud or type to Gemini Live...'
                : listening
                  ? 'Listening... speak clearly'
                  : 'Ask about pantry, recipes, or say "Add 1 kg apples"...'
            }
            className="flex-1 min-h-[46px] px-4 py-2 rounded-xl border border-[#D7E2DA] text-sm focus:outline-none focus:border-[#157A45]"
          />

          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="min-h-[46px] px-4 rounded-xl bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </section>
    </div>
  );
};
