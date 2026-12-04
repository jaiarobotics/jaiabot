"""Tasks that handle the fleet's secrets must not let Ansible log them.

The JCU runs playbooks with the jaia_json_file callback, which writes every task's
result to /var/log/jaiabot/ansible/, and serves those logs and the playbook's stdout
to anyone who can reach it. A task whose arguments, result or facts carry the RF or
DCCL encryption password or a WireGuard private key must therefore be no_log, as must
any task that reads a variable such a task registered: a loop over registered results
logs each item in full.

The debconf module is included whatever it sets, as its result reports the package's
other answers too.
"""

import pathlib
import re
import unittest

import yaml

ANSIBLE_DIR = pathlib.Path(__file__).resolve().parents[3] / "config" / "ansible"

SECRET_NAMES = ("rf_encryption_password", "dccl_encryption_password", "dccl_password",
                "generated_password", "private_vpn_keys")
SECRET_SOURCES = re.compile(r"debconf get|debconf-show|wg genkey|wg pubkey|lookup\(['\"]password")
DEBCONF_MODULES = ("debconf", "ansible.builtin.debconf")
COMMAND_MODULES = ("command", "shell", "raw", "ansible.builtin.command",
                   "ansible.builtin.shell", "ansible.builtin.raw")
TASK_LISTS = ("tasks", "pre_tasks", "post_tasks", "handlers", "block", "rescue", "always")
# Not logged as given: conditions are only evaluated, and a name is fixed text
UNLOGGED_KEYS = ("name", "when", "failed_when", "changed_when", "until", "tags",
                 "register", "no_log")

# Tasks that must be found, so a change to the walk cannot pass by finding nothing
EXPECTED = {
    ("tasks/read-debconf.yml", "Capture debconf settings"),
    ("tasks/read-debconf.yml", "Capture debconf settings from the database"),
    ("tasks/read-debconf.yml", "Parse debconf settings into variables (such as jaiabot_embedded_type == hub)"),
    ("tasks/read-debconf.yml", "Parse debconf settings from the database"),
    ("update-dccl-password.yml", "Create new dccl_password"),
    ("update-dccl-password.yml", "Set new dccl_encryption_password"),
    ("change-comms-links.yml", "Set new comms_link debconf"),
    ("cloud/tasks/vfleet-vpn-setup.yml", "Generate WireGuard private key for each instance"),
    ("cloud/tasks/vfleet-vpn-setup.yml", "Add WireGuard private keys to private_vpn_keys dictionary"),
    ("cloud/tasks/vfleet-vpn-setup.yml", "Generate WireGuard public key for each instance"),
    ("cloud/tasks/vfleet-vpn-setup.yml", "Add WireGuard public keys to public_vpn_keys dictionary"),
}


def strings(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for value in node.values():
            yield from strings(value)
    elif isinstance(node, list):
        for item in node:
            yield from strings(item)


def is_no_log(node, inherited):
    value = node.get("no_log", inherited)
    return value is True or str(value).lower() in ("true", "yes")


def tasks(node, inherited=False):
    """Every task in a playbook or task file, with whether no_log reaches it."""
    if isinstance(node, list):
        for item in node:
            yield from tasks(item, inherited)
    elif isinstance(node, dict):
        no_log = is_no_log(node, inherited)
        children = [node[key] for key in TASK_LISTS if isinstance(node.get(key), list)]
        if children:
            for child in children:
                yield from tasks(child, no_log)
        elif "hosts" not in node:
            yield node, no_log


def logged_text(task):
    return "\n".join(strings({k: v for k, v in task.items() if k not in UNLOGGED_KEYS}))


def command_line(task):
    for module in COMMAND_MODULES:
        if module in task:
            value = task[module]
            return value.get("cmd", "") + " ".join(value.get("argv", [])) if isinstance(value, dict) else str(value)
    return ""


def secret_tasks(path):
    """The tasks in one file that handle a secret, each with whether it is no_log."""
    with open(path) as f:
        # Vars and inventory files are a mapping, not a list of plays or tasks
        found = list(tasks([doc for doc in yaml.safe_load_all(f) if isinstance(doc, list)]))
    names = list(SECRET_NAMES)
    flagged = {}
    # Registered results of a secret task are themselves secret, wherever they are read
    changed = True
    while changed:
        changed = False
        for i, (task, no_log) in enumerate(found):
            if i in flagged:
                continue
            text = logged_text(task)
            if (any(name in text for name in names) or SECRET_SOURCES.search(text)
                    or any(module in task for module in DEBCONF_MODULES)):
                flagged[i] = no_log
                if isinstance(task.get("register"), str) and task["register"] not in names:
                    names.append(task["register"])
                changed = True
    return [(found[i][0], no_log, names) for i, no_log in sorted(flagged.items())]


class TestNoLogSecrets(unittest.TestCase):
    maxDiff = None

    def setUp(self):
        self.found = []
        for path in sorted(ANSIBLE_DIR.rglob("*.yml")):
            rel = str(path.relative_to(ANSIBLE_DIR))
            for task, no_log, names in secret_tasks(path):
                self.found.append(((rel, task.get("name", "<unnamed>")), task, no_log, names))

    def test_known_secret_tasks_are_found(self):
        self.assertEqual(EXPECTED - {where for where, _, _, _ in self.found}, set())

    def test_secret_tasks_are_no_log(self):
        offenders = ["{}: {}".format(*where) for where, _, no_log, _ in self.found if not no_log]
        self.assertEqual(offenders, [], "these tasks handle a secret and need no_log: true")

    def test_secrets_are_not_put_on_a_command_line(self):
        # Any user on the node can read another process's arguments
        offenders = ["{}: {}".format(*where) for where, task, _, names in self.found
                     if any(name in command_line(task) for name in names)]
        self.assertEqual(offenders, [], "pass the secret on stdin instead")


if __name__ == "__main__":
    unittest.main()
