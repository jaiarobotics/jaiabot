import re
from dataclasses import dataclass
from typing import Dict, Iterable, Optional

MINIMAL_SUFFIX = '_minimal'

LOG_NAME_RE = re.compile(r'^(bot[^_/]*)_(fleet[^_/]*)_([0-9]{8}T[0-9]{6})(' + MINIMAL_SUFFIX + r')?$')
SAFE_NAME_RE = re.compile(r'^[A-Za-z0-9_.\-]+$')


@dataclass(frozen=True)
class LogName:
    bot: str
    fleet: str
    time: str
    minimal: bool

    @property
    def mission_key(self):
        '''<bot>_<fleet>_<time>, shared by a mission's full and minimal logs'''
        return f'{self.bot}_{self.fleet}_{self.time}'

    @property
    def stem(self):
        return self.mission_key + (MINIMAL_SUFFIX if self.minimal else '')


def parse_log_name(stem: str) -> Optional[LogName]:
    '''Parses a log file stem, e.g. bot1_fleet8_20261008T120000 or bot1_fleet8_20261008T120000_minimal'''
    m = LOG_NAME_RE.match(stem)
    if m is None:
        return None
    bot, fleet, time, minimal = m.groups()
    return LogName(bot, fleet, time, minimal is not None)


def is_minimal_log_name(stem: str) -> bool:
    return stem.endswith(MINIMAL_SUFFIX)


def check_safe_log_name(stem: str):
    '''Raises ValueError unless stem is a plain file stem (no path components)'''
    if not SAFE_NAME_RE.match(stem) or stem in ('.', '..'):
        raise ValueError(f'Invalid log name: "{stem}"')


def pair_logs(stems: Iterable[str]) -> Dict[str, Optional[str]]:
    '''Maps each log stem to the stem of its counterpart (the full log for a minimal log, and the reverse), or None'''
    by_key: Dict[tuple, str] = {}
    parsed = {}

    for stem in stems:
        name = parse_log_name(stem)
        parsed[stem] = name
        if name is not None:
            by_key[(name.mission_key, name.minimal)] = stem

    return {
        stem: (by_key.get((name.mission_key, not name.minimal)) if name is not None else None)
        for stem, name in parsed.items()
    }
