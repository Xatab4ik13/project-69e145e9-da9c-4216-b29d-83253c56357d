"""Validate the installed codec support. No camera, network or credentials required."""
from pathlib import Path
from tempfile import TemporaryDirectory

from stream import stream, av

with TemporaryDirectory() as temp:
    target = Path(temp)
    with av.open("testsrc2=size=960x576:rate=12:duration=11", format="lavfi") as source:
        stream(source.decode(video=0), target)
    playlist = (target / "index.m3u8").read_text()
    segments = [name for name in playlist.splitlines() if not name.startswith("#")]
    assert len(segments) == 7 and all(item.startswith("seg") and item.endswith(".ts") for item in segments)
    assert len(list(target.glob("*.ts"))) <= 9
    with av.open(str(target / segments[-1])) as segment:
        assert len(segment.streams) == 1 and segment.streams.video[0].codec_context.name == "h264"
        frames = list(segment.decode(video=0))
        assert len(frames) == 12 and (frames[0].width, frames[0].height) == (768, 432)
    assert "rtsp" in av.formats_available
    av.Codec("hevc", "r")
    print(f"PyAV {av.__version__} / HEVC / H.264 / HLS OK")
