"""PAM audio recordings copied to the hub, listed and downloaded from JDV."""

import json
import os
import re
import zipfile
from typing import Dict, Iterator, List

RECORDING = re.compile(r'^bot\d+/[A-Za-z0-9_.-]+\.wav$')
CHUNK_BYTES = 1 << 20


def list_recordings(audio_dir: str) -> List[Dict]:
    recordings = []
    try:
        bot_dirs = sorted(d for d in os.listdir(audio_dir) if re.match(r'^bot\d+$', d))
    except OSError:
        return recordings

    for bot_dir in bot_dirs:
        directory = os.path.join(audio_dir, bot_dir)
        for name in sorted(os.listdir(directory)):
            if not name.endswith('.json'):
                continue
            wav = name[:-len('.json')] + '.wav'
            try:
                with open(os.path.join(directory, name)) as f:
                    details = json.load(f)
                size = os.path.getsize(os.path.join(directory, wav))
            except (OSError, ValueError):
                continue
            recordings.append({
                'path': f'{bot_dir}/{wav}',
                'bot_id': details.get('bot_id'),
                'fleet_id': details.get('fleet_id'),
                'start_time': details.get('start_time'),
                'duration': details.get('duration_sec'),
                'size': size,
                'mission_name': details.get('mission_name'),
                'start_position': details.get('start_position'),
            })
    return recordings


def resolve(audio_dir: str, path: str) -> str:
    """The full path of a recording named by list_recordings, refusing anything else."""
    if not RECORDING.match(path):
        raise ValueError(f'Not a PAM audio recording: {path}')
    full = os.path.join(audio_dir, path)
    if not os.path.isfile(full):
        raise FileNotFoundError(f'No such recording on the hub: {path}')
    return full


class _Stream:
    """A write-only file whose contents are taken out as they are written."""

    def __init__(self):
        self.data = bytearray()

    def write(self, data):
        self.data += data
        return len(data)

    def flush(self):
        pass

    def take(self) -> bytes:
        data = bytes(self.data)
        self.data.clear()
        return data


def zip_stream(audio_dir: str, paths: List[str]) -> Iterator[bytes]:
    """Each recording's WAV and details in a zip, streamed without holding the files in memory."""
    files = []
    for path in paths:
        wav = resolve(audio_dir, path)
        files.append((wav, path))
        details = wav[:-len('.wav')] + '.json'
        if os.path.isfile(details):
            files.append((details, path[:-len('.wav')] + '.json'))

    stream = _Stream()
    # WAV audio barely compresses, so the files are stored
    with zipfile.ZipFile(stream, 'w', zipfile.ZIP_STORED, allowZip64=True) as archive:
        for full, name in files:
            info = zipfile.ZipInfo.from_file(full, arcname=name)
            info.compress_type = zipfile.ZIP_STORED
            with open(full, 'rb') as source, archive.open(info, 'w', force_zip64=True) as target:
                while chunk := source.read(CHUNK_BYTES):
                    target.write(chunk)
                    yield stream.take()
    yield stream.take()
