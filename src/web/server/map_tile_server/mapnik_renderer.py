#!/usr/bin/env python3

import argparse
from contextlib import contextmanager, suppress
import hashlib
import os
import shutil
from typing import Iterator, Protocol
import mapnik
import flask
from string import Template
import logging
import tempfile
from threading import Lock


l = logging.getLogger(__name__)


WEB_MERCATOR_MIN = -20037508.34
WEB_MERCATOR_MAX = 20037508.34
WEB_MERCATOR_SIZE = 40075016.68

TILE_SIZE_PIXELS = 256
TILE_PADDING_PIXELS = 64


class TileRenderer(Protocol):
    def __init__(self, map_name: str):
        ...

    def render_tile(self, z: int, x: int, y: int) -> bytes | None:
        """Renders a tile if necessary, and returns the tile data.

        Args:
            z (int): Web mercator zoom level.
            x (int): Web mercator tile x coordinate.
            y (int): Web mercator tile y coordinate.

        Returns:
            bytes | None: Binary image data in png format.  Returns None if the tile could not be rendered.
        """
        ...


    def clear_cache(self) -> None:
        """Clears the tile cache."""
        ...    


class MapnikTileRenderer(TileRenderer):
    map_name: str
    tiles_path: str
    stylesheet_template: Template
    base_path: str
    _cached_tile_count: int = 0
    max_cached_tiles: int = 50000

    _lock: Lock
    _idle_maps: dict[int, list[mapnik.Map]]

    def __init__(self, xml_template: str, max_cached_tiles: int = 50000,
                 cache_dir: str = '/var/log/jaiabot/cache/mapnik_tiles'):
        self._lock = Lock()
        self._idle_maps = {}
        self.map_name = os.path.splitext(os.path.basename(xml_template))[0]
        self.base_path = os.path.dirname(xml_template)
        self.max_cached_tiles = max_cached_tiles

        try:
            template_text = open(xml_template).read()
            self.stylesheet_template = Template(template_text)
        except FileNotFoundError as e:
            l.warning(f"Failed to load map stylesheet XML template at {xml_template}")
            l.warning(e)
            template_text = ''
            self.stylesheet_template = None

        # Tiles outlive restarts, so each version of the stylesheet, data and renderer gets its own directory
        map_cache_path = os.path.join(cache_dir, self.map_name)
        self.tiles_path = os.path.join(map_cache_path, self._cache_version(template_text))
        os.makedirs(self.tiles_path, exist_ok=True)
        self._remove_other_versions(map_cache_path)

        self._cached_tile_count = len(self._cached_tiles())


    def _cache_version(self, template_text: str) -> str:
        version = hashlib.sha256(template_text.encode())
        for path in (os.path.join(self.base_path, 'source.sha256'), __file__):
            try:
                with open(path, 'rb') as f:
                    version.update(f.read())
            except FileNotFoundError:
                pass
        return version.hexdigest()[:16]


    def _remove_other_versions(self, map_cache_path: str) -> None:
        for entry in os.scandir(map_cache_path):
            if entry.path == self.tiles_path:
                continue
            if entry.is_dir(follow_symlinks=False):
                shutil.rmtree(entry.path, ignore_errors=True)
            else:
                with suppress(FileNotFoundError):
                    os.remove(entry.path)


    def render_tile(self, z: int, x: int, y: int) -> bytes | None:
        # Validate tile coordinates
        if z < 0 or z > 19 or x < 0 or y < 0 or x >= 1 << z or y >= 1 << z:
            return None

        output = f"{self.tiles_path}/tile_{z}_{x}_{y}.png"

        # Return from cache if available
        try:
            with open(output, 'rb') as tile:
                return tile.read()
        except FileNotFoundError:
            pass

        tile_data = self._render_tile(z, x, y, output)

        # Remove old cache entries
        self.evict_cache()

        return tile_data


    def _render_tile(self, z: int, x: int, y: int, output_path: str) -> bytes | None:
        """Render a single map tile at the given zoom level and coordinates, saving it to the specified output path.

        Args:
            z (int): Zoom level.
            x (int): Tile x-coordinate.
            y (int): Tile y-coordinate.
            output_path (str): Path to save the rendered tile.

        Returns:
            bytes | None: The rendered tile data as bytes, or None if rendering failed.
        """

        if self.stylesheet_template is None:
            return None

        last_tile = (1 << z) - 1

        # Padding stops at the edges of the world, where it would wrap or fall off the projection
        left_padding_pixels = TILE_PADDING_PIXELS if x > 0 else 0
        right_padding_pixels = TILE_PADDING_PIXELS if x < last_tile else 0
        top_padding_pixels = TILE_PADDING_PIXELS if y > 0 else 0
        bottom_padding_pixels = TILE_PADDING_PIXELS if y < last_tile else 0

        meters_per_pixel = WEB_MERCATOR_SIZE / (1 << z) / TILE_SIZE_PIXELS
        tile_left = WEB_MERCATOR_MIN + TILE_SIZE_PIXELS * meters_per_pixel * x
        tile_top = WEB_MERCATOR_MAX - TILE_SIZE_PIXELS * meters_per_pixel * y

        padded_bbox = mapnik.Box2d(
            tile_left - left_padding_pixels * meters_per_pixel,
            tile_top + top_padding_pixels * meters_per_pixel,
            tile_left + (TILE_SIZE_PIXELS + right_padding_pixels) * meters_per_pixel,
            tile_top - (TILE_SIZE_PIXELS + bottom_padding_pixels) * meters_per_pixel,
        )

        with self._map(z) as m:
            m.resize(TILE_SIZE_PIXELS + left_padding_pixels + right_padding_pixels,
                     TILE_SIZE_PIXELS + top_padding_pixels + bottom_padding_pixels)
            m.zoom_to_box(padded_bbox)

            image = mapnik.Image(m.width, m.height)
            mapnik.render(m, image, 2.0)

        # Crop the image to the final tile size
        cropped = image.view(left_padding_pixels, top_padding_pixels, TILE_SIZE_PIXELS, TILE_SIZE_PIXELS)
        tile_data = cropped.to_string("png32")

        # Rename into place so a concurrent request never reads a partly written tile.
        # Another JCC starting with a different version may have removed the directory.
        os.makedirs(self.tiles_path, exist_ok=True)
        fd, staging_path = tempfile.mkstemp(dir=self.tiles_path, suffix=".tmp")
        with os.fdopen(fd, 'wb') as staging:
            staging.write(tile_data)
        os.replace(staging_path, output_path)

        return tile_data


    @contextmanager
    def _map(self, z: int) -> Iterator[mapnik.Map]:
        """A map loaded for zoom level z that no other thread is using.

        Loading the stylesheet opens every layer's files, so maps are kept for reuse.
        """
        with self._lock:
            idle_maps = self._idle_maps.setdefault(z, [])
            m = idle_maps.pop() if idle_maps else None

        if m is None:
            m = mapnik.Map(TILE_SIZE_PIXELS, TILE_SIZE_PIXELS)
            mapnik.load_map_from_string(m, self.stylesheet_template.substitute(z=z), False, self.base_path)

        yield m

        with self._lock:
            idle_maps.append(m)


    def evict_cache(self):
        """Evict tiles from the cache if the cache exceeds the maximum allowed number of cached tiles."""

        with self._lock:
            self._cached_tile_count += 1

            # Remove the oldest (earliest access time) half of the tile cache if we have too many cached tiles.
            if self._cached_tile_count > self.max_cached_tiles:
                tiles = sorted(self._cached_tiles(), key=lambda entry: entry.stat().st_atime)
                tiles_to_remove = len(tiles) // 2

                for tile in tiles[:tiles_to_remove]:
                    os.remove(tile.path)

                self._cached_tile_count = len(tiles) - tiles_to_remove


    def _cached_tiles(self) -> list[os.DirEntry]:
        return [entry for entry in os.scandir(self.tiles_path) if entry.name.endswith(".png")]


    def clear_cache(self) -> None:
        """Clears the tile cache."""
        with self._lock:
            for tile in os.scandir(self.tiles_path):
                os.remove(tile.path)
            self._cached_tile_count = 0


