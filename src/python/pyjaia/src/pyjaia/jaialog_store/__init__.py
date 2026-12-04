import subprocess
import glob
from typing import Iterable
import zipfile
import h5py
import logging
import re
import datetime
import os

from pyjaia import kmz
from pprint import pprint
from pathlib import Path
from typing import *

from dataclasses import dataclass, field
from dataclasses_json import dataclass_json


# JAIA packages
from .jaia_messages import *
from .objects import *
from .jaia_h5 import JaiaH5FileSet
from .moos_messages import *
import pyjaia.jaialog_store.log_conversion as log_conversion
import pyjaia.jaialog_store.log_export as log_export
from .log_names import check_safe_log_name, is_minimal_log_name, pair_logs, parse_log_name


def itemsmatching(file: h5py.File, regular_expression: re.Pattern):
    '''Returns an iterator for the paths matching regular_expression found in HDF5 file'''
    matching_items = []

    def func(name, object):
        m = regular_expression.match(name)

        if m is not None:
            matching_items.append(name)

    file.visititems(func)

    for item in matching_items:
        yield item


def get_title_from_path(path):
    components = path.split('/')
    if len(components) < 2:
        logging.warning(f'Not enough components in path: {path}')
        return ''

    components = components[1:]

    message_type_components = components[0].split('.')

    if len(message_type_components) < 1:
        logging.warning(f'Invalid path: {path}')
        return ''

    components[0] = components[0].split('.')[-1]
    return '/'.join(components)


# Path regular expressions

BOT_STATUS_RE = re.compile(r'^jaiabot::bot_status.*;([0-9]+)/jaiabot.protobuf.BotStatus$')
HUB_COMMAND_RE = re.compile(r'jaiabot::hub_command.*;([0-9]+)')
TASK_PACKET_RE = re.compile(r'jaiabot::task_packet.*;([0-9]+)')

# Data fetch functions

UTIME_PATH = 'goby::health::report/goby.middleware.protobuf.VehicleHealth/_utime_'


@dataclass
@dataclass_json
class LogDescription:
    '''Metadata pertaining to a log'''

    bot: str = ''
    fleet: str = ''
    
    filename: str = ''
    '''File stem for this log (without path, .goby or .h5 extension)'''

    timestamp: float = 0
    '''UNIX timestamp of the date (from the filename)'''

    duration: Optional[float] = None
    '''Log duration (in microseconds).  Only present for a log that has been converted to HDF5 format.'''

    size: int = 0
    '''Log file size (in bytes)'''

    minimal: bool = False
    '''True for a minimal log, the subset of a mission's log that the hub syncs from the bot during the mission'''

    pairedLog: Optional[str] = None
    '''Filename of the same mission's other log on this hub: the full log for a minimal log, and the reverse'''

    h5Available: bool = False
    '''True when the log has been converted to HDF5'''

    conversionError: Optional[str] = None
    '''Why the last conversion of this log to HDF5 failed, if it did'''


@dataclass
@dataclass_json
class LogDirectory:
    '''A list of available logs with their metadata, and the available space on the storage device'''

    availableSpace: int = 0
    '''Available storage space (in bytes)'''

    logs: List[LogDescription] = field(default_factory=list)
    '''List of available logs'''


@dataclass
class FileDownload:
    '''A file to be downloaded by the client'''

    filename: str = ''
    '''Filename for the downloaded file'''

    content: bytes = b''
    '''Content of the file'''

    mimetype: str = ''
    '''MIME type of the file'''


