import logging
import os
import shutil
import subprocess
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple, Union

import h5py

from .log_names import MINIMAL_SUFFIX, parse_log_name

l = logging.getLogger('log_conversion')

GOBY = 'goby'
HDF5_CHUNK_LENGTH = 1000
DEFAULT_MINIMAL_CONVERSION_INTERVAL = 300
DEFAULT_MINIMAL_SCAN_INTERVAL = 30
SOURCE_SIZE_ATTR = 'jaia_source_goby_size'

# One goby log convert at a time in this process, so a conversion never competes with another for the hub's CPU
conversion_lock = threading.Lock()

# Where a conversion is written before it replaces the HDF5 file (default: beside it). A CloudHub's logs
# are in S3, where it may not rename or delete, so it converts on its own disk and copies the result in.
scratch_dir: Optional[Path] = None


class ConversionError(Exception):
    pass


def temp_h5_path(h5_path: Path):
    directory = scratch_dir if scratch_dir is not None else h5_path.parent
    return Path(directory, h5_path.name + '.part')


def output_tail(output: str, lines=5):
    return '\n'.join(output.strip().splitlines()[-lines:])


def convert_goby_to_h5(goby_path: Union[str, Path], h5_path: Union[str, Path], chunk_length=HDF5_CHUNK_LENGTH) -> int:
    '''Converts a .goby log to HDF5, replacing h5_path only once the new file is complete.

    Returns the size of the .goby file that was converted. Raises ConversionError if goby log convert fails or
    writes no data.
    '''
    goby_path = Path(goby_path)
    h5_path = Path(h5_path)
    temp_path = temp_h5_path(h5_path)

    with conversion_lock:
        try:
            source_size = goby_path.stat().st_size
        except FileNotFoundError:
            raise ConversionError(f'{goby_path.name} not found')

        cmd = ['nice', '-n', '10', GOBY, 'log', 'convert',
               '--input_file', str(goby_path), '--output_file', str(temp_path),
               '--format', 'HDF5', '--hdf5_chunk_length', str(chunk_length)]
        l.info(' '.join(cmd))

        try:
            temp_path.unlink(missing_ok=True)

            try:
                result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors='replace')
            except OSError as e:
                raise ConversionError(f'Could not run goby log convert: {e}')

            if result.returncode != 0:
                raise ConversionError(f'goby log convert failed on {goby_path.name} (exit code {result.returncode}):\n{output_tail(result.stdout)}')

            if not temp_path.is_file() or temp_path.stat().st_size == 0:
                raise ConversionError(f'goby log convert wrote no HDF5 file for {goby_path.name}:\n{output_tail(result.stdout)}')

            try:
                with h5py.File(temp_path, 'r+') as h5_file:
                    if len(h5_file.keys()) == 0:
                        raise ConversionError(f'{goby_path.name} has no entries that could be converted')
                    h5_file.attrs[SOURCE_SIZE_ATTR] = source_size
            except OSError as e:
                raise ConversionError(f'goby log convert wrote an unreadable HDF5 file for {goby_path.name}: {e}')

            try:
                shutil.move(temp_path, h5_path)
            except OSError as e:
                raise ConversionError(f'Could not write {h5_path}: {e}')
        finally:
            temp_path.unlink(missing_ok=True)

    return source_size


def read_source_size(h5_path: Path) -> Optional[int]:
    '''The .goby size an HDF5 file was converted from, if it was converted by convert_goby_to_h5'''
    try:
        with h5py.File(h5_path, 'r') as h5_file:
            value = h5_file.attrs.get(SOURCE_SIZE_ATTR)
            return None if value is None else int(value)
    except OSError:
        return None


@dataclass
class ConversionRecord:
    source_size: Optional[int]
    '''Size of the .goby file at the last conversion attempt (None if unknown)'''

    attempted_at: float
    '''UNIX time of the last conversion attempt'''

    error: Optional[str] = None
    '''Why the last attempt failed, or None if it succeeded'''


def reconversion_due(goby_size: int, h5_exists: bool, record: Optional[ConversionRecord], now: float, min_interval: float) -> bool:
    '''Whether a minimal log should be converted (again) now'''
    if goby_size == 0:
        return False

    if record is None:
        return True

    if record.source_size == goby_size and (h5_exists or record.error is not None):
        return False

    if not h5_exists and record.error is None:
        return True

    return now - record.attempted_at >= min_interval


