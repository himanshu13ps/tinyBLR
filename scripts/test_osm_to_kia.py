import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import osm_to_kia as m  # noqa: E402


def node(lat, lon):
    return {"lat": lat, "lon": lon}


class ConverterTest(unittest.TestCase):
    def test_simplify_drops_collinear_points(self):
        self.assertEqual(m.simplify([(0, 0), (5, 0.1), (10, 0)]), [(0, 0), (10, 0)])
        self.assertEqual(len(m.simplify([(0, 0), (5, 8), (10, 0)])), 3)

    def test_join_rings_stitches_reversed_members(self):
        a = [(0, 0), (1, 0), (1, 1)]
        b = [(0, 0), (0, 1), (1, 1)]  # runs the other way
        rings = m.join_rings([a, b])
        self.assertEqual(len(rings), 1)
        self.assertEqual(rings[0][0], rings[0][-1])
        self.assertEqual(len(rings[0]), 5)

    def test_origin_is_kia(self):
        x, y = m.to_xy(node(m.LAT0, m.LON0))
        self.assertAlmostEqual(x, 0)
        self.assertAlmostEqual(y, 0)
        x, y = m.to_xy(node(m.LAT0 + 0.01, m.LON0))
        self.assertLess(y, 0, "north is negative y")

    def test_end_to_end(self):
        lat, lon = m.LAT0, m.LON0
        d = 0.001
        ways = [
            {"type": "way", "id": 1, "nodes": [1, 2, 3], "tags": {"aeroway": "runway", "ref": "09/27", "width": "45"},
             "geometry": [node(lat, lon - 2 * d), node(lat, lon), node(lat, lon + 2 * d)]},
            {"type": "way", "id": 2, "nodes": [2, 4], "tags": {"aeroway": "taxiway", "ref": "A"},
             "geometry": [node(lat, lon), node(lat - d, lon)]},
            {"type": "way", "id": 3, "nodes": [5, 6, 7, 8, 5], "tags": {"aeroway": "terminal", "ref": "T1", "name": "Terminal 1"},
             "geometry": [node(lat - 2 * d, lon), node(lat - 2 * d, lon + d), node(lat - 3 * d, lon + d), node(lat - 3 * d, lon), node(lat - 2 * d, lon)]},
        ]
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "aeroway_ways.json"), "w") as f:
                json.dump({"elements": ways}, f)
            out = subprocess.run([sys.executable, os.path.join(os.path.dirname(__file__), "osm_to_kia.py"), tmp], capture_output=True, text=True, check=True).stdout
        doc = json.loads(out)
        self.assertEqual(doc["runways"][0]["ref"], "09/27")
        self.assertEqual(doc["taxiways"][0]["ref"], "A")
        self.assertEqual(doc["terminals"][0]["ref"], "T1")
        self.assertTrue(doc["terminals"][0]["passenger"])
        self.assertEqual(len(doc["graph"]["nodes"]), 4)
        self.assertIn([0, 1, 1], doc["graph"]["edges"])  # runway edge flagged


if __name__ == "__main__":
    unittest.main()
