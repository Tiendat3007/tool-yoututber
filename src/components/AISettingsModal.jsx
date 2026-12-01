import React, { useState, useEffect, useCallback } from 'react';
import { X, Key, Cpu, Sparkles, ExternalLink, Check, AlertCircle, Server, Zap, Eye, EyeOff, RefreshCw } from 'lucide-react';
import { fetchOrimise } from '../utils/orimiseFetch';

const ORIMISE_MODEL_GROUPS = [
  {
    label: '⭐ Khuyên Dùng Dịch Tu Tiên (Nhanh, Chuẩn, Giá Mềm)',
    models: [
      { id: 'gemini-2.5-flash', label: '⚡ gemini-2.5-flash (Chuẩn Tu Tiên & Vision Đồ Họa)' },
      { id: 'gemini-2.5-flash-lite', label: '⚡ gemini-2.5-flash-lite (Siêu Tiết Kiệm Token & Cực Nhanh)' },
      { id: 'gemini-3-flash', label: '⚡ gemini-3-flash (Gemini 3 Flash Nhanh & Ổn Định)' },
      { id: 'gemini-3.1-flash-lite', label: '⚡ gemini-3.1-flash-lite (Gemini 3.1 Flash Lite Tiết Kiệm)' },
      { id: 'deepseek-v4.1-flash', label: '🐉 deepseek-v4.1-flash (DeepSeek V4.1 — Cực mạnh tiếng Trung & OCR)' },
      { id: 'qwen-3.6-flash', label: '🐉 qwen-3.6-flash (Qwen 3.6 Flash — Chuyên Hán Việt & Tiên Hiệp)' },
      { id: 'claude-haiku-4-5-20251001', label: '🔥 claude-haiku-4-5-20251001 (Claude 4.5 Haiku — Tiết Kiệm & Mượt)' },
      { id: 'claude-haiku-5.5', label: '🔥 claude-haiku-5.5 (Claude Haiku 5.5 Mới)' },
    ],
  },
  {
    label: '🚀 Google Gemini (3.x & 4.x)',
    models: [
      { id: 'gemini-3.1-pro', label: '💎 gemini-3.1-pro (Gemini 3.1 Pro — Suy luận sâu)' },
      { id: 'gemini-3.5-flash', label: '⚡ gemini-3.5-flash' },
      { id: 'gemini-3.6-flash', label: '⚡ gemini-3.6-flash' },
      { id: 'gemini-3.7-flash', label: '⚡ gemini-3.7-flash' },
      { id: 'gemini-3.8-flash', label: '⚡ gemini-3.8-flash' },
      { id: 'gemini-4-argon', label: '🚀 gemini-4-argon (Gemini 4 Argon)' },
      { id: 'gemini-4-carbon', label: '🚀 gemini-4-carbon (Gemini 4 Carbon)' },
      { id: 'gemini-4-hydrogen', label: '🚀 gemini-4-hydrogen (Gemini 4 Hydrogen)' },
    ],
  },
  {
    label: '🎨 Anthropic Claude (Văn Phong & Bối Phận Đỉnh Cao)',
    models: [
      { id: 'claude-sonnet-4-0', label: '🎨 claude-sonnet-4-0 (Claude Sonnet 4.0)' },
      { id: 'claude-sonnet-5', label: '🎨 claude-sonnet-5 (Claude Sonnet 5)' },
      { id: 'claude-sonnet-5.5', label: '🎨 claude-sonnet-5.5 (Claude Sonnet 5.5)' },
      { id: 'claude-fable-5', label: '🎭 claude-fable-5 (Sáng tạo văn phong)' },
      { id: 'claude-fable-5.1', label: '🎭 claude-fable-5.1' },
      { id: 'claude-fable-5.2', label: '🎭 claude-fable-5.2' },
      { id: 'claude-opus-4.6', label: '👑 claude-opus-4.6' },
      { id: 'claude-opus-4.7', label: '👑 claude-opus-4.7' },
      { id: 'claude-opus-4.8', label: '👑 claude-opus-4.8' },
      { id: 'claude-opus-5', label: '👑 claude-opus-5' },
      { id: 'claude-opus-5.5', label: '👑 claude-opus-5.5' },
    ],
  },
  {
    label: '🧠 OpenAI GPT (5.x & 6.x)',
    models: [
      { id: 'gpt-5.5', label: 'gpt-5.5' },
      { id: 'gpt-5.6-lite', label: 'gpt-5.6-lite' },
      { id: 'gpt-5.6-nano', label: 'gpt-5.6-nano' },
      { id: 'gpt-5.6-sol', label: 'gpt-5.6-sol' },
      { id: 'gpt-5.6-luna', label: 'gpt-5.6-luna' },
      { id: 'gpt-6-astro', label: 'gpt-6-astro' },
      { id: 'gpt-6-core', label: 'gpt-6-core' },
      { id: 'gpt-6-sol', label: 'gpt-6-sol' },
      { id: 'gpt-6.1-sol', label: 'gpt-6.1-sol' },
      { id: 'gpt-6.1-terra', label: 'gpt-6.1-terra' },
      { id: 'gpt-6.2-astro', label: 'gpt-6.2-astro' },
      { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol' },
      { id: 'gpt-6.6-sol', label: 'gpt-6.6-sol' },
    ],
  },
  {
    label: '🌏 GLM / Kimi / MiMo / MiniMax / Orimise',
    models: [
      { id: 'glm-5.2', label: 'glm-5.2' },
      { id: 'glm-5.3-flash', label: 'glm-5.3-flash' },
      { id: 'kimi-k3', label: 'kimi-k3' },
      { id: 'kimi-k3.1-pro', label: 'kimi-k3.1-pro' },
      { id: 'mimo-2.0-flash', label: 'mimo-2.0-flash (Siêu rẻ)' },
      { id: 'mimo-2.0-pro', label: 'mimo-2.0-pro' },
      { id: 'minimax-m3', label: 'minimax-m3' },
      { id: 'minimax-m3.1-flash', label: 'minimax-m3.1-flash (Siêu rẻ)' },
      { id: 'orimise-assistant', label: 'orimise-assistant' },
    ],
  },
];

const ORIMISE_MODEL_IDS = ORIMISE_MODEL_GROUPS.flatMap(g => g.models.map(m => m.id));

export default function AISettingsModal({
  isOpen,
  onClose,
  aiProvider,
  setAiProvider,
  orimiseKey,
  setOrimiseKey,
  orimiseBaseUrl,
  setOrimiseBaseUrl,
  geminiKey,
  setGeminiKey,
  aiModel,
  setAiModel,
  concurrency = 4,
  setConcurrency,
  customPrompt,
  setCustomPrompt
}) {
  const [testStatus, setTestStatus] = useState(null);
  const [showOrimiseKey, setShowOrimiseKey] = useState(false);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [liveModels, setLiveModels] = useState([]);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [modelFetchNote, setModelFetchNote] = useState('');

  const fetchLiveOrimiseModels = useCallback(async () => {
    if (!orimiseKey || aiProvider !== 'orimise') return;
    setIsLoadingModels(true);
    setModelFetchNote('');
    try {
      const cleanBase = (orimiseBaseUrl || 'https://api.orimise.com/v1').trim().replace(/\/chat\/completions\/?$/, '').replace(/\/+$/, '');
      const res = await fetchOrimise(`${cleanBase}/models`, {
        method: 'GET',
        headers: { 'Authorization': `Bearer ${orimiseKey}` }
      });
      if (res.ok) {
        const json = await res.json();
        const ids = Array.isArray(json?.data) ? json.data.map(m => m.id).filter(Boolean).sort() : [];
        if (ids.length > 0) {
          setLiveModels(ids);
          setModelFetchNote(`Đã đồng bộ ${ids.length} model đang bật từ Orimise.`);
        } else {
          setModelFetchNote('Không nhận được danh sách model từ Orimise.');
        }
      } else {
        setModelFetchNote(`Không lấy được DS model (${res.status}).`);
      }
    } catch (e) {
      setModelFetchNote('Lỗi kết nối khi lấy DS model Orimise.');
    } finally {
      setIsLoadingModels(false);
    }
  }, [orimiseKey, orimiseBaseUrl, aiProvider]);

  useEffect(() => {
    if (isOpen && aiProvider === 'orimise' && orimiseKey && liveModels.length === 0) {
      fetchLiveOrimiseModels();
    }
  }, [isOpen, aiProvider, orimiseKey, liveModels.length, fetchLiveOrimiseModels]);

  if (!isOpen) return null;

  const handleTestKey = async () => {
    setTestStatus({ loading: true, message: 'Đang gửi request kiểm tra kết nối API...' });

    try {
      if (aiProvider === 'orimise') {
        if (!orimiseKey) {
          setTestStatus({ error: true, message: 'Vui lòng nhập Orimise API Key!' });
          return;
        }

        const endpoint = orimiseBaseUrl.endsWith('/chat/completions')
          ? orimiseBaseUrl
          : `${orimiseBaseUrl.replace(/\/$/, '')}/chat/completions`;

        const response = await fetchOrimise(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${orimiseKey}`
          },
          body: JSON.stringify({
            model: aiModel || 'gemini-2.5-flash',
            messages: [{ role: 'user', content: 'Say OK' }]
          })
        });

        if (response.ok) {
          setTestStatus({ error: false, message: `API Key ĐÃ HOẠT ĐỘNG HOÀN HẢO! Orimise model "${aiModel}" phản hồi thành công.` });
        } else {
          const err = await response.json().catch(() => ({}));
          setTestStatus({ error: true, message: `Lỗi Orimise API (${response.status}): ${err.error?.message || err.detail || 'Key hoặc endpoint không hợp lệ'}` });
        }
      } else {
        if (!geminiKey) {
          setTestStatus({ error: true, message: 'Vui lòng nhập Google Gemini API Key!' });
          return;
        }

        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${aiModel}:generateContent?key=${geminiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: 'Trả về chuỗi "OK".' }] }]
            })
          }
        );

        if (response.ok) {
          setTestStatus({ error: false, message: 'Kết nối Google Gemini thành công!' });
        } else {
          const err = await response.json().catch(() => ({}));
          setTestStatus({ error: true, message: `Lỗi Gemini API (${response.status}): ${err.error?.message || 'Key không hợp lệ'}` });
        }
      }
    } catch (error) {
      setTestStatus({ error: true, message: `Kết nối thất bại: ${error.message}` });
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-content card-panel">
        <div className="modal-header">
          <div className="modal-title">
            <Key className="text-cyan" size={22} />
            <h3>Cấu Hình Nguồn Dịch AI (Orimise API / Gemini)</h3>
          </div>
          <button className="btn-icon" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          <div className="info-callout">
            <Sparkles className="text-cyan" size={20} />
            <p>
              Tích hợp Orimise API (Hỗ trợ Gemini 2.5/3.6, GPT-5.6, Claude 5...) & Google Gemini cho phép dịch phụ đề SRT tự động đúng chuẩn văn phong Tu Tiên Hán-Việt!
            </p>
          </div>

          {/* Provider Selection */}
          <div className="form-group">
            <label className="form-label">Chọn Nhà Cung Cấp AI (AI Provider):</label>
            <div className="provider-toggle">
              <button
                className={`btn btn-sm ${aiProvider === 'orimise' ? 'btn-cyan' : 'btn-secondary'}`}
                onClick={() => {
                  setAiProvider('orimise');
                  setAiModel('gemini-2.5-flash');
                }}
              >
                <Server size={15} /> Orimise API (Đã Kích Hoạt Key OK)
              </button>
              <button
                className={`btn btn-sm ${aiProvider === 'gemini' ? 'btn-cyan' : 'btn-secondary'}`}
                onClick={() => {
                  setAiProvider('gemini');
                  setAiModel('gemini-2.5-flash');
                }}
              >
                <Cpu size={15} /> Google Gemini Direct
              </button>
            </div>
          </div>

          {aiProvider === 'orimise' ? (
            <>
              <div className="form-group">
                <label className="form-label">
                  <span>Orimise API Key:</span>
                  <a
                    href="https://orimise.com/dashboard/keys"
                    target="_blank"
                    rel="noreferrer"
                    className="link-cyan text-sm"
                  >
                    Orimise Keys Dashboard <ExternalLink size={14} />
                  </a>
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showOrimiseKey ? "text" : "password"}
                    className="input-field font-mono text-cyan"
                    style={{ paddingRight: '40px' }}
                    placeholder="sk-..."
                    value={orimiseKey}
                    onChange={e => setOrimiseKey(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowOrimiseKey(!showOrimiseKey)}
                    style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
                    title={showOrimiseKey ? "Ẩn Key" : "Hiện Key"}
                  >
                    {showOrimiseKey ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Orimise Base URL:</label>
                <input
                  type="text"
                  className="input-field font-mono"
                  placeholder="https://api.orimise.com/v1"
                  value={orimiseBaseUrl}
                  onChange={e => setOrimiseBaseUrl(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label" style={{ justifyContent: 'space-between' }}>
                  <span>Mô Hình AI Đang Hoạt Động (Orimise Active Models):</span>
                  <button
                    type="button"
                    className="link-cyan text-xs"
                    style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    onClick={fetchLiveOrimiseModels}
                    disabled={isLoadingModels || !orimiseKey}
                    title="Tải danh sách mã Model chính xác đang hoạt động từ Orimise API"
                  >
                    <RefreshCw size={12} className={isLoadingModels ? 'spinner' : ''} />
                    <span>{isLoadingModels ? 'Đang tải...' : 'Đồng bộ DS Model Live'}</span>
                  </button>
                </label>
                {(() => {
                  const activeList = liveModels.length > 0 ? liveModels : ORIMISE_MODEL_IDS;
                  const isKnown = activeList.includes(aiModel);
                  return (
                    <>
                      <select
                        className="input-field select-field"
                        value={isKnown ? aiModel : 'custom'}
                        onChange={e => {
                          if (e.target.value !== 'custom') {
                            setAiModel(e.target.value);
                          }
                        }}
                      >
                        {liveModels.length > 0 ? (
                          <optgroup label={`✅ Model Đang Hoạt Động Trên Orimise (${liveModels.length} model)`}>
                            {liveModels.map(id => (
                              <option key={id} value={id}>{id}</option>
                            ))}
                          </optgroup>
                        ) : (
                          ORIMISE_MODEL_GROUPS.map(group => (
                            <optgroup key={group.label} label={group.label}>
                              {group.models.map(m => (
                                <option key={m.id} value={m.id}>{m.label}</option>
                              ))}
                            </optgroup>
                          ))
                        )}
                        <option value="custom">⚙️ Tự Nhập Tên Model Khác...</option>
                      </select>
                      {modelFetchNote && (
                        <div className="text-xs text-muted mt-1">{modelFetchNote}</div>
                      )}
                      {!isKnown && (
                        <div className="mt-2">
                          <label className="text-xs text-muted mb-1 block">Nhập chính xác mã Model từ Orimise:</label>
                          <input
                            type="text"
                            className="input-field font-mono text-cyan input-sm"
                            value={aiModel}
                            onChange={e => setAiModel(e.target.value)}
                            placeholder="VD: gemini-2.5-flash, claude-haiku-4-5-20251001..."
                          />
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>


            </>
          ) : (
            <>
              <div className="form-group">
                <label className="form-label">
                  <span>Google Gemini API Key:</span>
                  <a
                    href="https://aistudio.google.com/app/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className="link-cyan text-sm"
                  >
                    Google AI Studio <ExternalLink size={14} />
                  </a>
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showGeminiKey ? "text" : "password"}
                    className="input-field font-mono"
                    style={{ paddingRight: '40px' }}
                    placeholder="AIzaSy..."
                    value={geminiKey}
                    onChange={e => setGeminiKey(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowGeminiKey(!showGeminiKey)}
                    style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
                    title={showGeminiKey ? "Ẩn Key" : "Hiện Key"}
                  >
                    {showGeminiKey ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>


              <div className="form-group">
                <label className="form-label">Mô Hình Gemini:</label>
                <select
                  className="input-field select-field"
                  value={aiModel}
                  onChange={e => setAiModel(e.target.value)}
                >
                  <option value="gemini-2.5-flash-lite">⚡ Gemini 2.5 Flash Lite (Siêu Rẻ Token ⭐)</option>
                  <option value="gemini-2.5-flash">Gemini 2.5 Flash (Rất nhanh)</option>
                  <option value="gemini-1.5-flash">Gemini 1.5 Flash</option>
                  <option value="gemini-1.5-pro">Gemini 1.5 Pro</option>
                </select>
              </div>
            </>
          )}


          {/* Turbo Multi-Threading Concurrency Selector */}
          <div className="form-group">
            <label className="form-label font-bold text-cyan" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Zap size={16} /> Chế Độ Dịch Đa Luồng Song Song (Worker Threads Pool):
            </label>
            <select
              className="input-field select-field font-bold"
              value={concurrency}
              onChange={e => setConcurrency(Number(e.target.value))}
            >
              <option value={1}>1 Luồng — Tuần tự chuẩn (1 request/lần)</option>
              <option value={2}>2 Luồng — Song song 2x (2 khối cùng lúc)</option>
              <option value={3}>3 Luồng — Song song 3x (3 khối cùng lúc)</option>
              <option value={4}>⚡ 4 Luồng — Turbo 4x Siêu Tốc (Khuyên dùng - Nhanh gấp 400%)</option>
              <option value={5}>5 Luồng — Tốc độ cao 5x (5 khối cùng lúc)</option>
              <option value={6}>🚀 6 Luồng — Ultra 6x Cực Đại (Xử lý 30-50 tập phim siêu tốc)</option>
            </select>
            <span className="text-xs text-muted" style={{ display: 'block', marginTop: '4px' }}>
              Chia nhỏ toàn bộ phụ đề và kích hoạt nhiều tiến trình AI dịch song song cùng lúc, tự động kẹp ngữ cảnh 3 câu trước và tự động thử lại khi gặp lỗi Bad Request.
            </span>
          </div>

          <div className="form-group">
            <label className="form-label">Tùy Chỉnh System Prompt Tu Tiên:</label>
            <textarea
              className="input-field textarea-field"
              rows={3}
              value={customPrompt}
              onChange={e => setCustomPrompt(e.target.value)}
              placeholder="Để trống nếu muốn sử dụng Prompt Tu Tiên tối ưu mặc định..."
            />
          </div>

          {testStatus && (
            <div className={`status-box ${testStatus.error ? 'error' : testStatus.loading ? 'info' : 'success'}`}>
              {testStatus.error ? <AlertCircle size={18} /> : <Check size={18} />}
              <span>{testStatus.message}</span>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={handleTestKey}>
            Kiểm Tra API Key
          </button>
          <button className="btn-cyan btn" onClick={onClose}>
            Lưu & Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
