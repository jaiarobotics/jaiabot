import os


class InvalidMapName(ValueError):
    pass


def validate_map_name(map_name: str) -> str:
    """Returns `map_name` if it can name a map's file or directory, otherwise raises InvalidMapName."""
    if not map_name or map_name.startswith('.') or any(c in map_name for c in '/\\\0'):
        raise InvalidMapName(f'Invalid map name: {map_name!r}')
    return map_name


def path_within(base_directory: str, *parts: str) -> str:
    """Returns `base_directory` joined with `parts`, raising InvalidMapName unless that lies inside `base_directory`."""
    base = os.path.realpath(base_directory)
    path = os.path.realpath(os.path.join(base, *parts))
    if path == base or os.path.commonpath([base, path]) != base:
        raise InvalidMapName(f'Path is outside {base_directory}: {os.path.join(*parts)!r}')
    return path
