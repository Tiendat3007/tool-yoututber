import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Film, Volume2, ShieldAlert, Sparkles, Play, Pause, Square,
  Tag, EyeOff, Check, AlertCircle, Terminal, FolderOutput, RefreshCw, RotateCcw
} from 'lucide-react';
import { generateSRT } from '../utils/srtParser';
import { generateCharacterIntroASS, srtTimeToMs, cleanAndFormatIntroTag, cssHexToAssColor } from '../utils/characterExtractor';

const API_BASE = 'http://localhost:3001/api';

const VOICE_PRESETS = [
  { id: 'nam_chuan', engine: 'edge', voice: 'vi-VN-NamMinhNeural', rate: '+8%', pitch: '+0Hz', label: '🎙️ Nam Minh — Chuẩn Tu Tiên (+8%)' },
  { id: 'nam_ke_chuyen', engine: 'edge', voice: 'vi-VN-NamMinhNeural', rate: '+3%', pitch: '-4Hz', label: '📖 Nam Minh — Kể Chuyện Phim' },
  { id: 'nam_tram', engine: 'edge', voice: 'vi-VN-NamMinhNeural', rate: '+4%', pitch: '-12Hz', label: '🐉 Nam Minh — Trầm Hùng Cổ Trang' },
  { id: 'nam_laogia', engine: 'edge', voice: 'vi-VN-NamMinhNeural', rate: '-6%', pitch: '-22Hz', label: '🧙‍♂️ Nam Minh — Lão Giả / Sư Tôn' },
  { id: 'nam_thieunien', engine: 'edge', voice: 'vi-VN-NamMinhNeural', rate: '+12%', pitch: '+12Hz', label: '⚔️ Nam Minh — Thiếu Niên / Đệ Tử' },
  { id: 'nam_nhanh', engine: 'edge', voice: 'vi-VN-NamMinhNeural', rate: '+18%', pitch: '+0Hz', label: '⚡ Nam Minh — Review Nhanh (+18%)' },
  { id: 'nu_chuan', engine: 'edge', voice: 'vi-VN-HoaiMyNeural', rate: '+8%', pitch: '+0Hz', label: '🎙️ Hoài My — Nữ Truyền Cảm' },
  { id: 'nu_nhe', engine: 'edge', voice: 'vi-VN-HoaiMyNeural', rate: '+4%', pitch: '+8Hz', label: '🌸 Hoài My — Nữ Nhẹ Nhàng' },
  { id: 'nu_lanhlung', engine: 'edge', voice: 'vi-VN-HoaiMyNeural', rate: '+2%', pitch: '-10Hz', label: '❄️ Hoài My — Nữ Lạnh Lùng' },
  { id: 'gtts_nu', engine: 'gtts', voice: 'vi', rate: '+0%', pitch: '+0Hz', label: '🌐 Google Tiếng Việt (Nữ Tự Nhiên)' },
];

