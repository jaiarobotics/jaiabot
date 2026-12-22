#!/usr/bin/env python3
"""Stands in for an AOS SCARI recorder and udp_to_shm, so the PAM driver and its sound detector
run without the hardware: streams a WAV file (looped) or generated noise into the shared memory
udp_to_shm would fill, in real time, and answers the driver's $PCFG and version commands."""
import argparse
import logging
import mmap
import os
import signal
import socket
import struct
import threading
import time
import wave
from _posixshmem import shm_open, shm_unlink

import numpy as np

log = logging.getLogger('aos_recorder_stand_in')

# The layout of AOS's shared_memory_ringbuffer.c
RING_HEADER = struct.Struct('NNLl')  # cursor_wrap, max_slot_size, writer_cursor, writer_pid
DATA_OFFSET = (RING_HEADER.size + 15) & ~15
SLOT_PREFIX = (struct.calcsize('N') + 15) & ~15
WRITER_CURSOR_OFFSET = struct.calcsize('NN')
RING_BYTES = 8 * 1024 * 1024
MAX_PACKET_BYTES = 4096

# As the recorder sends them: see pam_audio.parse
SHM_HEADER = struct.Struct('<Q')
PACKET_HEADER = struct.Struct('<BBHfHHI')
ACOUSTIC_MAGIC = 0x45
FRAMES_PER_PACKET = 512
FULL_SCALE = 32768


class RingWriter:
    def __init__(self, name):
        self.name = name
        try:
            shm_unlink(name)
        except FileNotFoundError:
            pass
        size = DATA_OFFSET + RING_BYTES + MAX_PACKET_BYTES + SLOT_PREFIX
        fd = shm_open(name, os.O_RDWR | os.O_CREAT, 0o644)
        os.ftruncate(fd, size)
        self.map = mmap.mmap(fd, size)
        os.close(fd)
        self.cursor = 0
        # the pid goes in last, as readers take it to mean the segment is ready
        RING_HEADER.pack_into(self.map, 0, RING_BYTES, MAX_PACKET_BYTES + SLOT_PREFIX, 0, 0)
        struct.pack_into('l', self.map, struct.calcsize('NNL'), os.getpid())

    def send(self, payload):
        slot = DATA_OFFSET + self.cursor % RING_BYTES
        struct.pack_into('N', self.map, slot, len(payload))
        self.map[slot + SLOT_PREFIX:slot + SLOT_PREFIX + len(payload)] = payload
        self.cursor += (SLOT_PREFIX + len(payload) + 15) & ~15
        struct.pack_into('L', self.map, WRITER_CURSOR_OFFSET, self.cursor)

    def close(self):
        struct.pack_into('l', self.map, struct.calcsize('NNL'), 0)
        self.map.close()
        shm_unlink(self.name)


def packet(samples, sample_rate, seqnum, end_time):
    ts = round(end_time * 1e6 / 16)
    body = PACKET_HEADER.pack(ACOUSTIC_MAGIC, 1, seqnum & 0xFFFF, float(sample_rate), 0,
                              ts & 0xFFFF, ts >> 16) + samples
    return SHM_HEADER.pack((round(time.time() * 1e6 / 16) << 16) | len(body)) + body


def read_wav(path):
    """The first channel, as floats in [-1, 1), and the sample rate."""
    with wave.open(path) as w:
        if w.getsampwidth() != 2:
            raise SystemExit(f'{path}: only 16-bit WAV files are supported')
        audio = np.frombuffer(w.readframes(w.getnframes()), '<i2')
        return audio.reshape(-1, w.getnchannels())[:, 0] / FULL_SCALE, w.getframerate()


def noise(seconds, sample_rate, dbfs, rng):
    return rng.normal(0, 10 ** (dbfs / 20), round(seconds * sample_rate))


def add_knock(audio, at, dbfs, sample_rate, hz=2000, decay_sec=0.002):
    t = np.arange(round(10 * decay_sec * sample_rate)) / sample_rate
    burst = 10 ** (dbfs / 20) * np.exp(-t / decay_sec) * np.sin(2 * np.pi * hz * t)
    end = min(len(audio), at + len(burst))
    audio[at:end] += burst[:end - at]


def answer_commands(port, console_port, stop):
    """Echoes $PCFG lines on the command port, and replies to `version` on the console port."""
    def serve(sock, reply):
        sock.settimeout(0.5)
        while not stop.is_set():
            try:
                data, sender = sock.recvfrom(4096)
            except socket.timeout:
                continue
            for line in data.decode('utf-8', errors='replace').splitlines():
                if (answer := reply(line.strip())):
                    sock.sendto(answer.encode('utf-8'), sender)

    def command(line):
        if line.startswith('$PCFG'):
            log.info(f'Configured: {line}')
            return line + '\n'

    def console(line):
        if line == 'version':
            return ('scari_usb: built from standin (19700101T0000Z) (0 h ago)\n'
                    'scari: serial number 00000000 00000000\n')

    threads = []
    for p, reply in ((port, command), (console_port, console)):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.bind(('127.0.0.1', p))
        thread = threading.Thread(target=serve, args=(sock, reply), daemon=True)
        thread.start()
        threads.append(thread)
    return threads


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--wav', help='16-bit WAV to loop; generated noise if not given')
    parser.add_argument('--noise-dbfs', type=float, default=-70,
                        help='RMS of the generated noise (default %(default)s)')
    parser.add_argument('--sample-rate', type=int, default=31250,
                        help='of the generated noise (default %(default)s)')
    parser.add_argument('--knock-every', type=float, default=0,
                        help='add a knock this often, in seconds (default: never)')
    parser.add_argument('--knock-dbfs', type=float, default=-30,
                        help='peak of each knock (default %(default)s)')
    parser.add_argument('--shm', default='/acoustic_packets', help='(default %(default)s)')
    parser.add_argument('--command-port', type=int, default=23, help='(default %(default)s)')
    parser.add_argument('--console-port', type=int, default=22, help='(default %(default)s)')
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(message)s')

    rng = np.random.default_rng()
    if args.wav:
        source, sample_rate = read_wav(args.wav)
    else:
        sample_rate = args.sample_rate
        source = noise(60, sample_rate, args.noise_dbfs, rng)

    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    answer_commands(args.command_port, args.console_port, stop)
    ring = RingWriter(args.shm)
    log.info(f'Streaming {args.wav or f"{args.noise_dbfs} dBFS noise"} at {sample_rate} Hz '
             f'into {args.shm}')

    seqnum, position = 0, 0
    next_knock = time.time() + args.knock_every if args.knock_every > 0 else None
    end_time = time.time()
    try:
        while not stop.is_set():
            chunk = source[position:position + FRAMES_PER_PACKET]
            if len(chunk) < FRAMES_PER_PACKET:
                position = 0
                continue
            position += FRAMES_PER_PACKET
            chunk = chunk.copy()
            end_time += FRAMES_PER_PACKET / sample_rate
            if next_knock is not None and end_time >= next_knock:
                add_knock(chunk, 0, args.knock_dbfs, sample_rate)
                log.info(f'Knock at {args.knock_dbfs} dBFS')
                next_knock += args.knock_every
            pcm = np.clip(np.round(chunk * FULL_SCALE), -FULL_SCALE, FULL_SCALE - 1)
            ring.send(packet(pcm.astype('<i2').tobytes(), sample_rate, seqnum, end_time))
            seqnum += 1
            stop.wait(max(0.0, end_time - time.time()))
    finally:
        ring.close()


if __name__ == '__main__':
    main()
