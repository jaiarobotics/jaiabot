"""Tests the CSV exports in src/python/pyjaia against the generated protobuf modules."""
import csv
import io
import os
import sys
import tempfile
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
sys.path.insert(0, os.environ['JAIABOT_PYTHON_PROTO_DIR'])
sys.path.insert(0, os.path.join(REPO, 'src', 'python', 'pyjaia', 'src'))

from jaiabot.messages.jaia_dccl_pb2 import TaskPacket
from pyjaia.csv import task_packets_to_csv

try:
    import h5py
    import numpy
    from pyjaia.jaialog_store.moos_messages import MOOS_MESSAGE_PATH, get_moos_messages
except ImportError:
    h5py = None

FORMULAS = ['=HYPERLINK("http://example.com","x")', '+1', '-1+1', '@SUM(1)', '\tA', '\rA']


def task_packet(mission_name):
    packet = TaskPacket(bot_id=1, start_time=1_700_000_000_000_000, end_time=1_700_000_060_000_000,
                        type='DIVE', mission_name=mission_name)
    packet.dive.depth_achieved = 12.5
    packet.dive.dive_rate = 0.5
    packet.dive.start_location.lat = 41.5
    packet.dive.start_location.lon = -71.25
    packet.dive.motor_temperature = -5
    return packet


def csv_rows(mission_names):
    text = task_packets_to_csv(task_packet(name) for name in mission_names)
    return list(csv.DictReader(io.StringIO(text, newline='')))


class TestTaskPacketsToCSV(unittest.TestCase):
    def test_mission_name(self):
        self.assertEqual(csv_rows(['Survey 1'])[0]['mission_name'], 'Survey 1')

    def test_mission_name_formula_is_text(self):
        rows = csv_rows(FORMULAS)
        self.assertEqual([row['mission_name'] for row in rows], ["'" + formula for formula in FORMULAS])

    def test_negative_numbers_stay_numbers(self):
        row = csv_rows(['Survey 1'])[0]
        self.assertEqual(row['dive.start_location.lon'], '-71.25')
        self.assertEqual(row['dive.motor_temperature'], '-5.0')


class TestEscapeFormula(unittest.TestCase):
    def test_formulas(self):
        from pyjaia.csv import escape_formula
        for formula in FORMULAS:
            self.assertEqual(escape_formula(formula), "'" + formula)

    def test_other_values(self):
        from pyjaia.csv import escape_formula
        for value in ['Survey 1', '', 'DIVE', '-5', '-2.5', '-1e5', -5, -2.5, None, True]:
            self.assertEqual(escape_formula(value), value)


def write_strings(group, name, strings):
    data = numpy.zeros((len(strings), 64), dtype=numpy.uint8)
    for index, string in enumerate(strings):
        encoded = string.encode('utf8')
        data[index, :len(encoded)] = list(encoded)
    group[name] = data
    group[name + '_size'] = numpy.array([len(string.encode('utf8')) for string in strings])


@unittest.skipIf(h5py is None, "h5py or another pyjaia.jaialog_store dependency is not installed")
class TestMOOSMessagesCSV(unittest.TestCase):
    def moos_csv_rows(self, messages):
        """messages: (key, string value or float value, source)"""
        fd, path = tempfile.mkstemp(suffix='.h5')
        os.close(fd)
        self.addCleanup(os.remove, path)
        with h5py.File(path, 'w') as f:
            group = f.create_group(MOOS_MESSAGE_PATH)
            group['type'] = numpy.array([1 if isinstance(value, str) else 0 for _, value, _ in messages])
            group['type'].attrs['enum_names'] = ['TYPE_DOUBLE', 'TYPE_STRING', 'TYPE_BINARY_STRING']
            group['type'].attrs['enum_values'] = [0, 1, 2]
            group['_utime_'] = numpy.arange(len(messages), dtype=numpy.uint64) + 1_700_000_000_000_000
            group['dvalue'] = numpy.array([value if not isinstance(value, str) else 0.0 for _, value, _ in messages])
            write_strings(group, 'key', [key for key, _, _ in messages])
            write_strings(group, 'svalue', [value if isinstance(value, str) else '' for _, value, _ in messages])
            write_strings(group, 'source', [source for _, _, source in messages])
            write_strings(group, 'source_aux', ['' for _ in messages])
            write_strings(group, 'community', ['bot1' for _ in messages])
        return list(csv.DictReader(io.StringIO(get_moos_messages([path]), newline='')))

    def test_strings(self):
        row = self.moos_csv_rows([('DEPLOY', 'true', 'pHelmIvP')])[0]
        self.assertEqual((row['key'], row['value'], row['source']), ('DEPLOY', 'true', 'pHelmIvP'))

    def test_formula_strings_are_text(self):
        rows = self.moos_csv_rows([(formula, formula, formula) for formula in FORMULAS])
        for column in ['key', 'value', 'source']:
            self.assertEqual([row[column] for row in rows], ["'" + formula for formula in FORMULAS])

    def test_negative_numbers_stay_numbers(self):
        rows = self.moos_csv_rows([('NAV_X', -12.5, 'pNav'), ('NAV_Y', '-3', 'pNav')])
        self.assertEqual([row['value'] for row in rows], ['-12.5', '-3'])


if __name__ == '__main__':
    unittest.main()