class JaialogStore:
    LOG_DIR: str
    MINIMAL_LOG_DIR: str
    log_conversion_manager: log_conversion.LogConversionManager = None
    minimal_log_converter: log_conversion.MinimalLogConverter = None

    def __init__(self, log_dir: Union[str, Path]='/var/log/jaiabot/bot_offload/',
                 minimal_log_dir: Union[str, Path, None]=None,
                 minimal_conversion_interval: float=log_conversion.DEFAULT_MINIMAL_CONVERSION_INTERVAL,
                 scratch_dir: Union[str, Path, None]=None) -> None:

        self.LOG_DIR = os.path.expanduser(str(log_dir))
        os.makedirs(self.LOG_DIR, exist_ok=True)

        # on a CloudHub, log_dir is S3 and its parent the CloudHub's own disk
        if scratch_dir is None:
            scratch_dir = Path(self.LOG_DIR).parent
        log_conversion.scratch_dir = Path(os.path.expanduser(str(scratch_dir)))

        self.MINIMAL_LOG_DIR = None
        if minimal_log_dir is not None:
            self.MINIMAL_LOG_DIR = os.path.expanduser(str(minimal_log_dir))
            os.makedirs(self.MINIMAL_LOG_DIR, exist_ok=True)
            self.minimal_log_converter = log_conversion.MinimalLogConverter(self.MINIMAL_LOG_DIR, minimal_conversion_interval)

        self.log_conversion_manager = log_conversion.LogConversionManager(self.pathsForLog)
        self._duration_cache: Dict[str, tuple] = {}
        self.stream_summary_cache = log_export.StreamSummaryCache()


    def startMinimalLogConversion(self):
        '''Starts converting minimal logs to HDF5 as they arrive, on a thread'''
        if self.minimal_log_converter is not None:
            self.minimal_log_converter.start()


    def directoryForLog(self, logName: str):
        check_safe_log_name(logName)
        if is_minimal_log_name(logName) and self.MINIMAL_LOG_DIR is not None:
            return self.MINIMAL_LOG_DIR
        return self.LOG_DIR


    def pathsForLog(self, logName: str):
        '''Returns the (.goby, .h5) paths for a log'''
        directory = self.directoryForLog(logName)
        return Path(directory, logName + '.goby'), Path(directory, logName + '.h5')


    def h5PathsForLogs(self, logNames: List[str]):
        return [str(self.pathsForLog(name)[1]) for name in logNames]


    def _duration(self, h5_path: Path):
        stat = h5_path.stat()
        key = (stat.st_mtime_ns, stat.st_size)
        cached = self._duration_cache.get(str(h5_path))
        if cached is not None and cached[0] == key:
            return cached[1]

        try:
            duration = JaiaH5FileSet([h5_path]).duration()
        except FileNotFoundError:
            duration = None

        self._duration_cache[str(h5_path)] = (key, duration)
        return duration


    def _conversionError(self, log_name: str):
        error = self.log_conversion_manager.error(log_name)
        if error is None and is_minimal_log_name(log_name) and self.minimal_log_converter is not None:
            error = self.minimal_log_converter.error(log_name)
        return error


    def getLogs(self):
        '''Get list of available logs'''
        statvfs = os.statvfs(self.LOG_DIR)

        results = LogDirectory()
        results.availableSpace = statvfs.f_bfree * statvfs.f_frsize

        if not os.path.isdir(self.LOG_DIR):
            logging.error(f'Directory does not exist: {self.LOG_DIR}')
            return results

        log_file_dict: dict[str, LogDescription] = {}
        '''maps the log names onto their description, so we don't duplicate'''

        file_path_strings = glob.glob(self.LOG_DIR + '/bot*_fleet*_????????T??????.goby') + \
            glob.glob(self.LOG_DIR + '/bot*_fleet*_????????T??????.h5')

        if self.MINIMAL_LOG_DIR is not None and os.path.isdir(self.MINIMAL_LOG_DIR):
            file_path_strings += glob.glob(self.MINIMAL_LOG_DIR + '/bot*_fleet*_????????T??????_minimal.goby') + \
                glob.glob(self.MINIMAL_LOG_DIR + '/bot*_fleet*_????????T??????_minimal.h5')

        for file_path_string in file_path_strings:
            file_path = Path(file_path_string)
            filename = file_path.stem

            log_name = parse_log_name(filename)
            if log_name is None:
                logging.warning(f'Unexpected log filename {filename}')
                continue

            try:
                date = datetime.datetime.strptime(log_name.time, r'%Y%m%dT%H%M%S').replace(tzinfo=datetime.timezone.utc)
            except ValueError:
                logging.warning(f'No date in filename {filename}')
                continue

            try:
                size = file_path.stat().st_size
            except FileNotFoundError:
                continue

            try:
                file_description = log_file_dict[filename]
            except KeyError:
                file_description = LogDescription()
                log_file_dict[filename] = file_description

            file_description.bot = log_name.bot
            file_description.fleet = log_name.fleet
            file_description.filename = filename
            file_description.minimal = log_name.minimal
            file_description.timestamp = date.timestamp()
            file_description.size += size

            if file_path.suffix == '.h5':
                file_description.h5Available = True
                file_description.duration = self._duration(file_path)

        pairs = pair_logs(log_file_dict.keys())
        for filename, file_description in log_file_dict.items():
            file_description.pairedLog = pairs[filename]
            file_description.conversionError = self._conversionError(filename)

        results.logs = list(log_file_dict.values())

        return results


    def fullPathForLog(self, logName: str):
        return str(self.pathsForLog(logName)[1])


    def openLog(self, logName: str):
        return h5py.File(self.fullPathForLog(logName))
    

    def openLogs(self, logNames: List[str]):
        logs: List[h5py.File] = []
        for logName in logNames:
            try:
                logs.append(self.openLog(logName))
            except OSError:
                # Corrupt hdf5 file?
                continue
        
        return logs


    def convertIfNeeded(self, log_names: List[str]):
        '''Starts converting the logs that have no HDF5 file yet.  "done" is True once they all have one, and
        "errors" maps each log whose conversion failed onto the reason.'''
        done = True
        errors = {}

        for log_name in log_names:
            goby_path, h5_path = self.pathsForLog(log_name)

            if h5_path.exists():
                continue

            done = False

            error = self.log_conversion_manager.popError(log_name)
            if error is not None:
                errors[log_name] = error
            elif not goby_path.exists():
                errors[log_name] = f'{goby_path.name} not found'
            else:
                self.log_conversion_manager.addLogName(log_name)

        return {
            'done': done,
            'errors': errors
        }


    def getFields(self, log_names: List[str], root_path=None):
        '''Get a list of the fields below a root path in a set of logs'''
        h5_paths = self.h5PathsForLogs(log_names)
        h5_files = JaiaH5FileSet(h5_paths, shouldConvertGoby=True)
        return h5_files.fields(root_path=root_path)


    def getAllSeriesDescriptors(self, log_names: List[str]):
        '''Get a list of all series descriptors in a set of logs'''
        h5_paths = self.h5PathsForLogs(log_names)
        h5_files = JaiaH5FileSet(h5_paths, shouldConvertGoby=True)
        return h5_files.getAllSeriesDescriptors()


    def getSeries(self, log_names: List[str], paths: List[str]):
        """Gets a list of series path datasets from a list of log names.

        Args:
            log_names (List[str]): List of log names.
            paths (List[str]): List of paths to the datasets to load.

        Returns:
            List[Dict]: List of series dictionaries representing the series that were loaded.
        """

        if log_names is None or paths is None:
            return []

        h5_paths = self.h5PathsForLogs(log_names)
        h5_files = JaiaH5FileSet(h5_paths, shouldConvertGoby=True)

        return h5_files.getSeries(paths)


    def getObjects(self, log_names: List[str], path: str):
        """Gets a list of objects from a list of log names.

        Args:
            log_names (List[str]): List of log names.
            path (str): Path to the dataset to load.
        """
        
        if log_names is None or path is None:
            return []

        h5_paths = self.h5PathsForLogs(log_names)
        h5_files = JaiaH5FileSet(h5_paths, shouldConvertGoby=True)

        return h5_files.getObjects(path)


    def getMap(self, log_names: List[str]):
        # Open all our logs
        h5_paths = self.h5PathsForLogs(log_names)
        h5_files = JaiaH5FileSet(h5_paths, shouldConvertGoby=True)
        return h5_files.map()


    def getTaskPacketDicts(self, log_filenames: List[str], scheme=1):

        # Open all our logs
        log_files = self.openLogs(log_filenames)

        results = []

        for log_file in log_files:
            
            # Search for Command items
            for path in log_file.keys():

                m = TASK_PACKET_RE.match(path)
                if m is not None:
                    task_packet_group_path = path

                    task_packet_path = task_packet_group_path + '/jaiabot.protobuf.TaskPacket'
                    task_packets = jaialog_get_object_list(log_file[task_packet_path], repeated_members={"measurement"})

                    # Delete any fields that are actually not present
                    for task_packet in task_packets:
                        task_packet_type = task_packet.get('type', None)
                        if task_packet_type != 'DIVE':
                            del(task_packet['dive'])
                        
                        if task_packet_type not in ['DIVE', 'SURFACE_DRIFT']:
                            del(task_packet['drift'])

                    results += task_packets

        if scheme is not None:
            results = list(filter(lambda object: object['_scheme_']==scheme, results))

        return results


    def getCommands(self, log_filenames: List[str]):
        h5_paths = self.h5PathsForLogs(log_filenames)
        h5_files = JaiaH5FileSet(h5_paths, shouldConvertGoby=True)

        return h5_files.commands()


    def getActiveGoals(self, log_filenames: List[str]):
        h5_paths = self.h5PathsForLogs(log_filenames)
        h5_files = JaiaH5FileSet(h5_paths, shouldConvertGoby=True)
        return h5_files.activeGoals()


    def getTaskPacketsJSON(self, log_filenames: List[str]):
        h5_paths = self.h5PathsForLogs(log_filenames)
        h5_files = JaiaH5FileSet(h5_paths, shouldConvertGoby=True)
        return h5_files.taskPackets()


    def getTaskPackets(self, log_filenames: List[str], scheme=1) -> Iterable[TaskPacket]:
        return [TaskPacket.from_dict(task_packet_json) for task_packet_json in self.getTaskPacketDicts(log_filenames, scheme)]


    def generateKMZ(self, h5_filename: str, kmz_filename: str):
        task_packets = self.getTaskPackets([h5_filename])
        kmz.write_file(task_packets, kmz_filename)


    def getH5File(self, logName: str):
        '''Returns a Jaia H5 file object'''
        return open(self.fullPathForLog(logName), 'br')


    def getUBXFile(self, logNames: list[str]) -> FileDownload:
        '''Returns a UBX file object, zipped if multiple logs are requested'''

        # Convert h5 to ubx if needed
        ubx_paths = {}
        for logName in logNames:
            h5_path = self.pathsForLog(logName)[1]
            subprocess.run(['jaia-ubx-extractor', str(h5_path)], check=True)
            ubx_paths[logName] = h5_path.with_suffix('.ubx')
            ubx_paths[logName].touch() # If there's no ubx data, make sure there's a file there

        # If there's only one log, return the ubx file directly.  If there are multiple logs, zip them up and return the zip file.
        if len(logNames) == 1:
            with open(ubx_paths[logNames[0]], 'br') as f:
                content = f.read()

            return FileDownload(filename=f'{logNames[0]}.ubx', content=content, mimetype='application/octet-stream')
        
        else:
            zip_filename = f'{self.LOG_DIR}/ubx_files.zip'
            with zipfile.ZipFile(zip_filename, 'w') as zip_file:
                for logName in logNames:
                    zip_file.write(ubx_paths[logName], arcname=f'{logName}.ubx')

            with open(zip_filename, 'br') as f:
                content = f.read()

            os.remove(zip_filename)

            return FileDownload(filename='ubx_files.zip', content=content, mimetype='application/zip')


    def getStreams(self, logName: str):
        '''The streams in a log's .goby file, with their entry counts and sizes'''
        return self.stream_summary_cache.streams(self.pathsForLog(logName)[0])


    def buildExtract(self, logName: str, streams: List[Tuple[str, str]], maxFrequency: Optional[float], format: str):
        '''Builds an extract of a log holding only the given (group, type) streams.  Call cleanup() on the result once sent.'''
        goby_path = self.pathsForLog(logName)[0]
        return log_export.build_extract(goby_path, streams, maxFrequency, format, temp_dir=goby_path.parent.parent)


    def deleteLog(self, logName: str):
        directory = self.directoryForLog(logName)
        for path in glob.glob(f'{glob.escape(directory)}/{glob.escape(logName)}.*'):
            logging.warning(f'Deleting {path}')
            os.remove(path)


# Testing
if __name__ == '__main__':
    logging.basicConfig(level=logging.DEBUG)

    task_packets = JaialogStore().getTaskPacketDicts(['bot4_fleet14_20240320T154212'])

    pprint(task_packets)
