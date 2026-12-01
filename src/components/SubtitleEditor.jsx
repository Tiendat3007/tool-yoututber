import React, { useState, useRef, useMemo } from 'react';
import {
  Upload, Sparkles, Download, Clock, Search, Replace, Trash2, Plus,
  Check, FileText, Zap, BookOpen, Layers, Eye, ArrowRight, EyeOff, FolderPlus, Archive, Save
} from 'lucide-react';

import { generateSRT, generateVTT, shiftSubtitlesTime } from '../utils/srtParser';
import { localTranslateLine, translateBatchWithGemini, translateBatchWithOrimise, translateSubtitlesWithThreadPool, fixInvertedHonorifics, proofreadOcrSubtitlesWithAI, polishVietnameseSubtitlesWithAI } from '../utils/translator';
import { PRONOUN_PRESETS } from '../data/defaultGlossary';

import DiffViewer from './DiffViewer';

export default function SubtitleEditor({
  files = [],
  activeFile,
  subtitles = [],
  setSubtitles,
  onOpenFilesNative,
  onSetFileHandle,
  onAddFiles,
  onAddFolder,
  onAddZip,
  onDropDataTransfer,
  onLoadSampleSeries,
  glossary,
  aiProvider = 'orimise',
  orimiseKey,
  orimiseBaseUrl,
  geminiKey,
  aiModel,
  concurrency = 4,
  setConcurrency,
  translateBatchSize = 60,
  setTranslateBatchSize,
  customPrompt,
  setCustomPrompt,
  activePresetId,
  characters = [],
  showDiffLog,
  setShowDiffLog,
  onExtractGlossary,
  isExtractingGlossary,
  extractedGlossaryTerms = [],
  onOpenScannedGlossary
}) {





  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [selectedIds, setSelectedIds] = useState([]);
  const [isDragging, setIsDragging] = useState(false);

  // Search & Replace modal / toolbar state
  const [showReplaceTool, setShowReplaceTool] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [useRegex, setUseRegex] = useState(false);

  // Time shift state
  const [showTimeShift, setShowTimeShift] = useState(false);
  const [shiftSeconds, setShiftSeconds] = useState(0);

  // Translation progress state
  const [isTranslating, setIsTranslating] = useState(false);
  const [autoProofreadOcr, setAutoProofreadOcr] = useState(false);
  const [translationProgress, setTranslationProgress] = useState('');

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const zipInputRef = useRef(null);

  // Handle Multi-file & Folder Drop
  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer) {
      onDropDataTransfer(e.dataTransfer);
    }
  };

  // Filter & Search
  const filteredSubtitles = subtitles.filter(s => {
    const q = searchTerm.toLowerCase().trim();
    const matchesSearch = !q ||
      s.originalText.toLowerCase().includes(q) ||
      s.translatedText.toLowerCase().includes(q) ||
      String(s.index).includes(q);

    if (filterStatus === 'all') return matchesSearch;
    return matchesSearch && s.status === filterStatus;
  });

  // Check if all currently filtered items are selected
  const isAllFilteredSelected = filteredSubtitles.length > 0 && filteredSubtitles.every(s => selectedIds.includes(s.id));
  const someFilteredSelected = filteredSubtitles.some(s => selectedIds.includes(s.id));

  // Select all currently filtered/found items
  const handleSelectAllFiltered = (e) => {
    const isChecked = e ? e.target.checked : !isAllFilteredSelected;
    if (isChecked) {
      const filteredIdSet = new Set(filteredSubtitles.map(s => s.id));
      setSelectedIds(prev => Array.from(new Set([...prev, ...filteredIdSet])));
    } else {
      const filteredIdSet = new Set(filteredSubtitles.map(s => s.id));
      setSelectedIds(prev => prev.filter(id => !filteredIdSet.has(id)));
    }
  };

  const handleSelectOnlyFiltered = () => {
    setSelectedIds(filteredSubtitles.map(s => s.id));
  };

  const handleDeselectFiltered = () => {
    const filteredIdSet = new Set(filteredSubtitles.map(s => s.id));
    setSelectedIds(prev => prev.filter(id => !filteredIdSet.has(id)));
  };

  const toggleSelect = (id) => {
    if (selectedIds.includes(id)) {
      setSelectedIds(selectedIds.filter(i => i !== id));
    } else {
      setSelectedIds([...selectedIds, id]);
    }
  };


  // Line edits
  const handleTextChange = (id, newText) => {
    setSubtitles(subtitles.map(s => {
      if (s.id === id) {
        return {
          ...s,
          previousText: s.translatedText,
          translatedText: newText,
          status: 'edited'
        };
      }
      return s;
    }));
  };

  const [translatingLineId, setTranslatingLineId] = useState(null);

  const handleTranslateSingleLine = (id) => {
    const activeRules = PRONOUN_PRESETS.find(p => p.id === activePresetId)?.rules || [];
    setSubtitles(subtitles.map(s => {
      if (s.id === id) {
        const translated = localTranslateLine(s.originalText, glossary, activeRules);
        return {
          ...s,
          previousText: s.translatedText,
          translatedText: translated,
          status: 'translated'
        };
      }
      return s;
    }));
  };

  // 🧠 Single Line AI Translation (Incorporating Context + JSON Glossary)
  const handleTranslateSingleLineAI = async (id) => {
    const sub = subtitles.find(s => s.id === id);
    if (!sub) return;

    const isOrimise = aiProvider === 'orimise';
    const activeKey = isOrimise ? orimiseKey : geminiKey;

    if (!activeKey) {
      alert(`Vui lòng nhập ${isOrimise ? 'Orimise' : 'Google Gemini'} API Key trong menu Cấu hình AI!`);
      return;
    }

    // Get 3-5 previous subtitles as context history to ensure consistent tone and pronouns
    const subIndex = subtitles.findIndex(s => s.id === id);
    const contextSubs = subtitles.slice(Math.max(0, subIndex - 4), subIndex);

    setTranslatingLineId(id);
    try {
      const fn = isOrimise ? translateBatchWithOrimise : translateBatchWithGemini;
      const resultMap = await fn({
        subtitles: [sub],
        contextSubtitles: contextSubs,
        apiKey: activeKey,
        baseUrl: orimiseBaseUrl,
        systemPrompt: customPrompt,
        glossary,
        model: aiModel,
        activePresetId,
        characters
      });

      if (resultMap.has(sub.index)) {
        setSubtitles(prev => prev.map(s => {
          if (s.id === id) {
            return {
              ...s,
              previousText: s.translatedText,
              translatedText: resultMap.get(sub.index),
              status: 'translated'
            };
          }
          return s;
        }));
      }
    } catch (err) {
      alert(`Lỗi khi dịch AI dòng này: ${err.message}`);
    } finally {
      setTranslatingLineId(null);
    }
  };


  // 1-Click Glossary Replace on selected or all lines
  const handleApplyGlossaryBatch = () => {
    const targetIds = selectedIds.length > 0 ? selectedIds : subtitles.map(s => s.id);
    const activeRules = PRONOUN_PRESETS.find(p => p.id === activePresetId)?.rules || [];

    setSubtitles(subtitles.map(s => {
      if (targetIds.includes(s.id)) {
        const translated = localTranslateLine(s.originalText, glossary, activeRules);
        return {
          ...s,
          previousText: s.translatedText,
          translatedText: translated,
          status: 'translated'
        };
      }
      return s;
    }));
  };

  const isSubtitleUntranslated = (sub) => {
    const tr = (sub.translatedText || '').trim();
    const orig = (sub.originalText || '').trim();
    return sub.status === 'untranslated' || !tr || (orig && tr === orig) || /[\u4e00-\u9fff]/.test(tr);
  };

  const untranslatedCount = useMemo(
    () => subtitles.filter(isSubtitleUntranslated).length,
    [subtitles]
  );

  // AI Translate Batch with Turbo Multi-Threading Pool + Incremental Chunk Auto-save
  const handleAIBatchTranslate = async (onlyUntranslated = false) => {
    const isOrimise = aiProvider === 'orimise';
    const activeKey = isOrimise ? orimiseKey : geminiKey;

    if (!activeKey) {
      alert(`Vui lòng nhập ${isOrimise ? 'Orimise' : 'Google Gemini'} API Key trong menu Cấu hình AI!`);
      return;
    }

    const targetSubtitles = onlyUntranslated
      ? subtitles.filter(isSubtitleUntranslated)
      : (selectedIds.length > 0
        ? subtitles.filter(s => selectedIds.includes(s.id))
        : subtitles);

    if (targetSubtitles.length === 0) {
      if (onlyUntranslated) {
        alert('Tất cả các dòng đã được dịch xong!');
      }
      return;
    }

    setIsTranslating(true);
    const providerName = isOrimise ? `Orimise (${aiModel})` : `Gemini (${aiModel})`;

    try {
      let effectiveTargets = targetSubtitles;
      const hasChinese = targetSubtitles.some(s => /[\u4e00-\u9fff]/.test(s.originalText || ''));
      if (autoProofreadOcr && hasChinese) {
        setTranslationProgress(`🛠️ Đang sửa lỗi OCR tiếng Trung trước khi dịch (${providerName})...`);
        const fixedList = await proofreadOcrSubtitlesWithAI({
          subtitles: targetSubtitles,
          aiProvider,
          orimiseKey,
          orimiseBaseUrl,
          geminiKey,
          aiModel,
          keepTranslatedText: true,
          onProgress: (done, total) => {
            setTranslationProgress(`🛠️ Đang hiệu đính OCR tiếng Trung ${done}/${total} khối...`);
          }
        });
        const fixedMap = new Map(fixedList.map(s => [s.index, s.originalText]));
        effectiveTargets = targetSubtitles.map(s => ({
          ...s,
          originalText: fixedMap.get(s.index) || s.originalText
        }));
        setSubtitles(prev => prev.map(s => (
          fixedMap.has(s.index) ? { ...s, originalText: fixedMap.get(s.index) } : s
        )));
      }

      setTranslationProgress(`⚡ Đang khởi chạy ${concurrency} luồng Turbo dịch ${effectiveTargets.length} dòng qua ${providerName}...`);

      const resultMap = await translateSubtitlesWithThreadPool({
        subtitles: effectiveTargets,
        isOrimise,
        apiKey: activeKey,
        baseUrl: orimiseBaseUrl,
        systemPrompt: customPrompt,
        glossary,
        model: aiModel,
        activePresetId,
        characters,
        batchSize: Number(translateBatchSize) || 60, // User selectable (30, 45, 60, 80, 100)
        concurrency: concurrency,
        onChunkTranslated: (chunkMap) => {
          setSubtitles(prev => prev.map(sub => {
            if (chunkMap.has(sub.index)) {
              return {
                ...sub,
                previousText: sub.translatedText,
                translatedText: chunkMap.get(sub.index),
                status: 'translated'
              };
            }
            return sub;
          }));
        },
        onProgress: (doneChunks, totalChunks, doneLines, total) => {
          setTranslationProgress(
            `⚡ Turbo ${concurrency} Luồng (${providerName}): Đã xong & tự lưu ${doneChunks}/${totalChunks} khối (${Math.round((doneChunks / totalChunks) * 100)}%) — ${doneLines}/${total} dòng...`
          );
        }
      });

      if (resultMap.size === 0) {
        alert('Không nhận được kết quả dịch nào từ AI. Vui lòng kiểm tra lại API Key, Model hoặc kết nối mạng trong Cấu Hình AI.');
        return;
      }

      setTranslationProgress(`🎉 Dịch AI hoàn tất & đã tự lưu ${resultMap.size} dòng bằng ${providerName}!`);
      setTimeout(() => setTranslationProgress(''), 3000);
    } catch (err) {
      alert(`Lỗi khi dịch AI (các khối đã xong trước đó đã được tự lưu): ${err.message}`);
    } finally {
      setIsTranslating(false);
    }
  };

  const handlePolishAllAI = async () => {
    if (!subtitles || subtitles.length === 0) {
      alert('Chưa có phụ đề nào để hậu kiểm!');
      return;
    }
    const isOrimise = aiProvider === 'orimise';
    const activeKey = isOrimise ? orimiseKey : geminiKey;
    if (!activeKey) {
      alert(`Vui lòng nhập ${isOrimise ? 'Orimise' : 'Google Gemini'} API Key trong menu Cấu hình AI!`);
      return;
    }

    const targets = selectedIds.length > 0
      ? subtitles.filter(s => selectedIds.includes(s.id))
      : subtitles;

    setIsTranslating(true);
    const providerName = isOrimise ? `Orimise (${aiModel})` : `Gemini (${aiModel})`;
    setTranslationProgress(`✨ Đang hậu kiểm & chuẩn hóa ${targets.length} dòng qua ${providerName}...`);

    try {
      const polishedMap = await polishVietnameseSubtitlesWithAI({
        subtitles: targets,
        aiProvider,
        orimiseKey,
        orimiseBaseUrl,
        geminiKey,
        aiModel,
        characters,
        onProgress: (done, total) => {
          setTranslationProgress(`✨ Đang hậu kiểm & rút gọn theo nhịp đọc ${done}/${total} khối...`);
        }
      });

      let changed = 0;
      setSubtitles(prev => prev.map(sub => {
        const nextText = polishedMap.get(sub.index);
        if (nextText && nextText.trim() && nextText !== sub.translatedText) {
          changed++;
          return {
            ...sub,
            previousText: sub.translatedText,
            translatedText: nextText,
            status: 'translated'
          };
        }
        return sub;
      }));

      setTranslationProgress(`🎉 Hậu kiểm hoàn tất: đã tinh chỉnh ${changed}/${targets.length} dòng!`);
      setTimeout(() => setTranslationProgress(''), 3500);
    } catch (err) {
      alert(`Lỗi khi hậu kiểm AI: ${err.message}`);
    } finally {
      setIsTranslating(false);
    }
  };

  // 🎯 1-Click Auto-Fix Inverted Honorifics Order (e.g. "Sư huynh Tô" -> "Tô sư huynh", "Sư đệ Tô" -> "Tô sư đệ")
  const handleFixHonorificsOrderAll = () => {
    if (!subtitles || subtitles.length === 0) {
      alert('Chưa có phụ đề nào để chuẩn hóa!');
      return;
    }

    let modifiedCount = 0;
    const updated = subtitles.map(sub => {
      const originalTextVi = sub.translatedText || '';
      const fixedTextVi = fixInvertedHonorifics(originalTextVi);
      if (fixedTextVi !== originalTextVi) {
        modifiedCount++;
        return {
          ...sub,
          previousText: sub.translatedText,
          translatedText: fixedTextVi,
          status: 'translated'
        };
      }
      return sub;
    });

    if (modifiedCount === 0) {
      alert('✅ Toàn bộ danh xưng trong file phụ đề này đã chuẩn xác 100%! Không phát hiện lỗi đảo từ nào (như Sư huynh Tô).');
      return;
    }

    setSubtitles(updated);
    setTranslationProgress(`🎉 Đã tự động chuẩn hóa thành công ${modifiedCount} câu danh xưng (Ví dụ: "Sư huynh Tô" ➔ "Tô sư huynh")!`);
    setTimeout(() => setTranslationProgress(''), 5000);
  };

  // Search & Replace
  const handleSearchAndReplace = () => {

    if (!findText) return;

    try {
      const regex = useRegex ? new RegExp(findText, 'g') : null;
      let count = 0;

      const updated = subtitles.map(s => {
        let newText = s.translatedText;
        if (useRegex && regex) {
          if (regex.test(newText)) {
            newText = newText.replace(regex, replaceText);
            count++;
          }
        } else {
          if (newText.includes(findText)) {
            newText = newText.split(findText).join(replaceText);
            count++;
          }
        }
        return {
          ...s,
          previousText: s.translatedText,
          translatedText: newText,
          status: 'edited'
        };
      });

      setSubtitles(updated);
      alert(`Đã thay thế thành công ở ${count} dòng trong file hiện tại!`);
    } catch (err) {
      alert(`Lỗi cú pháp Regex: ${err.message}`);
    }
  };

  // Time shift
  const handleApplyTimeShift = () => {
    const offsetMs = parseFloat(shiftSeconds) * 1000;
    if (isNaN(offsetMs) || offsetMs === 0) return;

    setSubtitles(shiftSubtitlesTime(subtitles, offsetMs));
    setShowTimeShift(false);
    alert(`Đã điều chỉnh mốc thời gian phụ đề (${shiftSeconds > 0 ? '+' : ''}${shiftSeconds} giây).`);
  };

  // Direct Overwrite to File on Disk (Remembers file location for silent 1-click save)
  const handleSaveDirectSRT = async () => {
    if (!activeFile) return;

    const srtContent = generateSRT(subtitles, true);
    const cleanFileName = (activeFile.name || 'subtitles.srt').replace(/^.*[\\/]/, '').replace(/ \/ /g, '_');
    const targetFileName = cleanFileName.endsWith('.srt') ? cleanFileName : `${cleanFileName}.srt`;

    // 1. If fileHandle exists from Native File System API, write directly with ZERO Save As dialogs!
    if (activeFile.fileHandle && activeFile.fileHandle.createWritable) {
      try {
        if (activeFile.fileHandle.queryPermission) {
          const hasPerm = (await activeFile.fileHandle.queryPermission({ mode: 'readwrite' })) === 'granted' ||
                          (activeFile.fileHandle.requestPermission && (await activeFile.fileHandle.requestPermission({ mode: 'readwrite' })) === 'granted');
          if (!hasPerm) {
            alert('Quyền ghi vào file bị từ chối.');
            return;
          }
        }
        const writable = await activeFile.fileHandle.createWritable();
        await writable.write(srtContent);
        await writable.close();
        alert(`✅ ĐÃ LƯU TRỰC TIẾP THÀNH CÔNG VÀO FILE GỐC ON DISK:\n"${activeFile.name}"`);
        return;
      } catch (err) {
        console.warn("Direct file handle write failed/cancelled, fallback to Save Picker:", err);
      }
    }


    // 2. Fallback to Native Save File Picker & REMEMBER handle for subsequent 1-click silent saves
    if (window.showSaveFilePicker) {
      try {
        const opts = {
          suggestedName: targetFileName,
          types: [{
            description: 'SubRip Subtitle File (*.srt)',
            accept: { 'text/plain': ['.srt'] }
          }]
        };
        const handle = await window.showSaveFilePicker(opts);
        const writable = await handle.createWritable();
        await writable.write(srtContent);
        await writable.close();

        // PERSIST FILE HANDLE so all future clicks write silently without Save As window!
        activeFile.fileHandle = handle;
        if (onSetFileHandle) {
          onSetFileHandle(activeFile.id, handle);
        }

        alert(`✅ ĐÃ GHI VÀ GHI NHỚ VỊ TRÍ FILE ON DISK:\n"${handle.name}"\n\nTừ bây giờ mỗi lần bấm nút Lưu Trực Tiếp, hệ thống sẽ lưu ngầm tức thì mà không hiện bảng hỏi nữa!`);
      } catch (err) {
        if (err.name !== 'AbortError') {
          alert(`Lỗi khi lưu file: ${err.message}`);
        }
      }
    } else {
      // Browser fallback download
      downloadFile(srtContent, targetFileName, 'text/plain');
    }
  };


  // Export single SRT & VTT (Download)
  const handleExportSRT = () => {
    const content = generateSRT(subtitles, true);
    const fileName = activeFile?.name || 'subtitles_tutien_translated.srt';
    downloadFile(content, fileName, 'text/plain');
  };

  const handleExportVTT = () => {
    const content = generateVTT(subtitles, true);
    const fileName = (activeFile?.name || 'subtitles').replace(/\.srt$/i, '') + '.vtt';
    downloadFile(content, fileName, 'text/plain');
  };

  const downloadFile = (content, filename, contentType) => {
    const blob = new Blob([content], { type: contentType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Delete line
  const handleDeleteLine = (id) => {
    setSubtitles(subtitles.filter(s => s.id !== id));
  };

  // Add line
  const handleAddLine = () => {
    const newId = `sub_${Date.now()}`;
    const newSub = {
      id: newId,
      index: subtitles.length + 1,
      startTime: '00:00:00,000',
      endTime: '00:00:03,000',
      originalText: 'Dòng phụ đề mới',
      previousText: 'Dòng phụ đề mới',
      translatedText: 'Dòng phụ đề mới',
      status: 'pending'
    };
    setSubtitles([...subtitles, newSub]);
  };

  return (


    <div className="editor-layout">
      {/* Upload Zone / Multi-file Drop Card */}
      {files.length === 0 ? (
        <div
          className={`dropzone-card ${isDragging ? 'dragging' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
        >
          <div className="dropzone-icon">
            <Upload size={48} className="text-cyan pulse" />
          </div>
          <h3>Kéo & Thả Thư Mục Chính (Chứa 50+ Folder con) Hoặc File .ZIP Vào Đây</h3>
          <p className="text-muted">Hệ thống tự động quét đệ quy mọi file .srt trong tất cả thư mục con chỉ trong 1 giây!</p>

          <div className="dropzone-actions">
            <button
              className="btn btn-cyan btn-lg"
              onClick={async () => {
                if (onOpenFolderNative) {
                  const handled = await onOpenFolderNative();
                  if (handled) return;
                }
                folderInputRef.current?.click();
              }}
              title="Quét toàn bộ thư mục và các thư mục con (Tự động liên kết lưu đè đĩa)"
            >
              <FolderPlus size={20} /> Thêm Nguyên Cả Thư Mục (Folder)
            </button>


            <button
              className="btn btn-purple btn-lg"
              onClick={() => zipInputRef.current?.click()}
            >
              <Archive size={20} /> Nạp File .ZIP Chứa Các Tập
            </button>

            <button
              className="btn btn-secondary btn-lg"
              onClick={async () => {
                if (onOpenFilesNative) {
                  const handled = await onOpenFilesNative();
                  if (handled) return;
                }
                fileInputRef.current?.click();
              }}
              title="Chọn các file SRT từ máy tính (Tự động ghi nhớ vị trí file để lưu trực tiếp 1-click)"
            >
              <FileText size={18} /> Chọn Các File SRT
            </button>

          </div>

          <div className="mt-4">
            <button className="btn btn-secondary btn-sm" onClick={onLoadSampleSeries}>
              <Sparkles size={16} className="text-cyan" /> Hoặc Nạp Bộ Phim Mẫu Demo (3 Tập SRT)
            </button>
          </div>

          <input
            type="file"
            ref={folderInputRef}
            webkitdirectory=""
            directory=""
            multiple
            onChange={(e) => onAddFolder(Array.from(e.target.files))}
            hidden
          />

          <input
            type="file"
            ref={zipInputRef}
            accept=".zip"
            onChange={(e) => e.target.files[0] && onAddZip(e.target.files[0])}
            hidden
          />

          <input
            type="file"
            ref={fileInputRef}
            accept=".srt"
            multiple
            onChange={(e) => onAddFiles(Array.from(e.target.files))}
            hidden
          />
        </div>
      ) : (
        <>
          {/* Main Toolbar */}
          <div className="toolbar-panel card-panel">
            {/* 💡 Inline Custom AI Translation Prompt for Current File */}
            <div className="prompt-inline-action-bar purple mb-2" style={{ width: '100%' }}>
              <Sparkles size={15} className="text-purple" />
              <input
                type="text"
                className="prompt-inline-input"
                placeholder="💡 Nhập prompt yêu cầu dịch AI cho file này (VD: Sư tôn - Đồ nhi, dịch sát nghĩa câu thoại ngắn, phong cách đô thị hào môn...)..."
                value={customPrompt || ''}
                onChange={e => setCustomPrompt && setCustomPrompt(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAIBatchTranslate()}
              />
              {customPrompt && (
                <button
                  type="button"
                  className="btn-icon text-muted"
                  onClick={() => setCustomPrompt && setCustomPrompt('')}
                  title="Xóa prompt dịch"
                  style={{ padding: '0 4px', fontSize: '0.8rem' }}
                >
                  ✕
                </button>
              )}
            </div>

            <div className="toolbar-group">
              {onExtractGlossary && (
                <button
                  className="btn btn-secondary btn-sm text-cyan font-bold"
                  onClick={onExtractGlossary}
                  disabled={isTranslating || isExtractingGlossary}
                  title="AI tự động quét file này để phát hiện nhân vật, môn phái, thuật ngữ mới chưa có trong Từ Điển"
                >
                  <Sparkles size={15} className={isExtractingGlossary ? 'spinner' : 'text-cyan'} />
                  <span>{isExtractingGlossary ? 'Đang Quét...' : '🧠 AI Quét Từ Mới'}</span>
                </button>
              )}

              {onOpenScannedGlossary && (
                <button
                  className={`btn btn-sm font-bold ${extractedGlossaryTerms && extractedGlossaryTerms.length > 0 ? 'btn-cyan btn-glow' : 'btn-secondary text-cyan'}`}
                  onClick={onOpenScannedGlossary}
                  title={`Xem danh sách ${extractedGlossaryTerms ? extractedGlossaryTerms.length : 0} thuật ngữ đã quét`}
                >
                  <BookOpen size={15} />
                  <span>📖 Xem Từ Đã Quét ({extractedGlossaryTerms ? extractedGlossaryTerms.length : 0})</span>
                </button>
              )}


              <button
                className="btn btn-cyan btn-sm"
                onClick={handleApplyGlossaryBatch}
                title="Dịch thay thế tự động theo Từ Điển Tu Tiên"
              >
                <BookOpen size={16} /> Dịch Từ Điển File Hiện Tại ({selectedIds.length > 0 ? selectedIds.length : 'Tất cả'})
              </button>



              {setConcurrency && (
                <div className="select-with-icon select-concurrency" title="Chọn số luồng AI dịch song song cùng lúc">
                  <Zap size={14} className="text-cyan" />
                  <select
                    value={concurrency}
                    onChange={e => setConcurrency(Number(e.target.value))}
                    className="input-field select-field input-sm font-bold text-cyan"
                    style={{ background: 'rgba(6, 182, 212, 0.12)', borderColor: 'rgba(6, 182, 212, 0.35)', minWidth: '125px' }}
                  >
                    <option value={1}>1 Luồng</option>
                    <option value={2}>2 Luồng (2x)</option>
                    <option value={3}>3 Luồng (3x)</option>
                    <option value={4}>⚡ 4 Luồng (Turbo)</option>
                    <option value={5}>5 Luồng (5x)</option>
                    <option value={6}>🚀 6 Luồng (Ultra)</option>
                  </select>
                </div>
              )}

              {setTranslateBatchSize && (
                <div className="select-with-icon select-batch-size" title="Số dòng phụ đề gửi trong 1 request AI để tối ưu chi phí và số lượng request">
                  <Layers size={14} className="text-purple" />
                  <select
                    value={translateBatchSize}
                    onChange={e => setTranslateBatchSize(Number(e.target.value))}
                    className="input-field select-field input-sm font-bold text-purple"
                    style={{ background: 'rgba(168, 85, 247, 0.12)', borderColor: 'rgba(168, 85, 247, 0.35)', minWidth: '145px' }}
                  >
                    <option value={30}>30 Dòng / Request</option>
                    <option value={45}>45 Dòng / Request</option>
                    <option value={60}>⭐ 60 Dòng (Khuyên Dùng)</option>
                    <option value={80}>🚀 80 Dòng (Giảm 70% Reqs)</option>
                    <option value={100}>🔥 100 Dòng (Tối Đa)</option>
                  </select>
                </div>
              )}

              <label
                className="toggle-pill"
                style={{ padding: '4px 10px', fontSize: 12 }}
                title="Tự động quét sửa lỗi nhận diện chữ Hán (OCR) và câu bị cắt lửng trước khi dịch sang tiếng Việt"
              >
                <input
                  type="checkbox"
                  checked={autoProofreadOcr}
                  onChange={(e) => setAutoProofreadOcr(e.target.checked)}
                  disabled={isTranslating}
                />
                <span>🛠️ Sửa lỗi OCR Hán trước khi dịch</span>
              </label>

              <button
                className="btn btn-purple btn-sm font-bold"
                onClick={() => handleAIBatchTranslate(false)}
                disabled={isTranslating}
                title={`Dịch bằng AI ${aiProvider === 'orimise' ? `Orimise (${aiModel})` : `Gemini (${aiModel})`} - ${translateBatchSize} dòng/request`}
              >
                <Sparkles size={16} /> Dịch AI {selectedIds.length > 0 ? `${selectedIds.length} Dòng Đã Chọn` : `File Này (${subtitles.length} dòng)`} ({concurrency} Luồng, {translateBatchSize} dòng/req)
              </button>

              {untranslatedCount > 0 && untranslatedCount < subtitles.length && (
                <button
                  className="btn btn-sm font-bold"
                  style={{ background: 'rgba(16, 185, 129, 0.16)', border: '1px solid #10b981', color: '#34d399' }}
                  onClick={() => handleAIBatchTranslate(true)}
                  disabled={isTranslating}
                  title="Chỉ dịch tiếp các dòng chưa dịch hoặc còn sót chữ Trung, giữ nguyên các dòng đã dịch"
                >
                  <Sparkles size={15} /> Dịch Tiếp ({untranslatedCount} dòng thiếu)
                </button>
              )}

              <button
                className="btn btn-sm font-bold flex-center gap-1"
                onClick={handlePolishAllAI}
                disabled={isTranslating}
                style={{ background: 'rgba(56, 189, 248, 0.14)', border: '1px solid #38bdf8', color: '#7dd3fc' }}
                title="Hậu kiểm toàn bộ bản dịch: xóa từ nước ngoài/chữ Hán sót, sửa câu cứng Hán-Việt, đồng bộ xưng hô và rút gọn câu quá dài cho khớp thời lượng đọc TTS"
              >
                <Sparkles size={15} />
                <span>✨ Hậu Kiểm &amp; Chuẩn Hóa AI</span>
              </button>



              {/* Red/Green Diff Toggle Button */}
              <button
                className={`btn btn-sm ${showDiffLog ? 'btn-green-glow' : 'btn-secondary'}`}
                onClick={() => setShowDiffLog(!showDiffLog)}
                title="Bật/Tắt chế độ theo dõi lịch sử thay đổi (Đỏ = Cũ, Xanh = Mới)"
              >
                {showDiffLog ? <Eye size={16} /> : <EyeOff size={16} />}
                <span>{showDiffLog ? 'Ẩn Diff Đỏ/Xanh' : 'Xem Diff Đỏ/Xanh'}</span>
              </button>

              {/* 🎯 Auto-Fix Inverted Honorifics Button */}
              <button
                className="btn btn-sm font-bold flex-center gap-1"
                onClick={handleFixHonorificsOrderAll}
                style={{ background: 'rgba(234, 179, 8, 0.15)', border: '1px solid #eab308', color: '#facc15' }}
                title="Tự động quét và chuẩn hóa trật tự danh xưng cổ trang cho toàn bộ file: 'Sư huynh Tô' -> 'Tô sư huynh', 'Trưởng lão Trần' -> 'Trần trưởng lão' trong 1 click!"
              >
                <Sparkles size={15} className="text-yellow" />
                <span>✨ Chuẩn Hóa Danh Xưng (Tô Sư Huynh)</span>
              </button>

              <button
                className="btn btn-secondary btn-sm"
                onClick={() => setShowReplaceTool(!showReplaceTool)}
              >

                <Replace size={16} /> Tìm & Thay Thế
              </button>

              <button
                className="btn btn-secondary btn-sm"
                onClick={() => setShowTimeShift(!showTimeShift)}
              >
                <Clock size={16} /> Lệch Giờ (Shift Time)
              </button>

              <button className="btn btn-secondary btn-sm" onClick={handleAddLine}>
                <Plus size={16} /> Thêm Dòng
              </button>
            </div>

            <div className="toolbar-group">
              {/* Direct Save Overwrite Button */}
              <button
                className="btn btn-cyan btn-sm font-bold"
                onClick={handleSaveDirectSRT}
                title="Ghi trực tiếp nội dung đã sửa đè thẳng vào file SRT gốc trên ổ đĩa máy tính (Không tạo file tải về mới)"
              >
                <Save size={16} /> 💾 Lưu Trực Tiếp Vào File SRT Gốc
              </button>

              <button className="btn btn-green btn-sm" onClick={handleExportSRT} title="Tải về file SRT mới">
                <Download size={16} /> Tải Về SRT
              </button>
              <button className="btn btn-green btn-sm" onClick={handleExportVTT} title="Tải về file VTT mới">
                <Download size={16} /> Xuất VTT
              </button>
            </div>
          </div>

          {/* Time Shift Tool Panel */}
          {showTimeShift && (
            <div className="tool-box card-panel">
              <div className="tool-box-header">
                <Clock className="text-cyan" size={18} />
                <h4>Điều Chỉnh Lệch Giờ Phụ Đề (Time Offset)</h4>
              </div>
              <div className="tool-box-body">
                <span>Nhập số giây offset (Dương để trễ hơn, Âm để sớm hơn):</span>
                <input
                  type="number"
                  step="0.1"
                  value={shiftSeconds}
                  onChange={e => setShiftSeconds(e.target.value)}
                  className="input-field input-sm"
                  style={{ width: '120px' }}
                  placeholder="+1.5 hoặc -0.5"
                />
                <button className="btn btn-cyan btn-sm" onClick={handleApplyTimeShift}>
                  Áp Dụng
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => setShowTimeShift(false)}>
                  Hủy
                </button>
              </div>
            </div>
          )}

          {/* Search & Replace Tool Panel */}
          {showReplaceTool && (
            <div className="tool-box card-panel">
              <div className="tool-box-header">
                <Replace className="text-cyan" size={18} />
                <h4>Tìm Kiếm & Thay Thế Hàng Loạt Trong File</h4>
              </div>
              <div className="tool-box-body flex-wrap">
                <input
                  type="text"
                  placeholder="Tìm từ/cụm từ (VD: tôi)"
                  value={findText}
                  onChange={e => setFindText(e.target.value)}
                  className="input-field input-sm"
                />
                <ArrowRight size={16} className="text-muted" />
                <input
                  type="text"
                  placeholder="Thay bằng (VD: ta)"
                  value={replaceText}
                  onChange={e => setReplaceText(e.target.value)}
                  className="input-field input-sm"
                />
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={useRegex}
                    onChange={e => setUseRegex(e.target.checked)}
                  />
                  <span>Regex</span>
                </label>
                <button className="btn btn-cyan btn-sm" onClick={handleSearchAndReplace}>
                  Thay Thế Tất Cả
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => setShowReplaceTool(false)}>
                  Hủy
                </button>
              </div>
            </div>
          )}

          {/* Translation Progress Banner */}
          {translationProgress && (
            <div className="progress-banner card-panel">
              <Sparkles size={18} className="text-cyan spinner" />
              <span>{translationProgress}</span>
            </div>
          )}

          {/* Subtitle Table Container */}
          <div className="editor-card card-panel">
            <div className="active-file-banner">
              <FileText className="text-cyan" size={18} />
              <span>Đang chỉnh sửa tập: <strong className="highlight-cyan">{activeFile?.name}</strong></span>
              {showDiffLog && (
                <span className="diff-mode-badge">
                  🔴🟢 Chế độ Lịch sử Thay đổi (Đỏ = Cũ, Xanh = Mới) Đang BẬT
                </span>
              )}
            </div>

            {/* Table Search & Filter Bar */}
            <div className="table-filter-bar flex-between flex-wrap gap-2">
              <div className="flex-center flex-wrap gap-2" style={{ flex: 1 }}>
                <div className="search-box" style={{ maxWidth: '320px', minWidth: '220px', flex: 1 }}>
                  <Search size={16} className="search-icon" />
                  <input
                    type="text"
                    placeholder="🔍 Tìm theo nội dung phụ đề hoặc số ID..."
                    value={searchTerm}
                    onChange={e => setSearchTerm(e.target.value)}
                    className="input-field"
                  />
                  {searchTerm && (
                    <button className="btn-clear-search text-muted" onClick={() => setSearchTerm('')}>✕</button>
                  )}
                </div>

                <div className="filter-group flex-center gap-2">
                  <select
                    value={filterStatus}
                    onChange={e => setFilterStatus(e.target.value)}
                    className="input-field select-field"
                    style={{ minWidth: '150px' }}
                  >
                    <option value="all">Tất cả trạng thái ({subtitles.length})</option>
                    <option value="pending">Chưa dịch</option>
                    <option value="translated">Đã dịch</option>
                    <option value="edited">Đã chỉnh sửa</option>
                  </select>
                </div>

                {/* 🎯 Quick Select All Found / Filtered Buttons */}
                {filteredSubtitles.length > 0 && (
                  <div className="flex-center gap-1">
                    <button
                      className="btn btn-cyan btn-sm font-bold flex-center gap-1"
                      onClick={handleSelectOnlyFiltered}
                      title={`Chọn toàn bộ ${filteredSubtitles.length} dòng đã tìm thấy theo từ khóa "${searchTerm || 'bộ lọc'}"`}
                    >
                      <Check size={14} />
                      <span>Chọn Tất Cả {filteredSubtitles.length} Dòng Tìm Thấy</span>
                    </button>
                    {someFilteredSelected && (
                      <button
                        className="btn btn-secondary btn-sm text-muted"
                        onClick={handleDeselectFiltered}
                        title="Bỏ chọn các dòng đang lọc"
                      >
                        Bỏ Chọn
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="select-counter flex-center gap-2">
                <span className="text-sm text-muted">
                  Đang hiện: <strong className="highlight-cyan">{filteredSubtitles.length}</strong> / {subtitles.length} dòng
                </span>
                <span className="badge badge-done" style={{ fontSize: '0.8rem', padding: '4px 10px' }}>
                  Đã chọn: <strong className="highlight-cyan font-bold">{selectedIds.length}</strong> dòng
                </span>
                {selectedIds.length > 0 && (
                  <button
                    className="btn btn-secondary btn-xs text-muted"
                    onClick={() => setSelectedIds([])}
                    title="Bỏ chọn tất cả các dòng"
                  >
                    Bỏ chọn hết
                  </button>
                )}
              </div>
            </div>

            {/* Subtitles Table */}
            <div className="table-responsive editor-table-wrapper">
              <table className="editor-table">
                <thead>
                  <tr>
                    <th style={{ width: '40px' }}>
                      <input
                        type="checkbox"
                        checked={isAllFilteredSelected}
                        onChange={handleSelectAllFiltered}
                        className="custom-checkbox"
                        title={isAllFilteredSelected ? "Bỏ chọn tất cả dòng đang hiển thị" : `Chọn tất cả ${filteredSubtitles.length} dòng đang hiển thị`}
                      />
                    </th>
                    <th style={{ width: '50px' }}>#</th>
                    <th style={{ width: '180px' }}>Thời Gian</th>
                    <th style={{ width: '32%' }}>Nội Dung Gốc (Gốc Ban Đầu)</th>
                    <th>Nội Dung Dịch / Theo Dõi Thay Đổi (Đỏ - Xanh)</th>
                    <th style={{ width: '80px', textAlign: 'right' }}>Thao Tác</th>
                  </tr>
                </thead>

                <tbody>
                  {filteredSubtitles.map(sub => {
                    const isSelected = selectedIds.includes(sub.id);
                    const oldContent = sub.previousText || sub.originalText;
                    const hasChanged = oldContent !== sub.translatedText;

                    return (
                      <tr key={sub.id} className={isSelected ? 'selected-row' : ''}>
                        <td>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(sub.id)}
                            className="custom-checkbox"
                          />
                        </td>
                        <td className="font-mono text-muted">{sub.index}</td>
                        <td className="font-mono text-sm timestamp-cell">
                          <div>{sub.startTime}</div>
                          <div className="text-muted">&darr;</div>
                          <div>{sub.endTime}</div>
                        </td>
                        <td className="original-cell">
                          <div className="original-text">{sub.originalText}</div>
                        </td>
                        <td className="translated-cell">
                          {/* Live Textarea Input */}
                          <textarea
                            className="subtitle-textarea"
                            value={sub.translatedText}
                            onChange={e => handleTextChange(sub.id, e.target.value)}
                            rows={2}
                          />

                          {/* Red / Green Diff Comparison Block */}
                          {showDiffLog && hasChanged && (
                            <DiffViewer
                              oldText={oldContent}
                              newText={sub.translatedText}
                              titleOld="Gốc/Cũ (Đỏ)"
                              titleNew="Mới (Xanh)"
                            />
                          )}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="btn-group-column">
                            <button
                              className="btn-icon text-purple"
                              onClick={() => handleTranslateSingleLineAI(sub.id)}
                              disabled={translatingLineId === sub.id}
                              title="Dịch lại dòng này bằng AI (kèm ngữ cảnh câu trước & từ điển JSON)"
                            >
                              <Sparkles size={16} className={translatingLineId === sub.id ? 'spinner' : ''} />
                            </button>
                            <button
                              className="btn-icon text-cyan"
                              onClick={() => handleTranslateSingleLine(sub.id)}
                              title="Dịch dòng này bằng từ điển Hán-Việt offline"
                            >
                              <BookOpen size={16} />
                            </button>
                            <button
                              className="btn-icon text-red"
                              onClick={() => handleDeleteLine(sub.id)}
                              title="Xóa dòng"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>

                        </td>
                      </tr>
                    );
                  })}
                  {filteredSubtitles.length === 0 && (
                    <tr>
                      <td colSpan={6} className="empty-state">
                        Không có dòng phụ đề nào phù hợp bộ lọc.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
