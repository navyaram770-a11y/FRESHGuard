import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Upload,
  ScanBarcode,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  HelpCircle,
  Plus,
  StopCircle,
  RefreshCw,
  ExternalLink,
  Image as ImageIcon,
  Trash2,
  Database,
} from 'lucide-react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { addDaysIso, api, todayIso } from '../lib/api';
import { MARKET_CATEGORIES } from '../data/catalogue';
import type {
  BarcodeProduct,
  BarcodeScanRecord,
  FoodItem,
  FreshnessAnalysis,
  FreshnessScanRecord,
} from '../types';

const RETAIL_BARCODE_FORMATS: Html5QrcodeSupportedFormats[] = [
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.UPC_EAN_EXTENSION,
];

function safeHttpUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

async function fileToCanvas(file: File): Promise<HTMLCanvasElement> {
  const maxDim = 1280;
  const minDim = 360;
  let width = 0;
  let height = 0;
  let drawSource: CanvasImageSource;
  let cleanup: (() => void) | null = null;

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    width = bitmap.width;
    height = bitmap.height;
    drawSource = bitmap;
    cleanup = () => bitmap.close();
  } else {
    const url = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not load image'));
      el.src = url;
    });
    width = img.naturalWidth || img.width;
    height = img.naturalHeight || img.height;
    drawSource = img;
    cleanup = () => URL.revokeObjectURL(url);
  }

  try {
    const longest = Math.max(width, height, 1);
    let scale = 1;
    if (longest > maxDim) {
      scale = maxDim / longest;
    } else if (longest < minDim) {
      scale = minDim / longest;
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(drawSource, 0, 0, canvas.width, canvas.height);
    }
    return canvas;
  } finally {
    cleanup?.();
  }
}

function rotateCanvas(src: HTMLCanvasElement, degrees: 0 | 90 | 180 | 270): HTMLCanvasElement {
  if (degrees === 0) return src;
  const canvas = document.createElement('canvas');
  const swap = degrees === 90 || degrees === 270;
  canvas.width = swap ? src.height : src.width;
  canvas.height = swap ? src.width : src.height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((degrees * Math.PI) / 180);
    ctx.drawImage(src, -src.width / 2, -src.height / 2);
  }
  return canvas;
}

function createHighContrastCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = src.width;
  canvas.height = src.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return src;
  ctx.drawImage(src, 0, 0);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const boosted = Math.max(0, Math.min(255, (lum - 128) * 1.9 + 128));
    data[i] = boosted;
    data[i + 1] = boosted;
    data[i + 2] = boosted;
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

function createCenterBandCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const cropX = Math.round(src.width * 0.1);
  const cropY = Math.round(src.height * 0.2);
  const cropW = Math.max(1, Math.round(src.width * 0.8));
  const cropH = Math.max(1, Math.round(src.height * 0.6));
  canvas.width = cropW;
  canvas.height = cropH;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.drawImage(src, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  }
  return canvas;
}

function canvasToFile(canvas: HTMLCanvasElement, filename: string): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) return reject(new Error('Could not convert canvas to image'));
        resolve(new File([blob], filename, { type: 'image/png' }));
      },
      'image/png',
      0.95
    );
  });
}

async function scanWithNativeDetector(canvases: HTMLCanvasElement[]): Promise<string | null> {
  const DetectorCtor = (
    window as unknown as {
      BarcodeDetector?: {
        new (opts?: { formats?: string[] }): {
          detect: (src: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
        };
        getSupportedFormats?: () => Promise<string[]>;
      };
    }
  ).BarcodeDetector;

  if (!DetectorCtor) return null;

  try {
    const desired = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];
    const supported = DetectorCtor.getSupportedFormats
      ? await DetectorCtor.getSupportedFormats()
      : desired;
    const formats = desired.filter((f) => supported.includes(f));
    const detector = new DetectorCtor(formats.length ? { formats } : undefined);
    for (const c of canvases) {
      const results = await detector.detect(c);
      const hit = results.find((r) => typeof r.rawValue === 'string' && r.rawValue.trim().length >= 4);
      if (hit?.rawValue) return hit.rawValue.trim();
    }
  } catch {
    // Ignore native detector failure and fall through to ZXing / AI Vision
  }
  return null;
}

