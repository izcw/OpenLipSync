"""Compact, optional overlay data. This is not part of an SDK motion track."""
from pathlib import Path
from tempfile import TemporaryDirectory
import struct

import numpy as np


MESH_FILE = "face-mesh-v1.bin"
VERTICES = 468  # MediaPipe face topology, without the ten iris landmarks
SCALE = 16384  # signed coordinates preserve vertices outside the camera crop
MISSING = -32768


def screen_points(face, width, height):
    """Keep the measured image points before reducing the face to a lip rig."""
    xy = face[:VERTICES, :2] / [width, height]
    if xy.shape != (VERTICES, 2) or not np.isfinite(xy).all():
        return None
    return np.clip(np.rint(xy * SCALE), -32767, 32767).astype('<i2')


def save_face_mesh(path: Path, times, frames, connections):
    # The tessellation contains oriented triangle sides. Store each edge once.
    edges = sorted({(min(e.start, e.end), max(e.start, e.end)) for e in connections
                    if 0 <= e.start < VERTICES and 0 <= e.end < VERTICES and e.start != e.end})
    if not edges or not times or len(times) != len(frames):
        raise ValueError("Invalid face capture")
    missing = np.full((VERTICES, 2), MISSING, dtype='<i2')
    # See reference-mesh.ts. Camera timestamps are milliseconds, including
    # detection gaps. Never fill lost faces with the last person's coordinates.
    with TemporaryDirectory(dir=path.parent) as folder:
        temp = Path(folder) / path.name
        with temp.open('wb') as stream:
            stream.write(struct.pack('<4sHHI', b'OLS1', VERTICES, len(edges), len(times)))
            stream.write(np.asarray(edges, dtype='<u2').tobytes())
            stream.write(np.asarray(times, dtype='<u4').tobytes())
            for row in frames:
                stream.write((row if row is not None else missing).tobytes())
        temp.replace(path)
