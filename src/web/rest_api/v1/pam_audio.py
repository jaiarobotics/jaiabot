"""PAM audio recordings on a bot, listed and copied to the hub on request over the fleet Wi-Fi."""

import json
import logging
import os
import re
import shlex
import subprocess
import threading
from datetime import datetime
from typing import Callable, Dict, List, Optional

from jaiabot.messages.rest_api_pb2 import PamAudioRecording, PamAudioTransfer

l = logging.getLogger(__name__)

BOT_AUDIO_DIR = '/var/log/jaiabot/pam_audio'
HUB_AUDIO_DIR = '/var/log/jaiabot/bot_offload/pam_audio'
ARCHIVE = 'archive'
# The driver rewrites an open recording every few seconds
RECORDING_STALE_SEC = 60

SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5',
               '-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=3']
AUDIO_FILE = re.compile(r'^[A-Za-z0-9_.-]+\.wav$')
PERCENTAGE = re.compile(rb'(\d+)%')

# Runs on the bot with its audio directory as the argument; prints one JSON list
LIST_SCRIPT = r'''
import json, os, sys, time
audio_dir = sys.argv[1]
found = []
for sub, archived in (('', False), ('archive', True)):
    path = os.path.join(audio_dir, sub)
    try:
        names = os.listdir(path)
    except OSError:
        continue
    for name in names:
        if not name.endswith('.json'):
            continue
        try:
            with open(os.path.join(path, name)) as f:
                details = json.load(f)
            wav = os.stat(os.path.join(path, name[:-5] + '.wav'))
        except (OSError, ValueError):
            continue
        found.append({'details': details, 'size': wav.st_size, 'archived': archived,
                      'age': time.time() - wav.st_mtime})
json.dump(found, sys.stdout)
'''


class BotUnreachable(Exception):
    pass


class CopyFailed(Exception):
    """A copy that failed, with a message for the operator."""


# rsync exit codes
RSYNC_FILE_IO_ERROR = 11
RSYNC_PARTIAL_TRANSFER = (23, 24)


def copy_failure_message(bot_id: int, rsync_exit_code: int) -> str:
    if rsync_exit_code in RSYNC_PARTIAL_TRANSFER:
        return (f'Some of the chosen recordings are no longer on Bot {bot_id}. '
                'Nothing was moved off the bot; refresh the list and try again.')
    if rsync_exit_code == RSYNC_FILE_IO_ERROR:
        return (f'The hub could not save the recordings from Bot {bot_id}; check its free disk space. '
                'Nothing was moved off the bot.')
    return (f'Lost the connection to Bot {bot_id} during the copy. '
            'Nothing was moved off the bot; try again.')


class TransferInProgress(Exception):
    pass


