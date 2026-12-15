#!/usr/bin/env python3

import importlib.util
import os
import sys
import tempfile
import unittest
from unittest import mock

SOURCE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
SERVER_DIR = os.path.join(SOURCE_DIR, "src", "web", "server")

# map_names needs nothing outside the standard library, unlike its package
sys.path.insert(0, os.path.join(SERVER_DIR, "map_tile_server"))
from map_names import InvalidMapName, path_within, validate_map_name

HAVE_RASTERIO = all(importlib.util.find_spec(m) is not None for m in ("rasterio", "numpy"))

INVALID_NAMES = ["", ".", "..", "../maps", "../../etc", "a/b", "/abs", "a\\b", "..\\x", "nul\0byte", ".hidden"]
VALID_NAMES = ["open-street-map-layer", "noaa-enc-layer", "chart 1.tif.geotiff", "NOAA ENC (2024)", "a..b", "x."]

VRT_TEMPLATE = """<VRTDataset rasterXSize="16" rasterYSize="16">
  <SRS>EPSG:4326</SRS>
  <GeoTransform>-71.3, 0.001, 0, 41.7, 0, -0.001</GeoTransform>
  <VRTRasterBand dataType="Byte" band="1">
    <SimpleSource>
      <SourceFilename relativeToVRT="0">{source}</SourceFilename>
      <SourceBand>1</SourceBand>
    </SimpleSource>
  </VRTRasterBand>
</VRTDataset>
"""


class TestMapNames(unittest.TestCase):
    def test_invalid_names_refused(self):
        for name in INVALID_NAMES:
            with self.assertRaises(InvalidMapName, msg=repr(name)):
                validate_map_name(name)

    def test_valid_names_accepted(self):
        for name in VALID_NAMES:
            self.assertEqual(validate_map_name(name), name)

    def test_invalid_map_name_is_value_error(self):
        self.assertTrue(issubclass(InvalidMapName, ValueError))

    def test_path_within(self):
        with tempfile.TemporaryDirectory() as base:
            self.assertEqual(path_within(base, "map", "0", "0", "0.png"),
                             os.path.join(os.path.realpath(base), "map", "0", "0", "0.png"))
            for parts in [("..",), ("map", "..", ".."), (".",), ("/etc",)]:
                with self.assertRaises(InvalidMapName, msg=repr(parts)):
                    path_within(base, *parts)

    def test_path_within_symlink_out(self):
        with tempfile.TemporaryDirectory() as base, tempfile.TemporaryDirectory() as outside:
            os.symlink(outside, os.path.join(base, "link"))
            with self.assertRaises(InvalidMapName):
                path_within(base, "link", "file")