class TileServer:
    app: flask.Flask
    renderer: TileRenderer

    def __init__(self, renderer: TileRenderer):
        self.renderer = renderer
        self.app = flask.Flask(__name__)
        self.app.add_url_rule(
            "/tiles/tile_<int:z>_<int:x>_<int:y>.png",
            view_func=self.serve_tile,
        )
        self.app.add_url_rule("/", view_func=self.index)

    def serve_tile(self, z: int, x: int, y: int) -> flask.Response:
        tile_data = self.renderer.render_tile(z, x, y)
        if tile_data is None:
            return flask.Response("Tile could not be rendered", status=404)
        
        return flask.Response(tile_data, mimetype="image/png")

    def index(self) -> str:
        return "<p>Tile URL: <code>/tiles/tile_{z}_{x}_{y}.png</code></p>"        


    def run(self, **kwargs) -> None:
        self.app.run(**kwargs)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Render a Mapnik XML stylesheet to an image."
    )

    parser.add_argument('xml_template', type=str, help='Path to the Mapnik XML template file.')
    parser.add_argument('-c', '--clear-cache', action='store_true', help='Clear the tile cache before starting the server.')
    args = parser.parse_args()

    renderer = MapnikTileRenderer(args.xml_template)
    server = TileServer(renderer)
    if args.clear_cache:
        renderer.clear_cache()
    server.run(host="0.0.0.0", port=8080, threaded=True)


if __name__ == "__main__":
    main()
