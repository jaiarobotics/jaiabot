import csv
import json
import logging
import math
import os
import re
import shutil
import subprocess
import tempfile
import threading
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from .log_conversion import GOBY, HDF5_CHUNK_LENGTH, conversion_lock, output_tail

l = logging.getLogger('log_export')

DESCRIPTOR_GROUP = 'goby::log::ProtobufFileDescriptor'

FORMATS = {
    'HDF5': ('h5', 'application/x-hdf'),
    'CSV': ('zip', 'application/zip'),
    'GOBY': ('goby', 'application/octet-stream'),
}

REGEX_SPECIAL_CHARACTERS = set('\\^$.|?*+()[]{}')


class ExportError(Exception):
    pass


def regex_escape(text: str) -> str:
    '''Escapes text to match itself literally in goby's (ECMAScript) regexes'''
    return ''.join('\\' + c if c in REGEX_SPECIAL_CHARACTERS else c for c in text)


def text_format_string(text: str) -> str:
    '''Quotes text as a Protobuf TextFormat string'''
    return '"' + text.replace('\\', '\\\\').replace('"', '\\"') + '"'


def parse_summary_output(output: str) -> dict:
    '''Parses the output of goby log summary --format JSON, which may be preceded by warnings'''
    match = re.search(r'^\{', output, re.MULTILINE)
    if match is None:
        raise ExportError(f'goby log summary gave no JSON:\n{output_tail(output)}')
    return json.loads(output[match.start():])


def streams_from_summary(summary: dict) -> dict:
    '''Merges the summary's streams by group and type (an export rule cannot select a scheme), leaving out the
    Protobuf descriptors, which goby log convert copies into every .goby extract by itself'''
    merged: Dict[Tuple[str, str], dict] = {}
    overhead_bytes = 0

    for stream in summary.get('streams', []):
        if stream['group'] == DESCRIPTOR_GROUP:
            overhead_bytes += stream['bytes']
            continue

        key = (stream['group'], stream['type'])
        entry = merged.get(key)
        if entry is None:
            entry = merged[key] = {
                'group': stream['group'],
                'type': stream['type'],
                'schemes': [],
                'entries': 0,
                'bytes': 0,
                'firstUtime': stream['first_utime'],
                'lastUtime': stream['last_utime'],
            }

        entry['schemes'].append(stream.get('scheme_name', str(stream['scheme'])))
        entry['entries'] += stream['entries']
        entry['bytes'] += stream['bytes']
        entry['firstUtime'] = min(entry['firstUtime'], stream['first_utime'])
        entry['lastUtime'] = max(entry['lastUtime'], stream['last_utime'])

    streams = sorted(merged.values(), key=lambda s: (s['group'], s['type']))
    for stream in streams:
        duration = (stream['lastUtime'] - stream['firstUtime']) / 1e6
        stream['rate'] = stream['entries'] / duration if duration > 0 else 0

    return {
        'bytes': summary.get('bytes', 0),
        'fileBytes': summary.get('file_bytes', 0),
        'entries': summary.get('entries', 0),
        'firstUtime': summary.get('first_utime'),
        'lastUtime': summary.get('last_utime'),
        'overheadBytes': overhead_bytes,
        'streams': streams,
    }


class StreamSummaryCache:
    '''Runs goby log summary on a .goby file, caching the result until the file changes'''

    def __init__(self) -> None:
        self._cache: Dict[str, Tuple[tuple, dict]] = {}
        self._lock = threading.Lock()

    def streams(self, goby_path: Path) -> dict:
        try:
            stat = goby_path.stat()
        except FileNotFoundError:
            raise ExportError(f'{goby_path.name} not found')

        key = (stat.st_size, stat.st_mtime_ns)
        with self._lock:
            cached = self._cache.get(str(goby_path))
        if cached is not None and cached[0] == key:
            return cached[1]

        cmd = [GOBY, 'log', 'summary', '--format', 'JSON', '--input_file', str(goby_path)]
        try:
            result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors='replace')
        except OSError as e:
            raise ExportError(f'Could not run goby log summary: {e}')

        if result.returncode != 0:
            raise ExportError(f'goby log summary failed on {goby_path.name} (exit code {result.returncode}):\n{output_tail(result.stdout)}')

        streams = streams_from_summary(parse_summary_output(result.stdout))

        with self._lock:
            self._cache[str(goby_path)] = (key, streams)
        return streams


def convert_arguments(streams: List[Tuple[str, str]], max_frequency: Optional[float]) -> List[str]:
    '''goby log convert arguments that keep only the given (group, type) streams'''
    if not streams:
        raise ExportError('No streams selected')

    if max_frequency is not None and not (max_frequency > 0 and math.isfinite(max_frequency)):
        raise ExportError(f'Invalid maximum rate: {max_frequency}')

    arguments = ['--default_action', 'OMIT']
    for group, type in streams:
        rule = f'group_regex: {text_format_string("^" + regex_escape(group) + "$")} ' \
               f'type_regex: {text_format_string("^" + regex_escape(type) + "$")}'
        if max_frequency is not None:
            rule += f' max_frequency: {max_frequency!r}'
        arguments += ['--rule', rule]

    return arguments


