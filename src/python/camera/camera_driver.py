#!/usr/bin/env python3

# JaiaBot Camera Driver version 0.0.1 alpha


import time
import os
import argparse
from jaiabot.messages.camera_driver_pb2 import *
import logging
from datetime import datetime
from typing import *
from jaia_serial import JaiaSerial
from system_clock import parse_ctime, set_system_time
import subprocess
import signal


CAMERA_DRIVER_VERSION = 2

def parse_args():
    parser = argparse.ArgumentParser(description='JaiaBot Camera Driver')
    parser.add_argument('--device', required=True, help='Serial device to listen for camera commands')
    parser.add_argument('--simulate', action='store_true', help='Just print the commands, do not execute them')

    global args
    args = parser.parse_args()

    global log
    logging.basicConfig(level=logging.INFO)
    log = logging.getLogger('camera_driver')


def now_string():
    return datetime.now().strftime("%Y%m%d-%H%M%S-%f")


class MockCamera:

    def do_command(self, command: CameraCommand):
        log.info(command)


    def loop(self):
        pass


class Camera:
    image_capture_interval: float
    last_image_capture: float
    videoprocess: subprocess.Popen[bytes]
    directory: str


    def __init__(self):
        self.image_capture_interval = None
        self.last_image_capture = 0.0
        self.rpicam_proc = None
        self.directory = '/var/log/jaiabot/camera/'


    @property
    def output_dir(self):
        dir = self.directory + datetime.now().strftime('%Y-%m-%d')
        os.makedirs(dir, exist_ok=True)
        return dir


    def do_command(self, command: CameraCommand):
        log.info(f'Doing command: {command}')

        if command.datetime != "" and command.type != CameraCommand.CameraCommandType.STOP_VIDEO:
            local_time = parse_ctime(command.datetime)
            if local_time is None:
                log.warning(f"Ignoring invalid datetime: {command.datetime!r}")
            else:
                try:
                    set_system_time(local_time)
                    log.info(f"Set date to {command.datetime}")
                except Exception as e:
                    log.warning(f"Failed to set date to {command.datetime}: {e}")

        if command.type == CameraCommand.CameraCommandType.START_IMAGES:
            self.image_capture_interval = command.image_capture_interval
            

        elif command.type == CameraCommand.CameraCommandType.STOP_IMAGES:
            self.image_capture_interval = None
                    
        elif command.type == CameraCommand.CameraCommandType.START_VIDEO:
            # Start recording video with MP4 output. Timeout of 0 prevents the process from exiting after its 4 second default. 
            video_cmd = [
                "rpicam-vid",
                "--codec", "libav",
                "--libav-format", "mp4",
                "--timeout", "0",
                "--width", "1920",
                "--height", "1080",
                "--bitrate", "5000000",
                "--intra", "30",
                "--framerate", "30",
                "--output", f"{self.output_dir}/video-{now_string()}.mp4"
            ]
            self.rpicam_proc = subprocess.Popen(video_cmd)

        elif command.type == CameraCommand.CameraCommandType.STOP_VIDEO:
            # Check if we have an rpicam-vid process running before we try to kill it, otherwise we end up corrupting video files
            if self.rpicam_proc and self.rpicam_proc.poll() is None:
                log.info("Stop video")
                self.rpicam_proc.send_signal(signal.SIGINT)
                try:
                    self.rpicam_proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    self.rpicam_proc.kill()
        
        else:
            log.warning(f'Unknown CameraCommand.type: {command.type}')


    def loop(self):
        if self.image_capture_interval is not None:
            t = time.time()
            if t - self.last_image_capture > self.image_capture_interval:
                self.last_image_capture = t
                os.system(f'rpicam-still --timeout 1 --autofocus-mode auto --output {self.output_dir}/image-{now_string()}.jpg')

def main():
    if args.simulate:
        cam = MockCamera()
    else:
        cam = Camera()

    port = JaiaSerial(args.device)

    while True:
        command = port.read(CameraCommand, timeout=0.1)

        if command is not None:
            log.info(f'Received command: {command}')

            response = CameraResponse()
            response.id = command.id

            if command.type == CameraCommand.CameraCommandType.GET_METADATA:
                response.metadata.driver_version = CAMERA_DRIVER_VERSION

            cam.do_command(command)

            port.write(response)
            log.info(f'Sent response: {response}')

        cam.loop()


if __name__ == '__main__':
    parse_args()
    main()
