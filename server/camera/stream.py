"""Convert one recorder substream to short, silent HLS segments for the CRM."""
import fcntl
import json
import os
from fractions import Fraction
from pathlib import Path
import sys
import time
from urllib.parse import quote

ROOT = Path.home() / ".local/share/aquarius/camera"
sys.path.insert(0, str(ROOT / "lib"))
import av

av.logging.set_level(av.logging.PANIC)
CONFIG = Path.home() / ".config/aquarius/cameras.json"
CHANNELS = (1, 2, 3, 4, 5, 7, 9)


def connect(config, channel):
    user = quote(config["user"], safe="")
    password = quote(config["password"], safe="")
    endpoint = config["endpoint"]
    return av.open(
        f"rtsp://{user}:{password}@{endpoint}/Streaming/Channels/{channel}02",
        format="rtsp", mode="r", timeout=(12.0, 10.0),
        options={"rtsp_transport": "tcp", "allowed_media_types": "video",
                 "analyzeduration": "2000000", "probesize": "524288"},
    )


def frames(source):
    # When opening a live source mid-GOP, wait for the first usable frame.
    source.streams.video[0].thread_count = 1
    last_frame = time.monotonic()
    for packet in source.demux(video=0):
        if time.monotonic() - last_frame > 12:
            raise TimeoutError()
        try:
            for frame in packet.decode():
                last_frame = time.monotonic()
                yield frame
        except av.error.InvalidDataError:
            continue


def stream(frames, target):
    settings = {
        "hls_time": "1", "hls_list_size": "7", "hls_delete_threshold": "2",
        "hls_flags": "delete_segments+independent_segments+temp_file+omit_endlist",
        "hls_start_number_source": "epoch",
        "hls_segment_filename": str(target / "seg%010d.ts"),
    }
    with av.open(str(target / "index.m3u8"), "w", format="hls", options=settings) as output:
        video = output.add_stream("libx264", rate=12)
        video.width, video.height = 768, 432
        video.pix_fmt = "yuv420p"
        video.thread_count = 1
        video.options = {"preset": "ultrafast", "tune": "zerolatency", "crf": "24",
                         "maxrate": "700k", "bufsize": "1000k",
                         "x264-params": "keyint=12:min-keyint=12:scenecut=0:bframes=0"}
        start = None
        last = -1
        for frame in frames:
            if frame.width > 1920 or frame.height > 1080:
                raise ValueError("Invalid substream")
            stamp = frame.time
            if start is None and stamp is not None:
                start = stamp - (last + 1) / 12
            pts = last + 1 if stamp is None else round((stamp - start) * 12)
            if pts < last or pts > last + 24:
                raise ValueError("Time discontinuity")
            if pts == last:
                continue
            last = pts
            image = frame.reformat(width=768, height=432, format="yuv420p")
            image.pts, image.time_base = pts, Fraction(1, 12)
            for packet in video.encode(image):
                output.mux(packet)
        for packet in video.encode():
            output.mux(packet)


def run(channel, target):
    if channel not in CHANNELS or CONFIG.stat().st_mode & 0o077:
        return 2
    # Serialize only connection setup. Stop all automatic attempts on a
    # rejected password, even across API restarts, until reconfiguration.
    blocked = CONFIG.with_suffix(".rejected")
    with CONFIG.open() as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        if blocked.exists():
            return 3
        verified = CONFIG.with_suffix(".verified")
        # Once the first feed has authenticated, open the others in parallel.
        recent = (verified.exists() and verified.stat().st_mtime >= CONFIG.stat().st_mtime
                  and time.time() - verified.stat().st_mtime < 30)
        if recent:
            fcntl.flock(handle, fcntl.LOCK_UN)
        try:
            source = connect(json.load(handle), channel)
            if not recent:
                verified.touch(mode=0o600)
        except (av.error.HTTPUnauthorizedError, av.error.HTTPForbiddenError):
            blocked.touch(mode=0o600)
            return 3
    with source:
        stream(frames(source), target)
    return 0


if __name__ == "__main__":
    os.umask(0o077)
    try:
        sys.exit(run(int(sys.argv[1]), Path(sys.argv[2])))
    except Exception:
        # PyAV exceptions may contain the input URL.
        sys.exit(1)
