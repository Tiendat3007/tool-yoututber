#!/usr/bin/env python3
"""
Millisecond-Accurate Hardsub OCR Extractor for Long Videos -> SRT.

Optimized for very long videos (1-5+ hours) with zero timestamp drift:
1. Exact per-frame Presentation Timestamp (PTS) in milliseconds via ffprobe
   (accurate on both CFR and VFR videos).
2. Single-pass sequential decoding (no double video read, no slow random seeking).
   Optional --ffmpeg-pipe crops only the subtitle ROI inside FFmpeg before
   sending pixels to Python, reducing memory bandwidth by 5x-10x.
3. Frame-by-frame ROI edge/luminance signature diffing finds exact start/end
   frames, so OCR only runs ONCE per stable subtitle segment (~100x fewer OCR calls).
4. Integrates PaddleOCR (with GPU auto-detect / CPU MKL-DNN, angle-cls disabled
   for horizontal subs) + optional RapidOCR fallback.
5. Disk-backed temp crop cache keeps RAM flat even on 10-hour videos.
"""

from __future__ import annotations

import argparse
import base64
import difflib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional, Tuple
from urllib.parse import urlparse

import cv2
import numpy as np


def is_url(value: str) -> bool:
    try:
        parsed = urlparse(value.strip())
        return parsed.scheme in ("http", "https") and bool(parsed.netloc)
    except Exception:
        return False


def normalize_video_url(url: str) -> str:
    """Normalize localized Bilibili URLs (e.g. /zh-Hans/video/BV...) so yt-dlp extractor matches."""
    cleaned = url.strip()
    cleaned = re.sub(r"(https?://(?:www\.|m\.)?bilibili\.com)/(?:zh-Hans|zh-Hant)/", r"\1/", cleaned, flags=re.IGNORECASE)
    return cleaned


