import importlib.util
import io
from pathlib import Path
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "build-bourg-saint-maurice.py"
spec = importlib.util.spec_from_file_location("build_bsm", SCRIPT)
bsm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bsm)


class OverpassFallbackTests(unittest.TestCase):
    def test_exact_stop_uses_second_mirror_after_primary_timeout(self):
        payload = {
            "elements": [{
                "type": "node",
                "id": 1234,
                "lat": 45.6213,
                "lon": 6.7695,
                "tags": {"name": "La Bourgeat", "highway": "bus_stop"},
            }]
        }
        response = io.BytesIO(__import__("json").dumps(payload).encode())
        with patch.object(bsm.urllib.request, "urlopen", side_effect=[TimeoutError("primary timeout"), response]) as open_url:
            matches = bsm.osm_stop_candidates("La Bourgeat")
        self.assertEqual(len(matches), 1)
        self.assertEqual(matches[0][0]["stop_name"], "La Bourgeat")
        self.assertEqual(matches[0][1:3], (45.6213, 6.7695))
        self.assertEqual(open_url.call_count, 2)
        self.assertEqual(open_url.call_args_list[0].args[0].full_url, bsm.OVERPASS_ENDPOINTS[0])
        self.assertEqual(open_url.call_args_list[1].args[0].full_url, bsm.OVERPASS_ENDPOINTS[1])

    def test_exact_stop_uses_article_free_official_alias(self):
        payload = {
            "elements": [{
                "type": "node",
                "id": 5678,
                "lat": 45.6213,
                "lon": 6.7695,
                "tags": {"name": "Bourgeat", "highway": "bus_stop"},
            }]
        }
        response = io.BytesIO(__import__("json").dumps(payload).encode())
        with patch.object(bsm.urllib.request, "urlopen", return_value=response):
            matches = bsm.osm_stop_candidates("La Bourgeat")
        self.assertEqual(len(matches), 1)
        self.assertEqual(matches[0][0]["stop_name"], "Bourgeat")
        self.assertEqual(matches[0][1:3], (45.6213, 6.7695))

    def test_query_uses_two_exact_article_variants(self):
        response = io.BytesIO(b'{"elements":[]}')
        with patch.object(bsm.urllib.request, "urlopen", return_value=response) as open_url:
            self.assertEqual(bsm.osm_stop_candidates("La Bourgeat"), [])
        query = __import__("urllib.parse", fromlist=["unquote_plus"]).unquote_plus(
            open_url.call_args.args[0].data.decode().removeprefix("data=")
        )
        self.assertIn('^La Bourgeat
        with patch.object(bsm.urllib.request, "urlopen", side_effect=TimeoutError("timeout")) as open_url:
            with self.assertRaisesRegex(ValueError, "La Bourgeat"):
                bsm.osm_stop_candidates("La Bourgeat")
        self.assertEqual(open_url.call_count, len(bsm.OVERPASS_ENDPOINTS))

    def test_empty_exact_query_does_not_invent_coordinates(self):
        with patch.object(bsm.urllib.request, "urlopen", return_value=io.BytesIO(b'{"elements":[]}')):
            self.assertEqual(bsm.osm_stop_candidates("La Bourgeat"), [])


if __name__ == "__main__":
    unittest.main()
, query)
        self.assertIn('^Bourgeat
        with patch.object(bsm.urllib.request, "urlopen", side_effect=TimeoutError("timeout")) as open_url:
            with self.assertRaisesRegex(ValueError, "La Bourgeat"):
                bsm.osm_stop_candidates("La Bourgeat")
        self.assertEqual(open_url.call_count, len(bsm.OVERPASS_ENDPOINTS))

    def test_empty_exact_query_does_not_invent_coordinates(self):
        with patch.object(bsm.urllib.request, "urlopen", return_value=io.BytesIO(b'{"elements":[]}')):
            self.assertEqual(bsm.osm_stop_candidates("La Bourgeat"), [])


if __name__ == "__main__":
    unittest.main()
, query)
        self.assertNotIn('?:', query)

    def test_all_mirror_failures_fail_closed_with_stop_name(self):
        with patch.object(bsm.urllib.request, "urlopen", side_effect=TimeoutError("timeout")) as open_url:
            with self.assertRaisesRegex(ValueError, "La Bourgeat"):
                bsm.osm_stop_candidates("La Bourgeat")
        self.assertEqual(open_url.call_count, len(bsm.OVERPASS_ENDPOINTS))

    def test_empty_exact_query_does_not_invent_coordinates(self):
        with patch.object(bsm.urllib.request, "urlopen", return_value=io.BytesIO(b'{"elements":[]}')):
            self.assertEqual(bsm.osm_stop_candidates("La Bourgeat"), [])


if __name__ == "__main__":
    unittest.main()
