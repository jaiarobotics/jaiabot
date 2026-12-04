#!/usr/bin/env python3

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import h5py
import pytest

from pyjaia.jaialog_store import JaialogStore
from pyjaia.jaialog_store import log_conversion
from pyjaia.jaialog_store.log_conversion import (ConversionError, ConversionRecord, MinimalLogConverter,
                                                 reconversion_due)
from pyjaia.jaialog_store.log_export import (convert_arguments, parse_summary_output, regex_escape,
                                             streams_from_summary, ExportError)
from pyjaia.jaialog_store.log_names import pair_logs, parse_log_name, check_safe_log_name


FULL = 'bot1_fleet8_20261008T120000'
MINIMAL = FULL + '_minimal'
INTERVAL = 300

# A real .goby log for the tests that run goby (3.8 or later); they are skipped without one
REAL_LOG = os.environ.get('JAIA_TEST_GOBY_LOG')


def write_h5(path: Path, source_size=None):
    with h5py.File(path, 'w') as f:
        f.create_group('goby::health::report')
        if source_size is not None:
            f.attrs[log_conversion.SOURCE_SIZE_ATTR] = source_size


# Log names and pairing

def test_parse_log_names():
    full = parse_log_name(FULL)
    minimal = parse_log_name(MINIMAL)

    assert (full.bot, full.fleet, full.time, full.minimal) == ('bot1', 'fleet8', '20261008T120000', False)
    assert minimal.minimal
    assert minimal.mission_key == full.mission_key == FULL
    assert minimal.stem == MINIMAL

    assert parse_log_name('bot1_fleet8_20261008T120000_subset') is None
    assert parse_log_name('notalog') is None


def test_pair_minimal_with_full():
    pairs = pair_logs([FULL, MINIMAL])
    assert pairs == {FULL: MINIMAL, MINIMAL: FULL}


def test_minimal_without_full():
    assert pair_logs([MINIMAL]) == {MINIMAL: None}


def test_full_without_minimal():
    other_minimal = 'bot1_fleet8_20261008T130000_minimal'
    assert pair_logs([FULL, other_minimal]) == {FULL: None, other_minimal: None}


def test_pairs_need_same_bot_and_fleet():
    assert pair_logs([FULL, 'bot2_fleet8_20261008T120000_minimal']) == \
        {FULL: None, 'bot2_fleet8_20261008T120000_minimal': None}


def test_unsafe_log_names_rejected():
    for name in ['../etc/passwd', 'a/b', '..', '']:
        with pytest.raises(ValueError):
            check_safe_log_name(name)
    check_safe_log_name(MINIMAL)


# The reconversion decision

def test_new_log_converts_at_once():
    assert reconversion_due(1000, False, None, now=0, min_interval=INTERVAL)


def test_empty_log_waits():
    assert not reconversion_due(0, False, None, now=0, min_interval=INTERVAL)


def test_unchanged_log_not_reconverted():
    record = ConversionRecord(source_size=1000, attempted_at=0)
    assert not reconversion_due(1000, True, record, now=10 * INTERVAL, min_interval=INTERVAL)


def test_grown_log_waits_for_interval():
    record = ConversionRecord(source_size=1000, attempted_at=100)
    assert not reconversion_due(2000, True, record, now=100 + INTERVAL - 1, min_interval=INTERVAL)
    assert reconversion_due(2000, True, record, now=100 + INTERVAL, min_interval=INTERVAL)


def test_failed_conversion_not_retried_until_grown():
    record = ConversionRecord(source_size=1000, attempted_at=0, error='bad')
    assert not reconversion_due(1000, False, record, now=10 * INTERVAL, min_interval=INTERVAL)
    assert not reconversion_due(2000, False, record, now=INTERVAL - 1, min_interval=INTERVAL)
    assert reconversion_due(2000, False, record, now=INTERVAL, min_interval=INTERVAL)


def test_deleted_h5_converted_again_at_once():
    record = ConversionRecord(source_size=1000, attempted_at=0)
    assert reconversion_due(1000, False, record, now=1, min_interval=INTERVAL)


def test_unknown_source_size_waits_for_interval():
    record = ConversionRecord(source_size=None, attempted_at=0)
    assert not reconversion_due(1000, True, record, now=INTERVAL - 1, min_interval=INTERVAL)
    assert reconversion_due(1000, True, record, now=INTERVAL, min_interval=INTERVAL)


# The minimal log converter, with a fake conversion

class FakeClock:
    def __init__(self):
        self.now = 1_000_000.0

    def __call__(self):
        return self.now


class FakeConverter:
    def __init__(self):
        self.calls = []
        self.fail = False

    def __call__(self, goby_path: Path, h5_path: Path):
        self.calls.append(goby_path.name)
        if self.fail:
            raise ConversionError('goby log convert failed')
        size = goby_path.stat().st_size
        write_h5(h5_path, size)
        return size


