import express from 'express';
import cors from 'cors';
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDatabase, getPool } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const OCR_SCRIPT_PATH = path.join(PROJECT_ROOT, 'scripts', 'ocr_sub_extractor.py');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Health Check & MySQL Status Endpoint
app.get('/api/health', async (req, res) => {
  const pool = getPool();
  if (!pool) {
    return res.status(503).json({ status: 'offline', message: 'MySQL chưa kết nối' });
  }
  try {
    const [rows] = await pool.query('SELECT 1 as connected');
    return res.json({ 
      status: 'connected', 
      db: 'tutien_srt_tool',
      user: 'root',
      time: new Date().toISOString()
    });
  } catch (err) {
    return res.status(500).json({ status: 'error', error: err.message });
  }
});

// ==========================================
// 1. CHARACTER LORE ENDPOINTS
// ==========================================

// Get all characters
app.get('/api/characters', async (req, res) => {
  try {
    const pool = getPool();
    if (!pool) return res.status(503).json({ error: 'DB not connected' });
    const [rows] = await pool.query('SELECT * FROM characters ORDER BY created_at DESC');
    const formatted = rows.map(r => ({
      ...r,
      enabled: Boolean(r.enabled),
      movieName: r.movie_name,
      originalName: r.original_name,
      firstFileName: r.first_filename,
      firstTimestamp: r.first_timestamp,
      firstEndTimestamp: r.first_end_timestamp,
      introTag: r.intro_tag
    }));
    res.json(formatted);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Save or Update Characters (Batch)
app.post('/api/characters/batch', async (req, res) => {
  try {
    const pool = getPool();
    if (!pool) return res.status(503).json({ error: 'DB not connected' });
    const characters = req.body.characters || [];
    if (characters.length === 0) return res.json({ success: true, count: 0 });

    for (const c of characters) {
      await pool.query(`
        INSERT INTO characters (
          id, movie_name, name, original_name, type, role, sect, realm, 
          first_filename, first_timestamp, first_end_timestamp, thumbnail, intro_tag, source, enabled
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          movie_name = VALUES(movie_name),
          name = VALUES(name),
          original_name = VALUES(original_name),
          type = VALUES(type),
          role = VALUES(role),
          sect = VALUES(sect),
          realm = VALUES(realm),
          first_filename = VALUES(first_filename),
          first_timestamp = VALUES(first_timestamp),
          first_end_timestamp = VALUES(first_end_timestamp),
          thumbnail = VALUES(thumbnail),
          intro_tag = VALUES(intro_tag),
          source = VALUES(source),
          enabled = VALUES(enabled);
      `, [
        c.id || `char_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        c.movieName || c.movie_name || '',
        c.name || 'Nhân vật',
        c.originalName || c.original_name || '',
        c.type || 'character',
        c.role || '',
        c.sect || '',
        c.realm || '',
        c.firstFileName || c.first_filename || '',
        c.firstTimestamp || c.first_timestamp || '00:00:00,000',
        c.firstEndTimestamp || c.first_end_timestamp || '00:00:02,000',
        c.thumbnail || '',
        c.introTag || c.intro_tag || '',
        c.source || 'manual',
        c.enabled !== false ? 1 : 0
      ]);
    }

    res.json({ success: true, count: characters.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete Character by ID
app.delete('/api/characters/:id', async (req, res) => {
  try {
    const pool = getPool();
    if (!pool) return res.status(503).json({ error: 'DB not connected' });
    await pool.query('DELETE FROM characters WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Clear All Characters
app.delete('/api/characters', async (req, res) => {
  try {
    const pool = getPool();
    if (!pool) return res.status(503).json({ error: 'DB not connected' });
    await pool.query('DELETE FROM characters');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 2. SCAN HISTORY ENDPOINTS
// ==========================================

// Get Scan History
app.get('/api/scan-history', async (req, res) => {
  try {
    const pool = getPool();
    if (!pool) return res.status(503).json({ error: 'DB not connected' });
    const [rows] = await pool.query('SELECT * FROM scan_history ORDER BY created_at DESC LIMIT 50');
    const formatted = rows.map(r => ({
      id: r.id,
      timeFormatted: r.time_formatted,
      videoName: r.video_name,
      videoSize: r.video_size,
      type: r.type,
      count: r.count,
      characters: r.characters_json ? JSON.parse(r.characters_json) : [],
      settings: r.settings_json ? JSON.parse(r.settings_json) : {},
      tagDurationSec: r.tag_duration_sec
    }));
    res.json(formatted);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Save Scan History Session
app.post('/api/scan-history', async (req, res) => {
  try {
    const pool = getPool();
    if (!pool) return res.status(503).json({ error: 'DB not connected' });
    const s = req.body;
    await pool.query(`
      INSERT INTO scan_history (
        id, time_formatted, video_name, video_size, type, count, characters_json, settings_json, tag_duration_sec
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        time_formatted = VALUES(time_formatted),
        video_name = VALUES(video_name),
        video_size = VALUES(video_size),
        count = VALUES(count),
        characters_json = VALUES(characters_json),
        settings_json = VALUES(settings_json);
    `, [
      s.id || `scan_${Date.now()}`,
      s.timeFormatted || new Date().toLocaleString('vi-VN'),
      s.videoName || 'Session',
      s.videoSize || '',
      s.type || 'vision',
      s.count || 0,
      JSON.stringify(s.characters || []),
      JSON.stringify(s.settings || {}),
      s.tagDurationSec || 2
    ]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete History Session
app.delete('/api/scan-history/:id', async (req, res) => {
  try {
    const pool = getPool();
    if (!pool) return res.status(503).json({ error: 'DB not connected' });
    await pool.query('DELETE FROM scan_history WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 3. GLOSSARY ENDPOINTS
// ==========================================

// Get Glossary
app.get('/api/glossary', async (req, res) => {
  try {
    const pool = getPool();
    if (!pool) return res.status(503).json({ error: 'DB not connected' });
    const [rows] = await pool.query('SELECT * FROM glossary_terms ORDER BY created_at DESC');
    res.json(rows.map(r => ({ ...r, enabled: Boolean(r.enabled) })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Save Glossary Terms Batch
app.post('/api/glossary/batch', async (req, res) => {
  try {
    const pool = getPool();
    if (!pool) return res.status(503).json({ error: 'DB not connected' });
    const terms = req.body.terms || [];
    for (const t of terms) {
      await pool.query(`
        INSERT INTO glossary_terms (id, zh, vi, type, context, enabled)
        VALUES (?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          zh = VALUES(zh),
          vi = VALUES(vi),
          type = VALUES(type),
          context = VALUES(context),
          enabled = VALUES(enabled);
      `, [
        t.id || `term_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        t.zh,
        t.vi,
        t.type || 'term',
        t.context || '',
        t.enabled !== false ? 1 : 0
      ]);
    }
    res.json({ success: true, count: terms.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 4. PROJECT / SUBTITLES ENDPOINTS
// ==========================================

// Save Project State
app.post('/api/projects', async (req, res) => {
  try {
    const pool = getPool();
    if (!pool) return res.status(503).json({ error: 'DB not connected' });
    const { id = 'current_project', name = 'default', files = [], activeFileId, activeTab } = req.body;
    await pool.query(`
      INSERT INTO projects (id, name, files_json, active_file_id, active_tab)
      VALUES (?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        files_json = VALUES(files_json),
        active_file_id = VALUES(active_file_id),
        active_tab = VALUES(active_tab);
    `, [id, name, JSON.stringify(files), activeFileId, activeTab || 'editor']);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Load Project State
app.get('/api/projects', async (req, res) => {
  try {
    const pool = getPool();
    if (!pool) return res.status(503).json({ error: 'DB not connected' });
    const [rows] = await pool.query('SELECT * FROM projects WHERE id = ?', ['current_project']);
    if (rows.length === 0) return res.json(null);
    const p = rows[0];
    res.json({
      id: p.id,
      name: p.name,
      files: p.files_json ? JSON.parse(p.files_json) : [],
      activeFileId: p.active_file_id,
      activeTab: p.active_tab
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id', async (req, res) => {
  try {
    const pool = getPool();
    if (!pool) return res.status(503).json({ error: 'DB not connected' });
    const id = req.params.id || 'current_project';
    const [rows] = await pool.query('SELECT * FROM projects WHERE id = ?', [id]);
    if (rows.length === 0) return res.json(null);
    const p = rows[0];
    res.json({
      id: p.id,
      name: p.name,
      files: p.files_json ? JSON.parse(p.files_json) : [],
      activeFileId: p.active_file_id,
      activeTab: p.active_tab
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// ==========================================
// 5. VIDEO HARDSUB OCR ENDPOINTS (Python + PaddleOCR)
// ==========================================

const ocrJobs = new Map();

function sanitizeFileBase(name) {
  return String(name || 'video')
    .replace(/\.[^/.]+$/, '')
    .trim()
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, '_');
}

function buildStandardOutputPath({ videoPath, outputDir, namingMode = 'standard', lang = 'ch', customName = '' }) {
  const parsed = path.parse(videoPath);
  const targetDir = outputDir && outputDir.trim() ? outputDir.trim() : parsed.dir;
  const cleanBase = sanitizeFileBase(parsed.name);

  let fileName = '';
  if (namingMode === 'custom' && customName.trim()) {
    const cleanCustom = customName.trim().replace(/\.srt$/i, '');
    fileName = `${cleanCustom}.srt`;
  } else if (namingMode === 'same') {
    fileName = `${cleanBase}.srt`;
  } else {
    // Standard format: [TenVideo]_OCR_[lang].srt
    fileName = `${cleanBase}_OCR_${lang}.srt`;
  }

  return path.join(targetDir, fileName);
}

function resolveOcrPythonExecutable(deviceMode = 'auto') {
  if (deviceMode !== 'cpu' && process.platform === 'win32') {
    const cudaRoot = 'D:\\Alex\\AlexTransVideoPremium5_0';
    const cudaPy = path.join(cudaRoot, 'tools', 'paddleocr_cuda', 'venv', 'Scripts', 'python.exe');
    if (fs.existsSync(cudaPy) && fs.existsSync(cudaRoot)) {
      return { cmd: cudaPy, baseArgs: [], extraPath: cudaRoot };
    }
  }
  return resolvePythonExecutable();
}

function resolvePythonExecutable() {
  if (process.env.PYTHON_PATH && fs.existsSync(process.env.PYTHON_PATH)) {
    return { cmd: process.env.PYTHON_PATH, baseArgs: [] };
  }

  // 1. Local .venv inside project
  const localVenv = process.platform === 'win32'
    ? path.join(PROJECT_ROOT, '.venv', 'Scripts', 'python.exe')
    : path.join(PROJECT_ROOT, '.venv', 'bin', 'python');
  if (fs.existsSync(localVenv)) {
    return { cmd: localVenv, baseArgs: [] };
  }

  // 2. uv-managed Python on Windows (%APPDATA%\uv\python\*\python.exe)
  if (process.platform === 'win32' && process.env.APPDATA) {
    const uvBase = path.join(process.env.APPDATA, 'uv', 'python');
    if (fs.existsSync(uvBase)) {
      try {
        const dirs = fs.readdirSync(uvBase, { withFileTypes: true }).filter(d => d.isDirectory());
        for (const d of dirs) {
          const candidate = path.join(uvBase, d.name, 'python.exe');
          if (fs.existsSync(candidate)) {
            return { cmd: candidate, baseArgs: [] };
          }
        }
      } catch (e) {}
    }
  }

  // 3. Fallback candidates
  const candidates = process.platform === 'win32'
    ? [
        { cmd: 'python', baseArgs: [] },
        { cmd: 'py', baseArgs: ['-3'] },
        { cmd: 'py', baseArgs: [] }
      ]
    : [
        { cmd: 'python3', baseArgs: [] },
        { cmd: 'python', baseArgs: [] }
      ];

  for (const c of candidates) {
    const check = spawnSync(c.cmd, [...c.baseArgs, '--version'], { encoding: 'utf-8' });
    if (check.status === 0) {
      return c;
    }
  }

  return null;
}

function normalizeVideoUrl(rawUrl) {
  return String(rawUrl || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/(https?:\/\/(?:www\.|m\.)?bilibili\.com)\/(?:zh-Hans|zh-Hant|[a-z]{2}(?:-[a-z]+)?)\/(?=video\/|bangumi\/)/i, '$1/');
}

const OUTPUTS_BASE_DIR = path.join(PROJECT_ROOT, 'outputs');

function ensureProjectFolders(projectName) {
  const cleanProj = sanitizeFileBase(projectName || 'Du_An_Moi');
  const projDir = path.join(OUTPUTS_BASE_DIR, 'ocr', cleanProj);
  const dirs = {
    projDir,
    videoDir: path.join(OUTPUTS_BASE_DIR, 'videos', cleanProj),
    ocrDir: path.join(OUTPUTS_BASE_DIR, 'ocr', cleanProj),
    translatedDir: path.join(OUTPUTS_BASE_DIR, 'translated', cleanProj),
    publishDir: path.join(OUTPUTS_BASE_DIR, 'published', cleanProj)
  };
  Object.values(dirs).forEach((d) => fs.mkdirSync(d, { recursive: true }));
  return dirs;
}

app.post('/api/ocr/start', async (req, res) => {
  try {
    const {
      videoPath,
      projectName = '',
      customOutputPath = '',
      outputDir = '',
      namingMode = 'standard',
      customName = '',
      engine = 'paddle',
      quality = 'fast',
      sampleFps = 3.0,
      lang = 'ch',
      roi = '0.72,0.97,0.05,0.95',
      ffmpegPipe = true,
      deviceMode = 'auto', // 'auto' | 'gpu' | 'cpu'
      cpuThreads = 4,
      minConf = 0.55,
      minDurationMs = 150,
      diffThreshold = 0.45,
      minActive = 0.012,
      useCheckpoint = true,
      jsonMeta = true,
      enableRetry = true,
      enableRapidFallback = true,
      enableVoting = true,
      enableQc = true,
      secondaryRoi = '',
      cookiesBrowser = '',
      cookiesFile = '',
      keepVideo = true
    } = req.body || {};

    if (!videoPath || !String(videoPath).trim()) {
      return res.status(400).json({ error: 'Vui lòng nhập đường dẫn file video hoặc URL hợp lệ.' });
    }

    const cleanVideoPath = normalizeVideoUrl(videoPath);
    const isUrlInput = /^https?:\/\//i.test(cleanVideoPath);

    if (!isUrlInput && !fs.existsSync(cleanVideoPath)) {
      return res.status(404).json({ error: `Không tìm thấy file video: ${cleanVideoPath}` });
    }
    if (!fs.existsSync(OCR_SCRIPT_PATH)) {
      return res.status(500).json({ error: `Không tìm thấy script OCR: ${OCR_SCRIPT_PATH}` });
    }

    const cleanProjectName = projectName && projectName.trim() ? sanitizeFileBase(projectName.trim()) : '';
    let resolvedOutputDir = outputDir && outputDir.trim() ? outputDir.trim() : '';
    let projectFolders = null;

    if (!resolvedOutputDir) {
      if (!isUrlInput) {
        const autoProj = cleanProjectName || sanitizeFileBase(path.parse(cleanVideoPath).name);
        projectFolders = ensureProjectFolders(autoProj);
        resolvedOutputDir = projectFolders.ocrDir;
      } else if (cleanProjectName) {
        projectFolders = ensureProjectFolders(cleanProjectName);
        resolvedOutputDir = projectFolders.ocrDir;
      } else {
        fs.mkdirSync(OUTPUTS_BASE_DIR, { recursive: true });
        resolvedOutputDir = path.join(OUTPUTS_BASE_DIR, '_tam_tai_ve');
      }
    }

    let outputPath = customOutputPath && customOutputPath.trim()
      ? customOutputPath.trim().replace(/^["']|["']$/g, '')
      : (isUrlInput
        ? buildStandardOutputPath({
            videoPath: path.join(resolvedOutputDir, 'video_online.mp4'),
            outputDir: resolvedOutputDir,
            namingMode,
            lang,
            customName
          })
        : buildStandardOutputPath({
            videoPath: cleanVideoPath,
            outputDir: resolvedOutputDir,
            namingMode,
            lang,
            customName
          }));

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });

    const effectiveNamingMode = customOutputPath && customOutputPath.trim() ? 'custom' : namingMode;
    const jobId = `ocr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const args = [
      OCR_SCRIPT_PATH,
      cleanVideoPath,
      '--project-base', OUTPUTS_BASE_DIR,
      '--naming-mode', effectiveNamingMode,
      '--engine', engine,
      '--quality', quality,
      '--sample-fps', String(sampleFps),
      '--lang', lang,
      '--roi', roi,
      '--cpu-threads', String(cpuThreads),
      '--min-conf', String(minConf),
      '--min-duration-ms', String(minDurationMs),
      '--diff-threshold', String(diffThreshold),
      '--min-active', String(minActive)
    ];

    if (cleanProjectName) {
      args.push('--project-name', cleanProjectName);
    }

    if (!isUrlInput || cleanProjectName || (outputDir && outputDir.trim()) || (customOutputPath && customOutputPath.trim())) {
      args.push('-o', outputPath);
    }

    if (isUrlInput) {
      if (projectFolders) {
        args.push('--downloads-dir', projectFolders.videoDir);
      }
      if (cookiesBrowser && cookiesBrowser.trim()) {
        args.push('--cookies-browser', cookiesBrowser.trim());
      }
      if (cookiesFile && cookiesFile.trim()) {
        args.push('--cookies-file', cookiesFile.trim().replace(/^["']|["']$/g, ''));
      }
      if (keepVideo) {
        args.push('--keep-video');
      }
    }

    if (ffmpegPipe) args.push('--ffmpeg-pipe');
    if (deviceMode === 'gpu') args.push('--gpu');
    if (deviceMode === 'cpu') args.push('--cpu');
    if (jsonMeta) args.push('--json-meta');
    if (enableRetry === false) args.push('--no-retry');
    if (enableRapidFallback === false) args.push('--no-rapid-fallback');
    if (enableVoting === false) args.push('--no-voting');
    if (enableQc === false) args.push('--no-qc-report');
    if (secondaryRoi && String(secondaryRoi).trim()) {
      args.push('--secondary-roi', String(secondaryRoi).trim());
    }

    let checkpointPath = null;
    if (useCheckpoint) {
      checkpointPath = outputPath.replace(/\.srt$/i, '.ckpt.jsonl');
      args.push('--checkpoint', checkpointPath);
    }

    const pyExec = resolveOcrPythonExecutable(deviceMode);
    if (!pyExec) {
      return res.status(500).json({
        error: 'Không tìm thấy Python trên hệ thống. Hãy cài Python 3.11+ hoặc đặt biến môi trường PYTHON_PATH.'
      });
    }

    const childEnv = {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONUNBUFFERED: '1',
      PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK: 'True'
    };
    if (pyExec.extraPath) {
      childEnv.PATH = `${pyExec.extraPath};${process.env.PATH || ''}`;
    }

    const child = spawn(pyExec.cmd, [...pyExec.baseArgs, '-u', ...args], {
      cwd: PROJECT_ROOT,
      env: childEnv
    });

    const job = {
      id: jobId,
      status: 'running',
      stage: isUrlInput ? 'Bước 0/3: Chuẩn bị tải video từ URL...' : 'Đang khởi động tiến trình OCR...',
      progress: { stage: 0, percent: 2, detail: 'Đang nạp bộ máy OCR...' },
      videoPath: cleanVideoPath,
      isUrlInput,
      outputPath,
      outputFileName: path.basename(outputPath),
      metaPath: jsonMeta ? outputPath.replace(/\.srt$/i, '.ocr.json') : null,
      checkpointPath,
      engine,
      lang,
      logs: [],
      startedAt: new Date().toISOString(),
      finishedAt: null,
      exitCode: null,
      srtContent: null,
      lineCount: 0,
      error: null,
      _process: child
    };

    const appendLog = (raw) => {
      const lines = String(raw)
        .split(/\r?\n/)
        .map(l => l.replace(/\x1b\[[0-9;]*m/g, '').trim())
        .filter(Boolean);
      for (const line of lines) {
        if (line.startsWith('[PROJECT_DIR]')) {
          continue;
        }
        if (line.startsWith('[OUTPUT_PATH]')) {
          const resolvedOut = line.replace('[OUTPUT_PATH]', '').trim();
          if (resolvedOut) {
            outputPath = resolvedOut;
            job.outputPath = resolvedOut;
            job.outputFileName = path.basename(resolvedOut);
            job.metaPath = jsonMeta ? resolvedOut.replace(/\.srt$/i, '.ocr.json') : null;
          }
          continue;
        }
        if (line.startsWith('[PROGRESS]')) {
          try {
            const p = JSON.parse(line.replace('[PROGRESS]', '').trim());
            job.progress = p;
          } catch (e) {}
          continue;
        }
        // Filter noisy internal warnings from Paddle/Windows
        if (
          line.includes('Could not find files for the given pattern') ||
          line.includes('No ccache found') ||
          line.includes('warnings.warn(warning_message)') ||
          line.includes('Checking connectivity to the model hosters')
        ) {
          continue;
        }

        job.logs.push(line);
        if (job.logs.length > 250) job.logs.shift();
        if (line.startsWith('[0/3]')) {
          job.stage = 'Bước 0/3: Đang tải video từ URL (yt-dlp)...';
          job.progress = { stage: 0, percent: 5, detail: 'Đang tải video từ URL...' };
        } else if (line.startsWith('[1/3]')) {
          job.stage = 'Bước 1/3: Quét chuyển cảnh từng frame (ms)...';
          job.progress = { stage: 1, percent: 8, detail: line.replace('[1/3]', '').trim() };
        } else if (line.startsWith('[2/3]')) {
          job.stage = 'Bước 2/3: Nhận diện chữ PaddleOCR...';
          job.progress = { stage: 2, percent: 45, detail: line.replace('[2/3]', '').trim() };
        } else if (line.startsWith('[3/3]')) {
          job.stage = 'Bước 3/3: Gộp trùng & chuẩn hóa timeline...';
          job.progress = { stage: 3, percent: 96, detail: line.replace('[3/3]', '').trim() };
        } else if (line.startsWith('[DONE]')) {
          job.stage = 'Hoàn tất trích xuất SRT!';
          job.progress = { stage: 3, percent: 100, detail: line.replace('[DONE]', '').trim() };
        }
      }
    };

    child.stdout.on('data', appendLog);
    child.stderr.on('data', appendLog);

    child.on('error', (err) => {
      job.status = 'error';
      job.error = `Không thể khởi chạy Python (${pyExec.cmd}): ${err.message}`;
      job.finishedAt = new Date().toISOString();
    });

    child.on('close', (code) => {
      job.exitCode = code;
      job.finishedAt = new Date().toISOString();
      if (job.status === 'cancelled') return;

      if (code === 0 && fs.existsSync(outputPath)) {
        try {
          const content = fs.readFileSync(outputPath, 'utf-8');
          job.srtContent = content;
          job.lineCount = (content.match(/-->/g) || []).length;
          const qcPath = outputPath.replace(/\.srt$/i, '.qc.json');
          if (fs.existsSync(qcPath)) {
            try {
              job.qcReport = JSON.parse(fs.readFileSync(qcPath, 'utf-8'));
            } catch (e) {}
          }
          job.status = 'completed';
          job.stage = `Hoàn tất: ${job.lineCount} dòng sub chuẩn ms`;
        } catch (readErr) {
          job.status = 'error';
          job.error = `Đọc file kết quả thất bại: ${readErr.message}`;
        }
      } else {
        job.status = 'error';
        const lastErr = job.logs.slice(-4).join(' | ');
        job.error = lastErr || `Tiến trình OCR thoát với mã lỗi ${code}`;
      }
    });

    ocrJobs.set(jobId, job);

    res.json({
      success: true,
      jobId,
      outputPath,
      outputFileName: job.outputFileName
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/ocr/status/:jobId', (req, res) => {
  const job = ocrJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Không tìm thấy tiến trình OCR' });
  const { _process, ...publicJob } = job;
  res.json(publicJob);
});

const STUDIO_SCRIPT_PATH = path.join(PROJECT_ROOT, 'scripts', 'studio_render.py');
const studioJobs = new Map();

function resolveTtsPythonExecutable() {
  if (process.platform === 'win32') {
    const vsPy = 'D:\\HathanhAuto\\VoiceStudio\\.venv\\Scripts\\python.exe';
    if (fs.existsSync(vsPy)) {
      return { cmd: vsPy, baseArgs: [] };
    }
  }
  return resolvePythonExecutable();
}

app.post('/api/studio/render', (req, res) => {
  try {
    const {
      videoPath,
      viSrtContent = '',
      tagsAssContent = '',
      blurSub = true,
      blurMode = 'blur',
      blurRoi = '0.78,0.97,0.05,0.95',
      blurStrength = 12,
      burnViSub = true,
      viSubMarginV = 24,
      viSubY = -1,
      viSubFontSize = 24,
      viSubColor = '&H0000FFFF',
      viSubBgBox = 'outline',
      burnTags = true,
      ttsDub = true,
      voice = 'vi-VN-NamMinhNeural',
      voiceRate = '+8%',
      voicePitch = '+0Hz',
      voiceEngine = 'edge',
      refAudioPath = '',
      origVol = 0.20,
      voiceVol = 1.15,
      copyrightFilter = 'light',
      visualFlip = false,
      visualZoom = 1.0,
      visualColor = false,
      visualVignette = false,
      customOutputPath = ''
    } = req.body || {};

    const cleanVideo = String(videoPath || '').trim().replace(/^["']|["']$/g, '');
    if (!cleanVideo || !fs.existsSync(cleanVideo)) {
      return res.status(404).json({ error: `Không tìm thấy file video: ${cleanVideo || '(trống)'}` });
    }
    if (!fs.existsSync(STUDIO_SCRIPT_PATH)) {
      return res.status(500).json({ error: `Không tìm thấy script: ${STUDIO_SCRIPT_PATH}` });
    }

    const baseName = sanitizeFileBase(path.parse(cleanVideo).name);
    const folders = ensureProjectFolders(baseName);
    const outPath = customOutputPath && String(customOutputPath).trim()
      ? String(customOutputPath).trim().replace(/^["']|["']$/g, '')
      : path.join(folders.publishDir, `${baseName}_final.mp4`);

    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    const viSrtPath = path.join(folders.translatedDir, `${baseName}_studio_vi.srt`);
    if (viSrtContent && viSrtContent.trim()) {
      fs.writeFileSync(viSrtPath, viSrtContent, 'utf-8');
    }

    const tagsAssPath = path.join(folders.publishDir, `${baseName}_studio_tags.ass`);
    if (tagsAssContent && tagsAssContent.trim()) {
      fs.writeFileSync(tagsAssPath, tagsAssContent, 'utf-8');
    }

    const args = [
      STUDIO_SCRIPT_PATH,
      '--video', cleanVideo,
      '--output', outPath,
      '--blur-mode', blurMode,
      '--blur-roi', blurRoi,
      '--blur-strength', String(Math.round(Number(blurStrength) || 12)),
      '--vi-sub-margin-v', String(Math.round(Number(viSubMarginV) || 24)),
      '--vi-sub-y', String(Number.isFinite(Number(viSubY)) ? Number(viSubY) : -1),
      '--vi-sub-font-size', String(Math.round(Number(viSubFontSize) || 24)),
      '--vi-sub-color', String(viSubColor || '&H0000FFFF'),
      '--vi-sub-bg-box', viSubBgBox === 'box' ? 'box' : 'outline',
      '--voice', voice,
      `--voice-rate=${voiceRate}`,
      `--voice-pitch=${voicePitch}`,
      '--voice-engine', voiceEngine,
      '--ref-audio', refAudioPath || '',
      '--orig-vol', String(origVol),
      '--voice-vol', String(voiceVol),
      '--copyright-filter', copyrightFilter,
      '--visual-zoom', String(Number(visualZoom) || 1.0)
    ];

    if (visualFlip) args.push('--visual-flip');
    if (visualColor) args.push('--visual-color');
    if (visualVignette) args.push('--visual-vignette');

    if (blurSub) args.push('--blur-sub');
    if (burnViSub && viSrtContent.trim()) {
      args.push('--burn-vi-sub', '--vi-srt', viSrtPath);
    } else if (ttsDub && viSrtContent.trim()) {
      args.push('--vi-srt', viSrtPath);
    }
    if (burnTags && tagsAssContent.trim()) {
      args.push('--burn-tags', '--tags-ass', tagsAssPath);
    }
    if (ttsDub) args.push('--tts-dub');

    const pyExec = ttsDub ? resolveTtsPythonExecutable() : resolvePythonExecutable();
    if (!pyExec) {
      return res.status(500).json({ error: 'Không tìm thấy môi trường Python để render video.' });
    }

    const jobId = `studio_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const child = spawn(pyExec.cmd, [...pyExec.baseArgs, '-u', ...args], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' }
    });

    const job = {
      id: jobId,
      status: 'running',
      stage: 'Đang khởi động Studio Edit...',
      progress: { stage: 1, percent: 3, detail: 'Đang chuẩn bị render...' },
      outputPath: outPath,
      streamUrl: `http://localhost:${PORT}/api/video/stream?path=${encodeURIComponent(outPath)}`,
      logs: [],
      error: null,
      _process: child
    };

    const appendLog = (chunk) => {
      const lines = chunk.toString('utf8').split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith('[PROGRESS]')) {
          try {
            job.progress = JSON.parse(line.replace('[PROGRESS]', '').trim());
            job.stage = job.progress.detail || job.stage;
          } catch (e) {}
          continue;
        }
        job.logs.push(line);
        if (job.logs.length > 150) job.logs.shift();
      }
    };

    child.stdout.on('data', appendLog);
    child.stderr.on('data', appendLog);
    child.on('error', (err) => {
      job.status = 'error';
      job.error = err.message;
    });
    child.on('close', (code) => {
      if (job.status === 'cancelled') return;
      if (code === 0 && fs.existsSync(outPath)) {
        job.status = 'completed';
        job.stage = 'Xuất Final Video thành công!';
        job.progress = { stage: 3, percent: 100, detail: `Hoàn tất: ${path.basename(outPath)}` };
      } else {
        job.status = 'error';
        job.error = job.logs.slice(-4).join(' | ') || `Render thoát với mã ${code}`;
      }
    });

    studioJobs.set(jobId, job);
    res.json({ success: true, jobId, outputPath: outPath, streamUrl: job.streamUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/studio/status/:jobId', (req, res) => {
  const job = studioJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Không tìm thấy tiến trình Studio Edit' });
  const { _process, ...publicJob } = job;
  res.json(publicJob);
});

app.post('/api/studio/cancel/:jobId', (req, res) => {
  const job = studioJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Không tìm thấy tiến trình' });
  job.status = 'cancelled';
  try {
    if (job._process && !job._process.killed) job._process.kill('SIGTERM');
  } catch (e) {}
  res.json({ success: true });
});

app.get('/api/studio/voicestudio-voices', async (req, res) => {
  const dirs = [
    path.join(process.env.APPDATA || '', 'OmniVoice', 'voices'),
    path.join(OUTPUTS_BASE_DIR, 'voices')
  ];
  const voices = [];
  for (const d of dirs) {
    if (!d || !fs.existsSync(d)) continue;
    try {
      const entries = fs.readdirSync(d, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isFile() && /\.(wav|mp3|m4a|flac)$/i.test(ent.name)) {
          voices.push({
            id: `clone_${ent.name}`,
            name: ent.name.replace(/\.[^/.]+$/, ''),
            path: path.join(d, ent.name),
            source: d.includes('OmniVoice') ? 'VoiceStudio (OmniVoice)' : 'Thư mục outputs/voices'
          });
        } else if (ent.isDirectory()) {
          const subDir = path.join(d, ent.name);
          const subFiles = fs.readdirSync(subDir).filter(f => /\.(wav|mp3|m4a|flac)$/i.test(f));
          if (subFiles.length > 0) {
            voices.push({
              id: `clone_${ent.name}`,
              name: ent.name,
              path: path.join(subDir, subFiles[0]),
              source: 'VoiceStudio (OmniVoice)'
            });
          }
        }
      }
    } catch {}
  }

  let serverAlive = false;
  try {
    const ping = await fetch('http://127.0.0.1:3900/health', { signal: AbortSignal.timeout(800) });
    serverAlive = ping.ok;
  } catch {}

  res.json({ voices, serverAlive, omniDir: dirs[0], localDir: dirs[1] });
});

app.post('/api/studio/voice-preview', (req, res) => {
  try {
    const {
      voice = 'vi-VN-NamMinhNeural',
      voiceRate = '+8%',
      voicePitch = '+0Hz',
      voiceEngine = 'edge',
      refAudioPath = '',
      sampleText = 'Hứa Lâm, ngươi đường đường là nhân tộc, lại dám cấu kết với Ma Cà Rồng sao?'
    } = req.body || {};

    if (voiceEngine === 'voicestudio' && refAudioPath && fs.existsSync(refAudioPath)) {
      const ext = path.extname(refAudioPath).toLowerCase();
      if (['.mp3', '.wav', '.m4a', '.ogg'].includes(ext)) {
        return res.json({
          success: true,
          audioUrl: `http://localhost:${PORT}/api/video/stream?path=${encodeURIComponent(refAudioPath)}`,
          cached: true
        });
      }
    }

    const pyExec = resolveTtsPythonExecutable();
    if (!pyExec) {
      return res.status(500).json({ error: 'Không tìm thấy môi trường Python TTS.' });
    }

    const previewDir = path.join(OUTPUTS_BASE_DIR, '_voice_previews');
    fs.mkdirSync(previewDir, { recursive: true });
    const safeKey = `${voiceEngine}_${voice}_${voiceRate}_${voicePitch}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    const mp3Path = path.join(previewDir, `${safeKey}.mp3`);
    const audioUrl = `http://localhost:${PORT}/api/studio/voice-preview-file/${encodeURIComponent(safeKey + '.mp3')}?t=${Date.now()}`;

    if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 500) {
      return res.json({ success: true, audioUrl, cached: true });
    }

    const pyScript = [
      'import asyncio, sys, time, edge_tts',
      'from gtts import gTTS',
      'txt, eng, v, r, p, out = sys.argv[1:7]',
      'if eng == "gtts":',
      '    gTTS(text=txt, lang="vi").save(out)',
      'else:',
      '    ok = False',
      '    for _ in range(3):',
      '        try:',
      '            asyncio.run(edge_tts.Communicate(txt, v, rate=r, pitch=p).save(out))',
      '            ok = True',
      '            break',
      '        except Exception:',
      '            time.sleep(0.8)',
      '    if not ok:',
      '        gTTS(text=txt, lang="vi").save(out)'
    ].join('\n');

    const child = spawn(pyExec.cmd, [...pyExec.baseArgs, '-c', pyScript, sampleText, voiceEngine, voice, voiceRate, voicePitch, mp3Path], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });
    let errTxt = '';
    child.stderr.on('data', (d) => { errTxt += d.toString('utf8'); });
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 200) {
        res.json({ success: true, audioUrl });
      } else {
        res.status(500).json({ error: errTxt.trim() || `Tạo preview voice thất bại (code ${code})` });
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/studio/voice-preview-file/:filename', (req, res) => {
  const cleanName = path.basename(req.params.filename || '');
  const filePath = path.join(OUTPUTS_BASE_DIR, '_voice_previews', cleanName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).send('Not found');
  }
  res.setHeader('Content-Type', 'audio/mpeg');
  fs.createReadStream(filePath).pipe(res);
});

app.post('/api/ocr/save-srt', (req, res) => {
  try {
    const { outputPath, srtContent } = req.body || {};
    if (!outputPath || typeof srtContent !== 'string') {
      return res.status(400).json({ error: 'Thiếu outputPath hoặc srtContent.' });
    }
    const cleanPath = String(outputPath).trim();
    if (!/\.srt$/i.test(cleanPath)) {
      return res.status(400).json({ error: 'Chỉ hỗ trợ lưu file .srt.' });
    }
    fs.mkdirSync(path.dirname(cleanPath), { recursive: true });
    fs.writeFileSync(cleanPath, srtContent, 'utf-8');
    res.json({ success: true, outputPath: cleanPath });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/ocr/jobs', (req, res) => {
  const list = Array.from(ocrJobs.values())
    .map(({ _process, srtContent, ...rest }) => rest)
    .reverse()
    .slice(0, 20);
  res.json(list);
});

app.post('/api/ocr/cancel/:jobId', (req, res) => {
  const job = ocrJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Không tìm thấy tiến trình OCR' });
  if (job._process && job.status === 'running') {
    job.status = 'cancelled';
    job.stage = 'Đã hủy bởi người dùng';
    job.finishedAt = new Date().toISOString();
    job._process.kill('SIGTERM');
  }
  res.json({ success: true });
});

// ==========================================
// 6. VIDEO PREVIEW & HTTP RANGE STREAMING
// ==========================================

const videoPrepareJobs = new Map();

app.post('/api/video/prepare', async (req, res) => {
  try {
    const {
      videoPath,
      projectName = '',
      cookiesBrowser = '',
      cookiesFile = ''
    } = req.body || {};

    if (!videoPath || !String(videoPath).trim()) {
      return res.status(400).json({ error: 'Vui lòng nhập link hoặc đường dẫn video.' });
    }

    const cleanInput = normalizeVideoUrl(videoPath);
    const isUrlInput = /^https?:\/\//i.test(cleanInput);

    // Local file: return stream URL immediately
    if (!isUrlInput) {
      if (!fs.existsSync(cleanInput)) {
        return res.status(404).json({ error: `Không tìm thấy file video: ${cleanInput}` });
      }
      return res.json({
        success: true,
        status: 'completed',
        localVideoPath: cleanInput,
        fileName: path.basename(cleanInput),
        streamUrl: `http://localhost:${PORT}/api/video/stream?path=${encodeURIComponent(cleanInput)}`
      });
    }

    const pyExec = resolvePythonExecutable();
    if (!pyExec) {
      return res.status(500).json({ error: 'Không tìm thấy Python trên hệ thống để chạy yt-dlp.' });
    }

    const cleanProj = projectName && projectName.trim() ? sanitizeFileBase(projectName.trim()) : '';
    const dlDir = cleanProj
      ? ensureProjectFolders(cleanProj).videoDir
      : path.join(OUTPUTS_BASE_DIR, '_tam_tai_ve');
    fs.mkdirSync(dlDir, { recursive: true });

    const prepId = `prep_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const dlScript = [
      'import json, re, shutil, subprocess, sys',
      'from pathlib import Path',
      'url = sys.argv[1]',
      'dl_dir = Path(sys.argv[2])',
      'proj_base = Path(sys.argv[3])',
      'explicit_proj = sys.argv[4]',
      'cookies_browser = sys.argv[5]',
      'cookies_file = sys.argv[6]',
      'def clean_name(s):',
      '    s = re.sub(r\'[<>:"/\\\\|?*\\x00-\\x1f]+\', "_", s).strip()',
      '    return re.sub(r"\\s+", "_", s)[:100] or "video_online"',
      'print("[STATUS] Đang lấy thông tin video...", flush=True)',
      'meta_cmd = [sys.executable, "-m", "yt_dlp", "--no-playlist", "--dump-single-json", "--no-warnings"]',
      'if cookies_browser: meta_cmd += ["--cookies-from-browser", cookies_browser]',
      'if cookies_file: meta_cmd += ["--cookies", cookies_file]',
      'meta_cmd.append(url)',
      'title = "video_online"',
      'try:',
      '    p = subprocess.run(meta_cmd, capture_output=True, text=True, encoding="utf-8", check=True)',
      '    info = json.loads(p.stdout)',
      '    title = clean_name(str(info.get("title") or info.get("id") or "video_online"))',
      'except Exception as e:',
      '    print(f"[WARN] Metadata: {e}", flush=True)',
      'print(f"[STATUS] Bắt đầu tải: {title}", flush=True)',
      'out_tpl = str(dl_dir / f"{title}_%(id)s.%(ext)s")',
      'cmd = [sys.executable, "-u", "-m", "yt_dlp", "--no-playlist", "-f", "bv*+ba/b/best", "--merge-output-format", "mp4", "-o", out_tpl, "--print", "after_move:filepath", "--newline"]',
      'if cookies_browser: cmd += ["--cookies-from-browser", cookies_browser]',
      'if cookies_file: cmd += ["--cookies", cookies_file]',
      'cmd.append(url)',
      'proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1, encoding="utf-8", errors="replace")',
      'final_file = None',
      'err_lines = []',
      'for line in proc.stdout:',
      '    t = line.strip()',
      '    if not t: continue',
      '    if Path(t).exists() and Path(t).is_file(): final_file = Path(t)',
      '    elif "[download]" in t and "%" in t: print(t, flush=True)',
      '    elif "[Merger]" in t or "[Fixup" in t: print("[STATUS] Đang ghép video & âm thanh (FFmpeg)...", flush=True)',
      '    elif "ERROR:" in t or "WARNING:" in t:',
      '        err_lines.append(t)',
      '        print(t, flush=True)',
      'code = proc.wait()',
      'if code != 0 or not final_file or not final_file.exists():',
      '    reason = " | ".join(err_lines[-2:]) if err_lines else "Không rõ nguyên nhân (kiểm tra link hoặc cookies trình duyệt)"',
      '    print(f"[ERROR] Tải video thất bại (code={code}): {reason}", flush=True)',
      '    sys.exit(1)',
      'proj_name = explicit_proj or title',
      'if not explicit_proj:',
      '    for sub in ("videos", "ocr", "translated", "published"):',
      '        (proj_base / sub / proj_name).mkdir(parents=True, exist_ok=True)',
      '    target = proj_base / "videos" / proj_name / final_file.name',
      '    if final_file != target:',
      '        shutil.move(str(final_file), str(target))',
      '        final_file = target',
      'print(f"[LOCAL_VIDEO] {final_file}", flush=True)',
      'print(f"[PROJECT_NAME] {proj_name}", flush=True)'
    ].join('\n');

    const child = spawn(
      pyExec.cmd,
      [
        ...pyExec.baseArgs,
        '-u',
        '-c',
        dlScript,
        cleanInput,
        dlDir,
        OUTPUTS_BASE_DIR,
        cleanProj,
        cookiesBrowser ? cookiesBrowser.trim() : '',
        cookiesFile ? cookiesFile.trim().replace(/^["']|["']$/g, '') : ''
      ],
      { cwd: PROJECT_ROOT, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' } }
    );

    const prepJob = {
      id: prepId,
      status: 'running',
      progressText: 'Đang lấy thông tin và tải video...',
      progressPercent: 0,
      localVideoPath: null,
      projectName: cleanProj,
      streamUrl: null,
      error: null,
      logs: []
    };

    const onOutput = (raw) => {
      const lines = String(raw).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      for (const line of lines) {
        if (line.startsWith('[LOCAL_VIDEO]')) {
          prepJob.localVideoPath = line.replace('[LOCAL_VIDEO]', '').trim();
          prepJob.streamUrl = `http://localhost:${PORT}/api/video/stream?path=${encodeURIComponent(prepJob.localVideoPath)}`;
        } else if (line.startsWith('[PROJECT_NAME]')) {
          prepJob.projectName = line.replace('[PROJECT_NAME]', '').trim();
        } else if (line.startsWith('[STATUS]')) {
          prepJob.progressText = line.replace('[STATUS]', '').trim();
          if (prepJob.progressText.includes('FFmpeg')) prepJob.progressPercent = 98;
        } else {
          prepJob.logs.push(line);
          if (prepJob.logs.length > 50) prepJob.logs.shift();
          if (line.includes('[download]') && line.includes('%')) {
            prepJob.progressText = line;
            const m = /([\d.]+)%/.exec(line);
            if (m) prepJob.progressPercent = Math.min(99, Math.max(0, parseFloat(m[1])));
          }
        }
      }
    };

    child.stdout.on('data', onOutput);
    child.stderr.on('data', onOutput);

    child.on('close', (code) => {
      if (code === 0 && prepJob.localVideoPath && fs.existsSync(prepJob.localVideoPath)) {
        prepJob.status = 'completed';
        prepJob.progressText = 'Đã tải xong video để xem trước & chỉnh khung OCR!';
      } else {
        prepJob.status = 'error';
        prepJob.error = prepJob.logs.slice(-3).join(' | ') || `Tải video thất bại (mã lỗi ${code})`;
      }
    });

    videoPrepareJobs.set(prepId, prepJob);
    res.json({ success: true, status: 'running', prepId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/video/prepare/:prepId', (req, res) => {
  const job = videoPrepareJobs.get(req.params.prepId);
  if (!job) return res.status(404).json({ error: 'Không tìm thấy tiến trình tải video' });
  res.json(job);
});

app.get('/api/video/recent', (req, res) => {
  try {
    const videosRoot = path.join(OUTPUTS_BASE_DIR, 'videos');
    if (!fs.existsSync(videosRoot)) {
      return res.json({ videos: [] });
    }
    const items = [];
    const exts = new Set(['.mp4', '.mkv', '.mov', '.avi', '.webm']);
    for (const projEntry of fs.readdirSync(videosRoot, { withFileTypes: true })) {
      if (!projEntry.isDirectory()) continue;
      const projDir = path.join(videosRoot, projEntry.name);
      for (const f of fs.readdirSync(projDir, { withFileTypes: true })) {
        if (!f.isFile()) continue;
        const ext = path.extname(f.name).toLowerCase();
        if (!exts.has(ext) || f.name.includes('.temp.')) continue;
        const fullPath = path.join(projDir, f.name);
        const st = fs.statSync(fullPath);
        if (st.size < 1024 * 100) continue;
        items.push({
          projectName: projEntry.name,
          fileName: f.name,
          path: fullPath,
          sizeMB: Number((st.size / (1024 * 1024)).toFixed(1)),
          mtimeMs: st.mtimeMs,
          streamUrl: `http://localhost:${PORT}/api/video/stream?path=${encodeURIComponent(fullPath)}`
        });
      }
    }
    items.sort((a, b) => b.mtimeMs - a.mtimeMs);
    res.json({ videos: items.slice(0, 20) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/video/stream', (req, res) => {
  try {
    const filePath = req.query.path ? String(req.query.path) : '';
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).send('Video not found');
    }

    const stat = fs.statSync(filePath);
    const fileSize = stat.size;
    const ext = path.extname(filePath).toLowerCase();
    const mimeMap = {
      '.mp4': 'video/mp4',
      '.mkv': 'video/x-matroska',
      '.webm': 'video/webm',
      '.mov': 'video/quicktime',
      '.ts': 'video/mp2t'
    };
    const contentType = mimeMap[ext] || 'video/mp4';
    const range = req.headers.range;

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      const chunkSize = end - start + 1;

      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes'
      });
      fs.createReadStream(filePath).pipe(res);
    }
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.post('/api/system/pick-save-srt', (req, res) => {
  const { suggestedName = 'subtitle_OCR.srt', initialDir = '' } = req.body || {};
  fs.mkdirSync(OUTPUTS_BASE_DIR, { recursive: true });
  const rawName = String(suggestedName || 'subtitle_OCR.srt')
    .replace(/[<>:"/\\|?*&=$`'\s]+/g, '_')
    .slice(0, 80);
  const safeName = rawName.toLowerCase().endsWith('.srt') ? rawName : `${rawName}.srt`;
  const safeDir = initialDir && fs.existsSync(initialDir) ? initialDir : OUTPUTS_BASE_DIR;

  const pyExec = resolvePythonExecutable();
  if (!pyExec) {
    return res.status(500).json({ error: 'Không tìm thấy Python để mở hộp thoại chọn file.' });
  }

  const tkScript = [
    'import sys, tkinter as tk',
    'from tkinter import filedialog',
    'root = tk.Tk()',
    'root.withdraw()',
    'root.attributes("-topmost", True)',
    'path = filedialog.asksaveasfilename(',
    '    parent=root,',
    '    initialdir=sys.argv[1],',
    '    initialfile=sys.argv[2],',
    '    defaultextension=".srt",',
    '    filetypes=[("SRT Subtitle", "*.srt"), ("All files", "*.*")]',
    ')',
    'root.destroy()',
    'if path: print(path, flush=True)'
  ].join('\n');

  const child = spawn(pyExec.cmd, [...pyExec.baseArgs, '-c', tkScript, safeDir, safeName], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stdout = '';
  let stderr = '';
  let responded = false;
  const timer = setTimeout(() => {
    try { child.kill(); } catch (e) {}
  }, 60000);

  child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
  child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
  child.on('error', (err) => {
    clearTimeout(timer);
    if (responded) return;
    responded = true;
    res.status(500).json({ error: err.message });
  });
  child.on('close', () => {
    clearTimeout(timer);
    if (responded) return;
    responded = true;
    const picked = stdout.trim();
    if (picked) {
      res.json({ cancelled: false, filePath: picked });
    } else {
      if (stderr.trim()) console.warn('[pick-save-srt stderr]:', stderr.trim());
      res.json({ cancelled: true, filePath: '' });
    }
  });
});

app.post('/api/orimise-proxy', async (req, res) => {
  try {
    const { targetUrl, method = 'POST', headers = {}, body } = req.body || {};
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      return res.status(400).json({ error: 'targetUrl không hợp lệ' });
    }
    const cleanHeaders = {
      'Content-Type': 'application/json',
      ...(headers.Authorization ? { Authorization: headers.Authorization } : {}),
      ...(headers.authorization ? { Authorization: headers.authorization } : {})
    };
    const upstream = await fetch(targetUrl, {
      method,
      headers: cleanHeaders,
      body: body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined
    });
    const text = await upstream.text();
    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json');
    return res.send(text);
  } catch (err) {
    return res.status(502).json({ error: { message: `Proxy lỗi kết nối Orimise: ${err.message}` } });
  }
});

app.post('/api/orimise-upload-proxy', async (req, res) => {
  try {
    const { fileName = 'image.png', mimeType = 'image/png', base64Data, apiKey } = req.body || {};
    if (!apiKey || !base64Data) {
      return res.status(400).json({ error: 'Thiếu apiKey hoặc dữ liệu ảnh.' });
    }
    const buf = Buffer.from(base64Data, 'base64');
    const form = new FormData();
    form.append('file', new Blob([buf], { type: mimeType }), fileName);

    const upstream = await fetch('https://api.orimise.com/api/images/uploads', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form
    });
    const text = await upstream.text();
    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json');
    return res.send(text);
  } catch (err) {
    return res.status(502).json({ error: { message: `Proxy upload lỗi: ${err.message}` } });
  }
});

// Start Server & Connect Database
async function start() {
  await initDatabase();
  app.listen(PORT, () => {
    console.log(`🚀 [Server] Backend REST API đang chạy tại http://localhost:${PORT}`);
  });
}

start();
