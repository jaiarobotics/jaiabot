import os
import sys
from pathlib import Path
from string import Template

from common import is_simulation
from common import config
import common.comms
import common.udp

MINIMAL_LOG_OVERRIDE = '/etc/jaiabot/goby_logger_minimal.pb.cfg'

def bot_id_to_node_id(bot_id):
    return bot_id+common.comms.hub_node_id+1

def moos_port(node_id):
    return 9000 + node_id

def moos_simulator_port(node_id):
    return 9100 + node_id

def gpsd_device(node_id):
    return "udp://127.0.0.1:" + str(common.udp.gpsd_udp_port(node_id))

def gpsd_simulator_udp_port(node_id):
    return common.udp.gpsd_udp_port(node_id)

def gpsd_port(node_id):
    if is_simulation():
        return 32100 + node_id
    else:
        default_gpsd_port=2947
        return default_gpsd_port

def serial_camera_port(bot_id: int, jaia_iridium_enabled: bool) -> str:
    """Get the device path to the serial port connected to the Pi Zero device running the camera driver.

    Args:
        bot_id (int): The bot id.
        jaia_iridium_enabled (bool): Whether Iridium is enabled on the bot.

    Returns:
        str: Path to the serial port, i.e. "/dev/ttyAMA5"
    """
    if is_simulation():
        return f"/tmp/bot{bot_id}_camera_0"

    if jaia_iridium_enabled:
        return '/dev/ttyAMA3'
    else:
        return '/dev/ttyAMA5' # TODO: Change to /dev/rpicam when camera udev rules are updated

def helm_tick_config(jaia_electronics_stack):
    if jaia_electronics_stack in ('1', '2'):
        return dict(helm_app_tick=5, helm_comms_tick=5, total_after_dive_gps_fix_checks=75)
    else:
        return dict(helm_app_tick=1, helm_comms_tick=4, total_after_dive_gps_fix_checks=15)

def arduino_dev_location(jaia_arduino_type):
    if jaia_arduino_type == 'usb':
        return '/dev/arduino'
    else:
        return '/dev/ttyAMA1'

def payload_flags(bot_type):
    return dict(
        pam_enabled=(bot_type == 'PAM'),
        # Ignore health warnings from UDP gateway if data comes from BIO payload board
        salinity_enabled=(bot_type != 'BIO'),
        bar30_enabled=(bot_type != 'BIO'),
    )

def imu_type(jaia_imu_type):
    return 'sim' if is_simulation() else jaia_imu_type

def total_imu_issue_checks(imu_install_type):
    # Retrofit IMUs are loosened based on test results gathered from Tiger Team
    return 10 if imu_install_type == 'retrofit' else 4

def pressure_sensor_type():
    return 'sim' if is_simulation() else 'bar30'

def arduino_bounds():
    return config.read_pb_cfg_block('/etc/jaiabot/bounds.pb.cfg', 'bounds')

def xbee_info():
    return config.read_pb_cfg_block('/etc/jaiabot/xbee_info.pb.cfg', 'xbee')

# bots provisioned before dual fluorometer support have a single unnumbered file, which
# belongs to the first fluorometer
def fluorometer_coefficients():
    return config.read_pb_cfg_block('/etc/jaiabot/fluorometer_coefficients.pb.cfg', 'fluorometer_coefficients')

def fluorometer_coefficients_2():
    return config.read_pb_cfg_block('/etc/jaiabot/fluorometer_coefficients_2.pb.cfg', 'fluorometer_coefficients')

def _logger_config_error(text):
    try:
        from google.protobuf import text_format
        from goby.zeromq.protobuf.logger_config_pb2 import LoggerConfig
    except ImportError:
        return None
    try:
        text_format.Parse(text, LoggerConfig())
    except text_format.ParseError as e:
        return str(e)
    return None

# A syntax error here would stop goby_logger and with it the full log, so an override that
# doesn't parse leaves the minimal log out instead.
def minimal_log(log_dir, override=MINIMAL_LOG_OVERRIDE):
    minimal_log_dir = os.path.join(log_dir, 'minimal')
    override = Path(override)
    if override.is_file():
        text = Template(override.read_text()).safe_substitute(minimal_log_dir=minimal_log_dir)
        error = _logger_config_error(text)
        if error:
            sys.stderr.write(f'Warning: {override} is not valid, so the minimal log is disabled: {error}\n')
            return ''
    else:
        text = Template(Path(common.jaia_templates_dir, 'bot', 'goby_logger_minimal.pb.cfg.in').read_text()).safe_substitute(minimal_log_dir=minimal_log_dir)
    Path(minimal_log_dir).mkdir(parents=True, exist_ok=True)
    return text