def _flatten(value, prefix: str, row: dict):
    if isinstance(value, dict):
        for key, child in value.items():
            _flatten(child, f'{prefix}.{key}' if prefix else key, row)
    elif isinstance(value, list):
        row[prefix] = json.dumps(value)
    else:
        row[prefix] = value


def _csv_filename(group: str, type: str, used: set):
    base = re.sub(r'[^A-Za-z0-9_.\-]+', '_', f'{group}__{type}')
    name = base + '.csv'
    index = 2
    while name in used:
        name = f'{base}_{index}.csv'
        index += 1
    used.add(name)
    return name


LEADING_CSV_COLUMNS = ['_utime_', '_strtime_', '_scheme_']
OMITTED_CSV_COLUMNS = {'_group_', '_type_'}


def json_lines_to_csv_zip(json_path: Path, zip_path: Path, work_dir: Path):
    '''Writes one CSV per stream from goby log convert's JSON output, zipped'''
    columns: Dict[Tuple[str, str], dict] = {}

    with open(json_path) as json_file:
        for line in json_file:
            if not line.strip():
                continue
            entry = json.loads(line)
            row = {}
            _flatten(entry, '', row)
            stream_columns = columns.setdefault((entry.get('_group_', ''), entry.get('_type_', '')), {})
            for column in row:
                stream_columns.setdefault(column, None)

    used_names = set()
    writers = {}
    files = []
    try:
        for (group, type), stream_columns in columns.items():
            fieldnames = [c for c in LEADING_CSV_COLUMNS if c in stream_columns] + \
                sorted(c for c in stream_columns if c not in LEADING_CSV_COLUMNS and c not in OMITTED_CSV_COLUMNS)
            csv_path = work_dir / _csv_filename(group, type, used_names)
            csv_file = open(csv_path, 'w', newline='')
            files.append((csv_file, csv_path))
            writer = csv.DictWriter(csv_file, fieldnames=fieldnames, extrasaction='ignore')
            writer.writeheader()
            writers[(group, type)] = writer

        with open(json_path) as json_file:
            for line in json_file:
                if not line.strip():
                    continue
                entry = json.loads(line)
                row = {}
                _flatten(entry, '', row)
                writers[(entry.get('_group_', ''), entry.get('_type_', ''))].writerow(row)
    finally:
        for csv_file, _ in files:
            csv_file.close()

    with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_DEFLATED) as zip_file:
        for _, csv_path in files:
            zip_file.write(csv_path, arcname=csv_path.name)
            csv_path.unlink()


@dataclass
class Extract:
    path: Path
    '''The extract file, inside work_dir'''

    work_dir: Path
    '''Temporary directory to remove once the extract has been sent'''

    filename: str
    mimetype: str

    def cleanup(self):
        shutil.rmtree(self.work_dir, ignore_errors=True)


def build_extract(goby_path: Path, streams: List[Tuple[str, str]], max_frequency: Optional[float], format: str,
                  temp_dir: Optional[Path] = None) -> Extract:
    '''Builds an extract of a .goby log with goby log convert.  The caller sends it and then calls cleanup().'''
    if format not in FORMATS:
        raise ExportError(f'Unknown format: {format}')

    if not goby_path.is_file():
        raise ExportError(f'{goby_path.name} not found')

    arguments = convert_arguments(streams, max_frequency)
    extension, mimetype = FORMATS[format]
    work_dir = Path(tempfile.mkdtemp(prefix='.jdv-export-', dir=temp_dir))
    output_name = f'{goby_path.stem}_subset.{extension}'

    try:
        convert_format = 'JSON' if format == 'CSV' else format
        convert_output = work_dir / (f'{goby_path.stem}_subset.json' if format == 'CSV' else output_name)

        cmd = ['nice', '-n', '10', GOBY, 'log', 'convert',
               '--input_file', str(goby_path), '--output_file', str(convert_output),
               '--format', convert_format] + arguments
        if format == 'HDF5':
            cmd += ['--hdf5_chunk_length', str(HDF5_CHUNK_LENGTH)]

        l.info(' '.join(cmd))
        with conversion_lock:
            try:
                result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors='replace')
            except OSError as e:
                raise ExportError(f'Could not run goby log convert: {e}')

        if result.returncode != 0:
            raise ExportError(f'goby log convert failed on {goby_path.name} (exit code {result.returncode}):\n{output_tail(result.stdout)}')

        if not convert_output.is_file():
            raise ExportError(f'goby log convert wrote no output for {goby_path.name}:\n{output_tail(result.stdout)}')

        if format == 'CSV':
            output_path = work_dir / output_name
            json_lines_to_csv_zip(convert_output, output_path, work_dir)
            convert_output.unlink()
        else:
            output_path = convert_output

        return Extract(path=output_path, work_dir=work_dir, filename=output_name, mimetype=mimetype)

    except BaseException:
        shutil.rmtree(work_dir, ignore_errors=True)
        raise
