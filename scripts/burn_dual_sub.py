#!/usr/bin/env python3
"""
Burn Dual Subtitles (Raw OCR + Vietnamese Translation) onto Original Video,
positioned cleanly AWAY from the old hardcoded bottom subtitle so the user
can visually compare accuracy and timing.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import List, Tuple

import cv2


def parse_srt_blocks(srt_path: Path) -> List[Tuple[str, str, str]]:
    """Return list of (start_ass, end_ass, text_ass) from an SRT file."""
    raw = srt_path.read_text(encoding="utf-8", errors="replace")
    raw = raw.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not raw:
        return []

    blocks = re.split(r"\n\n+", raw)
    items: List[Tuple[str, str, str]] = []

    def srt_to_ass_time(ts: str) -> str:
        # 00:01:23,456 -> 0:01:23.45 (ASS uses centiseconds)
        ts = ts.strip().replace(",", ".")
        h, m, s_ms = ts.split(":")
        sec, ms = s_ms.split(".")
        cs = int(round(int(ms) / 10.0))
        if cs >= 100:
            cs = 99
        return f"{int(h)}:{int(m):02d}:{int(sec):02d}.{cs:02d}"

    for blk in blocks:
        lines = [l.strip() for l in blk.split("\n") if l.strip()]
        if len(lines) < 2:
            continue
        time_idx = 1 if re.fullmatch(r"\d+", lines[0]) else 0
        if time_idx >= len(lines):
            continue
        m = re.match(
            r"(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})",
            lines[time_idx],
        )
        if not m:
            continue
        start_ass = srt_to_ass_time(m.group(1))
        end_ass = srt_to_ass_time(m.group(2))
        text = r"\N".join(lines[time_idx + 1 :])
        items.append((start_ass, end_ass, text))

    return items


def build_dual_ass(
    width: int,
    height: int,
    raw_items: List[Tuple[str, str, str]],
    vi_items: List[Tuple[str, str, str]],
) -> str:
    """
    Create ASS script with 2 non-overlapping styles avoiding bottom hardsub:
    - RawOCR: Top-Center (MarginV=18), yellow text on dark translucent box
    - ViTrans: Bottom-Center ABOVE old hardsub (MarginV=24% of height), cyan-white text
    """
    font_size_raw = max(20, int(height * 0.036))
    font_size_vi = max(22, int(height * 0.042))
    margin_v_vi = int(height * 0.24)  # sits cleanly above bottom 22% hardsub

    header = f"""[Script Info]
Title: Dual Subtitle Comparison
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: RawOCR,Microsoft YaHei,{font_size_raw},&H0047E0FD,&H000000FF,&H00000000,&H99000000,-1,0,0,0,100,100,0,0,4,1.5,0,8,20,20,18,1
Style: ViTrans,Arial,{font_size_vi},&H00FFF8E7,&H000000FF,&H00000000,&HAA000000,-1,0,0,0,100,100,0,0,4,2,0,2,24,24,{margin_v_vi},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    events: List[str] = []
    for st, en, txt in raw_items:
        events.append(f"Dialogue: 0,{st},{en},RawOCR,,0,0,0,,[OCR] {txt}")
    for st, en, txt in vi_items:
        events.append(f"Dialogue: 1,{st},{en},ViTrans,,0,0,0,,{txt}")

    return header + "\n".join(events) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="Ghép 2 sub (OCR gốc + Bản dịch) lên video né sub cũ.")
    parser.add_argument("video", type=Path, help="Video gốc")
    parser.add_argument("raw_srt", type=Path, help="File SRT chưa dịch (OCR gốc)")
    parser.add_argument("vi_srt", type=Path, help="File SRT đã dịch (Tiếng Việt)")
    parser.add_argument("-o", "--output", type=Path, required=True, help="Video đầu ra")
    args = parser.parse_args()

    cap = cv2.VideoCapture(str(args.video))
    if not cap.isOpened():
        print(f"[ERROR] Không mở được video: {args.video}", file=sys.stderr)
        return 1
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    cap.release()

    raw_items = parse_srt_blocks(args.raw_srt)
    vi_items = parse_srt_blocks(args.vi_srt)
    ass_text = build_dual_ass(width, height, raw_items, vi_items)

    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="dual_ass_") as td:
        ass_path = Path(td) / "compare.ass"
        ass_path.write_text(ass_text, encoding="utf-8-sig")

        # Escape Windows path for FFmpeg libass filter: C\:/path/to/compare.ass
        ass_escaped = str(ass_path).replace("\\", "/").replace(":", "\\:")
        cmd = [
            "ffmpeg",
            "-y",
            "-i", str(args.video),
            "-vf", f"ass='{ass_escaped}'",
            "-c:v", "libx264",
            "-preset", "veryfast",
            "-crf", "20",
            "-c:a", "copy",
            str(args.output),
        ]
        print(f"[FFmpeg] Đang ghép 2 sub ({len(raw_items)} OCR + {len(vi_items)} Việt) lên video {width}x{height}...", flush=True)
        proc = subprocess.run(cmd)
        if proc.returncode != 0:
            return proc.returncode

    print(f"[DONE] Đã xuất video đối chiếu tại: {args.output}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
