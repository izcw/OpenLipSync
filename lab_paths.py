"""Path configuration for the optional local workbench, never the browser SDK."""
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
_DEFAULT = HERE.parent.parent if HERE.parent.name == "experiments" else HERE / ".local"
ROOT = Path(os.environ.get("OPENLIPSYNC_WORKSPACE") or _DEFAULT).resolve()
EXPERIMENTS = ROOT / "experiments"
FFMPEG = Path(os.environ.get("OPENLIPSYNC_FFMPEG") or ROOT / "tools/ffmpeg/ffmpeg.exe")
ESPEAK = Path(os.environ.get("OPENLIPSYNC_ESPEAK") or HERE / ".deps/espeakng_loader")