@pytest.fixture
def minimal_dir(tmp_path):
    path = tmp_path / 'bot_minimal'
    path.mkdir()
    return path


def make_converter(minimal_dir):
    clock = FakeClock()
    convert = FakeConverter()
    return MinimalLogConverter(minimal_dir, min_interval=INTERVAL, clock=clock, convert=convert), clock, convert


def grow(path: Path, n=100):
    with open(path, 'ab') as f:
        f.write(b'x' * n)


def test_converter_follows_a_growing_log(minimal_dir):
    converter, clock, convert = make_converter(minimal_dir)
    goby = minimal_dir / f'{MINIMAL}.goby'
    grow(goby)

    assert converter.convert_next()
    assert (minimal_dir / f'{MINIMAL}.h5').is_file()
    assert not converter.convert_next()

    grow(goby)
    clock.now += INTERVAL - 1
    assert not converter.convert_next()

    clock.now += 1
    assert converter.convert_next()
    assert convert.calls == [f'{MINIMAL}.goby'] * 2


def test_converter_records_failure(minimal_dir):
    converter, clock, convert = make_converter(minimal_dir)
    goby = minimal_dir / f'{MINIMAL}.goby'
    grow(goby)
    convert.fail = True

    assert converter.convert_next()
    assert converter.error(MINIMAL) == 'goby log convert failed'

    clock.now += 10 * INTERVAL
    assert not converter.convert_next()

    convert.fail = False
    grow(goby)
    assert converter.convert_next()
    assert converter.error(MINIMAL) is None


def test_converter_trusts_existing_h5_after_restart(minimal_dir):
    goby = minimal_dir / f'{MINIMAL}.goby'
    grow(goby)
    write_h5(minimal_dir / f'{MINIMAL}.h5', goby.stat().st_size)

    converter, clock, convert = make_converter(minimal_dir)
    assert not converter.convert_next()
    assert convert.calls == []


def test_converter_takes_newest_log_first_and_ignores_others(minimal_dir):
    older = minimal_dir / 'bot1_fleet8_20261008T110000_minimal.goby'
    newer = minimal_dir / 'bot2_fleet8_20261008T120000_minimal.goby'
    grow(older)
    grow(newer)
    os.utime(older, (1, 1))
    grow(minimal_dir / 'notes.goby')
    grow(minimal_dir / f'{FULL}.goby')

    converter, clock, convert = make_converter(minimal_dir)
    assert [p.name for p in converter.due_logs()] == [newer.name, older.name]


# The log store

@pytest.fixture
def store(tmp_path):
    return JaialogStore(tmp_path / 'bot_offload', tmp_path / 'bot_minimal')


def test_store_lists_minimal_logs_with_their_pairs(store):
    offload = Path(store.LOG_DIR)
    minimal = Path(store.MINIMAL_LOG_DIR)
    lone_minimal = 'bot2_fleet8_20261008T130000_minimal'
    lone_full = 'bot3_fleet8_20261008T140000'

    grow(offload / f'{FULL}.goby')
    grow(minimal / f'{MINIMAL}.goby')
    write_h5(minimal / f'{MINIMAL}.h5', 100)
    grow(minimal / f'{lone_minimal}.goby')
    grow(offload / f'{lone_full}.goby')
    grow(minimal / f'{MINIMAL}.h5.part')

    logs = {log.filename: log for log in store.getLogs().logs}

    assert set(logs) == {FULL, MINIMAL, lone_minimal, lone_full}
    assert logs[MINIMAL].minimal and not logs[FULL].minimal
    assert logs[MINIMAL].pairedLog == FULL
    assert logs[FULL].pairedLog == MINIMAL
    assert logs[lone_minimal].pairedLog is None
    assert logs[lone_full].pairedLog is None
    assert logs[MINIMAL].h5Available and not logs[FULL].h5Available


def test_store_resolves_minimal_logs_to_their_directory(store):
    assert store.pathsForLog(MINIMAL)[1] == Path(store.MINIMAL_LOG_DIR, f'{MINIMAL}.h5')
    assert store.pathsForLog(FULL)[0] == Path(store.LOG_DIR, f'{FULL}.goby')
    with pytest.raises(ValueError):
        store.pathsForLog('../bot_minimal/' + MINIMAL)


