"""Tests for gtfs_to_metro.py using a tiny synthetic feed.  Run:
    python3 -m unittest discover -s scripts
"""
import os
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.dirname(__file__))
import gtfs_to_metro  # noqa: E402


def make_feed(path):
    stops = ["A", "B", "C", "D"]
    stop_times = ["trip_id,arrival_time,departure_time,stop_id,stop_sequence"]
    trips = ["route_id,service_id,trip_id"]
    n = 0
    # Every 5 min in the 08-11 peak, every 10 min otherwise, 06:00-22:00, both ways.
    t = 6 * 3600
    while t <= 22 * 3600:
        for direction in (stops, list(reversed(stops))):
            n += 1
            trips.append(f"P,wk,t{n}")
            for i, s in enumerate(direction):
                d = t + i * 120
                hms = f"{d // 3600:02d}:{(d % 3600) // 60:02d}:{d % 60:02d}"
                stop_times.append(f"t{n},{hms},{hms},{s},{i + 1}")
        t += 300 if 8 <= t // 3600 < 11 else 600
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("routes.txt", "route_id,route_short_name,route_long_name,route_color\nP,P,Purple,8E44AD\n")
        z.writestr("stops.txt", "stop_id,stop_name\n" + "\n".join(f"{s},Station {s}" for s in stops) + "\n")
        z.writestr("trips.txt", "\n".join(trips) + "\n")
        z.writestr("stop_times.txt", "\n".join(stop_times) + "\n")


class ConvertTest(unittest.TestCase):
    def test_converts_synthetic_feed(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "feed.zip")
            make_feed(p)
            out = gtfs_to_metro.convert(p)
        self.assertEqual(out["service"], {"start": "06:00", "end": "22:00"})
        (line,) = out["lines"]
        self.assertEqual(line["stations"], ["Station A", "Station B", "Station C", "Station D"])
        self.assertEqual(line["color"], "#8e44ad")
        self.assertEqual(line["id"], "purple")
        self.assertEqual(line["name"], "Purple Line")
        self.assertEqual(line["hopSeconds"], 120)
        self.assertAlmostEqual(line["headway"]["peak"], 300, delta=30)
        self.assertGreater(line["headway"]["offpeak"], line["headway"]["peak"])


if __name__ == "__main__":
    unittest.main()
