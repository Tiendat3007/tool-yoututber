import React, { useState, useEffect } from 'react';
import {
  Sparkles, BookOpen, FileText, Key, RefreshCw, Layers,
  Video, Users, Database, ScanText, Film, RotateCcw
} from 'lucide-react';
import { checkMySQLHealth } from '../utils/dbSync';

export default function Header({
  activeTab,
  setActiveTab,
  subtitleCount,
  onOpenAISettings,
  onResetWorkspace,
  isBatchProcessing = false,
  isLoreScanning = false
}) {
  const [dbStatus, setDbStatus] = useState({ connected: false, checking: true });

  useEffect(() => {
    let mounted = true;
    const checkStatus = async () => {
      const res = await checkMySQLHealth();
      if (mounted) {
        setDbStatus({ connected: res.connected, checking: false, data: res.data });
      }
    };
    checkStatus();
    const interval = setInterval(checkStatus, 10000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, []);

  const workflowTabs = [
    {
      id: 'ocr',
      step: '1',
      label: 'OCR Video',
      desc: 'Lấy sub cứng chuẩn ms',
      icon: ScanText,
      accent: 'text-cyan'
    },
    {
      id: 'editor',
      step: '2',
      label: 'Biên Tập & Dịch',
      desc: 'Sửa timeline & dịch AI',
      icon: FileText,
      accent: ''
    },
    {
      id: 'glossary',
      step: '3',
      label: 'Từ Điển',
      desc: 'Thuật ngữ Tu Tiên',
      icon: BookOpen,
      accent: ''
    },
    {
      id: 'pronoun',
      step: '4',
      label: 'Xưng Hô',
      desc: 'Quy tắc đại từ',
      icon: Layers,
      accent: ''
    },
    {
      id: 'lore',
      step: '5',
      label: 'Nhân Vật & Tag',
      desc: 'Hồ sơ & Intro ASS/SRT',
      icon: Users,
      accent: 'text-purple'
    },
    {
      id: 'studio',
      step: '6',
      label: 'Studio Edit',
      desc: 'Voice, Tag, Blur & Final',
      icon: Film,
      accent: 'text-cyan'
    },
    {
      id: 'youtuber',
      step: '7',
      label: 'Youtuber Studio',
      desc: 'Tiêu đề, Mô tả, Thumb',
      icon: Video,
      accent: 'text-red-accent'
    }
  ];

  return (
    <header className="app-header">
      <div className="header-top-row">
        <div className="logo-group">
          <div className="logo-icon-wrapper">
            <Sparkles className="logo-icon text-cyan" />
          </div>
          <div>
            <h1 className="brand-title flex-center gap-2" style={{ justifyContent: 'flex-start' }}>
              <span>TU TIÊN <span className="highlight-cyan">SRT STUDIO</span> PRO</span>
              {dbStatus.connected ? (
                <span className="badge badge-green flex-center gap-1 font-mono text-xs" style={{ padding: '2px 8px', border: '1px solid #10b981' }} title="Đã kết nối Database MySQL cục bộ (tutien_srt_tool@localhost:3306)">
                  <Database size={11} className="text-green" /> MySQL: Online
                </span>
              ) : (
                <span className="badge badge-secondary flex-center gap-1 font-mono text-xs text-muted" style={{ padding: '2px 8px' }} title="MySQL Offline: Đang lưu trữ ngầm trên IndexedDB / LocalStorage">
                  <Database size={11} /> Local: IndexedDB
                </span>
              )}
            </h1>
            <p className="brand-subtitle">Quy trình khép kín: OCR Video Chuẩn ms &rarr; Biên Tập &amp; Dịch AI &rarr; Nhân Vật &rarr; Xuất Bản YouTube</p>
          </div>
        </div>

        <div className="flex-center gap-2">
          {onResetWorkspace && (
            <button
              className="nav-btn"
              onClick={onResetWorkspace}
              title="Xóa dữ liệu video, SRT và nhân vật hiện tại để bắt đầu dự án mới từ đầu (giữ nguyên API Key & Từ điển)"
              style={{ borderColor: 'rgba(248,113,113,0.35)', color: '#fca5a5' }}
            >
              <RotateCcw size={16} />
              <span>Bắt Đầu Lại</span>
            </button>
          )}
          <button
            className="nav-btn ai-settings-btn"
            onClick={onOpenAISettings}
          >
            <Key size={17} className="text-cyan" />
            <span>Cấu Hình AI &amp; API Key</span>
          </button>
        </div>
      </div>

      <nav className="workflow-nav-strip" aria-label="Quy trình làm việc">
        {workflowTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              className={`workflow-tab-btn ${isActive ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              title={tab.desc}
            >
              <span className="workflow-step-num">{tab.step}</span>
              <Icon size={16} className={tab.accent} />
              <div className="workflow-tab-text">
                <span className="workflow-tab-title">{tab.label}</span>
                <span className="workflow-tab-desc">{tab.desc}</span>
              </div>

              {tab.id === 'editor' && (
                isBatchProcessing ? (
                  <span className="badge badge-purple flex-center gap-1" style={{ fontSize: '10px', padding: '1px 6px', animation: 'pulse 1.5s infinite' }}>
                    <Sparkles size={10} className="spinner" /> Đang dịch
                  </span>
                ) : (
                  subtitleCount > 0 && <span className="badge-count">{subtitleCount}</span>
                )
              )}

              {tab.id === 'lore' && isLoreScanning && (
                <span className="badge badge-green flex-center gap-1" style={{ fontSize: '10px', padding: '1px 6px', animation: 'pulse 1.5s infinite' }}>
                  <RefreshCw size={10} className="spinner text-green" /> Quét
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
