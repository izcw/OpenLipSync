"""Path configuration for the optional local workbench, never the browser SDK."""
import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
_DEFAULT = (
    PROJECT_ROOT.parent.parent if PROJECT_ROOT.parent.name == "experiments"
    else PROJECT_ROOT / ".local"
)
WORKSPACE = Path(os.environ.get("OPENLIPSYNC_WORKSPACE") or _DEFAULT).resolve()
EXPERIMENTS = WORKSPACE / "experiments"
DRIVER_LIBS = EXPERIMENTS / "driver-extra/driver-libs"
LIB = EXPERIMENTS / "口型驱动对比/web"
STORE = WORKSPACE / "output/口型网格实验"
EVIDENCE = STORE / "验收"
CALIBRATION = STORE / "三语视频"
POSES = WORKSPACE / "output/数字人动作/阿央/正面嘴型参考"
WEB = PROJECT_ROOT / "dist/web"
BRIDGE = PROJECT_ROOT / "dist/bidi.mjs"

FFMPEG = Path(os.environ.get("OPENLIPSYNC_FFMPEG") or WORKSPACE / "tools/ffmpeg/ffmpeg.exe")
ESPEAK = Path(os.environ.get("OPENLIPSYNC_ESPEAK") or PROJECT_ROOT / ".deps/espeakng_loader")
