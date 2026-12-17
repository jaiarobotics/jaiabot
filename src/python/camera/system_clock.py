import re
import subprocess
from datetime import datetime
from typing import Optional

# ctime() output as sent by mission_manager, e.g. "Wed Jun  3 21:49:08 2026\n"
_CTIME_PATTERN = re.compile(
    r'(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) '
    r'(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) '
    r'[ \d]\d \d\d:\d\d:\d\d \d{4}\n?')


def parse_ctime(value: str) -> Optional[datetime]:
    """Parse a ctime() string, returning None if it is not exactly in that format."""
    if _CTIME_PATTERN.fullmatch(value) is None:
        return None
    try:
        return datetime.strptime(value.rstrip('\n'), '%a %b %d %H:%M:%S %Y')
    except ValueError:
        return None


def set_system_time(local_time: datetime):
    subprocess.run(['date', '--set', local_time.strftime('%Y-%m-%d %H:%M:%S')], check=True)
