"""Loads a Python sensor driver from src/python against a fake I2C bus.

Goby and the generated <driver>_goby module are stubbed; the protobuf modules are the real
generated ones, found through JAIABOT_PYTHON_PROTO_DIR.
"""
import importlib.util
import os
import sys
import types

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
PROTO_DIR = os.environ.get('JAIABOT_PYTHON_PROTO_DIR')


class Clock:
    t = 1000.0


class Bus:
    """The fake bus the next smbus.SMBus() returns; each test sets it."""
    factory = None


_stubs_installed = False


def _install_stubs():
    global _stubs_installed
    _stubs_installed = True

    smbus = types.ModuleType('smbus')
    smbus.SMBus = lambda bus=1: Bus.factory(bus)
    sys.modules['smbus'] = smbus

    sys.path.insert(0, PROTO_DIR)
    # the generated goby protobuf modules stand in for the bindings' own
    goby = types.ModuleType('goby')
    goby.__path__ = [os.path.join(PROTO_DIR, 'goby')]
    goby.time = types.SimpleNamespace(now=lambda: Clock.t)
    goby.glog = types.SimpleNamespace(install=lambda: None)
    goby.run = lambda app: 0
    for name in [m for m in sys.modules if m == 'goby' or m.startswith('goby.')]:
        del sys.modules[name]
    sys.modules['goby'] = goby


def load_driver(subdir, name, groups):
    """Imports src/python/<subdir>/<name>.py; its application records what it publishes."""
    if not _stubs_installed:
        _install_stubs()

    driver_dir = os.path.join(REPO, 'src', 'python', subdir)
    sys.path.insert(0, driver_dir)

    app_module = types.ModuleType(f'{name}_goby')

    class SingleThreadApplication:
        cfg = None

        def __init__(self, loop_frequency_hertz):
            self.published = []
            portal = types.SimpleNamespace(
                publish=lambda group, msg: self.published.append((group, msg)),
                subscribe=lambda *a: None)
            self.interprocess = lambda: portal

    app_module.SingleThreadApplication = SingleThreadApplication
    app_module.groups = types.SimpleNamespace(**groups)
    sys.modules[f'{name}_goby'] = app_module

    spec = importlib.util.spec_from_file_location(name, os.path.join(driver_dir, f'{name}.py'))
    driver = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(driver)
    return driver


def health(app, name):
    from goby.middleware.protobuf import coroner_pb2
    h = coroner_pb2.ThreadHealth(name=name)
    h.state = coroner_pb2.HEALTH__OK
    app.health(h)
    return h
