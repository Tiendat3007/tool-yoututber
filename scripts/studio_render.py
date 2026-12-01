#!/usr/bin/env python3
"""
Studio Edit Renderer:
- Optional Vietnamese TTS voiceover (Edge TTS + gTTS fallback) with silence trim,
  90ms lead, and anti-overlap clamping.
- Original audio volume scaling (e.g. 20%) + copyright-avoidance audio filtering.
- Optional blur/box over old hardcoded subtitle ROI + burn Vietnamese SRT +
  burn Tab 5 Character/Place Intro Tags (.ass).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import subprocess
import sys
import tempfile
import wave
from pathlib import Path
from typing import List, Tuple

import numpy as np


def parse_srt(p: Path) -> List[Tuple[int, int, int, str]]:
    text = p.read_text(encoding="utf-8", errors="replace").strip()
    if not text:
        return []
    blocks = [b.strip() for b in text.split("\n\n") if b.strip()]
    out: List[Tuple[int, int, int, str]] = []
    for b in blocks:
        ls = b.splitlines()
        if len(ls) < 3 or "-->" not in ls[1]:
            continue
        t1, t2 = [x.strip() for x in ls[1].split("-->")]

        def to_ms(ts: str) -> int:
            hms, ms = ts.replace(".", ",").split(",")
            h, m, s = [int(x) for x in hms.split(":")]
            return ((h * 60 + m) * 60 + s) * 1000 + int(ms)

        try:
            idx = int(ls[0].strip())
        except Exception:
            idx = len(out) + 1
        out.append((idx, to_ms(t1), to_ms(t2), " ".join(ls[2:]).strip()))
    return out


def probe_video_info(video_path: Path) -> Tuple[int, int, int]:
    out = subprocess.check_output(
        [
            "ffprobe", "-v", "error",
            "-select_streams", "v:0",
            "-show_entries", "stream=width,height:format=duration",
            "-of", "json",
            str(video_path),
        ],
        text=True,
    )
    data = json.loads(out)
    stream = (data.get("streams") or [{}])[0]
    w = int(stream.get("width") or 1280)
    h = int(stream.get("height") or 720)
    dur_s = float((data.get("format") or {}).get("duration") or 0.0)
    return w, h, int(round(dur_s * 1000.0))


def trim_silence(pcm: np.ndarray, threshold: float = 0.015, pad_samples: int = 480) -> np.ndarray:
    idx = np.where(np.abs(pcm) > threshold)[0]
    if len(idx) == 0:
        return pcm
    start = max(0, int(idx[0]) - pad_samples)
    end = min(len(pcm), int(idx[-1]) + pad_samples)
    return pcm[start:end]


async def synth_all_tts(
    items: List[Tuple[int, int, int, str]],
    voice: str,
    tmp_dir: Path,
    rate: str = "+8%",
    pitch: str = "+0Hz",
    voice_engine: str = "edge",
    ref_audio: str = "",
) -> None:
    import edge_tts
    from gtts import gTTS

    sem = asyncio.Semaphore(1 if voice_engine == "voicestudio" else 4)
    total = len(items)

    async def synth_one(pos: int, idx: int, txt: str) -> None:
        out_mp3 = tmp_dir / f"line_{idx:04d}.mp3"
        async with sem:
            clean = txt.strip().strip(".")
            if len(clean) >= 2:
                if voice_engine == "voicestudio" and ref_audio and Path(ref_audio).exists():
                    # Try VoiceStudio local server at port 3900 with retries (never mix with gTTS)
                    vs_ok = False
                    last_vs_err = ""
                    for attempt in range(3):
                        try:
                            import requests
                            with open(ref_audio, "rb") as rf:
                                resp = requests.post(
                                    "http://127.0.0.1:3900/generate",
                                    data={"text": txt, "language": "vi"},
                                    files={"ref_audio": (Path(ref_audio).name, rf, "audio/wav")},
                                    timeout=60,
                                )
                            if resp.status_code == 200 and len(resp.content) > 200:
                                out_mp3.with_suffix(".wav").write_bytes(resp.content)
                                subprocess.run(
                                    ["ffmpeg", "-y", "-v", "error", "-i", str(out_mp3.with_suffix(".wav")), str(out_mp3)],
                                    check=True,
                                )
                                vs_ok = True
                                break
                            last_vs_err = f"HTTP {resp.status_code}"
                        except Exception as vs_err:
                            last_vs_err = str(vs_err)
                        await asyncio.sleep(0.8 * (attempt + 1))
                    if not vs_ok:
                        print(f"[WARN] VoiceStudio clone dòng {idx} lỗi ({last_vs_err}), bỏ qua để giữ đồng nhất 1 giọng.", flush=True)
                elif voice_engine == "gtts":
                    try:
                        gTTS(text=txt, lang="vi").save(str(out_mp3))
                    except Exception as exc:
                        print(f"[WARN] gTTS dòng {idx} lỗi: {exc}", flush=True)
                else:
                    ok = False
                    last_edge_err = ""
                    for attempt in range(5):
                        try:
                            comm = edge_tts.Communicate(txt, voice, rate=rate, pitch=pitch)
                            await comm.save(str(out_mp3))
                            ok = True
                            await asyncio.sleep(0.08)
                            break
                        except Exception as exc:
                            last_edge_err = str(exc)
                            await asyncio.sleep(0.8 * (attempt + 1))
                    if not ok:
                        print(f"[WARN] Edge TTS dòng {idx} lỗi sau 5 lần thử ({last_edge_err}), bỏ qua để không bị lẫn giọng khác.", flush=True)
            if pos % 5 == 0 or pos == total:
                pct = 5.0 + (pos / max(1, total)) * 40.0
                print(
                    f"[PROGRESS] {json.dumps({'stage': 1, 'percent': round(pct, 1), 'detail': f'Tạo voice TTS {pos}/{total} câu...'}, ensure_ascii=False)}",
                    flush=True,
                )

    await asyncio.gather(*(synth_one(i + 1, item[0], item[3]) for i, item in enumerate(items)))


def build_tts_track(
    items: List[Tuple[int, int, int, str]],
    total_ms: int,
    voice: str,
    tmp_dir: Path,
    lead_ms: int = 90,
    rate: str = "+8%",
    pitch: str = "+0Hz",
    voice_engine: str = "edge",
    ref_audio: str = "",
) -> Path:
    sample_rate = 24000
    total_samples = int(round((total_ms / 1000.0) * sample_rate)) + sample_rate
    mix_buf = np.zeros(total_samples, dtype=np.float32)

    asyncio.run(synth_all_tts(items, voice, tmp_dir, rate=rate, pitch=pitch, voice_engine=voice_engine, ref_audio=ref_audio))

    print(
        f"[PROGRESS] {json.dumps({'stage': 2, 'percent': 50.0, 'detail': 'Đang căn timing & chống đè giọng...'}, ensure_ascii=False)}",
        flush=True,
    )
    cursor_ms = 0
    for i, (idx, start_ms, _end_ms, _txt) in enumerate(items):
        mp3_path = tmp_dir / f"line_{idx:04d}.mp3"
        wav_path = tmp_dir / f"line_{idx:04d}.wav"
        if not mp3_path.exists() or mp3_path.stat().st_size == 0:
            continue

        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(mp3_path), "-ar", str(sample_rate), "-ac", "1", str(wav_path)],
            check=True,
        )
        with wave.open(str(wav_path), "rb") as wf:
            pcm_raw = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0

        pcm_trimmed = trim_silence(pcm_raw)
        trimmed_wav = tmp_dir / f"line_{idx:04d}_trim.wav"
        with wave.open(str(trimmed_wav), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sample_rate)
            wf.writeframes((np.clip(pcm_trimmed, -0.99, 0.99) * 32767.0).astype(np.int16).tobytes())

        clip_ms = (len(pcm_trimmed) / sample_rate) * 1000.0
        target_start_ms = max(cursor_ms + 25, max(0, start_ms - lead_ms))
        next_start_ms = items[i + 1][1] if i + 1 < len(items) else total_ms
        next_target_ms = max(0, next_start_ms - lead_ms)
        avail_ms = max(250.0, float(next_target_ms - target_start_ms - 35))

        final_pcm = pcm_trimmed
        if clip_ms > avail_ms:
            tempo = min(1.45, clip_ms / avail_ms)
            wav_fast = tmp_dir / f"line_{idx:04d}_fast.wav"
            subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-i", str(trimmed_wav), "-filter:a", f"atempo={tempo:.3f}", "-ar", str(sample_rate), "-ac", "1", str(wav_fast)],
                check=True,
            )
            with wave.open(str(wav_fast), "rb") as wf:
                final_pcm = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0

        max_samples = int(round((avail_ms / 1000.0) * sample_rate))
        if len(final_pcm) > max_samples and max_samples > 480:
            final_pcm = final_pcm[:max_samples].copy()
            fade_n = min(480, len(final_pcm) // 4)
            final_pcm[-fade_n:] *= np.linspace(1.0, 0.0, fade_n, dtype=np.float32)

        offset = int(round((target_start_ms / 1000.0) * sample_rate))
        end_pos = min(total_samples, offset + len(final_pcm))
        if end_pos > offset:
            mix_buf[offset:end_pos] += final_pcm[: end_pos - offset]
            cursor_ms = int(round((end_pos / sample_rate) * 1000.0))

    mix_buf = np.clip(mix_buf, -0.98, 0.98)
    tts_wav = tmp_dir / "full_tts.wav"
    with wave.open(str(tts_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes((mix_buf * 32767.0).astype(np.int16).tobytes())
    return tts_wav


def resolve_demucs_python() -> str | None:
    candidates = [
        Path(sys.executable),
        Path(r"D:\HathanhAuto\VoiceStudio\.venv\Scripts\python.exe"),
        Path(__file__).resolve().parent.parent / ".venv" / "Scripts" / "python.exe",
    ]
    for py in candidates:
        if not py.exists():
            continue
        probe = subprocess.run(
            [str(py), "-c", "import demucs"],
            capture_output=True,
            text=True,
        )
        if probe.returncode == 0:
            return str(py)
    return None


def run_demucs_vocals(video_path: Path, tmp_dir: Path) -> Path | None:
    orig_wav = tmp_dir / "orig_audio.wav"
    ext = subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-i", str(video_path),
            "-vn", "-ac", "2", "-ar", "44100",
            str(orig_wav),
        ],
        capture_output=True,
        text=True,
    )
    if ext.returncode != 0 or not orig_wav.exists():
        print("[WARN] Video không có audio hoặc tách audio thất bại, bỏ qua Demucs.", flush=True)
        return None

    demucs_py = resolve_demucs_python()
    if not demucs_py:
        print("[WARN] Không tìm thấy gói 'demucs' trong Python venv, dùng bộ lọc FFmpeg vocal_only thay thế.", flush=True)
        return None

    demucs_out = tmp_dir / "demucs_out"
    demucs_out.mkdir(parents=True, exist_ok=True)
    print(f"[DEMUCS] Đang tách vocal bằng htdemucs ({demucs_py})...", flush=True)
    res = subprocess.run(
        [
            demucs_py, "-m", "demucs",
            "-n", "htdemucs",
            "--two-stems=vocals",
            "--jobs", "4",
            "-o", str(demucs_out),
            str(orig_wav),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    vocals_wav = demucs_out / "htdemucs" / "orig_audio" / "vocals.wav"
    if res.returncode == 0 and vocals_wav.exists():
        print("[DEMUCS] Tách vocal thành công (đã loại bỏ nhạc nền).", flush=True)
        return vocals_wav

    err_tail = (res.stderr or res.stdout or "").strip()[-400:]
    print(f"[WARN] Demucs lỗi, chuyển sang FFmpeg vocal_only: {err_tail}", flush=True)
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description="Studio Edit: Blur Sub + Vi Sub + Tags + TTS + Audio Filter")
    parser.add_argument("--video", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--vi-srt", type=Path, default=None)
    parser.add_argument("--tags-ass", type=Path, default=None)
    parser.add_argument("--blur-sub", action="store_true")
    parser.add_argument("--blur-mode", choices=["blur", "solid"], default="blur")
    parser.add_argument("--blur-roi", type=str, default="0.78,0.97,0.05,0.95")
    parser.add_argument("--blur-strength", type=int, default=12)
    parser.add_argument("--burn-vi-sub", action="store_true")
    parser.add_argument("--vi-sub-margin-v", type=int, default=24)
    parser.add_argument("--vi-sub-y", type=float, default=-1.0)
    parser.add_argument("--vi-sub-font-size", type=int, default=24)
    parser.add_argument("--vi-sub-color", type=str, default="&H0000FFFF")
    parser.add_argument("--vi-sub-bg-box", choices=["outline", "box"], default="outline")
    parser.add_argument("--burn-tags", action="store_true")
    parser.add_argument("--tts-dub", action="store_true")
    parser.add_argument("--voice", type=str, default="vi-VN-NamMinhNeural")
    parser.add_argument("--voice-rate", type=str, default="+8%")
    parser.add_argument("--voice-pitch", type=str, default="+0Hz")
    parser.add_argument("--voice-engine", choices=["edge", "gtts", "voicestudio"], default="edge")
    parser.add_argument("--ref-audio", type=str, default="")
    parser.add_argument("--orig-vol", type=float, default=0.20)
    parser.add_argument("--voice-vol", type=float, default=1.15)
    parser.add_argument("--copyright-filter", choices=["none", "light", "vocal_only", "demucs", "mute"], default="light")
    parser.add_argument("--visual-flip", action="store_true")
    parser.add_argument("--visual-zoom", type=float, default=1.0)
    parser.add_argument("--visual-color", action="store_true")
    parser.add_argument("--visual-vignette", action="store_true")
    args = parser.parse_args()

    if not args.video.exists():
        print(f"[ERROR] Không tìm thấy video: {args.video}", file=sys.stderr)
        return 1

    args.output.parent.mkdir(parents=True, exist_ok=True)
    width, height, total_ms = probe_video_info(args.video)

    with tempfile.TemporaryDirectory(prefix="studio_edit_") as td:
        tmp_dir = Path(td)
        tts_wav: Path | None = None

        if args.tts_dub:
            if not args.vi_srt or not args.vi_srt.exists():
                print("[ERROR] Bật lồng tiếng TTS nhưng chưa có file sub Tiếng Việt.", file=sys.stderr)
                return 1
            items = parse_srt(args.vi_srt)
            if not items:
                print("[ERROR] File sub Tiếng Việt rỗng.", file=sys.stderr)
                return 1
            print(f"[1/3] Đang tạo {len(items)} câu voice ({args.voice_engine}: {args.voice}, rate={args.voice_rate}, pitch={args.voice_pitch})...", flush=True)
            tts_wav = build_tts_track(
                items, total_ms, args.voice, tmp_dir,
                rate=args.voice_rate, pitch=args.voice_pitch,
                voice_engine=args.voice_engine, ref_audio=args.ref_audio,
            )

        print(
            f"[PROGRESS] {json.dumps({'stage': 3, 'percent': 65.0, 'detail': 'Đang render video thành phẩm (FFmpeg)...'}, ensure_ascii=False)}",
            flush=True,
        )

        # Build video filter chain
        v_filters: List[str] = []
        if args.visual_flip:
            v_filters.append("hflip")
        if args.visual_zoom and args.visual_zoom > 1.005:
            z = max(1.01, min(1.35, float(args.visual_zoom)))
            cw = max(16, (int(width / z) // 2) * 2)
            ch = max(16, (int(height / z) // 2) * 2)
            v_filters.append(f"crop={cw}:{ch},scale={width}:{height}:flags=lanczos")
        if args.visual_color:
            v_filters.append("eq=brightness=0.03:contrast=1.06:saturation=1.08")
        if args.visual_vignette:
            v_filters.append("vignette=PI/5")

        if args.blur_sub:
            parts = [float(x.strip()) for x in args.blur_roi.split(",")]
            y1, y2, x1, x2 = parts
            bx = max(0, int(x1 * width))
            by = max(0, int(y1 * height))
            bw = max(4, min(width - bx, int((x2 - x1) * width)))
            bh = max(4, min(height - by, int((y2 - y1) * height)))
            if args.blur_mode == "solid":
                alpha = max(0.35, min(0.95, 0.55 + (args.blur_strength / 30.0) * 0.40))
                v_filters.append(f"drawbox=x={bx}:y={by}:w={bw}:h={bh}:color=black@{alpha:.2f}:t=fill")
            else:
                max_chroma_r = max(1, (min(bw, bh) // 4) - 1)
                blur_r = max(2, min(30, int(args.blur_strength), max_chroma_r))
                v_filters.append(
                    f"split[base][blursrc];[blursrc]crop={bw}:{bh}:{bx}:{by},boxblur={blur_r}:2[blurred];[base][blurred]overlay={bx}:{by}"
                )

        # Copy subtitle/ass files into tmp_dir so ffmpeg filter needs no Windows drive colon escaping
        if args.burn_vi_sub and args.vi_srt and args.vi_srt.exists():
            font_sz = max(14, min(48, int(args.vi_sub_font_size)))
            sub_col = args.vi_sub_color if args.vi_sub_color.startswith("&H") else "&H0000FFFF"
            border_style = 4 if args.vi_sub_bg_box == "box" else 1
            if 0.05 <= args.vi_sub_y <= 0.98:
                # Exact center-anchored ASS positioning using actual video dimensions (works for both 16:9 and 9:16)
                ass_items = parse_srt(args.vi_srt)
                base_dim = min(width, height) if width < height else height
                ass_font_sz = max(22, min(160, round(font_sz * (base_dim / 288.0))))
                pos_x = width // 2
                pos_y = max(30, min(height - 30, round(args.vi_sub_y * height)))

                def ms_to_ass_ts(ms_val: int) -> str:
                    total_cs = max(0, int(round(ms_val / 10.0)))
                    cs = total_cs % 100
                    total_s = total_cs // 100
                    s = total_s % 60
                    total_m = total_s // 60
                    m = total_m % 60
                    h = total_m // 60
                    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"

                ass_lines = [
                    "[Script Info]",
                    "Title: Vietnamese Subtitles",
                    "ScriptType: v4.00+",
                    "WrapStyle: 0",
                    "ScaledBorderAndShadow: yes",
                    f"PlayResX: {width}",
                    f"PlayResY: {height}",
                    "",
                    "[V4+ Styles]",
                    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
                    f"Style: ViSub,Arial,{ass_font_sz},{sub_col},&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,{border_style},4,2,5,30,30,20,1",
                    "",
                    "[Events]",
                    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
                ]
                for _idx, st_ms, en_ms, txt in ass_items:
                    clean_txt = txt.replace("\r\n", "\n").replace("\n", "\\N")
                    ass_lines.append(
                        f"Dialogue: 0,{ms_to_ass_ts(st_ms)},{ms_to_ass_ts(en_ms)},ViSub,,0,0,0,,{{\\an5\\pos({pos_x},{pos_y})}}{clean_txt}"
                    )
                local_ass_sub = tmp_dir / "vi_sub.ass"
                local_ass_sub.write_text("\n".join(ass_lines), encoding="utf-8")
                v_filters.append("ass=vi_sub.ass")
            else:
                local_srt = tmp_dir / "vi_sub.srt"
                local_srt.write_text(args.vi_srt.read_text(encoding="utf-8", errors="replace"), encoding="utf-8")
                margin_v = max(4, min(260, int(args.vi_sub_margin_v)))
                style_str = f"FontName=Arial,FontSize={font_sz},PrimaryColour={sub_col},OutlineColour=&H00000000,BackColour=&H80000000,BorderStyle={border_style},Bold=1,Outline=2,Shadow=1,MarginV={margin_v}"
                v_filters.append(f"subtitles=vi_sub.srt:force_style='{style_str}'")

        if args.burn_tags and args.tags_ass and args.tags_ass.exists():
            local_ass = tmp_dir / "tags.ass"
            local_ass.write_text(args.tags_ass.read_text(encoding="utf-8", errors="replace"), encoding="utf-8")
            v_filters.append("ass=tags.ass")

        # Build audio filter chain
        orig_vol = 0.0 if args.copyright_filter == "mute" else max(0.0, min(1.5, args.orig_vol))
        demucs_vocals_wav: Path | None = None
        effective_filter = args.copyright_filter
        if effective_filter == "demucs" and orig_vol > 0:
            print(
                f"[PROGRESS] {json.dumps({'stage': 2, 'percent': 50.0, 'detail': 'Đang tách bỏ nhạc nền bằng Demucs AI...'}, ensure_ascii=False)}",
                flush=True,
            )
            demucs_vocals_wav = run_demucs_vocals(args.video, tmp_dir)
            if demucs_vocals_wav is None:
                effective_filter = "vocal_only"

        bg_chain = f"volume={orig_vol:.2f}"
        if orig_vol > 0:
            if effective_filter == "light":
                # Subtle pitch shift (+2%) + gentle band EQ to evade automated BGM fingerprinting
                bg_chain += ",asetrate=44100*1.02,aresample=44100,atempo=0.9804,highpass=f=160,lowpass=f=7000"
            elif effective_filter == "vocal_only":
                bg_chain += ",highpass=f=260,lowpass=f=3600"
            elif effective_filter == "demucs":
                # Post-process Demucs vocals: noise-gate quiet bleed in silent gaps + vocal EQ + +2% pitch shift
                bg_chain = (
                    f"agate=threshold=0.015:ratio=4:attack=15:release=150,"
                    f"highpass=f=220,lowpass=f=3800,"
                    f"asetrate=44100*1.02,aresample=44100,atempo=0.9804,"
                    f"volume={orig_vol:.2f}"
                )

        cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(args.video)]
        next_input_idx = 1
        tts_idx: int | None = None
        if tts_wav is not None:
            cmd.extend(["-i", str(tts_wav)])
            tts_idx = next_input_idx
            next_input_idx += 1

        bg_src = "[0:a]"
        if demucs_vocals_wav is not None:
            cmd.extend(["-i", str(demucs_vocals_wav)])
            bg_src = f"[{next_input_idx}:a]"
            next_input_idx += 1

        filter_complex_parts: List[str] = []
        v_map = "0:v"
        if v_filters:
            # Handle split/overlay properly if present
            if len(v_filters) == 1:
                filter_complex_parts.append(f"[0:v]{v_filters[0]}[vout]")
            else:
                # Chain sequentially
                cur = "[0:v]"
                for i, vf in enumerate(v_filters):
                    nxt = "[vout]" if i == len(v_filters) - 1 else f"[v{i}]"
                    if vf.startswith("split[base]"):
                        filter_complex_parts.append(vf.replace("split[base]", f"{cur}split[base]").replace("overlay=", "overlay=") + f"{nxt}" if False else f"{cur}{vf.replace('overlay=' + vf.split('overlay=')[1], 'overlay=' + vf.split('overlay=')[1] + nxt)}")
                    else:
                        filter_complex_parts.append(f"{cur}{vf}{nxt}")
                    cur = nxt
            v_map = "[vout]"

        if tts_idx is not None:
            filter_complex_parts.append(f"{bg_src}{bg_chain}[bg]")
            filter_complex_parts.append(f"[{tts_idx}:a]volume={args.voice_vol:.2f}[fg]")
            filter_complex_parts.append("[bg][fg]amix=inputs=2:duration=first:normalize=0[aout]")
            a_map = "[aout]"
        elif demucs_vocals_wav is not None or effective_filter != "none" or abs(orig_vol - 1.0) > 0.01:
            filter_complex_parts.append(f"{bg_src}{bg_chain}[aout]")
            a_map = "[aout]"
        else:
            a_map = "0:a?"

        if filter_complex_parts:
            cmd.extend(["-filter_complex", ";".join(filter_complex_parts)])

        cmd.extend(["-map", v_map, "-map", a_map])

        def build_final_cmd(use_nvenc: bool) -> List[str]:
            full_cmd = list(cmd)
            if v_map == "0:v":
                full_cmd.extend(["-c:v", "copy"])
            elif use_nvenc:
                full_cmd.extend(["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "22", "-b:v", "0", "-pix_fmt", "yuv420p"])
            else:
                full_cmd.extend(["-c:v", "libx264", "-preset", "veryfast", "-crf", "21"])

            if a_map == "0:a?":
                full_cmd.extend(["-c:a", "copy"])
            else:
                full_cmd.extend(["-c:a", "aac", "-b:a", "192k"])

            full_cmd.append(str(args.output))
            return full_cmd

        use_gpu_nvenc = False
        if v_map != "0:v":
            probe_nv = subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=320x240:d=0.1", "-c:v", "h264_nvenc", "-f", "null", "-"],
                capture_output=True,
            )
            use_gpu_nvenc = probe_nv.returncode == 0

        print(f"[2/3] Đang chạy FFmpeg xuất Final Video ({'GPU h264_nvenc' if use_gpu_nvenc else 'CPU libx264' if v_map != '0:v' else 'Stream Copy'})...", flush=True)
        try:
            subprocess.run(build_final_cmd(use_gpu_nvenc), cwd=str(tmp_dir), check=True)
        except subprocess.CalledProcessError:
            if use_gpu_nvenc:
                print("[WARN] GPU h264_nvenc gặp lỗi, tự động chuyển sang CPU libx264...", flush=True)
                subprocess.run(build_final_cmd(False), cwd=str(tmp_dir), check=True)
            else:
                raise

    print(
        f"[PROGRESS] {json.dumps({'stage': 3, 'percent': 100.0, 'detail': f'Hoàn tất: {args.output.name}'}, ensure_ascii=False)}",
        flush=True,
    )
    print(f"[OUTPUT_PATH] {args.output}", flush=True)
    print(f"[DONE] Đã xuất Final Video ra: {args.output}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
