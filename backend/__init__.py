"""Local OpenLipSync workbench. The browser SDK runs independently."""
import json
from pathlib import Path

# Independent of the wire protocol version, which remains v1.
__version__ = json.loads((Path(__file__).resolve().parents[1] / 'package.json').read_bytes())['version']