async function scanFileWithHtml5Qrcode(file: File): Promise<string | null> {
  const fileQr = new Html5Qrcode('fg-barcode-file-helper', {
    verbose: false,
    useBarCodeDetectorIfSupported: true,
    formatsToSupport: RETAIL_BARCODE_FORMATS,
  });
  try {
    const decoded = await fileQr.scanFile(file, false);
    return decoded.trim() || null;
  } catch {
    return null;
  } finally {
    try {
      fileQr.clear();
    } catch {
      // Ignore clear error
    }
  }
}

interface ScannerViewProps {
  initialMode: 'scanner' | 'barcode';
  freshnessScans: FreshnessScanRecord[];
  barcodeScans: BarcodeScanRecord[];
  onRefresh: () => Promise<void>;
  onAddFood: (payload: Partial<FoodItem>) => Promise<void>;
}

export const ScannerAndFreshnessView: React.FC<ScannerViewProps> = ({
  initialMode,
  freshnessScans,
  barcodeScans,
  onRefresh,
  onAddFood,
}) => {
  const [mode, setMode] = useState<'scanner' | 'barcode'>(initialMode);

  // Freshness photo state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [capturedImage, setCapturedImage] = useState('');
  const [hintName, setHintName] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState('');
  const [analysis, setAnalysis] = useState<FreshnessAnalysis | null>(null);
  const [addedFromPhoto, setAddedFromPhoto] = useState(false);

  // Barcode state
  const qrRegionId = 'fg-barcode-reader';
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const [barcodeRunning, setBarcodeRunning] = useState(false);
  const [barcodeError, setBarcodeError] = useState('');
  const [readingBarcodeImage, setReadingBarcodeImage] = useState(false);
  const [barcodeScanStage, setBarcodeScanStage] = useState('');
  const [barcodePreview, setBarcodePreview] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [barcodeProduct, setBarcodeProduct] = useState<BarcodeProduct | null>(null);
  const [barcodeExpiry, setBarcodeExpiry] = useState(addDaysIso(14));
  const [barcodeQty, setBarcodeQty] = useState('1');
  const [barcodeNameOverride, setBarcodeNameOverride] = useState('');
  const [barcodeCatOverride, setBarcodeCatOverride] = useState('Other');
  const [addedFromBarcode, setAddedFromBarcode] = useState(false);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  // Cleanup camera & barcode streams on unmount or mode change
  const stopPhotoCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  const stopBarcodeScanner = async () => {
    if (scannerRef.current) {
      try {
        if (scannerRef.current.isScanning) {
          await scannerRef.current.stop();
        }
        scannerRef.current.clear();
      } catch {
        // Ignore cleanup errors
      }
      scannerRef.current = null;
    }
    setBarcodeRunning(false);
  };

  useEffect(() => {
    return () => {
      stopPhotoCamera();
      stopBarcodeScanner();
    };
  }, []);

  useEffect(() => {
    if (mode !== 'scanner') stopPhotoCamera();
    if (mode !== 'barcode') stopBarcodeScanner();
  }, [mode]);

  const startPhotoCamera = async () => {
    setCameraError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 50);
    } catch {
      setCameraError('Camera access was blocked or unavailable. Use "Upload / Take Photo" below instead.');
    }
  };

  const capturePhotoFromVideo = () => {
    const vid = videoRef.current;
    if (!vid) return;
    const maxW = 1024;
    const scale = vid.videoWidth > maxW ? maxW / vid.videoWidth : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vid.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(vid.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    setCapturedImage(dataUrl);
    setAnalysis(null);
    setAddedFromPhoto(false);
    stopPhotoCamera();
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAnalysisError('');
    setAnalysis(null);
    setAddedFromPhoto(false);

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 1024;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
        setCapturedImage(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const runFreshnessAnalysis = async () => {
    if (!capturedImage) return;
    setAnalyzing(true);
    setAnalysisError('');
    setAddedFromPhoto(false);
    try {
      const result = await api.analyzeFreshness(capturedImage, hintName);
      setAnalysis(result);
      await onRefresh();
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Freshness analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const saveAnalyzedToPantry = async () => {
    if (!analysis) return;
    const days = Math.max(0, analysis.estimatedShelfDays);
    await onAddFood({
      name: analysis.itemGuess || hintName || 'Analyzed Food',
      category: analysis.category || 'Other',
      qty: 1,
      unit: 'pcs',
      location: ['Dry Fruits', 'Grains', 'Junk Food'].includes(analysis.category)
        ? 'Pantry'
        : 'Refrigerator',
      purchaseDate: todayIso(),
      expiryDate: addDaysIso(days),
      imageData: capturedImage,
      freshnessVerdict: analysis.verdict,
    });
    setAddedFromPhoto(true);
  };

  // Barcode functions
  const performBarcodeLookup = async (code: string, fallbackItemGuess?: string) => {
    const clean = code.trim();
    if (!clean) return;
    setManualCode(clean);
    setLookingUp(true);
    setBarcodeError('');
    setAddedFromBarcode(false);
    try {
      const product = await api.lookupBarcode(clean);
      setBarcodeProduct(product);
      setBarcodeNameOverride(product.found ? product.name || '' : fallbackItemGuess || product.name || '');
      setBarcodeCatOverride(product.category || 'Other');
      setBarcodeExpiry(addDaysIso(product.suggestedShelfDays || 30));
      await onRefresh();
    } catch (err) {
      setBarcodeError(err instanceof Error ? err.message : 'Barcode lookup failed.');
    } finally {
      setLookingUp(false);
    }
  };

  const decodeBarcodeFromCanvas = async (
    baseCanvas: HTMLCanvasElement,
    originalFile?: File
  ): Promise<{ barcode: string; itemGuess?: string } | null> => {
    const previewUrl = baseCanvas.toDataURL('image/jpeg', 0.88);
    setBarcodePreview(previewUrl);

    const rot90 = rotateCanvas(baseCanvas, 90);
    const highContrast = createHighContrastCanvas(baseCanvas);

    // Stage 1: Native browser BarcodeDetector (fast hardware EAN/UPC)
    setBarcodeScanStage('Scanning barcode bars...');
    const nativeHit = await scanWithNativeDetector([baseCanvas, rot90, highContrast]);
    if (nativeHit) {
      return { barcode: nativeHit };
    }

    // Stage 2: Multi-pass Html5Qrcode across rotations, high contrast, and center crop
    const variants: File[] = [];
    if (originalFile) variants.push(originalFile);
    const candidateCanvases = [
      baseCanvas,
      rot90,
      rotateCanvas(baseCanvas, 180),
      rotateCanvas(baseCanvas, 270),
      highContrast,
      rotateCanvas(highContrast, 90),
      createCenterBandCanvas(baseCanvas),
    ];
    for (let i = 0; i < candidateCanvases.length; i++) {
      try {
        variants.push(await canvasToFile(candidateCanvases[i], `barcode-pass-${i}.png`));
      } catch {
        // Skip failed blob conversion
      }
    }

    for (const variantFile of variants) {
      const hit = await scanFileWithHtml5Qrcode(variantFile);
      if (hit) {
        return { barcode: hit };
      }
    }

    // Stage 3: AI Vision barcode & printed digits fallback (handles curved labels, glare, blur)
    setBarcodeScanStage('Reading barcode & digits with AI Vision...');
    const aiResult = await api.readBarcodeFromImage(previewUrl);
    if (aiResult.found && aiResult.barcode) {
      return { barcode: aiResult.barcode, itemGuess: aiResult.itemGuess };
    }

    return null;
  };

  const startBarcodeScanner = async () => {
    setBarcodeError('');
    setBarcodePreview('');
    await stopBarcodeScanner();
    try {
      const html5Qr = new Html5Qrcode(qrRegionId, {
        verbose: false,
        useBarCodeDetectorIfSupported: true,
        formatsToSupport: RETAIL_BARCODE_FORMATS,
      });
      scannerRef.current = html5Qr;
      setBarcodeRunning(true);
      const scanConfig = { fps: 12, qrbox: { width: 280, height: 150 } };
      const onSuccess = async (decodedText: string) => {
        await stopBarcodeScanner();
        await performBarcodeLookup(decodedText);
      };
      try {
        await html5Qr.start({ facingMode: 'environment' }, scanConfig, onSuccess, () => {});
      } catch {
        const cameras = await Html5Qrcode.getCameras();
        if (!cameras.length) throw new Error('No camera detected');
        await html5Qr.start(cameras[0].id, scanConfig, onSuccess, () => {});
      }
    } catch {
      await stopBarcodeScanner();
      setBarcodeError(
        'Live camera could not start here. You can still upload a barcode photo ("Scan Barcode Photo") or type the digits below.'
      );
    }
  };

  const captureLiveBarcodeFrame = async () => {
    const video = document.querySelector(`#${qrRegionId} video`) as HTMLVideoElement | null;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setBarcodeError('Camera frame is still warming up. Hold steady for a second and try again.');
      return;
    }
    const maxDim = 1280;
    const scale = Math.max(video.videoWidth, video.videoHeight) > maxDim
      ? maxDim / Math.max(video.videoWidth, video.videoHeight)
      : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    await stopBarcodeScanner();
    setReadingBarcodeImage(true);
    setBarcodeError('');
    try {
      const decoded = await decodeBarcodeFromCanvas(canvas);
      if (decoded?.barcode) {
        await performBarcodeLookup(decoded.barcode, decoded.itemGuess);
      } else {
        setBarcodeError(
          'Could not read a barcode or digits from that frame. Hold closer to the black bars and numbers, or enter the digits below.'
        );
      }
    } catch (err) {
      setBarcodeError(
        err instanceof Error
          ? err.message
          : 'Could not read that barcode frame. Try getting closer or entering the digits manually.'
      );
    } finally {
      setReadingBarcodeImage(false);
      setBarcodeScanStage('');
    }
  };

  const handleBarcodeImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBarcodeError('');
    setReadingBarcodeImage(true);
    setBarcodeScanStage('Preparing barcode image...');
    await stopBarcodeScanner();
    try {
      const canvas = await fileToCanvas(file);
      const decoded = await decodeBarcodeFromCanvas(canvas, file);
      if (decoded?.barcode) {
        await performBarcodeLookup(decoded.barcode, decoded.itemGuess);
      } else {
        setBarcodeError(
          'Could not read a barcode or printed digits in this photo. Take a closer shot showing the black bars and digits underneath, or type the digits below.'
        );
      }
    } catch (err) {
      setBarcodeError(
        err instanceof Error
          ? err.message
          : 'Could not detect a clear barcode in that image. Try zooming in on the black bars or enter the digits manually.'
      );
    } finally {
      setReadingBarcodeImage(false);
      setBarcodeScanStage('');
    }
  };

  const saveScannedToPantry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcodeProduct) return;
    await onAddFood({
      name: barcodeNameOverride.trim() || `Item ${barcodeProduct.barcode}`,
      category: barcodeCatOverride,
      qty: Math.max(0.01, Number(barcodeQty || 1)),
      unit: barcodeProduct.unit || 'pack',
      barcode: barcodeProduct.barcode,
      brand: barcodeProduct.brand,
      location: ['Dry Fruits', 'Grains', 'Junk Food'].includes(barcodeCatOverride)
        ? 'Pantry'
        : 'Refrigerator',
      purchaseDate: todayIso(),
      expiryDate: barcodeExpiry,
    });
    setAddedFromBarcode(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#14291E]">
            {mode === 'scanner' ? 'AI Freshness Photo Inspector' : 'Live Barcode Scanner'}
          </h1>
          <p className="text-sm text-[#5A6D62] mt-1">
            {mode === 'scanner'
              ? 'Take or upload a food picture to check if it is fresh, expiring soon, or spoiled.'
              : 'Scan a product barcode with your phone or laptop camera to auto-fill pantry details.'}
          </p>
        </div>

        <div className="inline-flex p-1 rounded-lg bg-[#E9EFEA] self-start">
          <button
            type="button"
            onClick={() => setMode('scanner')}
            className={`min-h-[40px] px-4 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              mode === 'scanner' ? 'bg-white text-[#14291E] shadow-xs' : 'text-[#5A6D62]'
            }`}
          >
            <Camera className="w-4 h-4 text-[#157A45]" />
            <span>Freshness Photo</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('barcode')}
            className={`min-h-[40px] px-4 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              mode === 'barcode' ? 'bg-white text-[#14291E] shadow-xs' : 'text-[#5A6D62]'
            }`}
          >
            <ScanBarcode className="w-4 h-4 text-[#157A45]" />
            <span>Barcode Scan</span>
          </button>
        </div>
      </div>

      {mode === 'scanner' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section className="lg:col-span-6 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-[#14291E]">
              1. Capture or Upload Food Photo
            </h2>

            <div className="flex flex-wrap gap-2.5">
              {!cameraOpen ? (
                <button
                  type="button"
                  onClick={startPhotoCamera}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center gap-2"
                >
                  <Camera className="w-4 h-4" />
                  <span>Open Live Camera</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopPhotoCamera}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D7E2DA] text-sm font-semibold text-[#DC2626] inline-flex items-center gap-2"
                >
                  <StopCircle className="w-4 h-4" />
                  <span>Close Camera</span>
                </button>
              )}

              <label className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D7E2DA] hover:bg-[#F3F7F4] text-sm font-semibold text-[#14291E] inline-flex items-center gap-2 cursor-pointer">
                <Upload className="w-4 h-4 text-[#157A45]" />
                <span>Upload / Phone Camera</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhotoUpload}
                  className="hidden"
                />
              </label>
            </div>

            {cameraError && (
              <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
                {cameraError}
              </div>
            )}

            {cameraOpen && (
              <div className="space-y-3">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="w-full rounded-xl bg-black aspect-[4/3] object-cover"
                />
                <button
                  type="button"
                  onClick={capturePhotoFromVideo}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-lg bg-[#157A45] text-white text-sm font-semibold"
                >
                  Capture Photo Now
                </button>
              </div>
            )}

            {capturedImage && !cameraOpen && (
              <div className="space-y-3">
                <img
                  src={capturedImage}
                  alt="Food snapshot for freshness inspection"
                  referrerPolicy="no-referrer"
                  className="w-full max-h-[340px] object-cover rounded-xl border border-[#E2EAE4]"
                />
                <div>
                  <label className="block text-xs font-semibold text-[#31473B] mb-1">
                    Optional item hint (e.g. Spinach, Strawberries, Milk)
                  </label>
                  <input
                    type="text"
                    value={hintName}
                    onChange={(e) => setHintName(e.target.value)}
                    placeholder="What food is this?"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm"
                  />
                </div>
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={runFreshnessAnalysis}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {analyzing ? 'Analyzing Freshness...' : 'Check If Food Is Fresh'}
                </button>
              </div>
            )}

            {!cameraOpen && !capturedImage && (
              <div className="py-12 px-4 rounded-xl border border-dashed border-[#CBD9CF] bg-[#FAFDFB] text-center text-sm text-[#5A6D62]">
                Point your camera at fruit, vegetables, bread, or leftovers to check visible signs of freshness or spoilage.
              </div>
            )}
          </section>

          <section className="lg:col-span-6 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-[#14291E]">
              2. Freshness Inspection Report
            </h2>

            {analysisError && (
              <div className="p-3.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
                {analysisError}
              </div>
            )}

            {!analysis ? (
              <div className="py-14 text-center text-sm text-[#5A6D62]">
                Capture or upload a food image on the left and click “Check If Food Is Fresh” to view the AI report.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#EDF2EE]">
                  <div className="flex items-center gap-3">
                    {analysis.verdict === 'Fresh' && <CheckCircle2 className="w-8 h-8 text-[#16A34A] shrink-0" />}
                    {analysis.verdict === 'Use Soon' && <AlertTriangle className="w-8 h-8 text-[#D97706] shrink-0" />}
                    {analysis.verdict === 'Spoiled' && <XCircle className="w-8 h-8 text-[#DC2626] shrink-0" />}
                    {analysis.verdict === 'Uncertain' && <HelpCircle className="w-8 h-8 text-[#4B5563] shrink-0" />}
                    <div>
                      <div
                        className={`font-display text-2xl font-bold ${
                          analysis.verdict === 'Fresh'
                            ? 'text-[#16A34A]'
                            : analysis.verdict === 'Use Soon'
                            ? 'text-[#D97706]'
                            : analysis.verdict === 'Spoiled'
                            ? 'text-[#DC2626]'
                            : 'text-[#374151]'
                        }`}
                      >
                        {analysis.verdict}
                      </div>
                      <div className="text-sm font-medium text-[#14291E]">
                        {analysis.itemGuess} · {analysis.category}
                      </div>
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="font-mono text-sm font-semibold text-[#14291E]">
                      {analysis.confidence}% match
                    </div>
                    <div className="text-xs text-[#6B7D72]">
                      Est. {analysis.estimatedShelfDays}d left
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-[#5A6D62] uppercase tracking-wide mb-2">
                    Observed Visual Cues
                  </h3>
                  <ul className="space-y-1.5 text-sm text-[#14291E]">
                    {analysis.signs.map((s, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="text-[#157A45] font-bold">·</span>
                        <span>{s}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="p-3.5 rounded-lg bg-[#F5F8F6] space-y-1.5 text-sm">
                  <div>
                    <strong className="text-[#14291E]">Storage advice:</strong>{' '}
                    <span className="text-[#31473B]">{analysis.storageAdvice}</span>
                  </div>
                  <div>
                    <strong className="text-[#14291E]">Safety note:</strong>{' '}
                    <span className="text-[#31473B]">{analysis.safetyNote}</span>
                  </div>
                </div>

                {analysis.verdict !== 'Spoiled' && (
                  <button
                    type="button"
                    disabled={addedFromPhoto}
                    onClick={saveAnalyzedToPantry}
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{addedFromPhoto ? 'Saved to Pantry' : 'Save Analyzed Item to Pantry'}</span>
                  </button>
                )}
              </div>
            )}
          </section>

          <section className="lg:col-span-12 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-[#14291E] flex items-center gap-2">
                <Database className="w-4 h-4 text-[#157A45]" />
                <span>Saved Freshness Scan Database ({freshnessScans.length})</span>
              </h2>
              <span className="text-xs text-[#5A6D62]">Persisted across phone &amp; laptop</span>
            </div>

            {freshnessScans.length === 0 ? (
              <div className="py-6 text-center text-sm text-[#5A6D62]">
                No photo inspections saved yet. Analyze any food picture above to save it in the database.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {freshnessScans.map((scan) => (
                  <div
                    key={scan.id}
                    className="p-3.5 rounded-xl border border-[#E2EAE4] bg-[#FAFDFB] flex flex-col justify-between gap-2.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-xs font-bold ${
                            scan.verdict === 'Fresh'
                              ? 'text-[#16A34A]'
                              : scan.verdict === 'Use Soon'
                              ? 'text-[#D97706]'
                              : scan.verdict === 'Spoiled'
                              ? 'text-[#DC2626]'
                              : 'text-[#4B5563]'
                          }`}
                        >
                          {scan.verdict} · {scan.confidence}%
                        </span>
                        <span className="text-[11px] font-mono text-[#6B7D72]">
                          {new Date(scan.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <div className="font-semibold text-sm text-[#14291E] mt-1">
                        {scan.itemGuess} ({scan.category})
                      </div>
                      <p className="text-xs text-[#5A6D62] mt-1 line-clamp-2">{scan.storageAdvice}</p>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setAnalysis({
                            verdict: scan.verdict,
                            confidence: scan.confidence,
                            itemGuess: scan.itemGuess,
                            category: scan.category,
                            estimatedShelfDays: scan.estimatedShelfDays,
                            signs: scan.signs,
                            storageAdvice: scan.storageAdvice,
                            safetyNote: scan.safetyNote,
                          });
                          setAddedFromPhoto(false);
                        }}
                        className="flex-1 min-h-[36px] px-3 py-1 rounded-lg border border-[#D7E2DA] bg-white hover:bg-[#F3F7F4] text-xs font-semibold text-[#14291E]"
                      >
                        Load Report
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteFreshnessScan(scan.id);
                          await onRefresh();
                        }}
                        title="Delete scan"
                        className="min-h-[36px] min-w-[36px] rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {mode === 'barcode' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section className="lg:col-span-6 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-[#14291E]">
              1. Scan Barcode or Enter Code
            </h2>

            <div className="flex flex-wrap gap-2.5">
              {!barcodeRunning ? (
                <button
                  type="button"
                  onClick={startBarcodeScanner}
                  disabled={readingBarcodeImage}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60"
                >
                  <ScanBarcode className="w-4 h-4" />
                  <span>Start Camera Scanner</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={captureLiveBarcodeFrame}
                    className="min-h-[44px] px-4 py-2 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold inline-flex items-center gap-2"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Capture Frame &amp; Read</span>
                  </button>
                  <button
                    type="button"
                    onClick={stopBarcodeScanner}
                    className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D7E2DA] text-sm font-semibold text-[#DC2626] inline-flex items-center gap-2"
                  >
                    <StopCircle className="w-4 h-4" />
                    <span>Stop Scanner</span>
                  </button>
                </>
              )}

              <label className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D7E2DA] hover:bg-[#F3F7F4] text-sm font-semibold text-[#14291E] inline-flex items-center gap-2 cursor-pointer">
                <ImageIcon className="w-4 h-4 text-[#157A45]" />
                <span>{readingBarcodeImage ? 'Reading Barcode...' : 'Scan Barcode Photo'}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  disabled={readingBarcodeImage}
                  onChange={handleBarcodeImageUpload}
                  className="hidden"
                />
              </label>
            </div>

            <div id="fg-barcode-file-helper" className="hidden" />
            <div
              id={qrRegionId}
              className={`w-full rounded-xl overflow-hidden bg-[#101914] ${
                barcodeRunning ? 'min-h-[260px]' : 'h-0'
              }`}
            />

            {(readingBarcodeImage || barcodePreview) && !barcodeRunning && (
              <div className="rounded-xl border border-[#E2EAE4] bg-[#F8FAF8] p-3 flex items-center gap-3">
                {barcodePreview && (
                  <img
                    src={barcodePreview}
                    alt="Uploaded barcode preview"
                    className="w-20 h-14 object-cover rounded-lg border border-[#D7E2DA] shrink-0 bg-white"
                  />
                )}
                <div className="min-w-0 flex-1 text-xs text-[#31473B]">
                  {readingBarcodeImage ? (
                    <span className="font-semibold text-[#157A45]">
                      {barcodeScanStage || 'Decoding barcode...'}
                    </span>
                  ) : (
                    <span>Barcode image processed. Adjust or re-upload if needed.</span>
                  )}
                </div>
                {!readingBarcodeImage && barcodePreview && (
                  <button
                    type="button"
                    onClick={() => setBarcodePreview('')}
                    className="text-xs font-semibold text-[#5A6D62] hover:text-[#14291E] px-2 py-1"
                  >
                    Hide
                  </button>
                )}
              </div>
            )}

            {barcodeError && (
              <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
                {barcodeError}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                performBarcodeLookup(manualCode);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Enter EAN / UPC barcode digits..."
                className="flex-1 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#D7E2DA] text-sm font-mono"
              />
              <button
                type="submit"
                disabled={lookingUp}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-[#14291E] text-white text-sm font-semibold"
              >
                {lookingUp ? 'Looking up...' : 'Lookup'}
              </button>
            </form>

            <div className="pt-2 border-t border-[#EDF2EE]">
              <div className="text-xs text-[#5A6D62] mb-2">Verified live product barcodes (instant real lookup):</div>
              <div className="flex flex-wrap gap-2">
                {[
                  { code: '8901262010023', label: '8901262010023 (Amul Butter)' },
                  { code: '3017620422003', label: '3017620422003 (Nutella)' },
                  { code: '8901491101837', label: '8901491101837 (Lays Classic)' },
                ].map((sample) => (
                  <button
                    key={sample.code}
                    type="button"
                    onClick={() => performBarcodeLookup(sample.code)}
                    className="min-h-[36px] px-3 py-1 rounded-md border border-[#D7E2DA] hover:bg-[#F3F7F4] text-xs font-mono text-[#31473B]"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="lg:col-span-6 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-[#14291E]">
              2. Scanned Product &amp; Connected Websites
            </h2>

            {!barcodeProduct ? (
              <div className="py-14 text-center text-sm text-[#5A6D62]">
                Scan a barcode with your camera, upload a barcode photo, or tap a sample code on the left to inspect live product data and connected store websites.
              </div>
            ) : (
              <form onSubmit={saveScannedToPantry} className="space-y-4">
                <div className="flex items-start gap-4 pb-4 border-b border-[#EDF2EE]">
                  {barcodeProduct.imageUrl && (
                    <img
                      src={barcodeProduct.imageUrl}
                      alt={barcodeProduct.name}
                      referrerPolicy="no-referrer"
                      className="w-16 h-16 rounded-lg object-contain border border-[#E2EAE4] bg-white shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-mono text-[#6B7D72]">
                      Barcode {barcodeProduct.barcode} · {barcodeProduct.source}
                      {barcodeProduct.nutriScore ? ` · Nutri-Score ${barcodeProduct.nutriScore}` : ''}
                    </div>
                    <div className="font-display text-lg font-bold text-[#14291E] mt-0.5">
                      {barcodeProduct.found ? barcodeProduct.name : 'Not Yet Catalogued — Enter Name Below'}
                    </div>
                    {barcodeProduct.ingredients && (
                      <p className="text-xs text-[#5A6D62] mt-1 line-clamp-2">
                        Ingredients: {barcodeProduct.ingredients}
                      </p>
                    )}
                    {safeHttpUrl(barcodeProduct.productUrl) && (
                      <a
                        href={safeHttpUrl(barcodeProduct.productUrl)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#157A45] hover:underline"
                      >
                        <span>View Live Record on Open Food Facts</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-[#31473B] mb-1">Product Name *</label>
                    <input
                      type="text"
                      required
                      value={barcodeNameOverride}
                      onChange={(e) => setBarcodeNameOverride(e.target.value)}
                      placeholder="Enter product name"
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#31473B] mb-1">Category</label>
                    <select
                      value={barcodeCatOverride}
                      onChange={(e) => setBarcodeCatOverride(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] text-sm bg-white"
                    >
                      {MARKET_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#31473B] mb-1">Quantity</label>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={barcodeQty}
                      onChange={(e) => setBarcodeQty(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#31473B] mb-1">Expiry Date *</label>
                    <input
                      type="date"
                      required
                      value={barcodeExpiry}
                      onChange={(e) => setBarcodeExpiry(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#D7E2DA] text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={addedFromBarcode}
                    className="flex-1 min-h-[46px] px-4 py-2.5 rounded-lg bg-[#157A45] hover:bg-[#116538] text-white text-sm font-semibold disabled:opacity-60"
                  >
                    {addedFromBarcode ? 'Added to Pantry' : 'Add Scanned Product to Pantry'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBarcodeProduct(null);
                      setManualCode('');
                    }}
                    className="min-h-[46px] px-3.5 rounded-lg border border-[#D7E2DA] text-[#5A6D62]"
                    title="Clear"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>

                {barcodeProduct.storeLinks && barcodeProduct.storeLinks.length > 0 && (
                  <div className="pt-4 border-t border-[#EDF2EE] space-y-2.5">
                    <div className="text-xs font-semibold text-[#31473B]">
                      Connected Live Supermarket Websites for &ldquo;{barcodeNameOverride || barcodeProduct.barcode}&rdquo;
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {barcodeProduct.storeLinks.map((st) => {
                        const safeUrl = safeHttpUrl(st.url);
                        if (!safeUrl) return null;
                        return (
                          <a
                            key={st.name}
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[44px] px-3.5 py-2 rounded-lg border border-[#E2EAE4] hover:border-[#157A45] hover:bg-[#FAFDFB] flex items-center justify-between gap-2 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#14291E]">{st.name}</div>
                              <div className="text-[11px] text-[#5A6D62] truncate">{st.note}</div>
                            </div>
                            <ExternalLink className="w-3.5 h-3.5 text-[#157A45] shrink-0" />
                          </a>
                        );
                      })}
                    </div>
                  </div>
                )}
              </form>
            )}
          </section>

          <section className="lg:col-span-12 bg-white border border-[#E2EAE4] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-[#14291E] flex items-center gap-2">
                <Database className="w-4 h-4 text-[#157A45]" />
                <span>Saved Barcode Scan Database ({barcodeScans.length})</span>
              </h2>
              <span className="text-xs text-[#5A6D62]">Tap any record to reload product &amp; store links</span>
            </div>

            {barcodeScans.length === 0 ? (
              <div className="py-6 text-center text-sm text-[#5A6D62]">
                No barcode scans saved yet. Scan or look up any product barcode above to store it in the database.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {barcodeScans.map((b) => (
                  <div
                    key={b.id}
                    className="p-3.5 rounded-xl border border-[#E2EAE4] bg-[#FAFDFB] flex flex-col justify-between gap-2.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#6B7D72]">
                        <span>{b.barcode}</span>
                        <span>{new Date(b.createdAt).toLocaleDateString()}</span>
                      </div>
                      <div className="font-semibold text-sm text-[#14291E] mt-1 truncate">
                        {b.name || `Barcode ${b.barcode}`}
                      </div>
                      <div className="text-xs text-[#5A6D62] mt-0.5">
                        {b.category} · {b.source}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setManualCode(b.barcode);
                          setBarcodeProduct({
                            found: b.found,
                            barcode: b.barcode,
                            name: b.name,
                            brand: b.brand,
                            category: b.category,
                            unit: b.unit,
                            qty: 1,
                            imageUrl: b.imageUrl,
                            nutriScore: b.nutriScore,
                            productUrl: b.productUrl,
                            storeLinks: b.storeLinks,
                            suggestedShelfDays: b.suggestedShelfDays,
                            source: b.source,
                          });
                          setBarcodeNameOverride(b.name || '');
                          setBarcodeCatOverride(b.category || 'Other');
                          setBarcodeExpiry(addDaysIso(b.suggestedShelfDays || 30));
                          setAddedFromBarcode(false);
                        }}
                        className="flex-1 min-h-[36px] px-3 py-1 rounded-lg border border-[#D7E2DA] bg-white hover:bg-[#F3F7F4] text-xs font-semibold text-[#14291E]"
                      >
                        Reload Product &amp; Stores
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteBarcodeScan(b.id);
                          await onRefresh();
                        }}
                        title="Delete scan"
                        className="min-h-[36px] min-w-[36px] rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
