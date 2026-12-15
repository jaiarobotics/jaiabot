"""Runs the configuration generators in config/gen the way systemd and the
launch files do: as scripts, configured through the environment or a debconf
selections file."""

import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

SOURCE_DIR = pathlib.Path(__file__).resolve().parents[3]
GEN_DIR = SOURCE_DIR / "config" / "gen"
TEMPLATES_DIR = SOURCE_DIR / "config" / "templates"
STUBS_DIR = pathlib.Path(__file__).resolve().parent / "stubs"

DEBCONF_PACKAGE = "jaiabot-embedded"


def find_bin_dir():
    """The generators run the built jaia_ip and jaia_bounds. ctest passes the
    build's bin directory; outside ctest they are taken from $PATH."""
    bin_dir = os.environ.get("JAIABOT_BIN_DIR")
    if not bin_dir:
        jaia_ip = shutil.which("jaia_ip")
        if not jaia_ip:
            raise RuntimeError("jaia_ip not found: set JAIABOT_BIN_DIR to the bin directory "
                               "of a jaiabot build")
        bin_dir = os.path.dirname(jaia_ip)
    for tool in ("jaia_ip", "jaia_bounds"):
        if not os.access(os.path.join(bin_dir, tool), os.X_OK):
            raise RuntimeError(tool + " not found in " + bin_dir + ": build jaiabot first")
    return bin_dir


BIN_DIR = find_bin_dir()


class GenEnv:
    """A scratch directory for everything the generators write, and an
    environment free of the caller's own jaia_* settings."""

    def __init__(self):
        self.dir = tempfile.mkdtemp(prefix="jaiabot_test_config_gen_")
        self.log_dir = os.path.join(self.dir, "log")
        stub_bin = os.path.join(self.dir, "bin")
        os.makedirs(stub_bin)
        self.system_calls_log = os.path.join(self.dir, "system_calls")
        # stand in for the tools systemd.py changes the running system with
        for tool in ("systemctl", "a2ensite"):
            path = os.path.join(stub_bin, tool)
            with open(path, "w") as f:
                f.write('#!/bin/sh\necho "{} $@" >> "{}"\nexit 0\n'.format(
                    tool, self.system_calls_log))
            os.chmod(path, 0o755)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("jaia_")}
        python_path = [str(STUBS_DIR), os.environ.get("PYTHONPATH")]
        self.env.update(
            PATH=os.pathsep.join([stub_bin, BIN_DIR, os.environ["PATH"]]),
            PYTHONPATH=os.pathsep.join(filter(None, python_path)),
            # systemd.py falls back to this when there is no login name to take
            USER=os.environ.get("USER", "jaia"))

    def cleanup(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def system_calls(self):
        """The systemctl and a2ensite command lines run so far."""
        if not os.path.exists(self.system_calls_log):
            return []
        with open(self.system_calls_log) as f:
            return f.read().splitlines()

    def app_config(self, node_type, app, **jaia_environment):
        """Run bot.py or hub.py for one app with the given jaia_* environment
        variables, and return the completed process."""
        env = dict(self.env, jaia_log_dir=self.log_dir)
        env.update({key: str(value) for key, value in jaia_environment.items()})
        return subprocess.run([sys.executable, str(GEN_DIR / (node_type + ".py")), app],
                              env=env, capture_output=True, text=True)

    def systemd_units(self, name, **answers):
        """Run systemd.py against debconf 'answers' and return the files it
        wrote, by file name."""
        out_dir = os.path.join(self.dir, name)
        systemd_dir = os.path.join(out_dir, "systemd")
        apache_sites_dir = os.path.join(out_dir, "apache")
        os.makedirs(systemd_dir)
        os.makedirs(apache_sites_dir)
        selections = os.path.join(out_dir, "selections")
        with open(selections, "w") as f:
            for question, value in answers.items():
                f.write("{0}\t{0}/{1}\tstring\t{2}\n".format(DEBCONF_PACKAGE, question, value))
        result = subprocess.run([sys.executable, str(GEN_DIR / "systemd.py"),
                                 "--debconf_selections", selections,
                                 "--jaiabot_bin_dir", BIN_DIR,
                                 "--jaiabot_share_dir", "/usr/share",
                                 "--goby_bin_dir", "/usr/bin",
                                 "--moos_bin_dir", "/usr/bin",
                                 "--systemd_dir", systemd_dir,
                                 "--apache_sites_dir", apache_sites_dir,
                                 "--log_dir", self.log_dir],
                                env=self.env, capture_output=True, text=True)
        if result.returncode != 0:
            raise RuntimeError("systemd.py failed for " + name + ":\n" + result.stdout +
                               result.stderr)
        units = dict()
        for directory in (systemd_dir, apache_sites_dir):
            for unit in os.listdir(directory):
                with open(os.path.join(directory, unit)) as f:
                    units[unit] = f.read()
        return units


# Debconf answers for one node of each kind
NODES = {
    "bot_hydro": dict(type="bot", fleet_id=7, bot_id=3, mode="runtime", comms_links="xbee, wifi",
                      electronics_stack=2, arduino_type="spi", bot_type="hydro",
                      imu_type="bno085", temperature_sensor_type="tsys01",
                      motor_harness_type="rpm_and_thermistor", camera_positions="aft",
                      additional_sensors="turner_c_fluor, aml, ppk"),
    "bot_pam": dict(type="bot", fleet_id=7, bot_id=4, mode="runtime", comms_links="wifi",
                    bot_type="pam", pam_connection_type="uart"),
    "bot_bio": dict(type="bot", fleet_id=7, bot_id=5, mode="runtime", comms_links="wifi",
                    bot_type="bio", temperature_sensor_type="tsys01",
                    additional_sensors="turner_c_fluor_2"),
    "bot_storm_sim": dict(type="bot", fleet_id=7, bot_id=6, mode="simulation", warp=5,
                          comms_links="wifi, iridium", bot_type="storm"),
    "hub": dict(type="hub", fleet_id=7, hub_id=1, mode="runtime", comms_links="xbee, wifi",
                led_type="hub_led"),
    "hub_sim": dict(type="hub", fleet_id=7, hub_id=2, mode="simulation", warp=5,
                    comms_links="wifi, iridium"),
}


def all_units(gen_env):
    """The units of every node in NODES, as {node: {file name: contents}}."""
    return {node: gen_env.systemd_units(node, **answers) for node, answers in NODES.items()}


def apps_configured_by(unit):
    """The (generator, app) pairs a unit asks for configuration with
    -C '<path to bot.py or hub.py> <app>'."""
    return set(re.findall(r"-C '\S*/(bot|hub)\.py (\S+)'", unit))


def jaia_environment(unit):
    """The jaia_* variables a unit sets for the generator it runs."""
    environment = dict()
    for assignment in re.findall(r'^Environment="(jaia_.*)"$', unit, flags=re.MULTILINE):
        key, _, value = assignment.partition("=")
        environment[key] = value.replace("%%", "%").replace('\\"', '"').replace("\\\\", "\\")
    return environment


def unit_settings(unit, key):
    """The value of every 'key=' line in a unit."""
    return re.findall(r"^" + re.escape(key) + r"=(.*)$", unit, flags=re.MULTILINE)