@unittest.skipUnless(HAVE_RASTERIO, "rasterio and numpy are not installed")
class TestMapTileServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, SERVER_DIR)
        # only the natural earth renderer needs these, and the tests give their own
        for module in ("mapnik", "flask"):
            if importlib.util.find_spec(module) is None:
                sys.modules[module] = mock.MagicMock()

        import map_tile_server
        from map_tile_server import geotiff
        cls.map_tile_server = map_tile_server
        cls.geotiff = geotiff
        # the package's own copy, not the one imported above as a top-level module
        cls.InvalidMapName = map_tile_server.InvalidMapName

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.maps_dir = os.path.join(self.tmp.name, "maps")
        # the watcher thread never exits, so a test process that started one would hang
        with mock.patch.object(self.geotiff, "watch_directory_and_convert_to_tiles"):
            self.server = self.map_tile_server.MapTileServer(self.maps_dir, natural_earth_renderer=object())

    def all_files(self):
        found = set()
        for dirpath, _, filenames in os.walk(self.tmp.name):
            found.update(os.path.relpath(os.path.join(dirpath, f), self.tmp.name) for f in filenames)
        return found

    def write_geotiff(self, path):
        import numpy as np
        import rasterio
        from rasterio.transform import from_origin

        with rasterio.open(path, "w", driver="GTiff", height=16, width=16, count=1, dtype="uint8",
                           crs="EPSG:4326", transform=from_origin(-71.3, 41.7, 0.001, 0.001)) as dataset:
            dataset.write(np.arange(256, dtype="uint8").reshape(16, 16), 1)

    def test_tiles_round_trip(self):
        for name in VALID_NAMES:
            self.server.put_tile(name, 1, 0, 1, b"png")
            self.assertEqual(self.server.get_tile(name, 1, 0, 1), b"png")
            self.assertTrue(self.server.tile_exists(name, "1", "0", "1"))
        names = sorted(m["name"] for m in self.server.get_maps()["maps"])
        self.assertEqual(names, sorted(VALID_NAMES))

    def test_tile_traversal_refused(self):
        before = self.all_files()
        for name in INVALID_NAMES:
            with self.assertRaises(self.InvalidMapName, msg=repr(name)):
                self.server.put_tile(name, 0, 0, 0, b"png")
            with self.assertRaises(self.InvalidMapName, msg=repr(name)):
                self.server.get_tile(name, 0, 0, 0)
        self.assertEqual(self.all_files(), before)

    def test_tile_coordinates_must_be_integers(self):
        for z, x, y in [("..", 0, 0), (0, "../..", 0), (0, 0, "x")]:
            with self.assertRaises(ValueError):
                self.server.put_tile("map", z, x, y, b"png")
        self.assertEqual(self.all_files(), set())

    def test_delete_map(self):
        self.server.put_tile("map", 0, 0, 0, b"png")
        self.server.delete_map("map")
        self.assertEqual(self.server.get_maps()["maps"], [])
        with self.assertRaises(FileNotFoundError):
            self.server.delete_map("map")

    def test_deleting_a_linked_map_keeps_its_target(self):
        self.server.put_tile("map", 0, 0, 0, b"png")
        self.server.put_tile("other", 0, 0, 0, b"png")
        os.symlink(os.path.join(self.server.tiles_directory, "map"),
                   os.path.join(self.server.tiles_directory, "alias"))
        self.assertIn("alias", [m["name"] for m in self.server.get_maps()["maps"]])

        self.server.delete_map("alias")
        self.assertFalse(os.path.lexists(os.path.join(self.server.tiles_directory, "alias")))
        self.assertEqual(sorted(m["name"] for m in self.server.get_maps()["maps"]), ["map", "other"])
        self.assertEqual(self.server.get_tile("map", 0, 0, 0), b"png")
        self.assertEqual(self.server.get_tile("other", 0, 0, 0), b"png")

    def test_delete_traversal_refused(self):
        self.server.put_tile("map", 0, 0, 0, b"png")
        for name in INVALID_NAMES:
            with self.assertRaises(self.InvalidMapName, msg=repr(name)):
                self.server.delete_map(name)
        self.assertTrue(os.path.isdir(self.server.tiles_directory))
        self.assertIsNotNone(self.server.get_tile("map", 0, 0, 0))

    def test_geotiff_upload_traversal_refused(self):
        before = self.all_files()
        for name in INVALID_NAMES:
            with self.assertRaises(self.InvalidMapName, msg=repr(name)):
                self.server.put_map_geotiff(name, b"data")
            with self.assertRaises(self.InvalidMapName, msg=repr(name)):
                self.server.put_map_geotiff_chunk(name, 0, b"data")
        self.assertEqual(self.all_files(), before)

    def test_chunked_upload_restarts_at_chunk_zero(self):
        self.server.put_map_geotiff_chunk("chart.tif", "0", b"stale")
        self.server.put_map_geotiff_chunk("chart.tif", "0", b"ab")
        self.server.put_map_geotiff_chunk("chart.tif", "1", b"cd")
        self.server.put_map_geotiff_chunk("chart.tif", "2", b"")
        with open(os.path.join(self.server.geotiffs_directory, "chart.tif.geotiff"), "rb") as f:
            self.assertEqual(f.read(), b"abcd")

    def test_geotiff_extracted(self):
        source = os.path.join(self.tmp.name, "source.tif")
        self.write_geotiff(source)
        with open(source, "rb") as f:
            self.server.put_map_geotiff("chart.tif", f.read())

        geotiff_path = os.path.join(self.server.geotiffs_directory, "chart.tif.geotiff")
        tileset = os.path.join(self.server.tiles_directory, "chart.tif.geotiff")
        self.geotiff.extract_tiles(geotiff_path, tileset, zoom_levels=[0, 1])
        self.assertIsNotNone(self.server.get_tile("chart.tif.geotiff", 0, 0, 0))

    def test_vrt_not_extracted(self):
        source = os.path.join(self.tmp.name, "private.tif")
        self.write_geotiff(source)
        self.server.put_map_geotiff("evil", VRT_TEMPLATE.format(source=source).encode())

        geotiff_path = os.path.join(self.server.geotiffs_directory, "evil.geotiff")
        import rasterio
        # the upload would be read as a VRT without the driver restriction
        with rasterio.open(geotiff_path) as dataset:
            self.assertEqual(dataset.driver, "VRT")

        tileset = os.path.join(self.server.tiles_directory, "evil.geotiff")
        self.geotiff.extract_tiles(geotiff_path, tileset, zoom_levels=[0, 1])
        self.assertFalse(os.path.exists(tileset) and any(os.scandir(tileset)))
        self.assertIsNone(self.server.get_tile("evil.geotiff", 0, 0, 0))


if __name__ == "__main__":
    unittest.main()
