#!/usr/bin/env python3

"""kill-jaiabot-processes.sh must stop everything the simulator launch files start.

The script keeps its own list of process names, so a process added to a
launch file and not to the script is left running, holding its ports, and the
next simulator launch fails. A process started as "python3 <script>" is named
python3, so the script has to find it by its command line instead.
"""

import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

SOURCE_DIR = pathlib.Path(__file__).resolve().parents[3]
LAUNCH_DIR = SOURCE_DIR / "config" / "launch" / "simulation"
KILL_SCRIPT = SOURCE_DIR / "scripts" / "dev" / "kill-jaiabot-processes.sh"

# written by generate_all_launch.sh, and only starts the other launch files
GENERATED_LAUNCH_FILES = {"all.launch"}


def commands(launch_file):
    """The command line of each process a goby_launch file starts."""
    for line in launch_file.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        command = re.sub(r"^\[[^\]]*\]\s*", "", line)
        if command.startswith("/bin/bash -c "):
            # bash is replaced by whatever it execs
            yield from re.findall(r"\bexec ([^|\"]+)", command)
        else:
            yield command


def launched():
    """The executables and the Python scripts the launch files start, the
    scripts as <directory>/<script> when the launch file gives a path."""
    executables, python_scripts = set(), set()
    for launch_file in sorted(LAUNCH_DIR.rglob("*.launch")):
        if launch_file.name in GENERATED_LAUNCH_FILES:
            continue
        for command in commands(launch_file):
            words = command.split()
            program = os.path.basename(words[0])
            if program == "python3":
                python_scripts.add("/".join(words[1].split("/")[-2:]))
            elif program.endswith(".py"):
                python_scripts.add(program)
            elif not program.endswith(".launch"):
                executables.add(program)
    return executables, python_scripts


def kill_list(array):
    """The entries of one of the script's bash arrays."""
    match = re.search(array + r"=\((.*?)\)", KILL_SCRIPT.read_text(), flags=re.DOTALL)
    return set(match.group(1).split()) if match else set()


class KillProcessesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.executables, cls.python_scripts = launched()

    def test_launch_files_are_understood(self):
        self.assertLessEqual({"gobyd", "goby_launch", "goby_coroner", "jaiabot_storm_manager",
                              "MOOSDB", "moos_gen.sh"}, self.executables)
        self.assertLessEqual({"motor/rpm.py", "rest_api/app.py", "Iridium9602.py"},
                             self.python_scripts)

    def test_every_launched_executable_is_killed(self):
        self.assertEqual(sorted(self.executables - kill_list("ProcessArray")), [])

    def test_every_launched_python_script_is_killed(self):
        self.assertEqual(sorted(self.python_scripts - kill_list("PythonScriptArray")), [])

    def test_python_scripts_are_not_killed_by_process_name(self):
        self.assertEqual(sorted(name for name in kill_list("ProcessArray")
                                if name.endswith(".py")), [])


SUDO_STUB = """#!/bin/sh
echo "$@" >> "$SUDO_LOG"
if [ "$1" = kill ]; then
    exit "$SUDO_KILL_STATUS"
fi
exit 1
"""


@unittest.skipUnless(shutil.which("pgrep"), "the script finds Python scripts with pgrep")
class KillPythonScriptsTest(unittest.TestCase):
    """Runs the script against processes started here, with a sudo that
    records what it is asked to do and signals nothing."""

    def setUp(self):
        self.dir = pathlib.Path(tempfile.mkdtemp(prefix="jaiabot_test_sim_launch_"))
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        stub_bin = self.dir / "bin"
        stub_bin.mkdir()
        sudo = stub_bin / "sudo"
        sudo.write_text(SUDO_STUB)
        sudo.chmod(0o755)
        self.sudo_log = self.dir / "sudo.log"
        self.env = dict(os.environ, SUDO_LOG=str(self.sudo_log),
                        PATH=os.pathsep.join([str(stub_bin), os.environ["PATH"]]))
        self.script = self.dir / "rest_api" / "app.py"
        self.script.parent.mkdir()
        self.script.write_text('import time\nprint("running", flush=True)\ntime.sleep(60)\n')
        self.rest_api = self.start_python(self.script)

    def start(self, command, **kwargs):
        process = subprocess.Popen([str(word) for word in command], **kwargs)
        self.addCleanup(process.wait)
        self.addCleanup(process.terminate)
        return process

    def start_python(self, *arguments):
        process = self.start([sys.executable, *arguments], stdout=subprocess.PIPE)
        self.addCleanup(process.stdout.close)
        # sys.executable can be a launcher that only then runs the interpreter
        process.stdout.readline()
        return process

    def kill(self, sudo_kill_status):
        result = subprocess.run(["bash", str(KILL_SCRIPT)], capture_output=True, text=True,
                                env=dict(self.env, SUDO_KILL_STATUS=str(sudo_kill_status)))
        killed = set()
        for line in self.sudo_log.read_text().splitlines():
            words = line.split()
            if words[0] == "kill":
                killed.update(int(pid) for pid in words[1:])
        return result, killed

    def test_only_the_process_running_the_script_is_killed(self):
        backup = self.script.with_name("app.py.backup")
        shutil.copy(self.script, backup)
        other_script = self.dir / "other.py"
        shutil.copy(self.script, other_script)
        bystanders = [self.start_python(backup),
                      self.start_python(other_script, self.script),
                      self.start(["tail", "-f", self.script], stdout=subprocess.DEVNULL)]

        result, killed = self.kill(sudo_kill_status=0)

        started_here = {process.pid for process in [self.rest_api] + bystanders}
        self.assertEqual(killed & started_here, {self.rest_api.pid})
        self.assertIn("found and killed: rest_api/app.py", result.stdout)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_a_failed_kill_is_not_reported_as_killed(self):
        result, killed = self.kill(sudo_kill_status=1)

        self.assertIn(self.rest_api.pid, killed)
        self.assertNotIn("found and killed: rest_api/app.py", result.stdout)
        self.assertIn("failed to kill: rest_api/app.py", result.stdout)
        self.assertNotEqual(result.returncode, 0)


if __name__ == "__main__":
    unittest.main()