def test_convert_if_needed_reports_failure_then_retries(store, monkeypatch):
    grow(Path(store.LOG_DIR) / f'{FULL}.goby')

    def failing_convert(goby_path, h5_path, chunk_length=None):
        raise ConversionError('no entries')

    monkeypatch.setattr(log_conversion, 'convert_goby_to_h5', failing_convert)
    assert store.convertIfNeeded([FULL]) == {'done': False, 'errors': {}}
    store.log_conversion_manager._thread.join(5)

    assert store.getLogs().logs[0].conversionError == 'no entries'
    assert store.convertIfNeeded([FULL]) == {'done': False, 'errors': {FULL: 'no entries'}}
    assert store.convertIfNeeded([FULL]) == {'done': False, 'errors': {}}


STUB_GOBY = '''import sys, h5py
out = sys.argv[sys.argv.index('--output_file') + 1]
with h5py.File(out, 'w') as f:
    f.create_group('goby::health::report')
'''


@pytest.fixture
def stub_goby(tmp_path, monkeypatch):
    stub = tmp_path / 'goby'
    stub.write_text(f'#!{sys.executable}\n' + STUB_GOBY)
    stub.chmod(0o755)
    monkeypatch.setattr(log_conversion, 'GOBY', str(stub))


def test_a_cloudhub_converts_on_its_own_disk_and_never_renames_or_deletes_in_s3(tmp_path, stub_goby, monkeypatch):
    s3 = tmp_path / 's3'
    store = JaialogStore(s3 / 'bot_offload', s3 / 'bot_offload' / 'bot_minimal', scratch_dir=tmp_path / 'local')
    (tmp_path / 'local').mkdir()

    # as s3fs on a CloudHub, whose role has no s3:DeleteObject
    real_rename, real_unlink = os.rename, os.unlink

    def rename(src, dst, *args, **kwargs):
        if str(s3) in str(src):
            raise PermissionError(1, 'Operation not permitted', str(src))
        if str(s3) in str(dst):
            raise OSError(18, 'Invalid cross-device link', str(dst))
        return real_rename(src, dst, *args, **kwargs)

    def unlink(path, *args, **kwargs):
        if str(s3) in str(path):
            raise PermissionError(1, 'Operation not permitted', str(path))
        return real_unlink(path, *args, **kwargs)

    monkeypatch.setattr(os, 'rename', rename)
    monkeypatch.setattr(os, 'replace', rename)
    monkeypatch.setattr(os, 'unlink', unlink)

    for log in (FULL, MINIMAL):
        goby_path, h5_path = store.pathsForLog(log)
        grow(goby_path)
        assert log_conversion.convert_goby_to_h5(goby_path, h5_path) == goby_path.stat().st_size
        assert log_conversion.read_source_size(h5_path) == goby_path.stat().st_size
        assert sorted(p.name for p in h5_path.parent.iterdir() if p.is_file()) == [goby_path.name, h5_path.name]
    assert list((tmp_path / 'local').iterdir()) == []


def test_a_conversion_that_cannot_be_written_is_a_conversion_error(store, stub_goby, monkeypatch):
    goby_path, h5_path = store.pathsForLog(MINIMAL)
    grow(goby_path)

    def refuse(src, dst):
        raise PermissionError(1, 'Operation not permitted', str(dst))

    monkeypatch.setattr(log_conversion.shutil, 'move', refuse)
    with pytest.raises(ConversionError, match='Could not write'):
        log_conversion.convert_goby_to_h5(goby_path, h5_path)
    assert not log_conversion.temp_h5_path(h5_path).exists()


def test_convert_if_needed_missing_log(store):
    assert store.convertIfNeeded([MINIMAL]) == {'done': False, 'errors': {MINIMAL: f'{MINIMAL}.goby not found'}}


def test_delete_minimal_log(store):
    minimal = Path(store.MINIMAL_LOG_DIR)
    grow(minimal / f'{MINIMAL}.goby')
    write_h5(minimal / f'{MINIMAL}.h5')
    grow(Path(store.LOG_DIR) / f'{FULL}.goby')

    store.deleteLog(MINIMAL)
    assert list(minimal.iterdir()) == []
    assert (Path(store.LOG_DIR) / f'{FULL}.goby').exists()


# Building extracts

def test_regex_escape():
    for text in ['jaiabot::bot_status;22', 'goby.middleware.protobuf.gpsd.TimePositionVelocity', 'a(b)[c]{d}^$|?*+\\']:
        assert re.fullmatch(regex_escape(text), text)
    assert regex_escape('a.b') == 'a\\.b'


def test_convert_arguments():
    arguments = convert_arguments([('jaiabot::bot_status;22', 'jaiabot.protobuf.BotStatus')], 0.5)
    assert arguments == ['--default_action', 'OMIT', '--rule',
                         'group_regex: "^jaiabot::bot_status;22$" '
                         'type_regex: "^jaiabot\\\\.protobuf\\\\.BotStatus$" max_frequency: 0.5']

    assert 'max_frequency' not in convert_arguments([('g', 't')], None)[-1]

    with pytest.raises(ExportError):
        convert_arguments([], None)
    with pytest.raises(ExportError):
        convert_arguments([('g', 't')], 0)


