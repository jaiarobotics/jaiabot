from typing import List, Union, AbstractSet, Dict
from pathlib import Path
from pyjaia.series import *
from pyjaia.logtools import JaiaLogH5
from threading import Lock

import h5py
import logging
import os
import re
from dataclasses import dataclass
from dataclasses_json import dataclass_json
from google.protobuf.json_format import MessageToDict

# Import the available message types for the getObjects function
from jaiabot.messages.jaia_dccl_pb2 import *
from jaiabot.messages.metadata_pb2 import *

# Jaia packages
from . import objects
from . import path_descriptors
from .log_conversion import convert_goby_to_h5


l = logging.getLogger('jaia_h5')


# This lock is locked whenever a thread is checking to open an h5 file, potentially doing some goby -> h5 conversions
# It is used because we don't want multiple python "threads" (they're not really threads but behave that way) to 
# run goby log convert on the same log at the same time.
conversionLock = Lock()


class JaiaH5FileSet:
    h5Filenames: List[str]
    h5Files: List[JaiaLogH5] = None

    def __init__(self, filenames: List[Union[str, Path]], shouldConvertGoby=False) -> None:
        self.h5Filenames = filenames
        self._getH5Files(shouldConvertGoby)

    def duration(self):
        '''Returns duration in seconds'''
        UTIME_PATH = 'goby::health::report/goby.middleware.protobuf.VehicleHealth/_utime_'

        try:
            h5File = self.h5Files[0]
        except IndexError:
            return None

        # Get duration of the first log, if the h5 file exists
        try:
            start = h5File.log[UTIME_PATH][0]
            end = h5File.log[UTIME_PATH][-1]
            return int(end - start)
        except (OSError, KeyError) as e:
            l.debug(e)
            return None

    def _getH5Files(self, shouldConvertGoby: bool):
        h5Files: List[JaiaLogH5] = []

        with conversionLock:
            for h5FileName in self.h5Filenames:
                h5Path = Path(h5FileName)

                if h5Path.is_file():
                    try:
                        h5Files.append(JaiaLogH5(h5FileName))
                    except (BlockingIOError, OSError) as e:
                        l.debug(f'While trying to open {h5FileName}, exception occured: {e}')
                    continue

                # h5 file doesn't exist

                # Not supposed to convert goby files, so exception
                if not shouldConvertGoby:
                    e = FileNotFoundError()
                    e.filename = h5Path
                    raise e

                # Otherwise convert
                gobyPath = h5Path.with_suffix('.goby')
                if gobyPath.is_file():
                    convert_goby_to_h5(gobyPath, h5Path)
                else:
                    # Can't find goby file, so exception
                    l.error(f'Cannot find "{h5Path}" or "{gobyPath}"')
                    e = FileNotFoundError()
                    e.filename = h5Path
                    e.filename2 = gobyPath
                    raise e

                # Add the generated or existing h5 file
                try:
                    h5Files.append(JaiaLogH5(h5FileName))
                except (OSError) as e:
                    l.debug(f'{e}: while opening {h5FileName}')
                    continue

        self.h5Files = h5Files

    def fields(self, root_path: str = None):
        '''Returns a list of the available data fields below a root_path'''
        fields: AbstractSet[str] = set()

        if root_path is None or root_path == '':
            root_path = '/'
        else:
            # h5py doesn't like initial slashes, unless it's the root path
            root_path = root_path.lstrip('/')

        l.info(f'Getting fields below root path: {root_path}')

        for h5_file in self.h5Files:
            try:
                fields = fields.union(h5_file.log[root_path].keys())
            except AttributeError:
                # If this path is a dataset, it has no "keys()"
                pass
        
        series = list(fields)
        series.sort()

        return series
    
    def getAllSeriesDescriptors(self):
        """Get the full paths of all (non-metadata) datasets in the set of h5 files.

        Returns:
            list[SeriesDescriptor]: List of SeriesDescriptors.
        """

        @dataclass_json
        @dataclass
        class SeriesDescriptor:
            name: str
            path: str
            description: str
            units: str
            frequency: float

            def __hash__(self):
                return hash((self.name, self.path, self.description))

        seriesDescriptors: AbstractSet[SeriesDescriptor] = set()

        def visit_path(path: str, object):
            if path[-1] == '_' or type(object) != h5py.Dataset:
                return

            path_descriptor = path_descriptors.get_by_path(path)

            series_descriptor = SeriesDescriptor(
                name=path_descriptor.name,
                path=path,
                description=path_descriptor.description,
                units=path_descriptor.units,
                frequency=path_descriptor.frequency,
            )

            seriesDescriptors.add(series_descriptor)

        for h5_file in self.h5Files:
            h5_file.log.visititems(visit_path)

        return list(seriesDescriptors)


    def commands(self):
        # A dictionary mapping bot_id to an array of mission dictionaries
        results: Dict[str, Dict] = {}

        for log_file in self.h5Files:
            # Search for Command items
            for path in log_file.log.keys():

                HUB_COMMAND_RE = re.compile(r'jaiabot::hub_command.*')
                m = HUB_COMMAND_RE.match(path)
                if m is not None:
                    hub_command_path = path

                    
                    command_path = hub_command_path + '/jaiabot.protobuf.Command'
                    commands = objects.jaialog_get_object_list(log_file.log[command_path], repeated_members={"goal"})

                    try:
                        bot_id = commands[0]['bot_id']
                    except IndexError: # No commands
                        continue

                    results[bot_id] = commands

        return results

    def map(self):
        NodeStatus_lat_path = 'goby::middleware::frontseat::node_status/goby.middleware.frontseat.protobuf.NodeStatus/global_fix/lat'
        NodeStatus_lon_path = 'goby::middleware::frontseat::node_status/goby.middleware.frontseat.protobuf.NodeStatus/global_fix/lon'
        NodeStatus_heading_path = 'goby::middleware::frontseat::node_status/goby.middleware.frontseat.protobuf.NodeStatus/pose/heading'
        NodeStatus_course_over_ground_path = 'goby::middleware::frontseat::node_status/goby.middleware.frontseat.protobuf.NodeStatus/pose/course_over_ground'
        DesiredSetpoints_heading_path = 'jaiabot::desired_setpoints/jaiabot.protobuf.DesiredSetpoints/helm_course/heading'

        seriesDict: Dict[str, list] = {}
        desired_heading_series = Series()

        for log in self.h5Files:
            # Get Bot id from the filename
            bot_id_pattern = re.compile(r'bot(\d+)')
            bot_id = re.findall(bot_id_pattern, log.log.filename)
            bot_id_string = str(bot_id[0])

            try:
                lat_series = log.read_series(path=NodeStatus_lat_path)
                lon_series = log.read_series(path=NodeStatus_lon_path)
                heading_series = log.read_series(path=NodeStatus_heading_path)
                course_over_ground_series = log.read_series(path=NodeStatus_course_over_ground_path)
            # ValueError: read_series can't unpack a track with no points
            except (KeyError, ValueError) as e:
                l.warning(f'Skipping {log.log.filename} on the map, no NodeStatus track: {e}')
                continue

            thisSeries = []

            try:
                desired_heading_series = log.read_series(path=DesiredSetpoints_heading_path)
            except Exception as e:
                l.debug(f'Could not load desired heading series from {log.log.filename}: {e}')

            for i, lat in enumerate(lat_series.y_values):
                most_recent_desired_heading = desired_heading_series.getValueAtTime(lat_series.utime[i])
                thisSeries.append([
                    lat_series.utime[i], 
                    lat_series.y_values[i] or None, 
                    lon_series.y_values[i] or None, 
                    heading_series.y_values[i], 
                    course_over_ground_series.y_values[i], 
                    most_recent_desired_heading
                ])

            if bot_id_string not in seriesDict:
                seriesDict[bot_id_string] = []

            seriesDict[bot_id_string].extend(thisSeries)

        return seriesDict

    def activeGoals(self):
        # A dictionary mapping bot_id to an array of active_goal dictionaries
        results: Dict[str, List] = {}

        BOT_STATUS_RE = re.compile(r'^jaiabot::bot_status.*/jaiabot.protobuf.BotStatus$')

        for log_file in self.h5Files:

            def visit_path(name: str, object):
                m = BOT_STATUS_RE.match(name)

                if m is not None:
                    _utime_: list[int] = log_file.read_array(name + '/_utime_')
                    bot_ids: list[int] = log_file.read_array(name + '/bot_id')
                    active_goals: list[int] = log_file.read_array(name + '/active_goal')

                    last_active_goal = None
                    for i in range(len(_utime_)):
                        if active_goals[i] != last_active_goal:
                            bot_id = bot_ids[i]
                            if bot_id not in results:
                                results[bot_id] = []

                            results[bot_id].append({
                                '_utime_': _utime_[i],
                                'active_goal': active_goals[i]
                            })
                            
                            last_active_goal = active_goals[i]

            log_file.log.visititems(visit_path)

        return results

    def taskPackets(self):
        # A dictionary mapping bot_id to an array of mission dictionaries
        results = []

        TASK_PACKET_RE = re.compile(r'jaiabot::task_packet.*;([0-9]+)')

        for log_file in self.h5Files:
            
            # Search for Command items
            for path in log_file.log.keys():

                m = TASK_PACKET_RE.match(path)
                if m is not None:
                    task_packet_group_path = path

                    task_packet_path = task_packet_group_path + '/jaiabot.protobuf.TaskPacket'
                    task_packets = objects.jaialog_get_object_list(log_file.log[task_packet_path], repeated_members={"measurement"})

                    results += task_packets

        return results

    def getSeries(self, paths: List[str]):
        """Load a list of datasets corresponding to a list of path strings.

        Args:
            paths (List[str]): List of path strings.

        Returns:
            List[Dict]: A list of dictionaries containing the dataset arrays.
        """
        l.info(f'Loading from paths: {paths}')
        l.info(f'Loading from files: {self.h5Filenames}')
        series_list = []

        paths = [path.lstrip('/') for path in paths] # h5py doesn't like initial slashes

        # Get the series from the logs
        for path in paths:
            l.info(f"Loading path: {path}")
            path_descriptor = path_descriptors.get_by_path(path)
            invalid_values = path_descriptor.invalid_values

            series = Series()
            in_any_log = False

            for log in self.h5Files:
                l.info(f'  Loading from: {log.log.filename}')
                if path not in log.log:
                    continue
                in_any_log = True
                try:
                    new_series = log.read_series(path=path, scheme=1, invalid_values=invalid_values)
                    series = series.extend(new_series)
                except Exception as e:
                    l.warning(e, exc_info=True)
                    continue

            series.sort()

            y_axis_title = path_descriptor.name
            units = path_descriptor.units

            if units is not None:
                y_axis_title += f'\n({units})'

            series_list.append({
                'path': path,
                'title': path_descriptor.name,
                'y_axis_title': y_axis_title,
                '_utime_': series.utime,
                'series_y': series.y_values,
                'hovertext_map': series.hovertext_map,
                'hovertext': series.hovertext,
                'missing': not in_any_log,
            })

        return series_list


    def getObjects(self, path: str):
        """Get the objects stored at a path in the h5 files.

        Args:
            path (str): The path to get the objects from.
        """
        objects = []

        try:
            message_fully_qualified_class_name = path.strip('/').split('/')[1]
            assert message_fully_qualified_class_name.startswith('jaiabot.protobuf'), f'Expected message class name to start with "jaiabot.protobuf", got "{message_fully_qualified_class_name}"'

            _, class_name = message_fully_qualified_class_name.rsplit('.', 1)
            assert class_name in globals(), f'Invalid class name: "{class_name}".  Did you forget to import it?'

        except (IndexError, AssertionError) as e:
            l.error(f'Error parsing message class name from path "{path}": {e}')
            return []        

        MessageClass = globals()[class_name]

        for log in self.h5Files:
            objects += log.read_protobuf_objects(path, ProtobufMessage=MessageClass)

        return [MessageToDict(obj, preserving_proto_field_name=True) for obj in objects]


# Testing
if __name__ == '__main__':
    fileSet = JaiaH5FileSet(['/var/log/jaiabot/bot_offload/hub_fleet0_22350321T011042.h5'])
    print(fileSet.duration())
    print(fileSet.commands())