export default function StudioEditPanel({
  files = [],
  activeFile,
  characters = []
}) {
  const [videoPath, setVideoPath] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('tutien_video_ocr_state') || '{}');
      return saved.preparedLocalPath || (saved.sourceType === 'local' ? saved.videoPath : '') || '';
    } catch {
      return '';
    }
  });
  const [selectedSrtFileId, setSelectedSrtFileId] = useState('');
  const [blurSub, setBlurSub] = useState(true);
  const [blurMode, setBlurMode] = useState('blur'); // 'blur' | 'solid'
  const [blurRoi, setBlurRoi] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('tutien_video_ocr_state') || '{}');
      return saved.roi || '0.78,0.97,0.05,0.95';
    } catch {
      return '0.78,0.97,0.05,0.95';
    }
  });
  const [burnViSub, setBurnViSub] = useState(true);
  const [burnTags, setBurnTags] = useState(true);
  const [ttsDub, setTtsDub] = useState(true);
  const [voicePresetId, setVoicePresetId] = useState('nam_chuan');
  const [cloneVoices, setCloneVoices] = useState([]);
  const [vsServerAlive, setVsServerAlive] = useState(false);
  const [previewAudioUrl, setPreviewAudioUrl] = useState('');
  const [isPreviewingVoice, setIsPreviewingVoice] = useState(false);
  const [origVolPct, setOrigVolPct] = useState(20);
  const [voiceVolPct, setVoiceVolPct] = useState(115);
  const [copyrightFilter, setCopyrightFilter] = useState('light'); // 'light' | 'vocal_only' | 'demucs' | 'mute' | 'none'
  const [visualFlip, setVisualFlip] = useState(false);
  const [visualZoom, setVisualZoom] = useState(1.06);
  const [visualColor, setVisualColor] = useState(true);
  const [visualVignette, setVisualVignette] = useState(false);
  const [customOutputPath, setCustomOutputPath] = useState('');

  // Interactive Preview & Drag-Drop Positioning + Layer Style Editor
  const [rightViewMode, setRightViewMode] = useState('preview'); // 'preview' | 'progress'
  const [selectedLayer, setSelectedLayer] = useState('blur'); // 'blur' | 'sub' | 'tag'
  const [blurStrength, setBlurStrength] = useState(12);
  const [viSubY, setViSubY] = useState(0.915); // normalized top->bottom (0.915 ~= MarginV 24)
  const [viSubFontSize, setViSubFontSize] = useState(24);
  const [viSubColor, setViSubColor] = useState('#FDE047');
  const [viSubBgBox, setViSubBgBox] = useState('outline'); // 'outline' | 'box'
  const [tagPos, setTagPos] = useState({ x: 0.5, y: 0.09 }); // normalized x, y
  const [tagFontSize, setTagFontSize] = useState(48);
  const [tagColor, setTagColor] = useState('#22D3EE');
  const [tagDurationSec, setTagDurationSec] = useState(2.5);
  const [videoTimeMs, setVideoTimeMs] = useState(0);
  const [videoDurationMs, setVideoDurationMs] = useState(0);
  const [videoNaturalSize, setVideoNaturalSize] = useState({ w: 16, h: 9 });
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [dragState, setDragState] = useState(null);
  const stageRef = useRef(null);
  const previewVideoRef = useRef(null);

  const [jobId, setJobId] = useState(null);
  const [jobData, setJobData] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const parsedBlurRoi = useMemo(() => {
    const parts = String(blurRoi || '').split(',').map(v => parseFloat(v.trim()));
    if (parts.length === 4 && parts.every(n => Number.isFinite(n))) {
      const y1 = Math.max(0, Math.min(0.95, parts[0]));
      const y2 = Math.max(y1 + 0.03, Math.min(1, parts[1]));
      const x1 = Math.max(0, Math.min(0.95, parts[2]));
      const x2 = Math.max(x1 + 0.04, Math.min(1, parts[3]));
      return { y1, y2, x1, x2 };
    }
    return { y1: 0.78, y2: 0.97, x1: 0.05, x2: 0.95 };
  }, [blurRoi]);

  const viSubMarginV = useMemo(
    () => Math.max(8, Math.min(260, Math.round((1 - viSubY) * 288))),
    [viSubY]
  );

  const previewStreamUrl = useMemo(() => {
    const clean = videoPath.trim().replace(/^["']|["']$/g, '');
    return clean ? `${API_BASE}/video/stream?path=${encodeURIComponent(clean)}` : '';
  }, [videoPath]);

  const effectiveSrtFile = useMemo(() => {
    if (selectedSrtFileId) {
      return files.find(f => f.id === selectedSrtFileId) || activeFile || files[0] || null;
    }
    return activeFile || files[0] || null;
  }, [selectedSrtFileId, files, activeFile]);

  const activeCharsCount = useMemo(
    () => characters.filter(c => c.enabled !== false).length,
    [characters]
  );

  const activePreviewSub = useMemo(() => {
    const subs = effectiveSrtFile?.subtitles || [];
    const hit = subs.find(s => {
      const st = srtTimeToMs(s.startTime);
      const en = srtTimeToMs(s.endTime);
      return videoTimeMs >= st && videoTimeMs <= en;
    });
    if (hit) return hit.translatedText || hit.originalText || '';
    const first = subs[0];
    return first?.translatedText || first?.originalText || 'Phụ đề Tiếng Việt xem trước (kéo lên/xuống)';
  }, [effectiveSrtFile, videoTimeMs]);

  const activePreviewTag = useMemo(() => {
    const activeChars = characters.filter(c => c.enabled !== false);
    if (activeChars.length === 0) return '【 NHÂN VẬT: HÀN LẬP 】';
    const hit = activeChars.find(c => {
      const st = srtTimeToMs(c.firstTimestamp);
      return videoTimeMs >= st && videoTimeMs <= st + 2500;
    }) || activeChars[0];
    return cleanAndFormatIntroTag(hit, 'clean_compact', '') || hit.introTag || `【 ${hit.name?.toUpperCase() || 'NHÂN VẬT'} 】`;
  }, [characters, videoTimeMs]);

  useEffect(() => {
    if (!dragState) return;
    const onPointerMove = (e) => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const dx = (e.clientX - dragState.startX) / rect.width;
      const dy = (e.clientY - dragState.startY) / rect.height;

      if (dragState.mode === 'sub') {
        setViSubY(Math.max(0.10, Math.min(0.96, Number((dragState.initSubY + dy).toFixed(3)))));
        return;
      }

      if (dragState.mode === 'tag') {
        setTagPos({
          x: Math.max(0.06, Math.min(0.94, Number((dragState.initTag.x + dx).toFixed(3)))),
          y: Math.max(0.05, Math.min(0.95, Number((dragState.initTag.y + dy).toFixed(3)))),
        });
        return;
      }

      const r = dragState.initRoi;
      let { y1, y2, x1, x2 } = r;
      const minW = 0.06;
      const minH = 0.04;

      if (dragState.mode === 'blur-move') {
        const w = r.x2 - r.x1;
        const h = r.y2 - r.y1;
        x1 = Math.max(0, Math.min(1 - w, r.x1 + dx));
        y1 = Math.max(0, Math.min(1 - h, r.y1 + dy));
        x2 = x1 + w;
        y2 = y1 + h;
      } else {
        if (dragState.mode.includes('n')) y1 = Math.max(0, Math.min(r.y2 - minH, r.y1 + dy));
        if (dragState.mode.includes('s')) y2 = Math.min(1, Math.max(r.y1 + minH, r.y2 + dy));
        if (dragState.mode.includes('w')) x1 = Math.max(0, Math.min(r.x2 - minW, r.x1 + dx));
        if (dragState.mode.includes('e')) x2 = Math.min(1, Math.max(r.x1 + minW, r.x2 + dx));
      }

      setBlurRoi(`${y1.toFixed(3)},${y2.toFixed(3)},${x1.toFixed(3)},${x2.toFixed(3)}`);
    };

    const onPointerUp = () => setDragState(null);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [dragState]);

  const startDrag = (e, mode) => {
    e.preventDefault();
    e.stopPropagation();
    if (mode === 'sub') setSelectedLayer('sub');
    else if (mode === 'tag') setSelectedLayer('tag');
    else setSelectedLayer('blur');
    setDragState({
      mode,
      startX: e.clientX,
      startY: e.clientY,
      initRoi: { ...parsedBlurRoi },
      initSubY: viSubY,
      initTag: { ...tagPos }
    });
  };

  const formatMmSs = (ms) => {
    const sec = Math.max(0, Math.floor((ms || 0) / 1000));
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  const togglePreviewPlay = () => {
    const v = previewVideoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    const poll = async () => {
      try {
        const res = await fetch(`${API_BASE}/studio/status/${jobId}`);
        if (res.status === 404) {
          clearInterval(timer);
          setJobData(prev => (prev?.status === 'running'
            ? { ...prev, status: 'error', stage: 'Đã dừng', error: 'Server đã khởi động lại nên phiên render cũ đã dừng.' }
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
      } catch {}
    };
    poll();
    const timer = setInterval(poll, 800);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [jobId]);

  const handleLoadFromTab1 = () => {
    try {
      const saved = JSON.parse(localStorage.getItem('tutien_video_ocr_state') || '{}');
      const path = saved.preparedLocalPath || (saved.sourceType === 'local' ? saved.videoPath : '');
      if (!path) {
        setErrorMsg('Chưa có đường dẫn file video cục bộ ở Tab 1. Hãy mở/tải video ở Tab 1 trước hoặc dán đường dẫn .mp4 vào đây.');
        return;
      }
      setVideoPath(path);
      if (saved.roi) setBlurRoi(saved.roi);
      setErrorMsg('');
    } catch {
      setErrorMsg('Không đọc được thông tin video từ Tab 1.');
    }
  };

  const fetchCloneVoices = async () => {
    try {
      const res = await fetch(`${API_BASE}/studio/voicestudio-voices`);
      if (!res.ok) return;
      const data = await res.json();
      setCloneVoices(Array.isArray(data.voices) ? data.voices : []);
      setVsServerAlive(Boolean(data.serverAlive));
    } catch {}
  };

  useEffect(() => {
    fetchCloneVoices();
  }, []);

  const allVoiceOptions = useMemo(() => {
    const mappedClones = cloneVoices.map(cv => ({
      id: cv.id,
      engine: 'voicestudio',
      voice: cv.name,
      rate: '+0%',
      pitch: '+0Hz',
      refAudioPath: cv.path,
      label: `🧬 ${cv.name} (${cv.source})`
    }));
    return [...VOICE_PRESETS, ...mappedClones];
  }, [cloneVoices]);

  const activeVoicePreset = useMemo(
    () => allVoiceOptions.find(v => v.id === voicePresetId) || VOICE_PRESETS[0],
    [voicePresetId, allVoiceOptions]
  );

  const handlePreviewVoice = async (preset = activeVoicePreset) => {
    setErrorMsg('');
    setIsPreviewingVoice(true);
    try {
      const res = await fetch(`${API_BASE}/studio/voice-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voice: preset.voice,
          voiceRate: preset.rate,
          voicePitch: preset.pitch,
          voiceEngine: preset.engine || 'edge',
          refAudioPath: preset.refAudioPath || ''
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Không tạo được audio nghe thử.');
        return;
      }
      setPreviewAudioUrl(data.audioUrl);
    } catch {
      setErrorMsg('Không kết nối được Backend để nghe thử voice.');
    } finally {
      setIsPreviewingVoice(false);
    }
  };

  const handleStartRender = async () => {
    setErrorMsg('');
    if (!videoPath.trim()) {
      setErrorMsg('Vui lòng nhập đường dẫn file Video MP4 hoặc bấm "Nạp Từ Tab 1".');
      return;
    }
    const viSrtContent = effectiveSrtFile?.subtitles?.length
      ? generateSRT(effectiveSrtFile.subtitles, true)
      : '';

    if ((burnViSub || ttsDub) && !viSrtContent.trim()) {
      setErrorMsg('Chưa có phụ đề Tiếng Việt từ Tab 2. Hãy nạp hoặc dịch SRT ở Tab 2 trước.');
      return;
    }

    const tagsAssContent = burnTags && activeCharsCount > 0
      ? generateCharacterIntroASS(
          characters, files, false, {}, 0, tagDurationSec, 'clean_compact', '',
          tagPos, { fontSize: tagFontSize, colorHex: tagColor }
        )
      : '';

    try {
      const res = await fetch(`${API_BASE}/studio/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoPath: videoPath.trim(),
          viSrtContent,
          tagsAssContent,
          blurSub,
          blurMode,
          blurRoi,
          blurStrength,
          burnViSub,
          viSubMarginV,
          viSubY,
          viSubFontSize,
          viSubColor: cssHexToAssColor(viSubColor, '&H0000FFFF').replace(/&$/, ''),
          viSubBgBox,
          burnTags: burnTags && activeCharsCount > 0,
          ttsDub,
          voice: activeVoicePreset.voice,
          voiceRate: activeVoicePreset.rate,
          voicePitch: activeVoicePreset.pitch,
          voiceEngine: activeVoicePreset.engine || 'edge',
          refAudioPath: activeVoicePreset.refAudioPath || '',
          origVol: origVolPct / 100,
          voiceVol: voiceVolPct / 100,
          copyrightFilter,
          visualFlip,
          visualZoom,
          visualColor,
          visualVignette,
          customOutputPath
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Không thể khởi chạy Studio Edit.');
        return;
      }
      setRightViewMode('progress');
      setJobId(data.jobId);
      setJobData({
        id: data.jobId,
        status: 'running',
        stage: 'Đang khởi động Studio Edit...',
        progress: { stage: 1, percent: 5, detail: 'Đang chuẩn bị...' },
        outputPath: data.outputPath,
        streamUrl: data.streamUrl,
        logs: []
      });
    } catch {
      setErrorMsg('Không kết nối được Backend Server (cổng 3001).');
    }
  };

  const handleCancelRender = async () => {
    if (!jobId) return;
    try {
      await fetch(`${API_BASE}/studio/cancel/${jobId}`, { method: 'POST' });
    } catch {}
  };

  const isRunning = jobData?.status === 'running';

  return (
    <div className="ocr-studio-layout">
      <div className="ocr-grid" style={{ gridTemplateColumns: '48% minmax(0, 1fr)' }}>
        {/* LEFT: INPUTS, SUB/TAG/BLUR & AUDIO COPYRIGHT */}
        <div className="ocr-config-col">
          <div className="studio-card" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="studio-card-header" style={{ justifyContent: 'space-between', marginBottom: 2 }}>
              <div className="flex-center gap-2">
                <Film size={17} className="text-cyan" />
                <h3 style={{ fontSize: '0.95rem' }}>1. Nguồn Video, Sub Việt &amp; Intro Tag</h3>
              </div>
              <button type="button" className="btn-secondary-cyan" style={{ padding: '4px 10px', fontSize: 12 }} onClick={handleLoadFromTab1} disabled={isRunning}>
                🎬 Nạp Từ Tab 1
              </button>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Đường dẫn Video gốc (.mp4)</label>
              <input
                type="text"
                className="form-input font-mono"
                style={{ padding: '6px 10px', fontSize: 12 }}
                placeholder="D:\work\SRT Translation Tool\outputs\videos\...\video.mp4"
                value={videoPath}
                onChange={(e) => setVideoPath(e.target.value)}
                disabled={isRunning}
              />
            </div>

            <div className="form-row-3" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Sub Tiếng Việt (từ Tab 2)</label>
                <select
                  className="form-select"
                  style={{ padding: '6px 8px', fontSize: 12 }}
                  value={effectiveSrtFile?.id || ''}
                  onChange={(e) => setSelectedSrtFileId(e.target.value)}
                  disabled={isRunning}
                >
                  {files.length === 0 ? (
                    <option value="">Chưa có file SRT ở Tab 2</option>
                  ) : (
                    files.map(f => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({f.subtitles?.length || 0} dòng)
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Thẻ Nhân Vật / Địa Danh (Tab 5)</label>
                <div className="form-input flex-center gap-2" style={{ padding: '6px 10px', fontSize: 12, background: 'rgba(139,92,246,0.1)', borderColor: 'rgba(139,92,246,0.35)' }}>
                  <Tag size={14} className="text-purple" />
                  <span>{activeCharsCount > 0 ? `${activeCharsCount} thẻ sẵn sàng gắn` : 'Chưa có thẻ ở Tab 5'}</span>
                </div>
              </div>
            </div>

            {/* Visual & Sub Options */}
            <div className="advanced-box" style={{ padding: '10px 12px' }}>
              <div className="flex-center gap-2 mb-2 text-xs font-bold text-cyan">
                <EyeOff size={14} />
                <span>Xử Lý Hình Ảnh, Làm Mờ Sub Gốc &amp; Gắn Nhãn</span>
              </div>
              <div className="toggle-grid">
                <label className="toggle-pill">
                  <input type="checkbox" checked={blurSub} onChange={(e) => setBlurSub(e.target.checked)} disabled={isRunning} />
                  <span>Làm mờ / che sub cũ</span>
                </label>
                <label className="toggle-pill">
                  <input type="checkbox" checked={burnViSub} onChange={(e) => setBurnViSub(e.target.checked)} disabled={isRunning} />
                  <span>Ghép Sub Việt</span>
                </label>
                <label className="toggle-pill">
                  <input type="checkbox" checked={burnTags} onChange={(e) => setBurnTags(e.target.checked)} disabled={isRunning || activeCharsCount === 0} />
                  <span>Gắn Tag Nhân Vật/Địa Danh</span>
                </label>
              </div>
              {blurSub && (
                <div className="form-row-3 mt-2" style={{ gridTemplateColumns: '1fr 1.4fr', gap: 8 }}>
                  <select className="form-select" style={{ padding: '5px 8px', fontSize: 12 }} value={blurMode} onChange={(e) => setBlurMode(e.target.value)} disabled={isRunning}>
                    <option value="blur">Làm mờ tự nhiên (BoxBlur)</option>
                    <option value="solid">Che hộp đen mờ</option>
                  </select>
                  <input type="text" className="form-input font-mono" style={{ padding: '5px 8px', fontSize: 12 }} value={blurRoi} onChange={(e) => setBlurRoi(e.target.value)} disabled={isRunning} placeholder="Vùng che: 0.78,0.97,0.05,0.95" />
                </div>
              )}

              {/* Visual Anti-Copyright */}
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px dashed rgba(148,163,184,0.2)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div className="flex-center gap-2" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <span className="text-xs font-bold text-amber flex-center gap-1">
                    <ShieldAlert size={13} /> Chống bản quyền hình ảnh:
                  </span>
                  <label className="text-xs flex-center gap-2" style={{ minWidth: 170 }}>
                    <span>Zoom: <strong>{Math.round(visualZoom * 100)}%</strong></span>
                    <input
                      type="range"
                      min={1.0}
                      max={1.20}
                      step={0.02}
                      value={visualZoom}
                      onChange={(e) => setVisualZoom(Number(e.target.value))}
                      disabled={isRunning}
                      style={{ flex: 1 }}
                    />
                  </label>
                </div>
                <div className="toggle-grid">
                  <label className="toggle-pill">
                    <input type="checkbox" checked={visualFlip} onChange={(e) => setVisualFlip(e.target.checked)} disabled={isRunning} />
                    <span>Lật ngang (Mirror)</span>
                  </label>
                  <label className="toggle-pill">
                    <input type="checkbox" checked={visualColor} onChange={(e) => setVisualColor(e.target.checked)} disabled={isRunning} />
                    <span>Chỉnh màu nhẹ</span>
                  </label>
                  <label className="toggle-pill">
                    <input type="checkbox" checked={visualVignette} onChange={(e) => setVisualVignette(e.target.checked)} disabled={isRunning} />
                    <span>Vignette tối góc</span>
                  </label>
                </div>
              </div>
            </div>

            {/* Audio & Copyright Filter Options */}
            <div className="advanced-box" style={{ padding: '10px 12px' }}>
              <div className="flex-center gap-2 mb-2 text-xs font-bold text-yellow">
                <Volume2 size={14} />
                <span>Lồng Tiếng AI, Âm Thanh &amp; Lọc Nhạc Nền Tránh Bản Quyền</span>
              </div>
              <div className="form-row-3" style={{ gridTemplateColumns: 'auto 1fr auto auto', gap: 6, alignItems: 'center', marginBottom: 8 }}>
                <label className="toggle-pill">
                  <input type="checkbox" checked={ttsDub} onChange={(e) => setTtsDub(e.target.checked)} disabled={isRunning} />
                  <span>Tạo Voice AI</span>
                </label>
                <select className="form-select" style={{ padding: '5px 8px', fontSize: 12 }} value={voicePresetId} onChange={(e) => setVoicePresetId(e.target.value)} disabled={isRunning || !ttsDub}>
                  <optgroup label="🎙️ Giọng Có Sẵn (10 Kiểu Tu Tiên)">
                    {VOICE_PRESETS.map(vp => (
                      <option key={vp.id} value={vp.id}>{vp.label}</option>
                    ))}
                  </optgroup>
                  {cloneVoices.length > 0 && (
                    <optgroup label={`🧬 Giọng Nhân Bản VoiceStudio (${vsServerAlive ? 'Server 3900 Sẵn sàng' : 'Chưa bật VoiceStudio 3900'})`}>
                      {allVoiceOptions.filter(v => v.engine === 'voicestudio').map(cv => (
                        <option key={cv.id} value={cv.id}>{cv.label}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '5px 8px', fontSize: 12 }}
                  onClick={fetchCloneVoices}
                  disabled={isRunning}
                  title="Quét lại giọng nhân bản trong VoiceStudio (OmniVoice\voices & outputs\voices)"
                >
                  <RefreshCw size={13} />
                </button>
                <button
                  type="button"
                  className="btn-secondary-cyan"
                  style={{ padding: '5px 10px', fontSize: 12 }}
                  onClick={() => handlePreviewVoice(activeVoicePreset)}
                  disabled={isRunning || isPreviewingVoice || !ttsDub}
                  title="Nghe thử mẫu giọng đọc này"
                >
                  {isPreviewingVoice ? <RefreshCw size={13} className="spinner" /> : <Volume2 size={13} />}
                  <span>{isPreviewingVoice ? 'Đang tạo...' : 'Nghe Thử'}</span>
                </button>
              </div>
              {previewAudioUrl && ttsDub && (
                <div className="mb-2" style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'rgba(6,182,212,0.08)', padding: '6px 10px', borderRadius: 6, border: '1px solid rgba(6,182,212,0.25)' }}>
                  <span className="text-xs text-cyan" style={{ whiteSpace: 'nowrap' }}>Mẫu {activeVoicePreset.label.split('—')[0]}:</span>
                  <audio key={previewAudioUrl} src={previewAudioUrl} controls autoPlay style={{ height: 28, flex: 1 }} />
                </div>
              )}

              <div className="form-row-3" style={{ gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 8 }}>
                <div>
                  <div className="flex-between text-xs mb-1">
                    <span>Âm thanh gốc:</span>
                    <strong className="text-cyan">{origVolPct}%</strong>
                  </div>
                  <input type="range" min={0} max={100} step={5} value={origVolPct} onChange={(e) => setOrigVolPct(Number(e.target.value))} disabled={isRunning} style={{ width: '100%' }} />
                </div>
                <div>
                  <div className="flex-between text-xs mb-1">
                    <span>Âm lượng Voice AI:</span>
                    <strong className="text-green">{voiceVolPct}%</strong>
                  </div>
                  <input type="range" min={50} max={160} step={5} value={voiceVolPct} onChange={(e) => setVoiceVolPct(Number(e.target.value))} disabled={isRunning || !ttsDub} style={{ width: '100%' }} />
                </div>
              </div>

              <div className="flex-center gap-2" style={{ justifyContent: 'space-between' }}>
                <span className="text-xs flex-center gap-1 text-muted">
                  <ShieldAlert size={13} className="text-amber" /> Lọc nhạc nền bản quyền:
                </span>
                <select className="form-select" style={{ padding: '5px 8px', fontSize: 12, flex: 1 }} value={copyrightFilter} onChange={(e) => setCopyrightFilter(e.target.value)} disabled={isRunning}>
                  <option value="light">🛡️ Lọc nhẹ (Đổi Pitch +2% &amp; EQ chống quét BGM)</option>
                  <option value="vocal_only">🎙️ Chỉ giữ dải thoại gốc (Cắt bass/treble nhạc nền)</option>
                  <option value="demucs">🤖 Demucs AI + Chống quét YT (Tách BGM + Gate + Pitch/EQ)</option>
                  <option value="mute">🔇 Tắt hẳn âm thanh gốc (0%)</option>
                  <option value="none">Không lọc âm thanh gốc</option>
                </select>
              </div>
            </div>

            <div className="input-action-row">
              <FolderOutput size={15} className="text-muted" />
              <input
                type="text"
                className="form-input font-mono"
                style={{ padding: '6px 10px', fontSize: 12 }}
                placeholder="File xuất mặc định: outputs/published/<tên_video>/<tên_video>_final.mp4"
                value={customOutputPath}
                onChange={(e) => setCustomOutputPath(e.target.value)}
                disabled={isRunning}
              />
            </div>

            {errorMsg && (
              <div className="alert-error">
                <AlertCircle size={15} />
                <span>{errorMsg}</span>
              </div>
            )}

            {!isRunning ? (
              <button type="button" className="btn-primary-glow w-full" onClick={handleStartRender}>
                <Play size={17} />
                <span>🎬 Xuất Final Video (Voice + Sub + Tag + Lọc Âm)</span>
              </button>
            ) : (
              <button type="button" className="btn-danger-glow w-full" onClick={handleCancelRender}>
                <Square size={17} />
                <span>Dừng Render</span>
              </button>
            )}
          </div>
        </div>

        {/* RIGHT: INTERACTIVE PREVIEW & DRAG-DROP EDITOR + RENDER PROGRESS */}
        <div className="ocr-result-col">
          <div className="studio-card" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '12px 14px', gap: 10 }}>
            <div className="studio-card-header" style={{ justifyContent: 'space-between', marginBottom: 0, flexWrap: 'wrap', gap: 8 }}>
              <div className="flex-center gap-2">
                <Sparkles size={17} className="text-green" />
                <h3 style={{ fontSize: '0.95rem' }}>2. Xem Trước, Kéo Thả &amp; Xuất Video</h3>
              </div>
              <div className="flex-center gap-2">
                <button
                  type="button"
                  className={rightViewMode === 'preview' ? 'btn-secondary-cyan' : 'btn-subtle'}
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => setRightViewMode('preview')}
                >
                  🎨 Kéo Thả Preview
                </button>
                <button
                  type="button"
                  className={rightViewMode === 'progress' ? 'btn-secondary-cyan' : 'btn-subtle'}
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() => setRightViewMode('progress')}
                >
                  🎬 Tiến Trình {jobData ? `(${jobData.status === 'completed' ? 'Xong' : jobData.status === 'error' ? 'Lỗi' : `${Math.round(jobData.progress?.percent || 0)}%`})` : ''}
                </button>
              </div>
            </div>

            {rightViewMode === 'preview' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
                <div className="text-xs text-muted" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                  <span>Kéo ô <strong>Blur</strong> (và 4 góc) để che sub cũ • Kéo <strong>Sub Việt</strong> lên/xuống • Kéo <strong>Tag Nhân Vật</strong> đến vị trí bất kỳ.</span>
                  <button
                    type="button"
                    className="btn-subtle"
                    style={{ padding: '2px 8px', fontSize: 11 }}
                    onClick={() => {
                      setBlurRoi('0.78,0.97,0.05,0.95');
                      setViSubY(0.915);
                      setTagPos({ x: 0.5, y: 0.09 });
                    }}
                  >
                    <RotateCcw size={11} /> Mặc định
                  </button>
                </div>

                {/* INTERACTIVE STAGE (matches natural video aspect ratio to avoid letterbox offset) */}
                <div
                  ref={stageRef}
                  style={{
                    position: 'relative',
                    width: videoNaturalSize.w >= videoNaturalSize.h ? '100%' : 'auto',
                    height: videoNaturalSize.w >= videoNaturalSize.h ? 'auto' : 380,
                    maxWidth: '100%',
                    aspectRatio: `${videoNaturalSize.w} / ${videoNaturalSize.h}`,
                    maxHeight: 400,
                    margin: '0 auto',
                    background: '#090d16',
                    borderRadius: 10,
                    overflow: 'hidden',
                    border: '1px solid rgba(56,189,248,0.28)',
                    userSelect: 'none',
                    touchAction: 'none'
                  }}
                >
                  {previewStreamUrl ? (
                    <video
                      ref={previewVideoRef}
                      src={previewStreamUrl}
                      preload="metadata"
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'fill',
                        display: 'block',
                        pointerEvents: 'none',
                        transform: `${visualFlip ? 'scaleX(-1) ' : ''}scale(${visualZoom})`,
                        filter: visualColor ? 'brightness(1.03) contrast(1.06) saturate(1.08)' : 'none',
                        transition: 'transform 120ms ease, filter 120ms ease'
                      }}
                      onTimeUpdate={(e) => setVideoTimeMs(Math.round(e.currentTarget.currentTime * 1000))}
                      onLoadedMetadata={(e) => {
                        setVideoDurationMs(Math.round((e.currentTarget.duration || 0) * 1000));
                        if (e.currentTarget.videoWidth > 0 && e.currentTarget.videoHeight > 0) {
                          setVideoNaturalSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight });
                        }
                      }}
                      onPlay={() => setIsPreviewPlaying(true)}
                      onPause={() => setIsPreviewPlaying(false)}
                      onEnded={() => setIsPreviewPlaying(false)}
                    />
                  ) : (
                    <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'rgba(148,163,184,0.65)', gap: 6, pointerEvents: 'none' }}>
                      <Film size={36} />
                      <span style={{ fontSize: 12 }}>Nạp video từ Tab 1 hoặc dán đường dẫn .mp4 để xem khung hình thật</span>
                    </div>
                  )}

                  {visualVignette && (
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        pointerEvents: 'none',
                        background: 'radial-gradient(circle, rgba(0,0,0,0) 58%, rgba(0,0,0,0.48) 100%)',
                        zIndex: 5
                      }}
                    />
                  )}

                  {/* DRAGGABLE & RESIZABLE BLUR BOX */}
                  {blurSub && (
                    <div
                      onPointerDown={(e) => startDrag(e, 'blur-move')}
                      title="Kéo để di chuyển vùng che sub cũ"
                      style={{
                        position: 'absolute',
                        top: `${parsedBlurRoi.y1 * 100}%`,
                        left: `${parsedBlurRoi.x1 * 100}%`,
                        width: `${(parsedBlurRoi.x2 - parsedBlurRoi.x1) * 100}%`,
                        height: `${(parsedBlurRoi.y2 - parsedBlurRoi.y1) * 100}%`,
                        background: blurMode === 'solid'
                          ? `rgba(0,0,0,${(0.55 + (blurStrength / 30) * 0.40).toFixed(2)})`
                          : 'rgba(15,23,42,0.35)',
                        backdropFilter: blurMode === 'solid' ? 'none' : `blur(${Math.max(3, Math.round(blurStrength * 0.65))}px)`,
                        border: selectedLayer === 'blur' ? '2px solid #38bdf8' : '1.5px dashed rgba(56,189,248,0.65)',
                        boxShadow: selectedLayer === 'blur' ? '0 0 0 2px rgba(56,189,248,0.28)' : 'none',
                        borderRadius: 4,
                        cursor: 'move',
                        zIndex: 10,
                        boxSizing: 'border-box'
                      }}
                    >
                      <span style={{
                        position: 'absolute', top: -18, left: 0, fontSize: 10, fontWeight: 700,
                        background: '#0284c7', color: '#fff', padding: '1px 6px', borderRadius: 4,
                        pointerEvents: 'none', whiteSpace: 'nowrap'
                      }}>
                        Che Sub Cũ ({blurMode === 'solid' ? 'Hộp đen' : 'Blur'})
                      </span>
                      {[
                        { key: 'blur-nw', style: { top: -5, left: -5, cursor: 'nwse-resize' } },
                        { key: 'blur-ne', style: { top: -5, right: -5, cursor: 'nesw-resize' } },
                        { key: 'blur-sw', style: { bottom: -5, left: -5, cursor: 'nesw-resize' } },
                        { key: 'blur-se', style: { bottom: -5, right: -5, cursor: 'nwse-resize' } },
                      ].map(h => (
                        <div
                          key={h.key}
                          onPointerDown={(e) => startDrag(e, h.key)}
                          style={{
                            position: 'absolute', width: 10, height: 10, borderRadius: 2,
                            background: '#38bdf8', border: '1.5px solid #0f172a', ...h.style
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {/* DRAGGABLE VIETNAMESE SUBTITLE */}
                  {burnViSub && (
                    <div
                      onPointerDown={(e) => startDrag(e, 'sub')}
                      title="Kéo lên / xuống để chỉnh vị trí Sub Việt"
                      style={{
                        position: 'absolute',
                        top: `${viSubY * 100}%`,
                        left: '50%',
                        transform: 'translate(-50%, -50%)',
                        width: 'max-content',
                        maxWidth: '90%',
                        padding: '3px 10px',
                        borderRadius: 6,
                        background: viSubBgBox === 'box' ? 'rgba(0,0,0,0.78)' : 'rgba(0,0,0,0.25)',
                        border: selectedLayer === 'sub' ? '2px solid #fde047' : '1px dashed rgba(250,204,21,0.65)',
                        boxShadow: selectedLayer === 'sub' ? '0 0 0 2px rgba(250,204,21,0.28)' : 'none',
                        color: viSubColor,
                        fontWeight: 700,
                        fontSize: Math.max(11, Math.round(viSubFontSize * 0.65)),
                        lineHeight: 1.3,
                        textAlign: 'center',
                        textShadow: '0 1px 3px #000, 0 0 6px #000',
                        cursor: 'ns-resize',
                        zIndex: 20,
                        whiteSpace: 'pre-wrap'
                      }}
                    >
                      {activePreviewSub}
                    </div>
                  )}

                  {/* DRAGGABLE CHARACTER / LOCATION TAG */}
                  {burnTags && (
                    <div
                      onPointerDown={(e) => startDrag(e, 'tag')}
                      title="Kéo thả để đặt vị trí Thẻ Nhân Vật / Địa Danh"
                      style={{
                        position: 'absolute',
                        top: `${tagPos.y * 100}%`,
                        left: `${tagPos.x * 100}%`,
                        transform: 'translate(-50%, -50%)',
                        padding: '4px 12px',
                        borderRadius: 6,
                        background: 'rgba(15,23,42,0.78)',
                        border: selectedLayer === 'tag' ? '2px solid #a855f7' : '1.5px dashed rgba(168,85,247,0.7)',
                        boxShadow: selectedLayer === 'tag' ? '0 0 0 2px rgba(168,85,247,0.3)' : 'none',
                        color: tagColor,
                        fontWeight: 800,
                        fontSize: Math.max(10, Math.round(tagFontSize * 0.28)),
                        letterSpacing: 0.4,
                        textShadow: '0 1px 3px #000',
                        cursor: 'grab',
                        zIndex: 30,
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {activePreviewTag}
                    </div>
                  )}
                </div>

                {/* VIDEO SCRUBBER & COORDINATES */}
                <div className="advanced-box" style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="flex-center gap-2">
                    <button
                      type="button"
                      className="btn-secondary-cyan"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      onClick={togglePreviewPlay}
                      disabled={!previewStreamUrl}
                    >
                      {isPreviewPlaying ? <Pause size={13} /> : <Play size={13} />}
                      <span>{isPreviewPlaying ? 'Tạm dừng' : 'Phát'}</span>
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(1000, videoDurationMs)}
                      value={Math.min(videoTimeMs, Math.max(1000, videoDurationMs))}
                      disabled={!previewStreamUrl || videoDurationMs <= 0}
                      onChange={(e) => {
                        const ms = Number(e.target.value);
                        setVideoTimeMs(ms);
                        if (previewVideoRef.current) {
                          previewVideoRef.current.currentTime = ms / 1000;
                        }
                      }}
                      style={{ flex: 1 }}
                    />
                    <span className="text-xs font-mono text-muted" style={{ minWidth: 82, textAlign: 'right' }}>
                      {formatMmSs(videoTimeMs)} / {formatMmSs(videoDurationMs)}
                    </span>
                  </div>
                  <div className="text-xs font-mono text-muted" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <span>Blur: {blurRoi}</span>
                    <span>Sub Việt: MarginV={viSubMarginV}px</span>
                    <span>Tag: X={Math.round(tagPos.x * 100)}%, Y={Math.round(tagPos.y * 100)}%</span>
                  </div>
                </div>

                {/* SELECTED LAYER INSPECTOR */}
                <div className="advanced-box" style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="flex-center gap-2" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                    <span className="text-xs font-bold text-cyan">✏️ Chọn &amp; Chỉnh Sửa Lớp:</span>
                    <div className="flex-center gap-1">
                      {[
                        { id: 'blur', label: '1. Vùng Blur' },
                        { id: 'sub', label: '2. Sub Việt' },
                        { id: 'tag', label: '3. Tag Nhân Vật' },
                      ].map(tab => (
                        <button
                          key={tab.id}
                          type="button"
                          className={selectedLayer === tab.id ? 'btn-secondary-cyan' : 'btn-subtle'}
                          style={{ padding: '3px 8px', fontSize: 11 }}
                          onClick={() => setSelectedLayer(tab.id)}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {selectedLayer === 'blur' && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 1fr auto', gap: 8, alignItems: 'center' }}>
                      <label className="toggle-pill" style={{ padding: '4px 8px' }}>
                        <input type="checkbox" checked={blurSub} onChange={(e) => setBlurSub(e.target.checked)} disabled={isRunning} />
                        <span>Bật</span>
                      </label>
                      <select className="form-select" style={{ padding: '4px 8px', fontSize: 12 }} value={blurMode} onChange={(e) => setBlurMode(e.target.value)} disabled={isRunning}>
                        <option value="blur">Làm mờ (BoxBlur)</option>
                        <option value="solid">Che hộp đen mờ</option>
                      </select>
                      <label className="text-xs flex-center gap-2">
                        <span style={{ whiteSpace: 'nowrap' }}>{blurMode === 'solid' ? 'Độ đậm' : 'Độ mờ'}: <strong>{blurStrength}</strong></span>
                        <input type="range" min={4} max={30} value={blurStrength} onChange={(e) => setBlurStrength(Number(e.target.value))} disabled={isRunning} style={{ flex: 1 }} />
                      </label>
                      <button
                        type="button"
                        className="btn-subtle"
                        style={{ padding: '4px 8px', fontSize: 11 }}
                        onClick={() => {
                          const w = parsedBlurRoi.x2 - parsedBlurRoi.x1;
                          const x1 = Math.max(0, (1 - w) / 2);
                          setBlurRoi(`${parsedBlurRoi.y1.toFixed(3)},${parsedBlurRoi.y2.toFixed(3)},${x1.toFixed(3)},${(x1 + w).toFixed(3)}`);
                        }}
                      >
                        Căn giữa
                      </button>
                    </div>
                  )}

                  {selectedLayer === 'sub' && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto auto', gap: 8, alignItems: 'center' }}>
                      <label className="toggle-pill" style={{ padding: '4px 8px' }}>
                        <input type="checkbox" checked={burnViSub} onChange={(e) => setBurnViSub(e.target.checked)} disabled={isRunning} />
                        <span>Bật</span>
                      </label>
                      <label className="text-xs flex-center gap-2">
                        <span style={{ whiteSpace: 'nowrap' }}>Cỡ chữ: <strong>{viSubFontSize}</strong></span>
                        <input type="range" min={16} max={40} value={viSubFontSize} onChange={(e) => setViSubFontSize(Number(e.target.value))} disabled={isRunning} style={{ flex: 1 }} />
                      </label>
                      <select className="form-select" style={{ padding: '4px 8px', fontSize: 12 }} value={viSubBgBox} onChange={(e) => setViSubBgBox(e.target.value)} disabled={isRunning}>
                        <option value="outline">Viền đen sắc nét</option>
                        <option value="box">Hộp nền tối</option>
                      </select>
                      <div className="flex-center gap-1">
                        {['#FDE047', '#FFFFFF', '#22D3EE', '#FB923C'].map(c => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setViSubColor(c)}
                            title={`Màu ${c}`}
                            style={{
                              width: 18, height: 18, borderRadius: '50%', background: c,
                              border: viSubColor === c ? '2px solid #fff' : '1px solid rgba(255,255,255,0.3)',
                              cursor: 'pointer'
                            }}
                          />
                        ))}
                        <input type="color" value={viSubColor} onChange={(e) => setViSubColor(e.target.value)} style={{ width: 22, height: 22, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }} />
                      </div>
                    </div>
                  )}

                  {selectedLayer === 'tag' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 1fr auto', gap: 8, alignItems: 'center' }}>
                        <label className="toggle-pill" style={{ padding: '4px 8px' }}>
                          <input type="checkbox" checked={burnTags} onChange={(e) => setBurnTags(e.target.checked)} disabled={isRunning || activeCharsCount === 0} />
                          <span>Bật</span>
                        </label>
                        <label className="text-xs flex-center gap-2">
                          <span style={{ whiteSpace: 'nowrap' }}>Cỡ chữ: <strong>{tagFontSize}</strong></span>
                          <input type="range" min={28} max={72} value={tagFontSize} onChange={(e) => setTagFontSize(Number(e.target.value))} disabled={isRunning} style={{ flex: 1 }} />
                        </label>
                        <label className="text-xs flex-center gap-2">
                          <span style={{ whiteSpace: 'nowrap' }}>Hiện: <strong>{tagDurationSec}s</strong></span>
                          <input type="range" min={1} max={5} step={0.5} value={tagDurationSec} onChange={(e) => setTagDurationSec(Number(e.target.value))} disabled={isRunning} style={{ flex: 1 }} />
                        </label>
                        <div className="flex-center gap-1">
                          {['#22D3EE', '#FDE047', '#FFFFFF', '#F472B6'].map(c => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => setTagColor(c)}
                              title={`Màu ${c}`}
                              style={{
                                width: 18, height: 18, borderRadius: '50%', background: c,
                                border: tagColor === c ? '2px solid #fff' : '1px solid rgba(255,255,255,0.3)',
                                cursor: 'pointer'
                              }}
                            />
                          ))}
                          <input type="color" value={tagColor} onChange={(e) => setTagColor(e.target.value)} style={{ width: 22, height: 22, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }} />
                        </div>
                      </div>
                      {activeCharsCount > 0 && (
                        <div className="flex-center gap-2">
                          <span className="text-xs text-muted" style={{ whiteSpace: 'nowrap' }}>Xem nhanh thẻ:</span>
                          <select
                            className="form-select"
                            style={{ padding: '4px 8px', fontSize: 12, flex: 1 }}
                            defaultValue=""
                            onChange={(e) => {
                              const ms = Number(e.target.value);
                              if (!Number.isFinite(ms)) return;
                              setVideoTimeMs(ms);
                              if (previewVideoRef.current) {
                                previewVideoRef.current.currentTime = ms / 1000;
                              }
                            }}
                          >
                            <option value="" disabled>Chọn nhân vật để tua video tới đúng cảnh...</option>
                            {characters.filter(c => c.enabled !== false).map((c, idx) => (
                              <option key={`${c.name}_${idx}`} value={srtTimeToMs(c.firstTimestamp)}>
                                [{c.firstTimestamp || '00:00:00'}] {c.name} {c.role ? `— ${c.role}` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : !jobData ? (
              <div className="empty-ocr-state" style={{ flex: 1 }}>
                <Film size={42} className="text-muted" style={{ opacity: 0.45 }} />
                <h4>Chưa có tiến trình Studio Edit nào</h4>
                <p>
                  Cấu hình ở bên trái hoặc chỉnh vị trí ở tab <strong>Kéo Thả Preview</strong> rồi nhấn <strong>Xuất Final Video</strong>.
                </p>
              </div>
            ) : (
              <>
                {jobData.outputPath && (
                  <div className="output-path-bar">
                    <span className="text-xs text-muted">Final:</span>
                    <code className="text-xs font-mono truncate" style={{ minWidth: 0 }}>{jobData.outputPath}</code>
                  </div>
                )}

                {jobData.progress && (
                  <div className="ocr-progress-wrap">
                    <div className="ocr-progress-top" style={{ gap: 8 }}>
                      <span className="text-xs text-cyan font-mono truncate" style={{ minWidth: 0, flex: 1 }}>
                        {jobData.progress.detail || jobData.stage}
                      </span>
                      <span className="text-xs font-mono font-bold text-main">
                        {Math.round(jobData.progress.percent || 0)}%
                      </span>
                    </div>
                    <div className="ocr-progress-bar-bg">
                      <div className="ocr-progress-bar-fill" style={{ width: `${Math.min(100, Math.max(3, jobData.progress.percent || 0))}%` }} />
                    </div>
                  </div>
                )}

                {jobData.error && (
                  <div className="alert-error">
                    <AlertCircle size={16} />
                    <span>{jobData.error}</span>
                  </div>
                )}

                <div className="ocr-log-console" style={{ height: jobData.status === 'completed' ? 68 : 110 }}>
                  {(jobData.logs || []).length === 0 ? (
                    <div className="text-muted text-xs flex-center gap-1"><Terminal size={12} /> Đang chờ log...</div>
                  ) : (
                    jobData.logs.map((line, i) => <div key={i} className="ocr-log-line">{line}</div>)
                  )}
                </div>

                {jobData.status === 'completed' && jobData.streamUrl && (
                  <div style={{ flex: 1, minHeight: 220, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div className="flex-center gap-2 text-xs font-bold text-green">
                      <Check size={14} /> Xem trước Final Video:
                    </div>
                    <video
                      src={jobData.streamUrl}
                      controls
                      style={{ width: '100%', flex: 1, maxHeight: 380, borderRadius: 8, background: '#000' }}
                    />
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
