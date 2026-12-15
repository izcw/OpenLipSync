"""Offline tests for reference-only overlays and their frame alignment."""
from pathlib import Path
import struct
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

from backend import face_mesh, server


class FaceMeshTests(unittest.TestCase):
    def test_topology_coordinates_and_detection_gaps(self):
        p = np.zeros((478, 3))
        p[0, :2] = [-8, 225]
        p[1, :2] = [384, 360]
        xy = face_mesh.screen_points(p, 640, 360)
        self.assertEqual(xy.shape, (468, 2))
        self.assertIsNone(face_mesh.screen_points(p[:467], 640, 360))
        p[4, 1] = np.nan
        self.assertIsNone(face_mesh.screen_points(p, 640, 360))
        edges = [SimpleNamespace(start=a, end=b)
                 for a, b in [(2, 0), (0, 2), (466, 467), (2, 2), (0, 468)]]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / face_mesh.MESH_FILE
            face_mesh.save_face_mesh(path, [0, 40, 85], [xy, None, xy], edges)
            data = path.read_bytes()
            self.assertEqual(struct.unpack_from('<4sHHI', data), (b'OLS1', 468, 2, 3))
            self.assertEqual(struct.unpack_from('<4H', data, 12), (0, 2, 466, 467))
            self.assertEqual(struct.unpack_from('<3I', data, 20), (0, 40, 85))
            points = np.frombuffer(data, '<i2', offset=32).reshape(3, 468, 2)
            np.testing.assert_allclose(points[0, :2] / 16384, [[-8 / 640, 225 / 360], [0.6, 1]],
                                       atol=1 / 16384)
            self.assertTrue((points[1] == -32768).all())
            np.testing.assert_array_equal(points[2], xy)
            with self.assertRaises(ValueError):
                face_mesh.save_face_mesh(path, [0], [xy, None], edges)
            self.assertEqual(data, path.read_bytes())

    def test_legacy_reference_keeps_its_original_track(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(server, 'STORE', Path(directory)):
            folder = Path(directory) / 'demo'
            folder.mkdir()
            (folder/'clip.mp4').touch()
            track = folder/'track.json'
            track.write_bytes(b'{"tongueSource":"manual"}')

            def capture(clip, *, mesh_path):
                self.assertEqual(clip, folder/'clip.mp4')
                mesh_path.write_bytes(b'cached')

            with patch.object(server, 'track', side_effect=capture) as detect:
                for _ in range(2):
                    response = server.reference_mesh('demo')
                    self.assertEqual(response.path, folder/face_mesh.MESH_FILE)
                self.assertEqual(detect.call_count, 1)
                self.assertEqual(track.read_bytes(), b'{"tongueSource":"manual"}')
                (folder/'profile.json').touch()
                with self.assertRaises(server.HTTPException) as error:
                    server.reference_mesh('demo')
                self.assertEqual(error.exception.status_code, 404)
                self.assertEqual(detect.call_count, 1)


if __name__ == '__main__':
    unittest.main()
