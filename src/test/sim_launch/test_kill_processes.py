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


if __name__ == "__main__":
    unittest.main()