def sanitize_filename(name: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", name).strip()
    cleaned = re.sub(r"\s+", "_", cleaned)
    return cleaned[:100] or "video_online"


def resolve_ytdlp_python() -> str:
    """Use current Python if yt_dlp is installed, else fall back to project .venv."""
    try:
        import importlib.util
        if importlib.util.find_spec("yt_dlp") is not None:
            return sys.executable
    except Exception:
        pass
    local_venv = Path(__file__).resolve().parent.parent / ".venv" / "Scripts" / "python.exe"
    if local_venv.exists():
        return str(local_venv)
    return sys.executable


def download_video_from_url(
    url: str,
    download_dir: Path,
    cookies_browser: Optional[str] = None,
    cookies_file: Optional[Path] = None,
) -> Tuple[Path, str]:
    """
    Download video from Bilibili, Douyin, YouTube, etc. via yt-dlp.
    Returns (downloaded_file_path, clean_title).
    """
    url = normalize_video_url(url)
    download_dir.mkdir(parents=True, exist_ok=True)
    print(f"[0/3] Đang tải video từ URL bằng yt-dlp: {url}", flush=True)

    ytdlp_py = resolve_ytdlp_python()
    # First probe metadata title/id quickly
    meta_cmd = [ytdlp_py, "-m", "yt_dlp", "--no-playlist", "--dump-single-json", "--no-warnings"]
    if cookies_browser:
        meta_cmd.extend(["--cookies-from-browser", cookies_browser])
    if cookies_file and cookies_file.exists():
        meta_cmd.extend(["--cookies", str(cookies_file)])
    meta_cmd.append(url)

    clean_title = "video_online"
    try:
        meta_proc = subprocess.run(meta_cmd, capture_output=True, text=True, encoding="utf-8", check=True)
        info = json.loads(meta_proc.stdout)
        raw_title = info.get("title") or info.get("id") or "video_online"
        clean_title = sanitize_filename(str(raw_title))
    except FileNotFoundError as exc:
        raise RuntimeError(
            "Thiếu thư viện yt-dlp. Hãy cài đặt bằng:\n"
            "  py -m pip install -r scripts/requirements.txt"
        ) from exc
    except subprocess.CalledProcessError as exc:
        err_detail = (exc.stderr or exc.stdout or "").strip()
        if "No module named yt_dlp" in err_detail:
            raise RuntimeError(
                "Chưa cài yt-dlp trong Python. Hãy chạy:\n"
                "  py -m pip install yt-dlp"
            ) from exc
        print(f"[WARN] Không lấy được metadata trước ({err_detail[:160]}), vẫn thử tải trực tiếp...", flush=True)

    out_template = str(download_dir / f"{clean_title}_%(id)s.%(ext)s")
    dl_cmd = [
        ytdlp_py, "-m", "yt_dlp",
        "--no-playlist",
        "-f", "bv*+ba/b",
        "--merge-output-format", "mp4",
        "-o", out_template,
        "--print", "after_move:filepath",
        "--newline",
    ]
    if cookies_browser:
        dl_cmd.extend(["--cookies-from-browser", cookies_browser])
    if cookies_file and cookies_file.exists():
        dl_cmd.extend(["--cookies", str(cookies_file)])
    dl_cmd.append(url)

    proc = subprocess.Popen(
        dl_cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert proc.stdout is not None

    downloaded_path: Optional[Path] = None
    for line in proc.stdout:
        txt = line.strip()
        if not txt:
            continue
        if Path(txt).exists() and Path(txt).is_file():
            downloaded_path = Path(txt)
        elif "[download]" in txt and "%" in txt:
            print(f"    {txt}", flush=True)

    ret = proc.wait()
    if ret != 0 or downloaded_path is None or not downloaded_path.exists():
        raise RuntimeError(
            f"Tải video từ URL thất bại (mã lỗi {ret}). "
            "Với Bilibili/Douyin, hãy thử bật Cookies trình duyệt (Chrome/Edge) hoặc kiểm tra link."
        )

    print(f"    -> Đã tải xong: {downloaded_path.name}", flush=True)
    return downloaded_path, clean_title


def try_extract_softsub_from_url(
    url: str,
    temp_dir: Path,
    lang: str = "ch",
    cookies_browser: Optional[str] = None,
    cookies_file: Optional[Path] = None,
) -> Optional[Tuple[Path, str]]:
    """
    Check if the online video already has embedded/CC soft subtitles (100% accurate).
    If found, downloads & converts to .srt and returns (srt_path, clean_title).
    """
    url = normalize_video_url(url)
    print("[0/3] Đang kiểm tra xem video có sẵn Softsub (CC) 100% chuẩn không...", flush=True)

    sub_langs = "zh-Hans,zh-CN,zh-Hant,zh,ai-zh,vi,en" if lang == "ch" else f"{lang},zh-Hans,zh,en"
    out_tpl = str(temp_dir / "%(title)s.%(ext)s")
    cmd = [
        resolve_ytdlp_python(), "-m", "yt_dlp",
        "--no-playlist",
        "--skip-download",
        "--write-subs",
        "--sub-langs", sub_langs,
        "--convert-subs", "srt",
        "-o", out_tpl,
        "--no-warnings",
    ]
    if cookies_browser:
        cmd.extend(["--cookies-from-browser", cookies_browser])
    if cookies_file and cookies_file.exists():
        cmd.extend(["--cookies", str(cookies_file)])
    cmd.append(url)

    try:
        subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", timeout=30)
    except Exception:
        return None

    srt_files = sorted(temp_dir.glob("*.srt"), key=lambda p: p.stat().st_size, reverse=True)
    for sf in srt_files:
        content = sf.read_text(encoding="utf-8", errors="replace")
        if len(re.findall(r"-->", content)) >= 3:
            clean_title = sanitize_filename(sf.stem.split(".")[0])
            print(f"    -> Tìm thấy Softsub gốc ({sf.name})! Độ chính xác 100%, bỏ qua OCR.", flush=True)
            return sf, clean_title

    print("    -> Video không có Softsub gốc, chuyển sang tải video để chạy OCR...", flush=True)
    return None


def try_extract_softsub_from_local(video_path: Path, out_srt_path: Path) -> bool:
    """
    Check if a local .mkv/.mp4 file has an embedded subtitle track.
    If found, extracts stream 0:s:0 to out_srt_path in <0.5s with 100% accuracy.
    """
    probe_cmd = [
        "ffprobe", "-v", "error",
        "-select_streams", "s",
        "-show_entries", "stream=index,codec_name",
        "-of", "csv=p=0",
        str(video_path),
    ]
    try:
        proc = subprocess.run(probe_cmd, capture_output=True, text=True, encoding="utf-8", timeout=10)
        tracks = [l.strip() for l in proc.stdout.splitlines() if l.strip()]
        if not tracks:
            return False
        # Skip bitmap subtitle codecs (pgs/dvdsub) which cannot convert to text SRT directly
        first_codec = tracks[0].split(",")[1].lower() if "," in tracks[0] else ""
        if any(b in first_codec for b in ("pgs", "dvd", "dvb", "xsub")):
            return False

        out_srt_path.parent.mkdir(parents=True, exist_ok=True)
        ext_cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(video_path), "-map", "0:s:0", str(out_srt_path)]
        ext = subprocess.run(ext_cmd, capture_output=True, text=True, timeout=20)
        if ext.returncode == 0 and out_srt_path.exists():
            content = out_srt_path.read_text(encoding="utf-8", errors="replace")
            if len(re.findall(r"-->", content)) >= 3:
                print(f"    -> Đã trích xuất Softsub gốc có sẵn trong file video (100% chuẩn)!", flush=True)
                return True
    except Exception:
        pass
    return False


@dataclass
class Segment:
    seg_id: int
    start_idx: int
    end_idx: int  # exclusive
    start_ms: int
    end_ms: int
    crop_path: Optional[Path] = None
    text: str = ""
    confidence: float = 0.0


def format_srt_time(ms: int) -> str:
    """Convert integer milliseconds to SRT timestamp HH:MM:SS,mmm."""
    if ms < 0:
        ms = 0
    hours = ms // 3_600_000
    ms %= 3_600_000
    minutes = ms // 60_000
    ms %= 60_000
    seconds = ms // 1_000
    millis = ms % 1_000
    return f"{hours:02d}:{minutes:02d}:{seconds:02d},{millis:03d}"


def extract_exact_pts_ms(video_path: Path) -> Optional[List[int]]:
    """
    Use ffprobe packet headers to extract exact Presentation Timestamps (in ms)
    for every video frame in display order (sorted). Takes ~0.1s even on long videos.
    """
    cmd = [
        "ffprobe",
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "packet=pts_time",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(video_path),
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=True,
        )
    except (FileNotFoundError, subprocess.CalledProcessError) as exc:
        print(f"[WARN] ffprobe không khả dụng hoặc lỗi ({exc}), sẽ dùng OpenCV PTS dự phòng.", file=sys.stderr)
        return None

    pts_list: List[int] = []
    for line in proc.stdout.splitlines():
        val = line.strip()
        if not val or val == "N/A":
            continue
        try:
            pts_list.append(int(round(float(val) * 1000.0)))
        except ValueError:
            continue

    if not pts_list:
        return None

    # Packet order can differ from display order due to B-frames
    pts_list.sort()
    return pts_list


def probe_video_info(video_path: Path) -> Tuple[int, int, float, int]:
    """Return (width, height, fps, total_frames) via OpenCV."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"Không thể mở video: {video_path}")
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    cap.release()
    return width, height, fps, total_frames


def parse_roi(roi_str: str) -> Tuple[float, float, float, float]:
    """Parse normalized ROI string 'y1,y2,x1,x2' in [0.0, 1.0]."""
    parts = [float(p.strip()) for p in roi_str.split(",")]
    if len(parts) != 4:
        raise ValueError("ROI phải có đúng 4 giá trị: y1,y2,x1,x2 (ví dụ: 0.78,0.97,0.08,0.92)")
    y1, y2, x1, x2 = parts
    if not (0.0 <= y1 < y2 <= 1.0 and 0.0 <= x1 < x2 <= 1.0):
        raise ValueError("Giá trị ROI không hợp lệ: cần 0 <= y1 < y2 <= 1 và 0 <= x1 < x2 <= 1")
    return y1, y2, x1, x2


def compute_roi_signature(crop: np.ndarray) -> Tuple[np.ndarray, float]:
    """
    Extract a dilated text-focused binary signature from the subtitle ROI
    using high-luminance + local top-hat contrast. Dilation (5x5) absorbs
    1-2px video compression jitter while still catching real subtitle changes.
    """
    gray = crop if crop.ndim == 2 else cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape
    target_w = min(w, 480)
    target_h = max(1, int(h * (target_w / max(1, w))))
    small = cv2.resize(gray, (target_w, target_h), interpolation=cv2.INTER_AREA)

    # White/yellow subtitle text mask + local top-hat contrast (bright on dark)
    # + black-hat mask (dark outline / dark text on bright background)
    _, bright_mask = cv2.threshold(small, 180, 255, cv2.THRESH_BINARY)
    tophat_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (11, 11))
    tophat = cv2.morphologyEx(small, cv2.MORPH_TOPHAT, tophat_kernel)
    _, tophat_mask = cv2.threshold(tophat, 32, 255, cv2.THRESH_BINARY)

    blackhat = cv2.morphologyEx(small, cv2.MORPH_BLACKHAT, tophat_kernel)
    _, blackhat_mask = cv2.threshold(blackhat, 35, 255, cv2.THRESH_BINARY)

    raw_text = cv2.bitwise_or(cv2.bitwise_and(bright_mask, tophat_mask), blackhat_mask)
    active_ratio = float(np.count_nonzero(raw_text)) / float(raw_text.size)
    dilated = cv2.dilate(raw_text, cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3)), iterations=1)
    return dilated, active_ratio


def compute_image_sharpness(crop: np.ndarray) -> float:
    """Estimate focus/clarity using Laplacian variance."""
    gray = crop if crop.ndim == 2 else cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def extract_valid_text(lines: List[Tuple[float, str, float]], min_conf: float) -> Tuple[str, float]:
    valid_lines = []
    confs = []
    for _, txt, conf in lines:
        if txt and conf >= min_conf:
            valid_lines.append(txt)
            confs.append(conf)
    joined = "\n".join(valid_lines).strip()
    avg_conf = (sum(confs) / len(confs)) if confs else 0.0
    return joined, avg_conf


def score_ocr_candidate(text: str, conf: float) -> float:
    """Balance OCR confidence and non-whitespace character evidence."""
    clean_len = len(re.sub(r"\s+", "", text or ""))
    if clean_len == 0:
        return 0.0
    return conf * min(1.0, 0.35 + 0.15 * clean_len) + min(0.25, clean_len * 0.015)


def generate_ocr_retry_variants(crop: np.ndarray) -> List[Tuple[str, np.ndarray]]:
    """
    Generate targeted preprocessing variants for failed/low-confidence subtitle crops.
    Evaluated lazily in order; stops early when a high-confidence result is found.
    """
    variants: List[Tuple[str, np.ndarray]] = []
    up2x = cv2.resize(crop, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_CUBIC)
    variants.append(("resize_2x", up2x))

    gray2x = cv2.cvtColor(up2x, cv2.COLOR_BGR2GRAY)
    clahe = cv2.createCLAHE(clipLimit=2.5, tileGridSize=(8, 8)).apply(gray2x)
    variants.append(("clahe_2x", cv2.cvtColor(clahe, cv2.COLOR_GRAY2BGR)))

    blur = cv2.GaussianBlur(up2x, (0, 0), 1.2)
    sharpen = cv2.addWeighted(up2x, 1.6, blur, -0.6, 0)
    variants.append(("sharpen_2x", sharpen))

    adap = cv2.adaptiveThreshold(
        clahe, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 15, -4
    )
    variants.append(("adaptive_2x", cv2.cvtColor(adap, cv2.COLOR_GRAY2BGR)))
    return variants


def mask_difference(sig_a: np.ndarray, sig_b: np.ndarray) -> float:
    """
    IoU-based difference [0.0, 1.0] between two binary text masks.
    Returns 1.0 - IoU so even short subtitle changes are caught immediately.
    """
    inter = np.count_nonzero(cv2.bitwise_and(sig_a, sig_b))
    union = np.count_nonzero(cv2.bitwise_or(sig_a, sig_b))
    if union == 0:
        return 0.0
    iou = float(inter) / float(union)
    return 1.0 - iou


def iter_roi_frames_opencv(
    video_path: Path,
    roi_box: Tuple[int, int, int, int],
    pts_ms_list: Optional[List[int]],
    fps: float,
):
    """Yield (frame_idx, cur_ms, roi_crop_bgr) sequentially using OpenCV."""
    y1, y2, x1, x2 = roi_box
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"Không thể mở video: {video_path}")

    frame_idx = 0
    try:
        while True:
            ret, frame = cap.read()
            if not ret:
                break
            if pts_ms_list is not None and frame_idx < len(pts_ms_list):
                cur_ms = pts_ms_list[frame_idx]
            else:
                cur_ms = int(round(cap.get(cv2.CAP_PROP_POS_MSEC)))
                if cur_ms == 0 and frame_idx > 0:
                    cur_ms = int(round((frame_idx / fps) * 1000.0))
            yield frame_idx, cur_ms, frame[y1:y2, x1:x2]
            frame_idx += 1
    finally:
        cap.release()


def iter_roi_frames_ffmpeg_pipe(
    video_path: Path,
    roi_box: Tuple[int, int, int, int],
    pts_ms_list: Optional[List[int]],
    fps: float,
):
    """
    Decode and crop ONLY the subtitle ROI inside FFmpeg, streaming raw BGR24
    bytes to Python. Much faster & lighter on RAM for 1080p/4K long videos.
    """
    y1, y2, x1, x2 = roi_box
    crop_w = x2 - x1
    crop_h = y2 - y1
    frame_bytes = crop_w * crop_h * 3

    cmd = [
        "ffmpeg",
        "-v", "error",
        "-hwaccel", "auto",
        "-i", str(video_path),
        "-vf", f"crop={crop_w}:{crop_h}:{x1}:{y1}",
        "-f", "rawvideo",
        "-pix_fmt", "bgr24",
        "pipe:1",
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, bufsize=frame_bytes * 4)
    assert proc.stdout is not None

    frame_idx = 0
    try:
        while True:
            raw = proc.stdout.read(frame_bytes)
            if len(raw) < frame_bytes:
                break
            crop = np.frombuffer(raw, dtype=np.uint8).reshape((crop_h, crop_w, 3))
            if pts_ms_list is not None and frame_idx < len(pts_ms_list):
                cur_ms = pts_ms_list[frame_idx]
            else:
                cur_ms = int(round((frame_idx / fps) * 1000.0))
            yield frame_idx, cur_ms, crop
            frame_idx += 1
    finally:
        proc.stdout.close()
        proc.wait()


def detect_segments_single_pass(
    video_path: Path,
    temp_dir: Path,
    pts_ms_list: Optional[List[int]],
    roi: Tuple[float, float, float, float],
    diff_threshold: float,
    min_active_ratio: float,
    min_duration_ms: int,
    use_ffmpeg_pipe: bool,
) -> List[Segment]:
    """
    Single-pass scan: detect exact [start_idx, end_idx) subtitle segments and
    save each segment's middle-frame ROI crop to temp_dir (flat RAM usage).
    """
    width, height, fps, total_frames = probe_video_info(video_path)
    roi_box = (
        int(roi[0] * height),
        int(roi[1] * height),
        int(roi[2] * width),
        int(roi[3] * width),
    )

    mode_label = "FFmpeg ROI Pipe" if use_ffmpeg_pipe else "OpenCV"
    print(f"[1/3] Quét 1 lượt ({mode_label}) | {width}x{height} ~{fps:.2f}fps | ~{total_frames} frames...", flush=True)

    frame_iter = (
        iter_roi_frames_ffmpeg_pipe(video_path, roi_box, pts_ms_list, fps)
        if use_ffmpeg_pipe
        else iter_roi_frames_opencv(video_path, roi_box, pts_ms_list, fps)
    )

    segments: List[Segment] = []
    pts_history: List[int] = []

    seg_start_idx: Optional[int] = None
    inactive_streak = 0
    seg_sample_crops: dict[int, np.ndarray] = {}
    seg_counter = 0
    last_log_t = time.monotonic()
    max_segment_ms = 1500

    def finalize_segment(start_i: int, end_i: int, end_ms: int) -> None:
        nonlocal seg_counter
        start_ms = pts_history[start_i]
        if end_ms - start_ms < min_duration_ms:
            seg_sample_crops.clear()
            return

        mid_i = (start_i + end_i) // 2
        # Pick closest sampled frame to mid_i
        best_i = min(seg_sample_crops.keys(), key=lambda k: abs(k - mid_i))
        crop_img = seg_sample_crops[best_i]
        seg_counter += 1
        crop_path = temp_dir / f"seg_{seg_counter:06d}.png"
        cv2.imwrite(str(crop_path), crop_img)
        segments.append(
            Segment(
                seg_id=seg_counter,
                start_idx=start_i,
                end_idx=end_i,
                start_ms=start_ms,
                end_ms=end_ms,
                crop_path=crop_path,
            )
        )
        seg_sample_crops.clear()

    frame_idx = 0
    for frame_idx, cur_ms, crop in frame_iter:
        pts_history.append(cur_ms)
        sig, active_ratio = compute_roi_signature(crop)
        is_active = active_ratio >= min_active_ratio

        if seg_start_idx is None:
            if is_active:
                seg_start_idx = frame_idx
                inactive_streak = 0
                seg_sample_crops[frame_idx] = crop.copy()
        else:
            if not is_active:
                inactive_streak += 1
                if inactive_streak >= 3:
                    end_i = frame_idx - 2
                    finalize_segment(seg_start_idx, end_i, pts_history[end_i])
                    seg_start_idx = None
                    inactive_streak = 0
            else:
                inactive_streak = 0
                too_long = (cur_ms - pts_history[seg_start_idx]) >= max_segment_ms
                if too_long:
                    finalize_segment(seg_start_idx, frame_idx, cur_ms)
                    seg_start_idx = frame_idx
                    seg_sample_crops[frame_idx] = crop.copy()
                else:
                    span = frame_idx - seg_start_idx
                    if span <= 4 or span % max(1, span // 4) == 0:
                        seg_sample_crops[frame_idx] = crop.copy()
                        if len(seg_sample_crops) > 8:
                            keys = sorted(seg_sample_crops.keys())
                            del seg_sample_crops[keys[1]]

        now = time.monotonic()
        if now - last_log_t >= 0.6:
            pct_val = min(99.0, (frame_idx / total_frames) * 100.0) if total_frames > 0 else 0.0
            print(
                f"[PROGRESS] {json.dumps({'stage': 1, 'percent': round(pct_val * 0.45, 1), 'current_ms': cur_ms, 'detail': f'Quét frame {frame_idx}/{total_frames} ({pct_val:.1f}%) • {len(segments)} đoạn sub'}, ensure_ascii=False)}",
                flush=True,
            )
            last_log_t = now

    if seg_start_idx is not None and pts_history:
        last_frame_dur = int(round(1000.0 / fps))
        finalize_segment(seg_start_idx, len(pts_history), pts_history[-1] + last_frame_dur)

    print(f"    -> Hoàn tất quét 1 lượt: {len(segments)} đoạn nghi vấn có phụ đề.", flush=True)
    return segments


class OCREngineWrapper:
    """Unified wrapper for PaddleOCR (v2 & v3) and RapidOCR."""

    def __init__(self, engine: str, lang: str, use_gpu: Optional[bool], cpu_threads: int, quality: str = "fast"):
        self.engine_name = engine
        self.lang = lang
        self.quality = quality
        self._paddle = None
        self._paddle_is_v3 = False
        self._rapid = None
        self._rapid_unavailable = False

        if engine == "paddle":
            self._init_paddle(lang, use_gpu, cpu_threads, quality)
        elif engine == "rapidocr":
            self._init_rapid()
        else:
            raise ValueError(f"Engine không hỗ trợ: {engine}")

    def _init_paddle(self, lang: str, use_gpu: Optional[bool], cpu_threads: int, quality: str = "fast") -> None:
        try:
            import paddle
            from paddleocr import PaddleOCR
        except ImportError as exc:
            raise RuntimeError(
                "Thiếu thư viện PaddleOCR. Hãy cài đặt bằng:\n"
                "  py -m pip install -r scripts/requirements.txt"
            ) from exc

        if use_gpu is None:
            use_gpu = bool(paddle.device.is_compiled_with_cuda() and paddle.device.cuda.device_count() > 0)
        self._use_gpu = bool(use_gpu)

        device_label = "GPU (CUDA)" if use_gpu else f"CPU ({cpu_threads} threads)"
        print(f"    -> Khởi tạo PaddleOCR (lang={lang}, {quality}, {device_label})...", flush=True)

        try:
            v3_kwargs = dict(
                use_doc_orientation_classify=False,
                use_doc_unwarping=False,
                use_textline_orientation=False,
                device="gpu" if use_gpu else "cpu",
                enable_mkldnn=False,
            )
            if lang == "ch" and quality != "high":
                v3_kwargs["text_detection_model_name"] = "PP-OCRv5_mobile_det"
                v3_kwargs["text_recognition_model_name"] = "PP-OCRv5_mobile_rec"
            else:
                v3_kwargs["lang"] = lang
            self._paddle = PaddleOCR(**v3_kwargs)
            self._paddle_is_v3 = hasattr(self._paddle, "predict")
            if not self._paddle_is_v3:
                # PaddleOCR v2.x silently accepts unknown kwargs; re-init with explicit v2 GPU/CPU flags
                self._paddle = PaddleOCR(
                    use_angle_cls=False,
                    lang=lang,
                    use_gpu=bool(use_gpu),
                    enable_mkldnn=False,
                    cpu_threads=cpu_threads,
                    show_log=False,
                )
        except (TypeError, ValueError):
            # PaddleOCR v2.x signature fallback
            self._paddle = PaddleOCR(
                use_angle_cls=False,
                lang=lang,
                use_gpu=use_gpu,
                enable_mkldnn=False,
                cpu_threads=cpu_threads,
                show_log=False,
            )
            self._paddle_is_v3 = False

    def _init_rapid(self) -> None:
        try:
            from rapidocr_onnxruntime import RapidOCR
        except ImportError as exc:
            raise RuntimeError(
                "Thiếu rapidocr-onnxruntime. Hãy cài:\n"
                "  py -m pip install rapidocr-onnxruntime"
            ) from exc
        print("    -> Khởi tạo RapidOCR (ONNX CPU)...")
        self._rapid = RapidOCR()

    def recognize(self, img_path: Path) -> List[Tuple[float, str, float]]:
        """Return list of (top_y, text, confidence) sorted top-to-bottom."""
        img = cv2.imread(str(img_path))
        if img is None:
            return []

        items: List[Tuple[float, str, float]] = []

        if self.engine_name == "paddle":
            if not self._paddle_is_v3:
                res = self._paddle.ocr(img, cls=False)
                lines = res[0] if res and res[0] else []
                for entry in lines:
                    box, (txt, conf) = entry[0], entry[1]
                    top_y = float(box[0][1])
                    items.append((top_y, str(txt).strip(), float(conf)))
            else:
                res = self._paddle.predict(img)
                for page in res or []:
                    rec_texts = page.get("rec_texts", [])
                    rec_scores = page.get("rec_scores", [])
                    rec_polys = page.get("dt_polys", [])
                    for idx, txt in enumerate(rec_texts):
                        conf = float(rec_scores[idx]) if idx < len(rec_scores) else 0.0
                        top_y = float(rec_polys[idx][0][1]) if idx < len(rec_polys) else float(idx)
                        items.append((top_y, str(txt).strip(), conf))
        else:
            res, _ = self._rapid(img)
            for box, txt, conf in res or []:
                top_y = float(box[0][1])
                items.append((top_y, str(txt).strip(), float(conf)))

        items.sort(key=lambda x: x[0])
        return items

    def recognize_batch(self, imgs: List[np.ndarray]) -> List[List[Tuple[float, str, float]]]:
        """Batch OCR on a list of BGR images for high throughput."""
        if not imgs:
            return []

        if self.engine_name == "paddle" and self._paddle_is_v3:
            res = self._paddle.predict(imgs)
            out: List[List[Tuple[float, str, float]]] = []
            for page in res or []:
                items: List[Tuple[float, str, float]] = []
                rec_texts = page.get("rec_texts", [])
                rec_scores = page.get("rec_scores", [])
                rec_polys = page.get("dt_polys", [])
                for idx, txt in enumerate(rec_texts):
                    conf = float(rec_scores[idx]) if idx < len(rec_scores) else 0.0
                    top_y = float(rec_polys[idx][0][1]) if idx < len(rec_polys) else float(idx)
                    items.append((top_y, str(txt).strip(), conf))
                items.sort(key=lambda x: x[0])
                out.append(items)
            return out

        # Parallelize RapidOCR across 4 threads; keep Paddle v2 sequential (not thread-safe)
        if self.engine_name == "rapid":
            from concurrent.futures import ThreadPoolExecutor

            def _run_rapid(img_item: np.ndarray) -> List[Tuple[float, str, float]]:
                items_local: List[Tuple[float, str, float]] = []
                res, _ = self._rapid(img_item)
                for box, txt, conf in res or []:
                    items_local.append((float(box[0][1]), str(txt).strip(), float(conf)))
                items_local.sort(key=lambda x: x[0])
                return items_local

            with ThreadPoolExecutor(max_workers=min(4, len(imgs))) as pool:
                return list(pool.map(_run_rapid, imgs))

        # Fallback for Paddle v2
        results: List[List[Tuple[float, str, float]]] = []
        for img in imgs:
            items: List[Tuple[float, str, float]] = []
            res = self._paddle.ocr(img, cls=False)
            lines = res[0] if res and res[0] else []
            for entry in lines:
                box, (txt, conf) = entry[0], entry[1]
                items.append((float(box[0][1]), str(txt).strip(), float(conf)))
            items.sort(key=lambda x: x[0])
            results.append(items)
        return results

    def recognize_single_img(self, img: np.ndarray) -> List[Tuple[float, str, float]]:
        """Run primary OCR on a single in-memory BGR image."""
        res = self.recognize_batch([img])
        return res[0] if res else []

    def recognize_rapid_img(self, img: np.ndarray) -> List[Tuple[float, str, float]]:
        """Conditional secondary OCR using RapidOCR (safe no-op if not installed)."""
        if self._rapid is None and not self._rapid_unavailable:
            try:
                from rapidocr_onnxruntime import RapidOCR
                self._rapid = RapidOCR()
            except Exception:
                self._rapid_unavailable = True
                print("    [INFO] RapidOCR chưa cài đặt, bỏ qua secondary OCR fallback.", flush=True)
                return []
        if self._rapid is None:
            return []
        try:
            res, _ = self._rapid(img)
            items: List[Tuple[float, str, float]] = []
            for box, txt, conf in res or []:
                items.append((float(box[0][1]), str(txt).strip(), float(conf)))
            items.sort(key=lambda x: x[0])
            return items
        except Exception:
            return []


def run_ocr_on_segments(
    segments: List[Segment],
    ocr_wrapper: OCREngineWrapper,
    min_conf: float,
    checkpoint_path: Optional[Path] = None,
) -> List[Segment]:
    """Run OCR on cached middle-frame crops with optional checkpoint/resume."""
    if not segments:
        return []

    done_map: dict[int, Tuple[str, float]] = {}
    if checkpoint_path and checkpoint_path.exists():
        for line in checkpoint_path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            rec = json.loads(line)
            done_map[int(rec["seg_id"])] = (rec["text"], float(rec["confidence"]))
        if done_map:
            print(f"    -> Khôi phục {len(done_map)} đoạn đã OCR từ checkpoint.")

    print(f"[2/3] Đang chạy OCR trên {len(segments)} đoạn...")
    results: List[Segment] = []
    t0 = time.monotonic()

    ckpt_file = open(checkpoint_path, "a", encoding="utf-8") if checkpoint_path else None
    try:
        for idx, seg in enumerate(segments, start=1):
            if seg.seg_id in done_map:
                txt, conf = done_map[seg.seg_id]
                if txt:
                    seg.text = txt
                    seg.confidence = conf
                    results.append(seg)
                continue

            if seg.crop_path is None or not seg.crop_path.exists():
                continue

            lines = ocr_wrapper.recognize(seg.crop_path)
            valid_lines = []
            confs = []
            for _, txt, conf in lines:
                if txt and conf >= min_conf:
                    valid_lines.append(txt)
                    confs.append(conf)

            seg.text = "\n".join(valid_lines)
            seg.confidence = (sum(confs) / len(confs)) if confs else 0.0

            if ckpt_file:
                ckpt_file.write(
                    json.dumps(
                        {"seg_id": seg.seg_id, "text": seg.text, "confidence": seg.confidence},
                        ensure_ascii=False,
                    )
                    + "\n"
                )
                if idx % 20 == 0:
                    ckpt_file.flush()

            if seg.text:
                results.append(seg)

            if idx % 5 == 0 or idx == len(segments):
                elapsed = time.monotonic() - t0
                rate = idx / max(0.001, elapsed)
                ocr_pct = 45.0 + (idx / max(1, len(segments))) * 50.0
                print(
                    f"[PROGRESS] {json.dumps({'stage': 2, 'percent': round(ocr_pct, 1), 'detail': f'OCR {idx}/{len(segments)} đoạn ({rate:.1f} đoạn/s)'}, ensure_ascii=False)}",
                    flush=True,
                )
            if idx % 25 == 0 or idx == len(segments):
                elapsed = time.monotonic() - t0
                rate = idx / max(0.001, elapsed)
                print(f"    ... OCR {idx}/{len(segments)} đoạn ({rate:.1f} đoạn/giây)", flush=True)
    finally:
        if ckpt_file:
            ckpt_file.close()

    print(f"    -> OCR nhận diện thành công {len(results)} đoạn có chữ.", flush=True)
    return results


def text_similarity(a: str, b: str) -> float:
    return difflib.SequenceMatcher(None, a.strip(), b.strip()).ratio()


def merge_duplicate_segments(
    segments: List[Segment],
    similarity_threshold: float = 0.88,
    max_gap_ms: int = 120,
) -> List[Segment]:
    """Merge adjacent segments with identical/near-identical text and enforce zero overlap."""
    if not segments:
        return []

    print("[3/3] Đang gộp các đoạn trùng lặp và chuẩn hóa timeline từng ms...")
    merged: List[Segment] = [segments[0]]

    for cur in segments[1:]:
        prev = merged[-1]
        gap = cur.start_ms - prev.end_ms
        sim = text_similarity(prev.text, cur.text)

        if gap <= max_gap_ms and sim >= similarity_threshold:
            prev.end_idx = cur.end_idx
            prev.end_ms = max(prev.end_ms, cur.end_ms)
            if cur.confidence > prev.confidence:
                prev.text = cur.text
                prev.confidence = cur.confidence
        else:
            if cur.start_ms < prev.end_ms:
                cur.start_ms = prev.end_ms
            if cur.end_ms > cur.start_ms:
                merged.append(cur)

    return merged


def is_same_subtitle_text(a: str, b: str) -> bool:
    """True if two OCR readings belong to the same subtitle (handles fade-in, order-swap, and 1-char typos)."""
    ca = re.sub(r"[\s，。！？、,.!?：:]+", "", a)
    cb = re.sub(r"[\s，。！？、,.!?：:]+", "", b)
    if not ca or not cb:
        return False
    if ca == cb:
        return True
    if len(ca) >= 2 and len(cb) >= 2 and (ca in cb or cb in ca):
        return True
    # Character-set overlap catches multi-line order swaps & fade-in fragments
    set_a, set_b = set(ca), set(cb)
    overlap = len(set_a & set_b) / float(max(1, min(len(set_a), len(set_b))))
    if overlap >= 0.62:
        return True
    return difflib.SequenceMatcher(None, ca, cb).ratio() >= 0.62


def vote_and_recover_group_text(
    group_samples: List[Tuple[int, str, float, np.ndarray, float]]
) -> Tuple[str, float, np.ndarray]:
    """
    Multi-frame voting + character-level recovery across samples in the same subtitle group.
    Each sample: (ms, text, conf, sig, sharpness).
    Uses sharpness + confidence + length to pick anchor, then recovers missing prefix/suffix
    or dropped chars only when evidenced by other frames in the same group.
    """
    if len(group_samples) == 1:
        _, txt, conf, sig, _ = group_samples[0]
        return txt, conf, sig

    max_sharp = max((s[4] for s in group_samples), default=1.0) or 1.0

    def sample_weight(s: Tuple[int, str, float, np.ndarray, float]) -> float:
        _, txt, conf, _, sharp = s
        clen = len(re.sub(r"\s+", "", txt))
        return conf * 0.55 + (sharp / max_sharp) * 0.25 + min(0.20, clen * 0.012)

    anchor = max(group_samples, key=sample_weight)
    best_txt, best_conf, best_sig = anchor[1], anchor[2], anchor[3]

    # Check if all normalized texts already match
    norm_set = {re.sub(r"\s+", "", s[1]) for s in group_samples}
    if len(norm_set) <= 1:
        return best_txt, best_conf, best_sig

    # Character-level recovery: check if another frame has valid prefix/suffix chars missed by anchor
    # Only accept extra chars when supported by >= 2 frames OR a frame with conf >= 0.72 & longer text
    anchor_clean = best_txt.strip()
    for s in sorted(group_samples, key=lambda x: len(re.sub(r"\s+", "", x[1])), reverse=True):
        cand = s[1].strip()
        if len(cand) <= len(anchor_clean):
            continue
        sm = difflib.SequenceMatcher(None, anchor_clean, cand)
        opcodes = sm.get_opcodes()
        # Allow pure insertion/prefix/suffix recovery without replacing core words
        only_insert_or_edge = all(
            tag in ("equal", "insert") or (tag == "replace" and (i2 - i1) <= 1 and (j2 - j1) <= 2)
            for tag, i1, i2, j1, j2 in opcodes
        )
        if not only_insert_or_edge:
            continue
        support_count = sum(1 for other in group_samples if cand in other[1] or difflib.SequenceMatcher(None, cand, other[1]).ratio() >= 0.90)
        if support_count >= 2 or (s[2] >= 0.72 and len(cand) - len(anchor_clean) <= 4):
            best_txt = cand
            best_conf = max(best_conf, s[2])
            best_sig = s[3]
            break

    return best_txt, best_conf, best_sig


def retry_ocr_with_preprocessing(
    crop: np.ndarray,
    ocr_wrapper: OCREngineWrapper,
    base_text: str,
    base_conf: float,
    min_conf: float,
    enable_retry: bool = True,
    enable_rapid_fallback: bool = True,
) -> Tuple[str, float, str]:
    """
    Retry OCR on low-confidence or empty crops using targeted preprocessing variants
    and optional RapidOCR secondary engine fallback.
    Returns (best_text, best_conf, source_tag).
    """
    best_text, best_conf, best_tag = base_text, base_conf, "paddle"
    best_score = score_ocr_candidate(base_text, base_conf)
    retry_min_conf = max(0.35, min_conf - 0.12)

    if enable_retry:
        for v_name, v_img in generate_ocr_retry_variants(crop):
            lines = ocr_wrapper.recognize_single_img(v_img)
            cand_txt, cand_conf = extract_valid_text(lines, retry_min_conf)
            cand_score = score_ocr_candidate(cand_txt, cand_conf)
            if cand_score > best_score:
                best_text, best_conf, best_score, best_tag = cand_txt, cand_conf, cand_score, v_name
            if len(re.sub(r"\s+", "", best_text)) >= 2 and best_conf >= 0.78:
                break

    still_weak = (not best_text) or best_conf < 0.60
    if enable_rapid_fallback and still_weak and ocr_wrapper.engine_name == "paddle":
        # Try RapidOCR on original and 2x upscaled crop
        for r_tag, r_img in [("rapid", crop), ("rapid_2x", cv2.resize(crop, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_CUBIC))]:
            r_lines = ocr_wrapper.recognize_rapid_img(r_img)
            r_txt, r_conf = extract_valid_text(r_lines, retry_min_conf)
            r_score = score_ocr_candidate(r_txt, r_conf)
            if r_score > best_score:
                best_text, best_conf, best_score, best_tag = r_txt, r_conf, r_score, r_tag
            if len(re.sub(r"\s+", "", best_text)) >= 2 and best_conf >= 0.75:
                break

    return best_text, best_conf, best_tag


def scan_coarse_ocr_2fps(
    video_path: Path,
    roi: Tuple[float, float, float, float],
    ocr_wrapper: OCREngineWrapper,
    min_conf: float,
    sample_fps: float = 2.0,
    batch_size: int = 16,
    checkpoint_path: Optional[Path] = None,
    enable_retry: bool = True,
    enable_rapid_fallback: bool = True,
    enable_voting: bool = True,
    missed_windows_out: Optional[List[Tuple[int, int]]] = None,
) -> Tuple[List[Segment], List[np.ndarray]]:
    """
    Stage 1 (Streaming Low-RAM + Pre-filter + Checkpoint):
    Stream cropped ROI via FFmpeg, skip blank/duplicate frames via ROI signature,
    run Batch OCR, and group segments on the fly without retaining raw frames in RAM.
    Returns (coarse_segments, anchor_sigs).
    """
    width, height, fps, total_frames = probe_video_info(video_path)
    duration_ms = int(round((total_frames / max(1.0, fps)) * 1000.0)) if total_frames > 0 else 0
    expected_samples = max(1, int(round((duration_ms / 1000.0) * sample_fps))) if duration_ms > 0 else 1

    y1, y2, x1, x2 = (
        int(roi[0] * height),
        int(roi[1] * height),
        int(roi[2] * width),
        int(roi[3] * width),
    )
    cw, ch = max(2, x2 - x1), max(2, y2 - y1)
    frame_bytes = cw * ch * 3
    step_ms = int(round(1000.0 / sample_fps))

    groups: List[Segment] = []
    anchor_sigs: List[np.ndarray] = []
    resume_ms = 0

    if checkpoint_path and checkpoint_path.exists():
        try:
            for line in checkpoint_path.read_text(encoding="utf-8", errors="replace").splitlines():
                if not line.strip():
                    continue
                rec = json.loads(line)
                if rec.get("type") != "fast_group":
                    continue
                sig_bytes = base64.b64decode(rec["sig_b64"])
                sig_shape = tuple(rec["sig_shape"])
                sig_arr = np.frombuffer(sig_bytes, dtype=np.uint8).reshape(sig_shape).copy()
                groups.append(
                    Segment(
                        seg_id=len(groups) + 1,
                        start_idx=0,
                        end_idx=0,
                        start_ms=int(rec["start_ms"]),
                        end_ms=int(rec["end_ms"]),
                        text=rec["text"],
                        confidence=float(rec["confidence"]),
                    )
                )
                anchor_sigs.append(sig_arr)
                resume_ms = max(resume_ms, int(rec["end_ms"]))
            if groups:
                print(
                    f"    -> Khôi phục {len(groups)} cụm thoại từ checkpoint (tiếp tục từ {format_srt_time(resume_ms)}).",
                    flush=True,
                )
        except Exception as ckpt_err:
            print(f"[WARN] Không đọc được checkpoint fast ({ckpt_err}), quét lại từ đầu.", flush=True)
            groups.clear()
            anchor_sigs.clear()
            resume_ms = 0

    print(
        f"[1/3] Quét streaming {sample_fps:.1f} fps + Lọc khung trùng + Batch OCR ({width}x{height}, ~{expected_samples} mẫu)...",
        flush=True,
    )

    cmd = ["ffmpeg", "-v", "error", "-hwaccel", "auto"]
    if resume_ms > 0:
        cmd += ["-ss", f"{resume_ms / 1000.0:.3f}"]
    cmd += [
        "-i", str(video_path),
        "-vf", f"fps={sample_fps},crop={cw}:{ch}:{x1}:{y1}",
        "-f", "rawvideo",
        "-pix_fmt", "bgr24",
        "pipe:1",
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, bufsize=frame_bytes * 8)
    assert proc.stdout is not None

    cur_group_samples: List[Tuple[int, str, float, np.ndarray, float]] = []
    batch_imgs: List[np.ndarray] = []
    batch_times: List[int] = []
    batch_sigs: List[np.ndarray] = []
    batch_ratios: List[float] = []
    batch_sharps: List[float] = []

    sample_idx = int(round(resume_ms / max(1, step_ms)))
    processed_count = sample_idx
    skipped_ocr_count = 0
    retry_recovered_count = 0
    last_ocr_sig: Optional[np.ndarray] = None
    last_ocr_text = ""
    last_ocr_conf = 0.0
    last_ocr_sharp = 0.0
    dup_streak = 0
    missed_streak_start: Optional[int] = None
    missed_streak_end: Optional[int] = None
    t0 = time.monotonic()

    ckpt_file = open(checkpoint_path, "a", encoding="utf-8") if checkpoint_path else None

    def flush_group() -> None:
        if not cur_group_samples:
            return
        if enable_voting:
            best_txt, best_conf, best_sig = vote_and_recover_group_text(cur_group_samples)
        else:
            best = max(cur_group_samples, key=lambda s: (len(re.sub(r"\s+", "", s[1])), s[2]))
            best_txt, best_conf, best_sig = best[1], best[2], best[3]
        start_ms = cur_group_samples[0][0]
        end_ms = cur_group_samples[-1][0] + step_ms
        groups.append(
            Segment(
                seg_id=len(groups) + 1,
                start_idx=0,
                end_idx=0,
                start_ms=start_ms,
                end_ms=end_ms,
                text=best_txt,
                confidence=best_conf,
            )
        )
        anchor_sigs.append(best_sig)
        if ckpt_file:
            ckpt_file.write(
                json.dumps(
                    {
                        "type": "fast_group",
                        "start_ms": start_ms,
                        "end_ms": end_ms,
                        "text": best_txt,
                        "confidence": round(best_conf, 4),
                        "sig_shape": list(best_sig.shape),
                        "sig_b64": base64.b64encode(best_sig.astype(np.uint8).tobytes()).decode("ascii"),
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )
            if len(groups) % 10 == 0:
                ckpt_file.flush()
        cur_group_samples.clear()

    def stream_sample(ms: int, txt: str, conf: float, sig: np.ndarray, sharp: float = 0.0) -> None:
        if not txt:
            flush_group()
            return
        if not cur_group_samples:
            cur_group_samples.append((ms, txt, conf, sig, sharp))
        else:
            prev_txt = cur_group_samples[-1][1]
            if is_same_subtitle_text(prev_txt, txt):
                cur_group_samples.append((ms, txt, conf, sig, sharp))
            else:
                flush_group()
                cur_group_samples.append((ms, txt, conf, sig, sharp))

    def process_batch() -> None:
        nonlocal processed_count, retry_recovered_count, last_ocr_sig, last_ocr_text, last_ocr_conf, last_ocr_sharp, dup_streak
        nonlocal missed_streak_start, missed_streak_end
        if not batch_imgs:
            return
        batch_res = ocr_wrapper.recognize_batch(batch_imgs)
        for cur_ms, crop_img, sig, ratio, sharp, lines in zip(batch_times, batch_imgs, batch_sigs, batch_ratios, batch_sharps, batch_res):
            joined, avg_conf = extract_valid_text(lines, min_conf)
            clean_len = len(re.sub(r"\s+", "", joined))
            needs_retry = (ratio >= 0.003) and ((not joined) or avg_conf < 0.60 or clean_len <= 1)

            if needs_retry and (enable_retry or enable_rapid_fallback):
                r_txt, r_conf, r_tag = retry_ocr_with_preprocessing(
                    crop=crop_img,
                    ocr_wrapper=ocr_wrapper,
                    base_text=joined,
                    base_conf=avg_conf,
                    min_conf=min_conf,
                    enable_retry=enable_retry,
                    enable_rapid_fallback=enable_rapid_fallback,
                )
                if r_txt and (not joined or score_ocr_candidate(r_txt, r_conf) > score_ocr_candidate(joined, avg_conf)):
                    if not joined:
                        retry_recovered_count += 1
                    joined, avg_conf = r_txt, r_conf

            if not joined and ratio >= 0.015:
                if missed_streak_start is None:
                    missed_streak_start = cur_ms
                missed_streak_end = cur_ms + step_ms
            else:
                if missed_streak_start is not None and missed_windows_out is not None:
                    if (missed_streak_end - missed_streak_start) >= 200:
                        missed_windows_out.append((missed_streak_start, missed_streak_end))
                missed_streak_start = None
                missed_streak_end = None

            last_ocr_sig = sig
            last_ocr_text = joined
            last_ocr_conf = avg_conf
            last_ocr_sharp = sharp
            dup_streak = 0
            stream_sample(cur_ms, joined, avg_conf, sig, sharp)
            processed_count += 1

        pct = min(70.0, (processed_count / max(1, expected_samples)) * 70.0)
        elapsed = time.monotonic() - t0
        rate = max(1, processed_count - int(round(resume_ms / max(1, step_ms)))) / max(0.001, elapsed)
        cur_pos_ms = batch_times[-1] if batch_times else (processed_count * step_ms)
        print(
            f"[PROGRESS] {json.dumps({'stage': 1, 'percent': round(pct, 1), 'current_ms': cur_pos_ms, 'detail': f'Quét OCR {processed_count}/{expected_samples} mẫu ({rate:.1f} mẫu/s • lọc {skipped_ocr_count} • cứu {retry_recovered_count})'}, ensure_ascii=False)}",
            flush=True,
        )
        batch_imgs.clear()
        batch_times.clear()
        batch_sigs.clear()
        batch_ratios.clear()
        batch_sharps.clear()

    try:
        while True:
            raw = proc.stdout.read(frame_bytes)
            if len(raw) < frame_bytes:
                break
            crop = np.frombuffer(raw, dtype=np.uint8).reshape((ch, cw, 3)).copy()
            cur_ms = int(round((sample_idx * 1000.0) / max(0.1, sample_fps)))
            sample_idx += 1

            sig, active_ratio = compute_roi_signature(crop)
            if active_ratio < 0.003:
                # Empty ROI -> flush OCR batch first to keep chronological order, then emit empty
                process_batch()
                last_ocr_sig = None
                last_ocr_text = ""
                last_ocr_conf = 0.0
                last_ocr_sharp = 0.0
                dup_streak = 0
                skipped_ocr_count += 1
                stream_sample(cur_ms, "", 0.0, sig, 0.0)
                processed_count += 1
                continue

            if (
                last_ocr_sig is not None
                and last_ocr_text
                and dup_streak < 8
                and mask_difference(last_ocr_sig, sig) <= 0.12
                and not batch_imgs
            ):
                # Visually identical subtitle to previous OCR'd frame -> reuse text without OCR call
                dup_streak += 1
                skipped_ocr_count += 1
                stream_sample(cur_ms, last_ocr_text, last_ocr_conf, sig, last_ocr_sharp)
                processed_count += 1
                continue

            batch_imgs.append(crop)
            batch_times.append(cur_ms)
            batch_sigs.append(sig)
            batch_ratios.append(active_ratio)
            batch_sharps.append(compute_image_sharpness(crop))

            if len(batch_imgs) >= batch_size:
                process_batch()

        process_batch()
        if missed_streak_start is not None and missed_windows_out is not None:
            if (missed_streak_end - missed_streak_start) >= 200:
                missed_windows_out.append((missed_streak_start, missed_streak_end))
        flush_group()
        if ckpt_file:
            ckpt_file.flush()
    finally:
        if ckpt_file:
            ckpt_file.close()
        proc.stdout.close()
        proc.wait()

    print(
        f"    -> Nhận diện được {len(groups)} cụm câu thoại (lọc {skipped_ocr_count} frame trống/trùng, retry cứu {retry_recovered_count} mẫu).",
        flush=True,
    )
    return groups, anchor_sigs


def refine_boundaries_exact_ms(
    video_path: Path,
    roi: Tuple[float, float, float, float],
    pts_ms_list: Optional[List[int]],
    segments: List[Segment],
    anchors: List[np.ndarray],
    step_ms: int = 500,
    checkpoint_path: Optional[Path] = None,
) -> List[Segment]:
    """
    Stage 2: Fast sequential FFmpeg pass at native FPS to pinpoint the exact
    appearance/disappearance frame (to ~33ms) inside each coarse boundary window,
    with Checkpoint/Resume support for multi-hour videos.
    """
    if not segments:
        return []

    width, height, fps, total_frames = probe_video_info(video_path)
    roi_box = (
        int(roi[0] * height),
        int(roi[1] * height),
        int(roi[2] * width),
        int(roi[3] * width),
    )

    anchor_sigs = [a if a.ndim == 2 else compute_roi_signature(a)[0] for a in anchors]
    refined_starts: List[Optional[int]] = [None] * len(segments)
    refined_ends: List[Optional[int]] = [None] * len(segments)

    done_indices: set[int] = set()
    if checkpoint_path and checkpoint_path.exists():
        try:
            for line in checkpoint_path.read_text(encoding="utf-8", errors="replace").splitlines():
                if not line.strip():
                    continue
                rec = json.loads(line)
                if rec.get("type") != "refined_seg":
                    continue
                s_idx = int(rec["idx"])
                if 0 <= s_idx < len(segments):
                    refined_starts[s_idx] = rec.get("start_ms")
                    refined_ends[s_idx] = rec.get("end_ms")
                    done_indices.add(s_idx)
        except Exception:
            done_indices.clear()

    resume_ptr = 0
    while resume_ptr < len(segments) and resume_ptr in done_indices:
        resume_ptr += 1

    if resume_ptr >= len(segments):
        print(f"[2/3] Khôi phục hoàn tất {len(segments)} đoạn đã tinh chỉnh ms từ checkpoint.", flush=True)
    else:
        if resume_ptr > 0:
            print(f"[2/3] Khôi phục {resume_ptr}/{len(segments)} đoạn tinh chỉnh từ checkpoint, tiếp tục...", flush=True)
        else:
            print(f"[2/3] Tinh chỉnh biên chính xác từng frame (~{total_frames} frames)...", flush=True)

        ckpt_file = open(checkpoint_path, "a", encoding="utf-8") if checkpoint_path else None
        active_ptr = resume_ptr
        last_flushed_ptr = resume_ptr

        def flush_refined_ckpt(up_to: int) -> None:
            nonlocal last_flushed_ptr
            if not ckpt_file:
                return
            for k in range(last_flushed_ptr, up_to):
                ckpt_file.write(
                    json.dumps(
                        {"type": "refined_seg", "idx": k, "start_ms": refined_starts[k], "end_ms": refined_ends[k]},
                        ensure_ascii=False,
                    )
                    + "\n"
                )
            if up_to > last_flushed_ptr:
                ckpt_file.flush()
                last_flushed_ptr = up_to

        # If resuming mid-way, seek FFmpeg directly to just before resume_ptr
        if resume_ptr > 0:
            seek_ms = max(0, segments[resume_ptr].start_ms - step_ms)
            y1, y2, x1, x2 = roi_box
            cw, ch = max(2, x2 - x1), max(2, y2 - y1)
            frame_bytes = cw * ch * 3
            cmd = [
                "ffmpeg", "-v", "error", "-ss", f"{seek_ms / 1000.0:.3f}",
                "-i", str(video_path), "-vf", f"crop={cw}:{ch}:{x1}:{y1}",
                "-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1",
            ]
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, bufsize=frame_bytes * 8)
            assert proc.stdout is not None
            def _iter_resumed():
                local_i = 0
                try:
                    while True:
                        raw = proc.stdout.read(frame_bytes)
                        if len(raw) < frame_bytes:
                            break
                        cur_m = seek_ms + int(round((local_i * 1000.0) / max(1.0, fps)))
                        yield local_i, cur_m, np.frombuffer(raw, dtype=np.uint8).reshape((ch, cw, 3))
                        local_i += 1
                finally:
                    proc.stdout.close()
                    proc.wait()
            frame_source = _iter_resumed()
        else:
            frame_source = iter_roi_frames_ffmpeg_pipe(video_path, roi_box, pts_ms_list, fps)

        try:
            for frame_idx, cur_ms, crop in frame_source:
                while active_ptr < len(segments) and cur_ms > segments[active_ptr].end_ms + step_ms:
                    active_ptr += 1
                if active_ptr - last_flushed_ptr >= 25:
                    flush_refined_ckpt(active_ptr)
                if active_ptr >= len(segments):
                    break

                # Check current and adjacent segment, clamped so adjacent segments never steal each other's boundary frames
                lookback_ms = max(step_ms * 2, 700)
                for idx in range(active_ptr, min(len(segments), active_ptr + 2)):
                    seg = segments[idx]
                    prev_bound = (segments[idx - 1].end_ms + seg.start_ms) // 2 if idx > 0 else 0
                    next_bound = (seg.end_ms + segments[idx + 1].start_ms) // 2 if idx + 1 < len(segments) else (seg.end_ms + step_ms)
                    win_start = max(prev_bound, seg.start_ms - lookback_ms)
                    win_end = min(next_bound, seg.end_ms + step_ms)
                    if win_start <= cur_ms <= win_end:
                        sig, ratio = compute_roi_signature(crop)
                        if ratio >= 0.004 and mask_difference(anchor_sigs[idx], sig) <= 0.68:
                            if refined_starts[idx] is None or cur_ms < refined_starts[idx]:
                                refined_starts[idx] = cur_ms
                            if refined_ends[idx] is None or cur_ms > refined_ends[idx]:
                                refined_ends[idx] = cur_ms + int(round(1000.0 / max(1.0, fps)))

                if frame_idx % 300 == 0 and total_frames > 0:
                    pct = 70.0 + min(25.0, (active_ptr / max(1, len(segments))) * 25.0)
                    print(
                        f"[PROGRESS] {json.dumps({'stage': 2, 'percent': round(pct, 1), 'current_ms': cur_ms, 'detail': f'Tinh chỉnh ms {active_ptr}/{len(segments)} đoạn'}, ensure_ascii=False)}",
                        flush=True,
                    )

            flush_refined_ckpt(len(segments))
        finally:
            if ckpt_file:
                ckpt_file.close()

    for idx, seg in enumerate(segments):
        if refined_starts[idx] is not None:
            seg.start_ms = refined_starts[idx]
        if refined_ends[idx] is not None:
            seg.end_ms = refined_ends[idx]
        if seg.end_ms <= seg.start_ms:
            seg.end_ms = seg.start_ms + step_ms

    return segments


def build_qc_report(
    segments: List[Segment],
    missed_windows: List[Tuple[int, int]],
    conf_threshold: float = 0.70,
) -> dict:
    """
    Generate Subtitle Quality Control (QC) warnings before/after SRT export.
    """
    issues = []
    prev_seg: Optional[Segment] = None

    for idx, s in enumerate(segments, start=1):
        dur = s.end_ms - s.start_ms
        clean_txt = re.sub(r"\s+", "", s.text or "")

        if s.start_ms < 0 or dur <= 0 or (prev_seg is not None and s.start_ms < prev_seg.end_ms):
            issues.append({
                "index": idx,
                "type": "timestamp_anomaly",
                "severity": "high",
                "start_ms": s.start_ms,
                "end_ms": s.end_ms,
                "timestamp": format_srt_time(s.start_ms),
                "text": s.text,
                "confidence": round(s.confidence, 3),
                "message": f"Lỗi timestamp (bắt đầu={s.start_ms}ms, thời lượng={dur}ms)",
            })

        if s.confidence < conf_threshold:
            sev = "high" if s.confidence < 0.55 else "medium"
            issues.append({
                "index": idx,
                "type": "low_confidence",
                "severity": sev,
                "start_ms": s.start_ms,
                "end_ms": s.end_ms,
                "timestamp": format_srt_time(s.start_ms),
                "text": s.text,
                "confidence": round(s.confidence, 3),
                "message": f"Độ tin cậy OCR thấp ({s.confidence:.2f})",
            })

        if 0 < dur < 250 or dur > 8000:
            issues.append({
                "index": idx,
                "type": "abnormal_duration",
                "severity": "medium",
                "start_ms": s.start_ms,
                "end_ms": s.end_ms,
                "timestamp": format_srt_time(s.start_ms),
                "text": s.text,
                "confidence": round(s.confidence, 3),
                "message": f"Thời lượng bất thường ({dur}ms)",
            })

        if len(clean_txt) <= 1:
            issues.append({
                "index": idx,
                "type": "possible_missing_chars",
                "severity": "low",
                "start_ms": s.start_ms,
                "end_ms": s.end_ms,
                "timestamp": format_srt_time(s.start_ms),
                "text": s.text,
                "confidence": round(s.confidence, 3),
                "message": "Câu quá ngắn (<=1 ký tự), nghi ngờ thiếu chữ",
            })

        if "\n" in (s.text or ""):
            lines = [ln.strip() for ln in s.text.splitlines() if ln.strip()]
            if len(lines) >= 2 and re.search(r"[。！？!?]$", lines[0]) and len(lines[1]) >= 4:
                issues.append({
                    "index": idx,
                    "type": "possible_merged_lines",
                    "severity": "medium",
                    "start_ms": s.start_ms,
                    "end_ms": s.end_ms,
                    "timestamp": format_srt_time(s.start_ms),
                    "text": s.text,
                    "confidence": round(s.confidence, 3),
                    "message": "Nghi ngờ 2 câu khác nhau bị gộp thành 2 dòng",
                })

        if prev_seg is not None:
            prev_clean = re.sub(r"[\s，。！？、,.!?]+", "", prev_seg.text or "")
            cur_clean = re.sub(r"[\s，。！？、,.!?]+", "", s.text or "")
            if cur_clean and cur_clean == prev_clean and (s.start_ms - prev_seg.end_ms) <= 1000:
                issues.append({
                    "index": idx,
                    "type": "duplicate_text",
                    "severity": "medium",
                    "start_ms": s.start_ms,
                    "end_ms": s.end_ms,
                    "timestamp": format_srt_time(s.start_ms),
                    "text": s.text,
                    "confidence": round(s.confidence, 3),
                    "message": "Nội dung trùng lặp với dòng liền trước",
                })

        prev_seg = s

    for w_start, w_end in missed_windows:
        issues.append({
            "index": None,
            "type": "missed_subtitle_pixel",
            "severity": "high",
            "start_ms": w_start,
            "end_ms": w_end,
            "timestamp": format_srt_time(w_start),
            "text": "",
            "confidence": 0.0,
            "message": f"Phát hiện pixel chữ ({format_srt_time(w_start)} -> {format_srt_time(w_end)}) nhưng OCR không đọc được",
        })

    summary = {
        "total_segments": len(segments),
        "total_issues": len(issues),
        "high": sum(1 for i in issues if i["severity"] == "high"),
        "medium": sum(1 for i in issues if i["severity"] == "medium"),
        "low": sum(1 for i in issues if i["severity"] == "low"),
    }
    return {"summary": summary, "issues": issues}


def write_srt(segments: List[Segment], output_path: Path) -> None:
    lines: List[str] = []
    for idx, seg in enumerate(segments, start=1):
        lines.append(str(idx))
        lines.append(f"{format_srt_time(seg.start_ms)} --> {format_srt_time(seg.end_ms)}")
        lines.append(seg.text)
        lines.append("")
    output_path.write_text("\n".join(lines), encoding="utf-8")


def ensure_project_folders(project_dir: Path) -> Tuple[Path, Path, Path, Path]:
    """Create Alex-style outputs/<category>/<project_name> folder structure."""
    base = project_dir.parent
    name = project_dir.name
    dir_video = base / "videos" / name
    dir_ocr = base / "ocr" / name
    dir_trans = base / "translated" / name
    dir_pub = base / "published" / name
    for d in (dir_video, dir_ocr, dir_trans, dir_pub):
        d.mkdir(parents=True, exist_ok=True)
    return dir_video, dir_ocr, dir_trans, dir_pub


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Trích xuất Hardsub OCR chuẩn từng millisecond (tối ưu cho video rất dài)."
    )
    parser.add_argument("video", type=str, help="Đường dẫn file video hoặc URL (Bilibili, Douyin, YouTube...)")
    parser.add_argument("-o", "--output", type=Path, default=None, help="Đường dẫn file .srt đầu ra")
    parser.add_argument("--downloads-dir", type=Path, default=None, help="Thư mục lưu video tải từ URL")
    parser.add_argument("--project-base", type=Path, default=None, help="Thư mục gốc lưu output (mặc định: ./outputs)")
    parser.add_argument("--project-name", type=str, default="", help="Tên thư mục dự án (để trống = tự đặt theo tên video)")
    parser.add_argument("--cookies-browser", type=str, default="", help="Tên trình duyệt lấy cookies (chrome, edge, firefox)")
    parser.add_argument("--cookies-file", type=Path, default=None, help="Đường dẫn file cookies.txt cho Bilibili/Douyin")
    parser.add_argument("--keep-video", action="store_true", help="Giữ lại file video tải từ URL sau khi OCR")
    parser.add_argument("--naming-mode", choices=["standard", "same", "custom"], default="standard", help="Quy chuẩn đặt tên SRT khi tải từ URL")
    parser.add_argument(
        "--engine",
        choices=["paddle", "rapidocr"],
        default="paddle",
        help="Bộ OCR sử dụng: paddle (mặc định, khuyên dùng) hoặc rapidocr",
    )
    parser.add_argument(
        "--lang",
        type=str,
        default="ch",
        help="Ngôn ngữ PaddleOCR: ch (Trung+Anh), vi (Việt), en (Anh) (mặc định: ch)",
    )
    parser.add_argument("--gpu", action="store_true", help="Ép buộc dùng GPU (CUDA) cho PaddleOCR")
    parser.add_argument("--cpu", action="store_true", help="Ép buộc dùng CPU cho PaddleOCR")
    parser.add_argument("--cpu-threads", type=int, default=4, help="Số luồng CPU cho PaddleOCR (mặc định: 4)")
    parser.add_argument(
        "--ffmpeg-pipe",
        action="store_true",
        help="Crop vùng sub trực tiếp trong FFmpeg (tăng tốc mạnh cho video 1080p/4K dài)",
    )
    parser.add_argument(
        "--roi",
        type=str,
        default="0.72,0.97,0.05,0.95",
        help="Vùng chứa sub theo tỷ lệ y1,y2,x1,x2 (mặc định: 0.72,0.97,0.05,0.95)",
    )
    parser.add_argument("--diff-threshold", type=float, default=0.45, help="Ngưỡng đổi sub IoU (mặc định: 0.45)")
    parser.add_argument("--min-active", type=float, default=0.012, help="Tỷ lệ pixel chữ tối thiểu (mặc định: 0.012)")
    parser.add_argument("--min-duration-ms", type=int, default=150, help="Thời lượng sub tối thiểu ms (mặc định: 150)")
    parser.add_argument("--min-conf", type=float, default=0.55, help="Độ tin cậy OCR tối thiểu [0..1] (mặc định: 0.55)")
    parser.add_argument(
        "--checkpoint",
        type=Path,
        default=None,
        help="File .jsonl lưu tiến độ OCR để resume nếu video quá dài bị gián đoạn",
    )
    parser.add_argument("--json-meta", action="store_true", help="Xuất thêm file .ocr.json chi tiết từng ms")
    parser.add_argument("--quality", choices=["fast", "high"], default="fast", help="fast (PP-OCRv5 Mobile) hoặc high (PP-OCRv5 Server chính xác cao)")
    parser.add_argument("--sample-fps", type=float, default=3.0, help="Tần suất lấy mẫu OCR (mặc định: 3.0 fps = mỗi 333ms)")
    parser.add_argument("--force-ocr", action="store_true", help="Bỏ qua kiểm tra Softsub, luôn chạy OCR")
    parser.add_argument("--no-retry", action="store_true", help="Tắt Confidence-Based Retry + Preprocessing")
    parser.add_argument("--no-rapid-fallback", action="store_true", help="Tắt Secondary OCR RapidOCR fallback")
    parser.add_argument("--no-voting", action="store_true", help="Tắt Multi-Frame Voting & Character Recovery")
    parser.add_argument("--no-qc-report", action="store_true", help="Tắt xuất QC Report (.qc.json)")
    parser.add_argument("--secondary-roi", type=str, default="", help="Vùng ROI phụ (ví dụ: 0.05,0.28,0.08,0.92 cho chú thích/chiêu thức trên đầu)")

    args = parser.parse_args()
    raw_input: str = args.video.strip()
    downloaded_from_url = False
    project_base: Path = args.project_base or (Path.cwd() / "outputs")
    explicit_proj = sanitize_filename(args.project_name) if args.project_name.strip() else ""

    if is_url(raw_input):
        if not args.force_ocr:
            with tempfile.TemporaryDirectory(prefix="tutien_softsub_") as sub_td:
                soft_res = try_extract_softsub_from_url(
                    url=raw_input,
                    temp_dir=Path(sub_td),
                    lang=args.lang,
                    cookies_browser=args.cookies_browser.strip() or None,
                    cookies_file=args.cookies_file,
                )
                if soft_res is not None:
                    soft_srt, clean_title = soft_res
                    proj_name = explicit_proj or clean_title
                    proj_dir = project_base / proj_name
                    _, dir_ocr, _, _ = ensure_project_folders(proj_dir)
                    if args.output is not None and args.naming_mode == "custom":
                        output_path = args.output
                    elif args.naming_mode == "same":
                        output_path = dir_ocr / f"{clean_title}.srt"
                    else:
                        output_path = dir_ocr / f"{clean_title}_SOFTSUB_{args.lang}.srt"
                    output_path.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(str(soft_srt), str(output_path))
                    print(f"[PROJECT_DIR] {proj_dir}", flush=True)
                    print(f"[OUTPUT_PATH] {output_path}", flush=True)
                    line_cnt = len(re.findall(r"-->", output_path.read_text(encoding="utf-8", errors="replace")))
                    print(f"[DONE] Đã lấy Softsub gốc {line_cnt} dòng (100% chuẩn) ra {output_path}", flush=True)
                    return 0

        if explicit_proj:
            proj_dir = project_base / explicit_proj
            dir_video, dir_ocr, _, _ = ensure_project_folders(proj_dir)
            dl_dir = args.downloads_dir or dir_video
        else:
            dl_dir = args.downloads_dir or (project_base / "_tam_tai_ve")

        video_path, clean_title = download_video_from_url(
            url=raw_input,
            download_dir=dl_dir,
            cookies_browser=args.cookies_browser.strip() or None,
            cookies_file=args.cookies_file,
        )
        downloaded_from_url = True

        # If no explicit project name, move downloaded video into projects/<clean_title>/01_video_goc
        if not explicit_proj:
            proj_dir = project_base / clean_title
            dir_video, dir_ocr, _, _ = ensure_project_folders(proj_dir)
            target_video = dir_video / video_path.name
            if video_path != target_video:
                shutil.move(str(video_path), str(target_video))
                video_path = target_video
                try:
                    if dl_dir.name == "_tam_tai_ve" and not any(dl_dir.iterdir()):
                        dl_dir.rmdir()
                except Exception:
                    pass

        if args.output is not None and args.naming_mode == "custom":
            output_path = args.output
        else:
            if args.naming_mode == "same":
                output_path = dir_ocr / f"{clean_title}.srt"
            else:
                output_path = dir_ocr / f"{clean_title}_OCR_{args.lang}.srt"
    else:
        video_path = Path(raw_input)
        if not video_path.exists():
            print(f"[ERROR] Không tìm thấy file video: {video_path}", file=sys.stderr)
            return 1
        proj_name = explicit_proj or sanitize_filename(video_path.stem)
        proj_dir = project_base / proj_name
        _, dir_ocr, _, _ = ensure_project_folders(proj_dir)
        output_path = args.output or (dir_ocr / f"{sanitize_filename(video_path.stem)}_OCR_{args.lang}.srt")

        if not args.force_ocr and try_extract_softsub_from_local(video_path, output_path):
            print(f"[PROJECT_DIR] {proj_dir}", flush=True)
            print(f"[OUTPUT_PATH] {output_path}", flush=True)
            line_cnt = len(re.findall(r"-->", output_path.read_text(encoding="utf-8", errors="replace")))
            print(f"[DONE] Đã trích xuất Softsub gốc {line_cnt} dòng (100% chuẩn) ra {output_path}", flush=True)
            return 0

    output_path.parent.mkdir(parents=True, exist_ok=True)
    checkpoint_path = args.checkpoint
    if checkpoint_path is not None and explicit_proj == "" and is_url(raw_input):
        checkpoint_path = output_path.with_suffix(".ckpt.jsonl")

    print(f"[PROJECT_DIR] {proj_dir}", flush=True)
    print(f"[OUTPUT_PATH] {output_path}", flush=True)

    roi = parse_roi(args.roi)
    use_gpu: Optional[bool] = True if args.gpu else (False if args.cpu else None)

    t_start = time.monotonic()
    pts_ms = extract_exact_pts_ms(video_path)

    missed_windows: List[Tuple[int, int]] = []
    try:
        ocr_wrapper = OCREngineWrapper(
            engine=args.engine,
            lang=args.lang,
            use_gpu=use_gpu,
            cpu_threads=args.cpu_threads,
            quality=args.quality,
        )
        effective_batch = 4 if (args.quality == "high" and not getattr(ocr_wrapper, "_use_gpu", False)) else 16
        coarse_segments, anchors = scan_coarse_ocr_2fps(
            video_path=video_path,
            roi=roi,
            ocr_wrapper=ocr_wrapper,
            min_conf=args.min_conf,
            sample_fps=args.sample_fps,
            batch_size=effective_batch,
            checkpoint_path=checkpoint_path,
            enable_retry=not args.no_retry,
            enable_rapid_fallback=not args.no_rapid_fallback,
            enable_voting=not args.no_voting,
            missed_windows_out=missed_windows,
        )
        refined_segments = refine_boundaries_exact_ms(
            video_path=video_path,
            roi=roi,
            pts_ms_list=pts_ms,
            segments=coarse_segments,
            anchors=anchors,
            step_ms=int(round(1000.0 / max(1.0, args.sample_fps))),
            checkpoint_path=checkpoint_path,
        )
        final_segments = merge_duplicate_segments(refined_segments, similarity_threshold=0.65, max_gap_ms=350)

        if args.secondary_roi and args.secondary_roi.strip():
            sec_roi = parse_roi(args.secondary_roi.strip())
            print(f"[ROI Phụ] Đang quét vùng phụ {args.secondary_roi.strip()}...", flush=True)
            sec_segs, _ = scan_coarse_ocr_2fps(
                video_path=video_path,
                roi=sec_roi,
                ocr_wrapper=ocr_wrapper,
                min_conf=args.min_conf,
                sample_fps=max(1.5, min(2.0, args.sample_fps)),
                batch_size=16,
                checkpoint_path=None,
                enable_retry=not args.no_retry,
                enable_rapid_fallback=not args.no_rapid_fallback,
                enable_voting=not args.no_voting,
            )
            if sec_segs:
                sec_merged = merge_duplicate_segments(sec_segs, similarity_threshold=0.65, max_gap_ms=350)
                print(f"    -> Vùng phụ bắt thêm {len(sec_merged)} dòng chú thích/chiêu thức.", flush=True)
                final_segments = sorted(final_segments + sec_merged, key=lambda s: (s.start_ms, s.end_ms))
    finally:
        if downloaded_from_url and not args.keep_video:
            try:
                video_path.unlink(missing_ok=True)
                print(f"[CLEANUP] Đã xóa video tạm: {video_path.name}", flush=True)
            except Exception:
                pass

    write_srt(final_segments, output_path)
    elapsed_total = time.monotonic() - t_start
    print(f"[DONE] Xuất {len(final_segments)} dòng sub chuẩn ms ra {output_path} (tổng thời gian: {elapsed_total:.1f}s)")

    if not args.no_qc_report:
        qc_path = output_path.with_suffix(".qc.json")
        qc_data = build_qc_report(final_segments, missed_windows)
        qc_path.write_text(json.dumps(qc_data, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[QC_REPORT] {qc_path}", flush=True)

    if args.json_meta:
        meta_path = output_path.with_suffix(".ocr.json")
        meta = [
            {
                "index": idx,
                "start_ms": s.start_ms,
                "end_ms": s.end_ms,
                "start_srt": format_srt_time(s.start_ms),
                "end_srt": format_srt_time(s.end_ms),
                "confidence": round(s.confidence, 4),
                "text": s.text,
            }
            for idx, s in enumerate(final_segments, start=1)
        ]
        meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[DONE] Đã xuất metadata JSON ra: {meta_path}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
