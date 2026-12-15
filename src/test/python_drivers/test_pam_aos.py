"""Reading the AOS recorder's firmware version and serial number from its console's reply."""
import os
import socket
import sys
import threading
import types
import unittest
from types import SimpleNamespace

# pyserial is only for the dBV recorder and isn't installed where the tests run
sys.modules.setdefault('serial', types.ModuleType('serial'))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'python', 'pam'))
import pam  # noqa: E402

# As SCARI2 firmware d728b8f replies on its console port
VERSION_REPLY = [b'% version\r\n',
                 b'scari_usb: built from d728b8f (20261130T1836Z) (333 h ago)\r\n'
                 b'scari: serial number 2CCA0769 4D06B437\r\n']


class TestParseVersion(unittest.TestCase):
    def test_reply(self):
        self.assertEqual(pam.parse_version(b''.join(VERSION_REPLY).decode()),
                         {'firmware_version': 'd728b8f 20261130T1836Z',
                          'board_serial': '2CCA0769 4D06B437'})

    def test_unrecognised_reply(self):
        self.assertEqual(pam.parse_version('% version\r\nscari: unknown command\r\n'), {})


class TestReadVersion(unittest.TestCase):
    def setUp(self):
        self.board = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.board.bind(('127.0.0.1', 0))
        # so a test that never asks fails instead of hanging in cleanup
        self.board.settimeout(5)
        self.addCleanup(self.board.close)
        self.requests = []
        self.recorder = SimpleNamespace(address='127.0.0.1',
                                        console_port=self.board.getsockname()[1])

    def answer(self, replies):
        def run():
            try:
                request, sender = self.board.recvfrom(4096)
            except socket.timeout:
                return
            self.requests.append(request)
            for reply in replies:
                self.board.sendto(reply, sender)
        thread = threading.Thread(target=run)
        thread.start()
        self.addCleanup(thread.join)

    def test_reply_in_several_packets(self):
        self.answer(VERSION_REPLY)
        self.assertEqual(pam.AosPam.readVersion(self.recorder),
                         {'firmware_version': 'd728b8f 20261130T1836Z',
                          'board_serial': '2CCA0769 4D06B437'})
        self.assertEqual(self.requests, [b'version\n'])

    def test_no_reply(self):
        self.answer([])
        self.assertEqual(pam.AosPam.readVersion(self.recorder), {})


if __name__ == '__main__':
    unittest.main()
