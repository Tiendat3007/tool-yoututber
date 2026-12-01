import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ScanText, Play, Pause, Square, Download, FileInput, FolderOutput,
  AlertCircle, Cpu, Terminal, ArrowRight,
  Sliders, Sparkles, Copy, Check, Link2, HardDrive, Eye, RefreshCw, Wand2
} from 'lucide-react';
import { parseSRT, generateSRT } from '../utils/srtParser';
import { proofreadOcrSubtitlesWithAI } from '../utils/translator';

const API_BASE = 'http://localhost:3001/api';

const ROI_PRESETS = [
  { id: 'standard', label: 'Chuẩn rộng (Khuyên dùng)', roi: '0.72,0.97,0.05,0.95' },
  { id: 'donghua', label: 'Sát đáy (Donghua)', roi: '0.80,0.98,0.06,0.94' },
  { id: 'twolines', label: 'Dưới đáy hẹp (1 dòng)', roi: '0.78,0.97,0.08,0.92' }
];

function sanitizeBaseName(rawPath) {
  if (!rawPath) return 'video';
  const cleaned = rawPath.trim().replace(/^["']|["']$/g, '');
  const parts = cleaned.split(/[/\\]/);
  const fileName = parts[parts.length - 1] || 'video';
  return fileName
    .replace(/\.[^/.]+$/, '')
    .trim()
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, '_') || 'video';
}

const VIDEO_OCR_STORAGE_KEY = 'tutien_video_ocr_state';

function loadSavedOcrState() {
  try {
    const raw = localStorage.getItem(VIDEO_OCR_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

export default function VideoOcrStudio({
  onImportSrtToEditor,
  aiProvider,
  orimiseKey,
  orimiseBaseUrl,
  geminiKey,
  aiModel
}) {
  const [savedInit] = useState(() => loadSavedOcrState());

  const [sourceType, setSourceType] = useState(savedInit.sourceType || 'url'); // 'local' | 'url'
  const [projectName, setProjectName] = useState(savedInit.projectName || '');
  const [videoPath, setVideoPath] = useState(savedInit.videoPath || '');
  const [cookiesBrowser, setCookiesBrowser] = useState(savedInit.cookiesBrowser || '');
  const [cookiesFile, setCookiesFile] = useState(savedInit.cookiesFile || '');
  const [keepVideo, setKeepVideo] = useState(savedInit.keepVideo !== undefined ? savedInit.keepVideo : true);
  const [customOutputPath, setCustomOutputPath] = useState(savedInit.customOutputPath || '');
  const [outputDir] = useState('');
  const [namingMode] = useState('standard'); // 'standard' | 'same' | 'custom'
  const [customName] = useState('');

  const [engine] = useState('paddle');
  const [quality, setQuality] = useState(savedInit.quality || 'fast');
  const [sampleFps, setSampleFps] = useState(savedInit.sampleFps ?? 3.0);
  const [lang, setLang] = useState(savedInit.lang || 'ch');
  const [deviceMode, setDeviceMode] = useState(savedInit.deviceMode || 'auto');
  const [roi, setRoi] = useState(savedInit.roi || '0.72,0.97,0.05,0.95');

  const [ffmpegPipe, setFfmpegPipe] = useState(savedInit.ffmpegPipe !== undefined ? savedInit.ffmpegPipe : true);
  const [useCheckpoint, setUseCheckpoint] = useState(savedInit.useCheckpoint !== undefined ? savedInit.useCheckpoint : true);
  const [jsonMeta, setJsonMeta] = useState(savedInit.jsonMeta !== undefined ? savedInit.jsonMeta : true);
  const [enableRetry, setEnableRetry] = useState(savedInit.enableRetry !== undefined ? savedInit.enableRetry : true);
  const [enableRapidFallback, setEnableRapidFallback] = useState(savedInit.enableRapidFallback !== undefined ? savedInit.enableRapidFallback : true);
  const [enableVoting, setEnableVoting] = useState(savedInit.enableVoting !== undefined ? savedInit.enableVoting : true);
  const [enableQc, setEnableQc] = useState(savedInit.enableQc !== undefined ? savedInit.enableQc : true);
  const [enableSecondaryRoi, setEnableSecondaryRoi] = useState(savedInit.enableSecondaryRoi || false);
  const [secondaryRoi, setSecondaryRoi] = useState(savedInit.secondaryRoi || '0.05,0.28,0.08,0.92');
  const [savedQcNote, setSavedQcNote] = useState('');
  const [showLogConsole, setShowLogConsole] = useState(false);
  const [showCookies, setShowCookies] = useState(false);
  const [resultSubTab, setResultSubTab] = useState('srt'); // 'srt' | 'qc'

  const [minConf, setMinConf] = useState(savedInit.minConf ?? 0.55);
  const [minDurationMs, setMinDurationMs] = useState(savedInit.minDurationMs ?? 150);
  const [diffThreshold, setDiffThreshold] = useState(savedInit.diffThreshold ?? 0.45);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [jobId, setJobId] = useState(savedInit.jobId || null);
  const [jobData, setJobData] = useState(savedInit.lastJobData || null);
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedPath, setCopiedPath] = useState(false);
  const [isProofreading, setIsProofreading] = useState(false);
  const [proofreadNote, setProofreadNote] = useState('');

  // Interactive Video Preview & Draggable ROI Box state
  const [prepId, setPrepId] = useState(null);
  const [prepStatus, setPrepStatus] = useState(savedInit.previewStreamUrl ? 'ready' : 'idle'); // 'idle' | 'loading' | 'ready' | 'error'
  const [prepProgress, setPrepProgress] = useState('');
  const [prepPercent, setPrepPercent] = useState(0);
  const [recentVideos, setRecentVideos] = useState([]);

  useEffect(() => {
    fetch(`${API_BASE}/video/recent`)
      .then(r => (r.ok ? r.json() : { videos: [] }))
      .then(data => setRecentVideos(Array.isArray(data.videos) ? data.videos : []))
      .catch(() => {});
  }, []);
  const [previewStreamUrl, setPreviewStreamUrl] = useState(savedInit.previewStreamUrl || '');
  const [preparedLocalPath, setPreparedLocalPath] = useState(savedInit.preparedLocalPath || '');
  const [preparedForInput, setPreparedForInput] = useState(savedInit.preparedForInput || '');
  const [preparedProjectName, setPreparedProjectName] = useState(savedInit.preparedProjectName || '');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [followScanPreview, setFollowScanPreview] = useState(
    savedInit.followScanPreview !== undefined ? savedInit.followScanPreview : true
  );

  const videoRef = useRef(null);
  const overlayRef = useRef(null);
  const dragStateRef = useRef(null);
  const logEndRef = useRef(null);

  // Preview standard output filename
  const outputPreviewName = useMemo(() => {
    const base = sanitizeBaseName(videoPath);
    if (namingMode === 'custom' && customName.trim()) {
      return `${customName.trim().replace(/\.srt$/i, '')}.srt`;
    }
    if (namingMode === 'same') {
      return `${base}.srt`;
    }
    return `${base}_OCR_${lang}.srt`;
  }, [videoPath, namingMode, customName, lang]);

  // Parse ROI for visual preview & interactive overlay
  const roiTuple = useMemo(() => {
    const parts = roi.split(',').map(v => parseFloat(v.trim()));
    if (parts.length === 4 && parts.every(n => !Number.isNaN(n))) {
      const [y1, y2, x1, x2] = parts;
      return [
        Math.max(0, Math.min(0.95, y1)),
        Math.max(0.05, Math.min(1, y2)),
        Math.max(0, Math.min(0.95, x1)),
        Math.max(0.05, Math.min(1, x2))
      ];
    }
    return [0.78, 0.97, 0.08, 0.92];
  }, [roi]);

  const roiCoords = useMemo(() => {
    const [y1, y2, x1, x2] = roiTuple;
    return {
      top: `${y1 * 100}%`,
      height: `${Math.max(3, (y2 - y1) * 100)}%`,
      left: `${x1 * 100}%`,
      width: `${Math.max(3, (x2 - x1) * 100)}%`
    };
  }, [roiTuple]);

  // Poll video prepare job for URLs
  useEffect(() => {
    if (!prepId) return;
    let active = true;

    const pollPrep = async () => {
      try {
        const res = await fetch(`${API_BASE}/video/prepare/${prepId}`);
        if (res.status === 404) {
          clearInterval(timer);
          setPrepStatus('idle');
          setPrepProgress('');
          return;
        }
        if (!res.ok) return;
        const data = await res.json();
        if (!active) return;

        setPrepProgress(data.progressText || '');
        if (typeof data.progressPercent === 'number') {
          setPrepPercent(data.progressPercent);
        }
        if (data.status === 'completed') {
          setPrepStatus('ready');
          setPreviewStreamUrl(data.streamUrl || '');
          setPreparedLocalPath(data.localVideoPath || '');
          setPreparedProjectName(data.projectName || '');
          clearInterval(timer);
        } else if (data.status === 'error') {
          setPrepStatus('error');
          setErrorMsg(data.error || 'Không thể tải video từ link.');
          clearInterval(timer);
        }
      } catch (e) {}
    };

    pollPrep();
    const timer = setInterval(pollPrep, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [prepId]);

  // Interactive ROI Drag & Resize on Video Overlay
  useEffect(() => {
    const onPointerMove = (e) => {
      const drag = dragStateRef.current;
      const container = overlayRef.current;
      if (!drag || !container) return;

      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dx = (e.clientX - drag.startX) / rect.width;
      const dy = (e.clientY - drag.startY) / rect.height;
      let [y1, y2, x1, x2] = drag.initialRoi;
      const minSize = 0.04;

      if (drag.mode === 'move') {
        const h = y2 - y1;
        const w = x2 - x1;
        y1 = Math.max(0, Math.min(1 - h, y1 + dy));
        x1 = Math.max(0, Math.min(1 - w, x1 + dx));
        y2 = y1 + h;
        x2 = x1 + w;
      } else {
        if (drag.mode.includes('n')) y1 = Math.max(0, Math.min(y2 - minSize, y1 + dy));
        if (drag.mode.includes('s')) y2 = Math.min(1, Math.max(y1 + minSize, y2 + dy));
        if (drag.mode.includes('w')) x1 = Math.max(0, Math.min(x2 - minSize, x1 + dx));
        if (drag.mode.includes('e')) x2 = Math.min(1, Math.max(x1 + minSize, x2 + dx));
      }

      setRoi([y1, y2, x1, x2].map(v => v.toFixed(3)).join(','));
    };

    const onPointerUp = () => {
      dragStateRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const startRoiDrag = (e, mode) => {
    e.preventDefault();
    e.stopPropagation();
    dragStateRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      initialRoi: [...roiTuple]
    };
  };

  const formatVideoTime = (sec) => {
    if (!Number.isFinite(sec) || sec < 0) return '00:00.0';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const d = Math.floor((sec % 1) * 10);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${d}`;
  };

  const handlePrepareVideo = async () => {
    setErrorMsg('');
    if (!videoPath.trim()) {
      setErrorMsg('Vui lòng nhập link hoặc đường dẫn video trước khi xem trước.');
      return;
    }

    setPrepStatus('loading');
    setPrepProgress('Đang kết nối & chuẩn bị video...');
    setPreparedForInput(videoPath.trim());

    try {
      const res = await fetch(`${API_BASE}/video/prepare`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoPath,
          projectName,
          cookiesBrowser,
          cookiesFile
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setPrepStatus('error');
        setErrorMsg(data.error || 'Không thể tải video xem trước.');
        return;
      }

      if (data.status === 'completed') {
        setPrepStatus('ready');
        setPreviewStreamUrl(data.streamUrl);
        setPreparedLocalPath(data.localVideoPath);
        setPrepProgress('Đã sẵn sàng xem trước & chỉnh khung OCR.');
      } else {
        setPrepId(data.prepId);
      }
    } catch (err) {
      setPrepStatus('error');
      setErrorMsg('Không kết nối được Backend Server (cổng 3001).');
    }
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play();
      setIsPlaying(true);
    } else {
      v.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (e) => {
    const v = videoRef.current;
    if (!v) return;
    const t = parseFloat(e.target.value);
    v.currentTime = t;
    setCurrentTime(t);
  };

  // Persist Video OCR Studio state to localStorage so F5 reload preserves everything
  useEffect(() => {
    try {
      const compactJob = jobData
        ? {
            id: jobData.id,
            status: jobData.status,
            stage: jobData.stage,
            progress: jobData.progress,
            outputPath: jobData.outputPath,
            outputFileName: jobData.outputFileName,
            lineCount: jobData.lineCount,
            srtContent: jobData.srtContent && jobData.srtContent.length < 1_500_000 ? jobData.srtContent : undefined,
            logs: Array.isArray(jobData.logs) ? jobData.logs.slice(-80) : [],
            error: jobData.error,
          }
        : null;

      localStorage.setItem(
        VIDEO_OCR_STORAGE_KEY,
        JSON.stringify({
          sourceType,
          projectName,
          videoPath,
          cookiesBrowser,
          cookiesFile,
          keepVideo,
          customOutputPath,
          quality,
          sampleFps,
          lang,
          deviceMode,
          roi,
          ffmpegPipe,
          useCheckpoint,
          jsonMeta,
          enableRetry,
          enableRapidFallback,
          enableVoting,
          enableQc,
          enableSecondaryRoi,
          secondaryRoi,
          minConf,
          minDurationMs,
          diffThreshold,
          followScanPreview,
          previewStreamUrl,
          preparedLocalPath,
          preparedForInput,
          preparedProjectName,
          jobId,
          lastJobData: compactJob,
        })
      );
    } catch (e) {}
  }, [
    sourceType, projectName, videoPath, cookiesBrowser, cookiesFile, keepVideo,
    customOutputPath, quality, sampleFps, lang, deviceMode, roi, ffmpegPipe,
    useCheckpoint, jsonMeta, enableRetry, enableRapidFallback, enableVoting, enableQc,
    enableSecondaryRoi, secondaryRoi,
    minConf, minDurationMs, diffThreshold, followScanPreview,
    previewStreamUrl, preparedLocalPath, preparedForInput, preparedProjectName,
    jobId, jobData
  ]);

  // Poll OCR job status while running
  useEffect(() => {
    if (!jobId) return;
    let active = true;

    const poll = async () => {
      try {
        const res = await fetch(`${API_BASE}/ocr/status/${jobId}`);
        if (res.status === 404) {
          clearInterval(timer);
          setJobData(prev => (prev?.status === 'running'
            ? { ...prev, status: 'error', error: 'Server đã khởi động lại nên phiên chạy cũ đã dừng. Bấm Bắt Đầu OCR để chạy tiếp từ checkpoint.' }
            : prev));
          return;
        }
        if (!res.ok) return;
        const data = await res.json();
        if (!active) return;
        setJobData(data);
        if (data.status !== 'running') {
          clearInterval(timer);
        }
      } catch (e) {
        // Ignore transient network errors while polling
      }
    };

    poll();
    const timer = setInterval(poll, 700);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [jobId]);

  useEffect(() => {
    if (logEndRef.current) {
      logEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [jobData?.logs?.length]);

  // Sync video preview to the exact frame/timestamp currently being scanned by OCR
  useEffect(() => {
    if (!followScanPreview) return;
    if (jobData?.status !== 'running') return;
    const curMs = jobData?.progress?.current_ms;
    if (typeof curMs !== 'number' || Number.isNaN(curMs)) return;
    const vid = videoRef.current;
    if (!vid || vid.readyState < 1) return;

    const targetSec = curMs / 1000;
    if (!vid.paused) {
      vid.pause();
      setIsPlaying(false);
    }
    if (Math.abs(vid.currentTime - targetSec) > 0.25) {
      try {
        vid.currentTime = targetSec;
        setCurrentTime(targetSec);
      } catch (e) {}
    }
  }, [followScanPreview, jobData?.status, jobData?.progress?.current_ms]);

  const parsedSubtitles = useMemo(() => {
    if (!jobData?.srtContent) return [];
    return parseSRT(jobData.srtContent);
  }, [jobData?.srtContent]);

  const handleStartOcr = async () => {
    setErrorMsg('');
    if (!videoPath.trim()) {
      setErrorMsg(
        sourceType === 'url'
          ? 'Vui lòng dán link video Bilibili, Douyin hoặc YouTube.'
          : 'Vui lòng nhập đường dẫn file video trên máy (ví dụ: D:\\Videos\\Tap_01.mp4).'
      );
      return;
    }

    const usePrepared = preparedLocalPath && preparedForInput === videoPath.trim();
    const effectiveVideoPath = usePrepared ? preparedLocalPath : videoPath;
    const effectiveProjectName = projectName.trim() || preparedProjectName;

    try {
      const res = await fetch(`${API_BASE}/ocr/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoPath: effectiveVideoPath,
          projectName: effectiveProjectName,
          customOutputPath,
          outputDir,
          namingMode,
          customName,
          engine,
          quality,
          sampleFps: Number(sampleFps),
          lang,
          roi,
          ffmpegPipe,
          deviceMode,
          minConf: Number(minConf),
          minDurationMs: Number(minDurationMs),
          diffThreshold: Number(diffThreshold),
          useCheckpoint,
          jsonMeta,
          enableRetry,
          enableRapidFallback,
          enableVoting,
          enableQc,
          secondaryRoi: enableSecondaryRoi ? secondaryRoi : '',
          cookiesBrowser,
          cookiesFile,
          keepVideo
        })
      });

      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Không thể khởi chạy tiến trình OCR.');
        return;
      }

      setJobId(data.jobId);
      if (!previewStreamUrl && sourceType === 'local') {
        const cleanLocal = effectiveVideoPath.trim().replace(/^["']|["']$/g, '');
        setPreviewStreamUrl(`${API_BASE}/video/stream?path=${encodeURIComponent(cleanLocal)}`);
      }
      setJobData({
        id: data.jobId,
        status: 'running',
        stage: 'Đang khởi động tiến trình OCR...',
        outputPath: data.outputPath,
        outputFileName: data.outputFileName,
        logs: []
      });
    } catch (err) {
      setErrorMsg('Không kết nối được Backend Server (cổng 3001). Hãy chạy "npm run server".');
    }
  };

  const handleCancelOcr = async () => {
    if (!jobId) return;
    try {
      await fetch(`${API_BASE}/ocr/cancel/${jobId}`, { method: 'POST' });
    } catch (e) {}
  };

  const handlePickSaveLocation = async () => {
    try {
      const res = await fetch(`${API_BASE}/system/pick-save-srt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          suggestedName: outputPreviewName
        })
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data.cancelled && data.filePath) {
        setCustomOutputPath(data.filePath);
      }
    } catch (e) {
      setErrorMsg('Không mở được hộp thoại chọn file (kiểm tra Backend cổng 3001).');
    }
  };

  const handleDownloadSrt = async () => {
    if (!jobData?.srtContent) return;
    const suggestedName = jobData.outputFileName || outputPreviewName;

    // Native Save As dialog in Chromium (Chrome/Edge)
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName,
          types: [{
            description: 'SRT Subtitle File',
            accept: { 'text/plain': ['.srt'] }
          }]
        });
        const writable = await handle.createWritable();
        await writable.write(jobData.srtContent);
        await writable.close();
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
      }
    }

    const blob = new Blob([jobData.srtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = suggestedName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyOutputPath = () => {
    if (!jobData?.outputPath) return;
    navigator.clipboard.writeText(jobData.outputPath);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 1800);
  };

  const handleProofreadOcr = async () => {
    if (!parsedSubtitles.length || isProofreading) return;
    setErrorMsg('');
    setProofreadNote('');
    setIsProofreading(true);
    try {
      const fixed = await proofreadOcrSubtitlesWithAI({
        subtitles: parsedSubtitles,
        aiProvider,
        orimiseKey,
        orimiseBaseUrl,
        geminiKey,
        aiModel,
        onProgress: (done, total) => {
          setProofreadNote(`Đang hiệu đính AI (${done}/${total} khối)...`);
        }
      });
      const changedCount = fixed.reduce(
        (acc, item, idx) => acc + (item.originalText !== parsedSubtitles[idx]?.originalText ? 1 : 0),
        0
      );
      const updatedSrt = generateSRT(fixed, false);
      setJobData((prev) => (prev ? { ...prev, srtContent: updatedSrt } : prev));
      setProofreadNote(`AI đã hiệu đính xong: sửa ${changedCount}/${fixed.length} dòng bị sai nét OCR.`);
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi chạy AI hiệu đính OCR.');
    } finally {
      setIsProofreading(false);
    }
  };

  const isRunning = jobData?.status === 'running';

  return (
    <div className="ocr-studio-layout">
      <div className="ocr-grid">
        {/* LEFT COLUMN (44%): SOURCE & LARGE VIDEO PREVIEW */}
        <div className="ocr-config-col">
          <div className="studio-card" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="studio-card-header" style={{ justifyContent: 'space-between', marginBottom: 4, flexWrap: 'wrap', gap: 8 }}>
              <div className="flex-center gap-2">
                <FileInput size={17} className="text-cyan" />
                <h3 style={{ fontSize: '0.95rem' }}>1. Nguồn Video &amp; Vùng Quét</h3>
              </div>
              <div className="flex-center gap-2">
                <div className="segmented-control" style={{ gridTemplateColumns: 'repeat(2, auto)', padding: 2 }}>
                  <button
                    type="button"
                    className={`seg-btn flex-center gap-1 ${sourceType === 'url' ? 'active' : ''}`}
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={() => setSourceType('url')}
                    disabled={isRunning}
                  >
                    <Link2 size={13} /> Link Online
                  </button>
                  <button
                    type="button"
                    className={`seg-btn flex-center gap-1 ${sourceType === 'local' ? 'active' : ''}`}
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={() => setSourceType('local')}
                    disabled={isRunning}
                  >
                    <HardDrive size={13} /> File Máy
                  </button>
                </div>
                {sourceType === 'url' && (
                  <button
                    type="button"
                    className={`chip-btn ${showCookies ? 'active' : ''}`}
                    onClick={() => setShowCookies(!showCookies)}
                    title="Cấu hình Cookies trình duyệt / cookies.txt để tải link Bilibili/Douyin"
                  >
                    🍪 Cookies
                  </button>
                )}
              </div>
            </div>

            <div className="input-action-row">
              <input
                type="text"
                className="form-input font-mono"
                style={{ padding: '7px 10px', fontSize: 12 }}
                placeholder={
                  sourceType === 'url'
                    ? 'Dán link Bilibili, Douyin, YouTube...'
                    : 'Đường dẫn file video (.mp4, .mkv, .ts...)'
                }
                value={videoPath}
                onChange={(e) => setVideoPath(e.target.value)}
                disabled={isRunning || prepStatus === 'loading'}
              />
              <button
                type="button"
                className="btn-secondary-cyan"
                style={{ padding: '7px 12px', fontSize: 12 }}
                onClick={handlePrepareVideo}
                disabled={isRunning || prepStatus === 'loading'}
                title="Tải và mở khung xem trước video để tua & kéo chỉnh vùng OCR"
              >
                {prepStatus === 'loading' ? <RefreshCw size={14} className="spinner" /> : <Eye size={14} />}
                <span>{prepStatus === 'loading' ? 'Đang tải...' : 'Xem Video'}</span>
              </button>
            </div>

            {prepStatus === 'loading' && prepProgress && (
              <div className="prep-progress-pill" style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className="truncate" style={{ flex: 1 }}>{prepProgress}</span>
                  <strong className="font-mono">{Math.round(prepPercent)}%</strong>
                </div>
                <div className="ocr-progress-bar-bg" style={{ height: 6 }}>
                  <div className="ocr-progress-bar-fill" style={{ width: `${Math.max(3, Math.min(100, prepPercent))}%` }} />
                </div>
              </div>
            )}

            {recentVideos.length > 0 && (
              <div className="flex-center gap-2" style={{ justifyContent: 'space-between' }}>
                <span className="text-xs text-muted" style={{ whiteSpace: 'nowrap' }}>📂 Video đã tải:</span>
                <select
                  className="form-select"
                  style={{ padding: '4px 8px', fontSize: 12, flex: 1 }}
                  value={recentVideos.some(v => v.path === videoPath || v.path === preparedLocalPath) ? (preparedLocalPath || videoPath) : ''}
                  disabled={isRunning}
                  onChange={(e) => {
                    const picked = recentVideos.find(v => v.path === e.target.value);
                    if (!picked) return;
                    setSourceType('local');
                    setVideoPath(picked.path);
                    setProjectName(picked.projectName);
                    setPreparedLocalPath(picked.path);
                    setPreparedForInput(picked.path);
                    setPreparedProjectName(picked.projectName);
                    setPreviewStreamUrl(picked.streamUrl);
                    setPrepStatus('ready');
                    setErrorMsg('');
                  }}
                >
                  <option value="" disabled>Chọn nhanh video đã tải về máy để nạp lên Preview...</option>
                  {recentVideos.map((v) => (
                    <option key={v.path} value={v.path}>
                      [{v.projectName}] {v.fileName} ({v.sizeMB} MB)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="form-row-3" style={{ gridTemplateColumns: '1fr 1.3fr', gap: 8 }}>
              <input
                type="text"
                className="form-input"
                style={{ padding: '6px 10px', fontSize: 12 }}
                placeholder="Tên dự án (trống = tự đặt)"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                disabled={isRunning}
              />
              <div className="input-action-row" style={{ gap: 6 }}>
                <input
                  type="text"
                  className="form-input font-mono"
                  style={{ padding: '6px 10px', fontSize: 12 }}
                  placeholder="Lưu vào outputs/ocr/..."
                  value={customOutputPath}
                  onChange={(e) => setCustomOutputPath(e.target.value)}
                  disabled={isRunning}
                />
                <button
                  type="button"
                  className="btn-secondary-cyan"
                  style={{ padding: '6px 10px', fontSize: 12 }}
                  onClick={handlePickSaveLocation}
                  disabled={isRunning}
                  title="Chọn nơi lưu file .srt trên máy"
                >
                  <FolderOutput size={14} />
                </button>
              </div>
            </div>

            {showCookies && sourceType === 'url' && (
              <div className="advanced-box" style={{ padding: '8px 10px' }}>
                <div className="form-row-3" style={{ gridTemplateColumns: '1fr 1.4fr', gap: 8 }}>
                  <select
                    className="form-select"
                    style={{ padding: '5px 8px', fontSize: 12 }}
                    value={cookiesBrowser}
                    onChange={(e) => setCookiesBrowser(e.target.value)}
                    disabled={isRunning}
                  >
                    <option value="">Cookies trình duyệt: Không</option>
                    <option value="chrome">Chrome</option>
                    <option value="edge">Microsoft Edge</option>
                    <option value="firefox">Firefox</option>
                  </select>
                  <input
                    type="text"
                    className="form-input font-mono"
                    style={{ padding: '5px 8px', fontSize: 12 }}
                    placeholder="Hoặc file D:\cookies_bilibili.txt"
                    value={cookiesFile}
                    onChange={(e) => setCookiesFile(e.target.value)}
                    disabled={isRunning}
                  />
                </div>
                <label className="toggle-pill mt-2" style={{ fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={keepVideo}
                    onChange={(e) => setKeepVideo(e.target.checked)}
                    disabled={isRunning}
                  />
                  <span>Giữ lại file video tải về sau khi OCR xong</span>
                </label>
              </div>
            )}

            {/* Interactive Video Player + Draggable OCR ROI Box (Fills remaining left column height!) */}
            {previewStreamUrl ? (
              <div className="video-preview-panel">
                <div className="video-preview-stage" ref={overlayRef}>
                  <video
                    ref={videoRef}
                    src={previewStreamUrl}
                    preload="metadata"
                    className="video-preview-el"
                    onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                    onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                    onEnded={() => setIsPlaying(false)}
                    onClick={togglePlay}
                  />
                  {/* Draggable & Resizable OCR Bounding Box */}
                  <div
                    className="interactive-roi-box"
                    style={roiCoords}
                    onPointerDown={(e) => startRoiDrag(e, 'move')}
                    title="Kéo để di chuyển khung OCR, kéo các góc/cạnh để thay đổi kích thước"
                  >
                    <span className="interactive-roi-tag">KHUNG OCR SUB (Kéo chỉnh)</span>
                    <div className="roi-handle handle-nw" onPointerDown={(e) => startRoiDrag(e, 'nw')} />
                    <div className="roi-handle handle-ne" onPointerDown={(e) => startRoiDrag(e, 'ne')} />
                    <div className="roi-handle handle-sw" onPointerDown={(e) => startRoiDrag(e, 'sw')} />
                    <div className="roi-handle handle-se" onPointerDown={(e) => startRoiDrag(e, 'se')} />
                    <div className="roi-handle handle-n" onPointerDown={(e) => startRoiDrag(e, 'n')} />
                    <div className="roi-handle handle-s" onPointerDown={(e) => startRoiDrag(e, 's')} />
                    <div className="roi-handle handle-w" onPointerDown={(e) => startRoiDrag(e, 'w')} />
                    <div className="roi-handle handle-e" onPointerDown={(e) => startRoiDrag(e, 'e')} />
                  </div>
                </div>

                {/* Custom Seekbar Controls */}
                <div className="video-seek-bar">
                  <button type="button" className="seek-play-btn" onClick={togglePlay} title={isPlaying ? 'Tạm dừng' : 'Phát'}>
                    {isPlaying ? <Pause size={15} /> : <Play size={15} />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={duration || 0}
                    step={0.05}
                    value={currentTime}
                    onChange={handleSeek}
                    className="seek-range"
                  />
                  <span className="seek-time font-mono">
                    {formatVideoTime(currentTime)} / {formatVideoTime(duration)}
                  </span>
                  <label
                    className="flex-center gap-1 text-xs cursor-pointer"
                    style={{ color: followScanPreview ? '#22d3ee' : '#94a3b8', whiteSpace: 'nowrap' }}
                    title="Tự động tua khung xem trước theo đúng frame OCR đang quét"
                  >
                    <input
                      type="checkbox"
                      checked={followScanPreview}
                      onChange={(e) => setFollowScanPreview(e.target.checked)}
                    />
                    <span>Theo frame quét</span>
                  </label>
                </div>
              </div>
            ) : (
              <div className="empty-ocr-state" style={{ flex: 1, minHeight: 180, background: 'rgba(0,0,0,0.25)', borderRadius: 8, border: '1px dashed rgba(255,255,255,0.12)' }}>
                <Eye size={34} className="text-cyan" style={{ opacity: 0.6 }} />
                <p style={{ fontSize: 13 }}>
                  Dán link hoặc đường dẫn file rồi bấm <strong>Xem Video</strong> để xem khung hình lớn &amp; kéo chỉnh vùng quét phụ đề.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN (56%): COMPACT OCR CONFIG + RESULTS/QC */}
        <div className="ocr-result-col">
          {/* Card 2: Compact OCR Engine, ROI & Start Button */}
          <div className="studio-card" style={{ flexShrink: 0, padding: '10px 14px' }}>
            <div className="flex-center" style={{ justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
              <div className="flex-center gap-2">
                <Cpu size={16} className="text-purple" />
                <h3 style={{ fontSize: '0.92rem', margin: 0 }}>2. Cấu Hình OCR &amp; ROI</h3>
              </div>
              <div className="roi-presets-row" style={{ marginBottom: 0 }}>
                {ROI_PRESETS.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    className={`chip-btn ${roi === p.roi ? 'active' : ''}`}
                    style={{ padding: '3px 8px', fontSize: 11 }}
                    onClick={() => setRoi(p.roi)}
                    disabled={isRunning}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-row-3" style={{ gap: 8, marginBottom: 8 }}>
              <select className="form-select" style={{ padding: '6px 8px', fontSize: 12 }} value={quality} onChange={(e) => setQuality(e.target.value)} disabled={isRunning}>
                <option value="fast">Nhanh (PP-OCRv5 Mobile)</option>
                <option value="high">Chính xác cao (Server)</option>
              </select>

              <select className="form-select" style={{ padding: '6px 8px', fontSize: 12 }} value={sampleFps} onChange={(e) => setSampleFps(Number(e.target.value))} disabled={isRunning}>
                <option value={1.5}>1.5 fps (667ms - Siêu tốc phim dài)</option>
                <option value={2}>2.0 fps (500ms - Nhanh)</option>
                <option value={3}>3.0 fps (333ms - Chuẩn)</option>
                <option value={4}>4.0 fps (250ms - Chính xác cao)</option>
                <option value={6}>6.0 fps (166ms - Siêu nét)</option>
              </select>

              <select className="form-select" style={{ padding: '6px 8px', fontSize: 12 }} value={`${lang}|${deviceMode}`} onChange={(e) => {
                const [l, d] = e.target.value.split('|');
                setLang(l);
                setDeviceMode(d);
              }} disabled={isRunning}>
                <option value="ch|auto">Trung+Anh (Auto GPU/CPU)</option>
                <option value="ch|cpu">Trung+Anh (CPU)</option>
                <option value="ch|gpu">Trung+Anh (GPU CUDA)</option>
                <option value="vi|auto">Tiếng Việt</option>
                <option value="en|auto">Tiếng Anh</option>
              </select>
            </div>

            <div className="flex-center" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div className="flex-center gap-3" style={{ flexWrap: 'wrap', fontSize: 12 }}>
                <label className="flex-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={ffmpegPipe} onChange={(e) => setFfmpegPipe(e.target.checked)} disabled={isRunning} />
                  <span>ROI Pipe</span>
                </label>
                <label className="flex-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={useCheckpoint} onChange={(e) => setUseCheckpoint(e.target.checked)} disabled={isRunning} />
                  <span>Checkpoint</span>
                </label>
                <label className="flex-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={jsonMeta} onChange={(e) => setJsonMeta(e.target.checked)} disabled={isRunning} />
                  <span>.ocr.json</span>
                </label>
                <button
                  type="button"
                  className="btn-link-subtle"
                  style={{ margin: 0, fontSize: 12 }}
                  onClick={() => setShowAdvanced(!showAdvanced)}
                >
                  <Sliders size={13} />
                  <span>{showAdvanced ? 'Ẩn nâng cao' : 'Nâng cao'}</span>
                </button>
              </div>

              {!isRunning ? (
                <button type="button" className="btn-primary-glow" style={{ padding: '7px 16px', fontSize: 13 }} onClick={handleStartOcr}>
                  <Play size={15} />
                  <span>Bắt Đầu Trích Xuất OCR</span>
                </button>
              ) : (
                <button type="button" className="btn-danger-glow" style={{ padding: '7px 16px', fontSize: 13 }} onClick={handleCancelOcr}>
                  <Square size={15} />
                  <span>Dừng OCR</span>
                </button>
              )}
            </div>

            {showAdvanced && (
              <div className="mt-2 advanced-box" style={{ padding: '8px 10px' }}>
                <div className="form-row-3" style={{ gap: 8 }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Độ tin cậy min</label>
                    <input type="number" step="0.05" min="0.1" max="0.95" className="form-input" style={{ padding: '4px 8px', fontSize: 12 }} value={minConf} onChange={(e) => setMinConf(e.target.value)} disabled={isRunning} />
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Sub min (ms)</label>
                    <input type="number" step="50" min="50" max="2000" className="form-input" style={{ padding: '4px 8px', fontSize: 12 }} value={minDurationMs} onChange={(e) => setMinDurationMs(e.target.value)} disabled={isRunning} />
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Ngưỡng đổi frame</label>
                    <input type="number" step="0.005" min="0.005" max="0.2" className="form-input" style={{ padding: '4px 8px', fontSize: 12 }} value={diffThreshold} onChange={(e) => setDiffThreshold(e.target.value)} disabled={isRunning} />
                  </div>
                </div>
                <div className="toggle-grid mt-2">
                  <label className="toggle-pill">
                    <input type="checkbox" checked={enableRetry} onChange={(e) => setEnableRetry(e.target.checked)} disabled={isRunning} />
                    <span>Retry + Tiền xử lý</span>
                  </label>
                  <label className="toggle-pill">
                    <input type="checkbox" checked={enableRapidFallback} onChange={(e) => setEnableRapidFallback(e.target.checked)} disabled={isRunning} />
                    <span>RapidOCR Fallback</span>
                  </label>
                  <label className="toggle-pill">
                    <input type="checkbox" checked={enableVoting} onChange={(e) => setEnableVoting(e.target.checked)} disabled={isRunning} />
                    <span>Multi-Frame Voting</span>
                  </label>
                  <label className="toggle-pill">
                    <input type="checkbox" checked={enableQc} onChange={(e) => setEnableQc(e.target.checked)} disabled={isRunning} />
                    <span>QC Report</span>
                  </label>
                  <label className="toggle-pill">
                    <input type="checkbox" checked={enableSecondaryRoi} onChange={(e) => setEnableSecondaryRoi(e.target.checked)} disabled={isRunning} />
                    <span>Vùng Phụ (trên đầu)</span>
                  </label>
                </div>
                {enableSecondaryRoi && (
                  <div className="form-group mt-2" style={{ marginBottom: 0 }}>
                    <input type="text" className="form-input font-mono" style={{ padding: '4px 8px', fontSize: 12 }} value={secondaryRoi} onChange={(e) => setSecondaryRoi(e.target.value)} disabled={isRunning} placeholder="Tọa độ Vùng Phụ: 0.05,0.28,0.08,0.92" />
                  </div>
                )}
              </div>
            )}

            {errorMsg && (
              <div className="alert-error mt-2">
                <AlertCircle size={15} />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>

          {/* Card 3: Live Progress, Results & QC (Fills remaining right column height!) */}
          <div className="studio-card" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '10px 14px' }}>
            <div className="studio-card-header" style={{ justifyContent: 'space-between' }}>
              <div className="flex-center gap-2">
                <Terminal size={18} className="text-green" />
                <h3>3. Tiến Trình &amp; Kết Quả SRT</h3>
              </div>
              {jobData && (
                <span className={`badge ${
                  jobData.status === 'completed' ? 'badge-green' :
                  jobData.status === 'error' ? 'badge-red' :
                  jobData.status === 'cancelled' ? 'badge-secondary' : 'badge-purple'
                }`}>
                  {jobData.stage}
                </span>
              )}
            </div>

            {!jobData ? (
              <div className="empty-ocr-state">
                <ScanText size={48} className="text-muted" style={{ opacity: 0.45 }} />
                <h4>Chưa có tiến trình OCR nào đang chạy</h4>
                <p>
                  Nhập đường dẫn video bên trái và nhấn <strong>Bắt Đầu Trích Xuất</strong>.
                  Hệ thống sẽ quét từng frame theo PTS thực tế, nhận diện bằng PaddleOCR và trả về file <code>.srt</code> chuẩn từng millisecond.
                </p>
              </div>
            ) : (
              <>
                {jobData.outputPath && (
                  <div className="output-path-bar">
                    <span className="text-xs text-muted">Output:</span>
                    <code className="text-xs font-mono truncate">{jobData.outputPath}</code>
                    <button type="button" className="icon-mini-btn" onClick={handleCopyOutputPath} title="Copy đường dẫn">
                      {copiedPath ? <Check size={14} className="text-green" /> : <Copy size={14} />}
                    </button>
                  </div>
                )}

                {/* Real-time Progress Bar */}
                {jobData.progress && (
                  <div className="ocr-progress-wrap">
                    <div className="ocr-progress-top" style={{ gap: 8 }}>
                      <span className="text-xs text-cyan font-mono truncate" style={{ minWidth: 0, flex: 1 }}>
                        {jobData.progress.detail || jobData.stage}
                      </span>
                      <span className="text-xs font-mono font-bold text-main" style={{ flexShrink: 0 }}>
                        {Math.round(jobData.progress.percent || 0)}%
                      </span>
                    </div>
                    <div className="ocr-progress-bar-bg">
                      <div
                        className="ocr-progress-bar-fill"
                        style={{ width: `${Math.min(100, Math.max(2, jobData.progress.percent || 0))}%` }}
                      />
                    </div>
                  </div>
                )}

                {jobData.error && (
                  <div className="alert-error mb-3">
                    <AlertCircle size={16} />
                    <span>{jobData.error}</span>
                  </div>
                )}

                {/* Collapsible Compact Log Console */}
                {(jobData.status === 'running' || showLogConsole) && (
                  <div className="ocr-log-console">
                    {(jobData.logs || []).length === 0 ? (
                      <div className="text-muted text-xs">Đang chờ log từ Python OCR...</div>
                    ) : (
                      jobData.logs.map((line, i) => (
                        <div key={i} className="ocr-log-line">{line}</div>
                      ))
                    )}
                    <div ref={logEndRef} />
                  </div>
                )}

                {/* Action buttons when completed */}
                {jobData.status === 'completed' && (
                  <>
                    <div className="ocr-complete-actions" style={{ gap: 6, marginBottom: 8 }}>
                      <button
                        type="button"
                        className="btn-primary-glow"
                        style={{ padding: '6px 12px', fontSize: 12 }}
                        onClick={() => onImportSrtToEditor?.(jobData.outputFileName || outputPreviewName, jobData.srtContent)}
                      >
                        <Sparkles size={14} />
                        <span>Nạp Vào Biên Tập &amp; Dịch AI</span>
                        <ArrowRight size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn-secondary-cyan"
                        style={{ padding: '6px 10px', fontSize: 12 }}
                        onClick={handleProofreadOcr}
                        disabled={isProofreading}
                        title="Dùng AI đọc ngữ cảnh để tự sửa các chữ Hán bị OCR nhận nhầm nét"
                      >
                        {isProofreading ? <RefreshCw size={14} className="spinner" /> : <Wand2 size={14} />}
                        <span>{isProofreading ? 'Đang sửa...' : 'AI Sửa Lỗi OCR'}</span>
                      </button>
                      <button type="button" className="btn-secondary" style={{ padding: '6px 10px', fontSize: 12 }} onClick={handleDownloadSrt}>
                        <Download size={14} />
                        <span>Lưu .SRT ({parsedSubtitles.length})</span>
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: '6px 10px', fontSize: 12 }}
                        onClick={() => setShowLogConsole(!showLogConsole)}
                        title="Ẩn/Hiện log chi tiết từ Python OCR"
                      >
                        <Terminal size={13} />
                        <span>{showLogConsole ? 'Ẩn Log' : `Log (${(jobData.logs || []).length})`}</span>
                      </button>
                    </div>
                    {proofreadNote && (
                      <div className="prep-progress-pill mb-2">{proofreadNote}</div>
                    )}

                    {/* Switcher Tabs: Sub OCR Preview vs QC Report */}
                    {(parsedSubtitles.length > 0 || jobData.qcReport?.issues?.length > 0) && (
                      <div className="flex-center gap-2 mb-2" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                        <div className="flex-center gap-2">
                          <button
                            type="button"
                            className={`chip-btn ${resultSubTab === 'srt' ? 'active' : ''}`}
                            onClick={() => setResultSubTab('srt')}
                          >
                            📋 Phụ Đề OCR ({parsedSubtitles.length} dòng)
                          </button>
                          {jobData.qcReport?.issues?.length > 0 && (
                            <button
                              type="button"
                              className={`chip-btn ${resultSubTab === 'qc' ? 'active' : ''}`}
                              style={resultSubTab === 'qc' ? { borderColor: '#f59e0b', color: '#fbbf24', background: 'rgba(245,158,11,0.16)' } : { color: '#fbbf24' }}
                              onClick={() => setResultSubTab('qc')}
                            >
                              ⚠️ QC Report ({jobData.qcReport.issues.length} cảnh báo)
                            </button>
                          )}
                        </div>
                        {resultSubTab === 'qc' && jobData.outputPath && (
                          <button
                            type="button"
                            className="btn-secondary-cyan"
                            style={{ padding: '4px 10px', fontSize: 11 }}
                            onClick={async () => {
                              try {
                                const res = await fetch(`${API_BASE}/ocr/save-srt`, {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ outputPath: jobData.outputPath, srtContent: jobData.srtContent || '' })
                                });
                                if (res.ok) {
                                  setSavedQcNote('Đã lưu đè file .srt gốc trên đĩa!');
                                  setTimeout(() => setSavedQcNote(''), 2500);
                                }
                              } catch (e) {}
                            }}
                            title="Ghi đè các dòng vừa sửa thẳng vào file .srt gốc trong outputs/"
                          >
                            {savedQcNote ? savedQcNote : '💾 Lưu Đè File .SRT Gốc'}
                          </button>
                        )}
                      </div>
                    )}

                    {/* QC Report Panel (only shown when QC tab active) */}
                    {resultSubTab === 'qc' && jobData.qcReport?.issues?.length > 0 && (
                      <div className="advanced-box mb-3" style={{ borderColor: 'rgba(245, 158, 11, 0.45)', maxHeight: 540, overflowY: 'auto' }}>
                        <div className="text-xs font-bold mb-2" style={{ color: '#fbbf24' }}>
                          ⚠️ {jobData.qcReport.summary?.total_issues || jobData.qcReport.issues.length} cảnh báo
                          ({jobData.qcReport.summary?.high || 0} cao • {jobData.qcReport.summary?.medium || 0} vừa • {jobData.qcReport.summary?.low || 0} nhẹ)
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {jobData.qcReport.issues.slice(0, 40).map((issue, idx) => {
                            const sevColor = issue.severity === 'high' ? '#f87171' : issue.severity === 'medium' ? '#fbbf24' : '#38bdf8';
                            const matchingSub = issue.index ? parsedSubtitles.find(s => s.index === issue.index) : null;
                            return (
                              <div key={idx} style={{ background: 'rgba(15,23,42,0.7)', border: `1px solid ${sevColor}44`, borderRadius: 6, padding: '6px 8px', fontSize: 12 }}>
                                <div className="flex-center" style={{ justifyContent: 'space-between', gap: 8 }}>
                                  <div className="flex-center gap-2">
                                    <span style={{ color: sevColor, fontWeight: 700, textTransform: 'uppercase', fontSize: 10 }}>[{issue.severity}]</span>
                                    <button
                                      type="button"
                                      className="text-cyan font-mono"
                                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, textDecoration: 'underline' }}
                                      onClick={() => {
                                        if (videoRef.current && typeof issue.start_ms === 'number') {
                                          const sec = issue.start_ms / 1000;
                                          videoRef.current.currentTime = sec;
                                          setCurrentTime(sec);
                                        }
                                      }}
                                      title="Nhảy preview video tới mốc thời gian này"
                                    >
                                      {issue.index ? `#${issue.index} ` : ''}{issue.timestamp}
                                    </button>
                                    <span className="text-muted">{issue.message}</span>
                                  </div>
                                </div>
                                {matchingSub && (
                                  <input
                                    type="text"
                                    className="form-input mt-1"
                                    style={{ padding: '4px 8px', fontSize: 12 }}
                                    value={matchingSub.originalText}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      const updatedSubs = parsedSubtitles.map(s =>
                                        s.index === issue.index ? { ...s, originalText: val, translatedText: val } : s
                                      );
                                      const newSrt = generateSRT(updatedSubs, false);
                                      setJobData(prev => prev ? { ...prev, srtContent: newSrt } : prev);
                                    }}
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* Parsed SRT Preview Table */}
                {parsedSubtitles.length > 0 && (jobData.status !== 'completed' || resultSubTab === 'srt') && (
                  <div className="ocr-preview-table-wrap">
                    <table className="ocr-preview-table">
                      <thead>
                        <tr>
                          <th style={{ width: 46 }}>#</th>
                          <th style={{ width: 195 }}>Thời gian (ms)</th>
                          <th>Nội dung OCR</th>
                        </tr>
                      </thead>
                      <tbody>
                        {parsedSubtitles.slice(0, 120).map((sub) => (
                          <tr key={sub.id}>
                            <td className="text-muted font-mono">{sub.index}</td>
                            <td className="font-mono text-cyan text-xs">{sub.startTime} &rarr; {sub.endTime}</td>
                            <td>{sub.originalText}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {parsedSubtitles.length > 120 && (
                      <div className="text-center text-xs text-muted p-2">
                        Hiển thị 120/{parsedSubtitles.length} dòng đầu tiên. Nhấn &ldquo;Nạp Vào Biên Tập&rdquo; để xem toàn bộ.
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