class MinimalLogConverter:
    '''Converts the minimal logs in a directory to HDF5 as they arrive and grow, on its own thread'''

    def __init__(self, minimal_dir: Union[str, Path], min_interval: float = DEFAULT_MINIMAL_CONVERSION_INTERVAL,
                 scan_interval: float = DEFAULT_MINIMAL_SCAN_INTERVAL, clock: Callable[[], float] = time.time,
                 convert: Callable[[Path, Path], int] = convert_goby_to_h5) -> None:
        self.minimal_dir = Path(minimal_dir)
        self.min_interval = min_interval
        self.scan_interval = scan_interval
        self.clock = clock
        self.convert = convert
        self.records: Dict[str, ConversionRecord] = {}
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def start(self):
        if self._thread is None:
            self._thread = threading.Thread(target=self._run, name='MinimalLogConverter', daemon=True)
            self._thread.start()

    def wake(self):
        self._wake.set()

    def error(self, stem: str) -> Optional[str]:
        with self._lock:
            record = self.records.get(stem)
            return None if record is None else record.error

    def _record_for(self, stem: str, h5_path: Path) -> Optional[ConversionRecord]:
        record = self.records.get(stem)
        if record is None and h5_path.is_file():
            record = ConversionRecord(source_size=read_source_size(h5_path), attempted_at=h5_path.stat().st_mtime)
            self.records[stem] = record
        return record

    def due_logs(self) -> List[Path]:
        '''The minimal .goby files due for conversion, most recently written first'''
        now = self.clock()
        due = []

        for goby_path in self.minimal_dir.glob(f'*{MINIMAL_SUFFIX}.goby'):
            name = parse_log_name(goby_path.stem)
            if name is None or not name.minimal:
                continue

            try:
                stat = goby_path.stat()
            except FileNotFoundError:
                continue

            h5_path = goby_path.with_suffix('.h5')
            with self._lock:
                record = self._record_for(goby_path.stem, h5_path)

            if reconversion_due(stat.st_size, h5_path.is_file(), record, now, self.min_interval):
                due.append((stat.st_mtime, goby_path))

        due.sort(reverse=True)
        return [path for _, path in due]

    def convert_next(self) -> bool:
        '''Converts the first log that is due, returning False if none was'''
        due = self.due_logs()
        if not due:
            return False

        goby_path = due[0]
        attempted_at = self.clock()
        try:
            size = self.convert(goby_path, goby_path.with_suffix('.h5'))
            record = ConversionRecord(source_size=size, attempted_at=attempted_at)
        except ConversionError as e:
            l.error(str(e))
            try:
                size = goby_path.stat().st_size
            except FileNotFoundError:
                size = None
            record = ConversionRecord(source_size=size, attempted_at=attempted_at, error=str(e))

        with self._lock:
            self.records[goby_path.stem] = record

        return True

    def _run(self):
        while True:
            try:
                while self.convert_next():
                    pass
            except Exception:
                l.exception('Minimal log conversion failed')

            self._wake.wait(self.scan_interval)
            self._wake.clear()


class LogConversionManager:
    '''Converts logs on request, one after another on a thread'''

    def __init__(self, paths_for_log: Callable[[str], Tuple[Path, Path]]) -> None:
        self.paths_for_log = paths_for_log
        self._queue: List[str] = []
        self._errors: Dict[str, str] = {}
        self._lock = threading.Lock()
        self._thread: Optional[threading.Thread] = None

    def addLogName(self, logName: str):
        with self._lock:
            if logName not in self._queue:
                self._queue.append(logName)

            if self._thread is None:
                self._thread = threading.Thread(target=self._work, name='LogConversionManager', daemon=True)
                self._thread.start()

    def error(self, logName: str) -> Optional[str]:
        with self._lock:
            return self._errors.get(logName)

    def popError(self, logName: str) -> Optional[str]:
        with self._lock:
            return self._errors.pop(logName, None)

    def _work(self):
        while True:
            with self._lock:
                if not self._queue:
                    self._thread = None
                    return
                logName = self._queue[0]

            try:
                goby_path, h5_path = self.paths_for_log(logName)
                if not h5_path.is_file():
                    convert_goby_to_h5(goby_path, h5_path)
            except (ConversionError, ValueError) as e:
                l.error(str(e))
                with self._lock:
                    self._errors[logName] = str(e)

            with self._lock:
                self._queue.remove(logName)