class BotLink:
    """Runs commands on a bot and copies its files, over ssh or, in simulation, on this machine."""

    def __init__(self, address: Optional[str]):
        self.address = address

    @property
    def is_local(self):
        return self.address is None

    def _command(self, args: List[str]) -> List[str]:
        if self.is_local:
            return args
        return ['ssh', *SSH_OPTIONS, f'jaia@{self.address}', ' '.join(shlex.quote(a) for a in args)]

    def run(self, args: List[str], input: Optional[str] = None, timeout: float = 30) -> str:
        try:
            result = subprocess.run(self._command(args), input=input, capture_output=True,
                                    text=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            raise BotUnreachable(f'No answer from the bot within {timeout:g} s')
        if result.returncode != 0:
            raise BotUnreachable(result.stderr.strip() or f'exit code {result.returncode}')
        return result.stdout

    def rsync_source(self, directory: str) -> str:
        if self.is_local:
            return directory + '/'
        # rsync reads the colons of an IPv6 literal as its own host/path separator unless bracketed
        host = f'[{self.address}]' if ':' in self.address else self.address
        return f'jaia@{host}:{directory}/'

    def rsync_args(self) -> List[str]:
        if self.is_local:
            return []
        return ['-e', ' '.join(['ssh', *SSH_OPTIONS])]


def parse_time(value) -> Optional[int]:
    """Microseconds since the Unix epoch from the driver's ISO 8601 time."""
    if not value:
        return None
    return round(datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp() * 1e6)


def hub_dir(bot_id: int, hub_audio_dir: str = HUB_AUDIO_DIR) -> str:
    return os.path.join(hub_audio_dir, f'bot{bot_id}')


def list_recordings(link: BotLink, bot_id: int,
                    mission_name: Callable[[int, int], Optional[str]],
                    bot_audio_dir: str = BOT_AUDIO_DIR,
                    hub_audio_dir: str = HUB_AUDIO_DIR) -> List[PamAudioRecording]:
    found = json.loads(link.run(['python3', '-', bot_audio_dir], input=LIST_SCRIPT) or '[]')
    on_hub = hub_dir(bot_id, hub_audio_dir)

    recordings = []
    for entry in found:
        details = entry['details']
        audio_file = details.get('audio_file')
        if not audio_file or not AUDIO_FILE.match(audio_file):
            continue
        recording = PamAudioRecording(audio_file=audio_file, size=entry['size'])

        if entry['archived'] or os.path.exists(os.path.join(on_hub, audio_file)):
            recording.state = PamAudioRecording.ON_HUB
        elif details.get('end_reason') is None and entry['age'] < RECORDING_STALE_SEC:
            recording.state = PamAudioRecording.RECORDING
        else:
            recording.state = PamAudioRecording.ON_BOT

        start_time = parse_time(details.get('start_time'))
        if start_time is not None:
            recording.start_time = start_time
        if details.get('duration_sec') is not None:
            recording.duration = details['duration_sec']
        for field, key in ((recording.start_location, 'start_position'),
                           (recording.end_location, 'end_position')):
            position = details.get(key)
            if position:
                field.lat, field.lon = position['lat'], position['lon']
        if details.get('mission_command_time') is not None:
            name = mission_name(bot_id, int(details['mission_command_time']))
            if name:
                recording.mission_name = name
        recordings.append(recording)

    recordings.sort(key=lambda r: (r.start_time, r.audio_file))
    return recordings


class Transfers:
    """Copies recordings to the hub one bot at a time, as the Wi-Fi is shared with the normal offload."""

    def __init__(self, bot_audio_dir: str = BOT_AUDIO_DIR, hub_audio_dir: str = HUB_AUDIO_DIR):
        self.bot_audio_dir = bot_audio_dir
        self.hub_audio_dir = hub_audio_dir
        self._lock = threading.Lock()
        self._latest: Dict[int, PamAudioTransfer] = {}
        self._thread: Optional[threading.Thread] = None
        self._running_bot_id: Optional[int] = None

    def status(self, bot_id: int) -> Optional[PamAudioTransfer]:
        with self._lock:
            transfer = self._latest.get(bot_id)
            return PamAudioTransfer.FromString(transfer.SerializeToString()) if transfer else None

    def start(self, link: BotLink, bot_id: int, audio_files: List[str],
              mission_name: Callable[[int, int], Optional[str]] = lambda bot_id, time: None) -> PamAudioTransfer:
        for audio_file in audio_files:
            if not AUDIO_FILE.match(audio_file):
                raise ValueError(f'Not a PAM audio file name: {audio_file}')
        if not audio_files:
            raise ValueError('No audio files given')

        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                raise TransferInProgress(
                    f'Already copying PAM audio from bot {self._running_bot_id} to the hub')
            transfer = PamAudioTransfer(bot_id=bot_id, state=PamAudioTransfer.IN_PROGRESS,
                                        audio_file=audio_files, percentage=0)
            self._latest[bot_id] = transfer
            self._running_bot_id = bot_id
            self._thread = threading.Thread(target=self._run, args=(link, transfer, mission_name),
                                            name=f'pam_audio_bot{bot_id}', daemon=True)
            self._thread.start()
            return PamAudioTransfer.FromString(transfer.SerializeToString())

    def wait(self, timeout: Optional[float] = None):
        thread = self._thread
        if thread is not None:
            thread.join(timeout)

    def _set(self, transfer: PamAudioTransfer, **fields):
        with self._lock:
            for name, value in fields.items():
                setattr(transfer, name, value)

    def _run(self, link: BotLink, transfer: PamAudioTransfer, mission_name):
        try:
            self._copy(link, transfer)
            self._name_missions(transfer, mission_name)
            try:
                self._archive(link, list(transfer.audio_file))
            except BotUnreachable as e:
                l.warning(f'Archiving PAM audio on bot {transfer.bot_id} failed: {e}')
                raise CopyFailed(f'The recordings are on the hub, but Bot {transfer.bot_id} could not '
                                 'move them to its archive, so they will stay on the bot.')
            self._set(transfer, state=PamAudioTransfer.SUCCEEDED, percentage=100)
            l.info(f'Copied {len(transfer.audio_file)} PAM audio file(s) from bot {transfer.bot_id} to the hub')
        except CopyFailed as e:
            self._set(transfer, state=PamAudioTransfer.FAILED, error=str(e))
        except Exception as e:
            l.warning(f'Copying PAM audio from bot {transfer.bot_id} failed: {e}')
            self._set(transfer, state=PamAudioTransfer.FAILED,
                      error=f'Copying the recordings from Bot {transfer.bot_id} failed: {e}')

    def _copy(self, link: BotLink, transfer: PamAudioTransfer):
        destination = hub_dir(transfer.bot_id, self.hub_audio_dir)
        os.makedirs(destination, exist_ok=True)
        files = []
        for audio_file in transfer.audio_file:
            files += [audio_file, audio_file[:-len('.wav')] + '.json']

        command = ['rsync', '-a', '--info=progress2', '--no-inc-recursive', '--timeout=15',
                   *link.rsync_args(), '--files-from=-',
                   link.rsync_source(self.bot_audio_dir), destination + '/']
        process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                   stderr=subprocess.STDOUT)
        process.stdin.write(('\n'.join(files) + '\n').encode())
        process.stdin.close()

        messages = []
        buffer = b''
        # progress2 rewrites one line with carriage returns
        while chunk := process.stdout.read1(4096):
            *lines, buffer = re.split(rb'[\r\n]', buffer + chunk)
            for line in lines:
                match = PERCENTAGE.search(line)
                if match:
                    # 100 waits until the files are archived on the bot
                    self._set(transfer, percentage=min(int(match.group(1)), 99))
                elif line.strip():
                    messages.append(line.decode(errors='replace').strip())
        if process.wait() != 0:
            detail = messages[-1] if messages else ''
            l.warning(f'Copying PAM audio from bot {transfer.bot_id} failed: rsync exit code '
                      f'{process.returncode} {detail}')
            raise CopyFailed(copy_failure_message(transfer.bot_id, process.returncode))

    def _name_missions(self, transfer: PamAudioTransfer, mission_name):
        """Adds the mission's name to the hub's copy of each recording's details, for JDV."""
        destination = hub_dir(transfer.bot_id, self.hub_audio_dir)
        for audio_file in transfer.audio_file:
            path = os.path.join(destination, audio_file[:-len('.wav')] + '.json')
            try:
                with open(path) as f:
                    details = json.load(f)
                if details.get('mission_command_time') is None:
                    continue
                name = mission_name(transfer.bot_id, int(details['mission_command_time']))
                if not name:
                    continue
                details['mission_name'] = name
                with open(path + '.tmp', 'w') as f:
                    json.dump(details, f, indent=2)
                    f.write('\n')
                os.replace(path + '.tmp', path)
            except (OSError, ValueError) as e:
                l.warning(f'Could not add the mission name to {path}: {e}')

    def _archive(self, link: BotLink, audio_files: List[str]):
        names = []
        for audio_file in audio_files:
            names += [audio_file, audio_file[:-len('.wav')] + '.json']
        script = ('cd "$1" && shift && mkdir -p ' + ARCHIVE + ' && mv -f -- "$@" ' + ARCHIVE + '/')
        link.run(['sh', '-c', script, 'sh', self.bot_audio_dir, *names])