def test_summary_parsing_merges_schemes_and_skips_descriptors():
    output = '''goby log [time]: (Warning): something odd
{
  "bytes": 300, "entries": 5, "file_bytes": 400, "first_utime": 0, "last_utime": 10000000,
  "streams": [
    {"group": "jaiabot::bot_status;22", "type": "jaiabot.protobuf.BotStatus", "scheme": 1, "scheme_name": "PROTOBUF",
     "entries": 2, "bytes": 100, "first_utime": 0, "last_utime": 10000000},
    {"group": "jaiabot::bot_status;22", "type": "jaiabot.protobuf.BotStatus", "scheme": 2, "scheme_name": "DCCL",
     "entries": 2, "bytes": 50, "first_utime": 1000000, "last_utime": 9000000},
    {"group": "goby::log::ProtobufFileDescriptor", "type": "google.protobuf.FileDescriptorProto", "scheme": 1,
     "entries": 1, "bytes": 150, "first_utime": 0, "last_utime": 0}
  ]
}
'''
    streams = streams_from_summary(parse_summary_output(output))

    assert streams['overheadBytes'] == 150
    assert len(streams['streams']) == 1
    stream = streams['streams'][0]
    assert (stream['entries'], stream['bytes'], stream['schemes']) == (4, 150, ['PROTOBUF', 'DCCL'])
    assert stream['rate'] == pytest.approx(0.4)


# Against a real log, with goby 3.8 or later

@pytest.fixture
def real_store(tmp_path):
    if REAL_LOG is None or shutil.which('goby') is None:
        pytest.skip('Set JAIA_TEST_GOBY_LOG to a real .goby log (and put goby 3.8 on the PATH)')

    store = JaialogStore(tmp_path / 'bot_offload', tmp_path / 'bot_minimal')
    shutil.copy(REAL_LOG, Path(store.LOG_DIR, f'{FULL}.goby'))
    return store


def test_real_conversion_is_chunked_and_marked(real_store):
    goby_path, h5_path = real_store.pathsForLog(FULL)
    size = log_conversion.convert_goby_to_h5(goby_path, h5_path)

    assert size == goby_path.stat().st_size
    assert log_conversion.read_source_size(h5_path) == size
    assert not log_conversion.temp_h5_path(h5_path).exists()

    with h5py.File(h5_path) as f:
        chunked = []
        f.visititems(lambda name, obj: chunked.append(obj.chunks) if isinstance(obj, h5py.Dataset) else None)
        assert any(c is not None for c in chunked)


def test_real_conversion_of_junk_fails(real_store):
    goby_path, h5_path = real_store.pathsForLog(FULL)
    goby_path.write_bytes(b'not a goby log' * 100)

    with pytest.raises(ConversionError):
        log_conversion.convert_goby_to_h5(goby_path, h5_path)
    assert not h5_path.exists()
    assert not log_conversion.temp_h5_path(h5_path).exists()


def test_real_streams_and_extracts(real_store, tmp_path):
    streams = real_store.getStreams(FULL)
    by_group = {s['group']: s for s in streams['streams']}
    status = next(s for s in streams['streams'] if s['group'].startswith('jaiabot::bot_status'))
    selection = [(status['group'], status['type'])]

    goby_extract = real_store.buildExtract(FULL, selection, 0.1, 'GOBY')
    try:
        result = subprocess.run(['goby', 'log', 'summary', '--format', 'JSON', str(goby_extract.path)],
                                stdout=subprocess.PIPE, text=True, check=True)
        extract_streams = streams_from_summary(parse_summary_output(result.stdout))['streams']
        assert [(s['group'], s['type']) for s in extract_streams] == selection
        duration = (status['lastUtime'] - status['firstUtime']) / 1e6
        assert extract_streams[0]['entries'] <= len(status['schemes']) * (duration * 0.1 + 1)
    finally:
        goby_extract.cleanup()
    assert not goby_extract.work_dir.exists()

    h5_extract = real_store.buildExtract(FULL, selection, None, 'HDF5')
    try:
        with h5py.File(h5_extract.path) as f:
            assert list(f.keys()) == [status['group']]
    finally:
        h5_extract.cleanup()

    csv_extract = real_store.buildExtract(FULL, selection, None, 'CSV')
    try:
        import zipfile
        with zipfile.ZipFile(csv_extract.path) as z:
            names = z.namelist()
            assert len(names) == 1 and names[0].endswith('.csv')
            header = z.read(names[0]).decode().splitlines()[0]
            assert header.startswith('_utime_,_strtime_,_scheme_')
    finally:
        csv_extract.cleanup()
