#!/usr/bin/env python3

"""The full offload's copy from a bot, and the bot's archive step, against local directories.

ssh is a stub that runs the remote command on this machine, so jaiahub-dataoffload.sh takes the
same path it takes against a real bot: the lock is held by the rsync at the far end, through
--rsync-path. A second stub directory, put first on the far end's PATH only, slows that rsync
down so a test can hold a copy open.
"""

import os
import pathlib
import signal
import stat
import subprocess
import tempfile
import textwrap
import time
import unittest

SOURCE_DIR = pathlib.Path(__file__).resolve().parents[3]
HUB_SCRIPT = SOURCE_DIR / "src" / "sh" / "data-offload" / "jaiahub-dataoffload.sh"
POST_SCRIPT = SOURCE_DIR / "src" / "sh" / "data-offload" / "jaiabot-postdataoffload.sh"
CLOUDHUB_SCRIPT = SOURCE_DIR / "src" / "sh" / "data-offload" / "jaiahub-dataoffload-cloudhub.sh"
TO_S3_SCRIPT = SOURCE_DIR / "src" / "sh" / "data-offload" / "jaia-cloudhub-minimal-to-s3.sh"

LOCK_BUSY = 75
WAITING = "jaia-offload: waiting for another hub"
COPYING = "jaia-offload: copying"
# recent enough that the archive step's purge keeps them
OLD_MTIME = int(time.time()) - 2 * 86400

STUB_SSH = """#!/bin/bash
while [[ $# -gt 0 ]]; do
    case "$1" in
        -o|-p|-i|-l) shift 2 ;;
        -*) shift ;;
        *) shift; break ;;
    esac
done
if [[ -n "${STUB_REMOTE_PATH:-}" ]]; then
    export PATH="${STUB_REMOTE_PATH}:${PATH}"
fi
exec bash -c "$*"
"""

SLOW_RSYNC = """#!/bin/bash
sleep "${STUB_RSYNC_DELAY:-0}"
exec /usr/bin/rsync --bwlimit="${STUB_RSYNC_BWLIMIT:-0}" "$@"
"""


def write_executable(path, text):
    path.write_text(text)
    path.chmod(path.stat().st_mode | stat.S_IXUSR)


class DataOffloadScriptTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = pathlib.Path(self.tmp.name)
        self.log_dir = root / "bot" / "1"
        self.staging = root / "staging"
        self.archive = root / "archive"
        self.offload = root / "bot_offload"
        self.partial = self.offload / ".rsync-partial"
        self.lock = root / "staging.lock"
        for d in (self.log_dir, self.staging):
            d.mkdir(parents=True)

        stubs = root / "stubs"
        stubs.mkdir()
        write_executable(stubs / "ssh", STUB_SSH)
        remote_stubs = root / "remote_stubs"
        remote_stubs.mkdir()
        write_executable(remote_stubs / "rsync", SLOW_RSYNC)

        self.env = dict(os.environ)
        self.env["PATH"] = f"{stubs}:{self.env['PATH']}"
        self.remote_stubs = remote_stubs

        self.logs = {}
        for name, size in (("bot1_fleet1_20261201T010000.goby", 300_000),
                           ("bot1_fleet1_20261201T020000.goby", 200_000)):
            path = self.staging / name
            path.write_bytes(os.urandom(size))
            os.utime(path, (OLD_MTIME, OLD_MTIME))
            self.logs[name] = path.read_bytes()

    def tearDown(self):
        self.tmp.cleanup()

    def slow_remote(self, delay=0, bwlimit=0):
        env = dict(self.env)
        env["STUB_REMOTE_PATH"] = str(self.remote_stubs)
        env["STUB_RSYNC_DELAY"] = str(delay)
        env["STUB_RSYNC_BWLIMIT"] = str(bwlimit)
        return env

    def start_offload(self, lock_wait=30, env=None, offload=None):
        return subprocess.Popen(
            ["bash", str(HUB_SCRIPT), str(self.staging), str(offload or self.offload),
             "192.0.2.1", str(lock_wait)],
            env=env or self.env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            start_new_session=True)

    def run_offload(self, **kwargs):
        proc = self.start_offload(**kwargs)
        out, _ = proc.communicate(timeout=60)
        return proc.returncode, out

    def hold_lock(self):
        holder = subprocess.Popen(["flock", str(self.lock), "sleep", "60"],
                                  start_new_session=True)
        for _ in range(50):
            if subprocess.run(["flock", "-n", str(self.lock), "true"]).returncode != 0:
                return holder
            time.sleep(0.1)
        self.fail("lock holder never took the lock")

    @staticmethod
    def release_lock(holder):
        os.killpg(holder.pid, signal.SIGKILL)
        holder.wait()

    def assert_copied(self, offload=None):
        offload = offload or self.offload
        self.assertEqual(sorted(p.name for p in offload.iterdir() if not p.name.startswith(".")),
                         sorted(self.logs))
        for name, data in self.logs.items():
            self.assertEqual((offload / name).read_bytes(), data)
            self.assertEqual((offload / name).stat().st_mtime, OLD_MTIME)
            self.assertEqual((self.staging / name).stat().st_mtime, OLD_MTIME)

    def test_copies_staging_and_keeps_modification_times(self):
        rc, out = self.run_offload()
        self.assertEqual(rc, 0, out)
        self.assertIn(COPYING, out)
        self.assertNotIn(WAITING, out)
        self.assert_copied()

    def test_waits_for_the_lock_then_gives_up_with_its_own_exit_code(self):
        holder = self.hold_lock()
        try:
            rc, out = self.run_offload(lock_wait=2)
        finally:
            self.release_lock(holder)
        self.assertEqual(rc, LOCK_BUSY, out)
        self.assertIn(WAITING, out)
        self.assertNotIn(COPYING, out)
        self.assertFalse(self.offload.exists() and any(self.offload.iterdir()))

    def test_copies_once_the_lock_is_freed(self):
        holder = self.hold_lock()
        proc = self.start_offload(lock_wait=30)
        time.sleep(2)
        self.release_lock(holder)
        out, _ = proc.communicate(timeout=60)
        self.assertEqual(proc.returncode, 0, out)
        self.assertLess(out.index(WAITING), out.index(COPYING))
        self.assert_copied()

    def test_a_second_hub_waits_for_the_first_hubs_copy(self):
        second_offload = self.offload.parent / "second_hub_offload"
        first = self.start_offload(env=self.slow_remote(delay=3))
        time.sleep(1)
        second = self.start_offload(offload=second_offload)
        first_out, _ = first.communicate(timeout=60)
        second_out, _ = second.communicate(timeout=60)

        self.assertEqual(first.returncode, 0, first_out)
        self.assertEqual(second.returncode, 0, second_out)
        self.assertNotIn(WAITING, first_out)
        self.assertIn(WAITING, second_out)
        self.assertLess(second_out.index(WAITING), second_out.index(COPYING))
        self.assert_copied()
        self.assert_copied(second_offload)

    def test_an_interrupted_copy_never_leaves_a_file_under_its_real_name(self):
        proc = self.start_offload(env=self.slow_remote(bwlimit=50))
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            if self.offload.exists() and [p for p in self.offload.glob(".*") if p != self.partial]:
                break
            time.sleep(0.2)
        time.sleep(1)
        os.killpg(proc.pid, signal.SIGTERM)
        proc.communicate(timeout=30)

        visible = [p.name for p in self.offload.iterdir() if not p.name.startswith(".")]
        for name in visible:
            self.assertEqual((self.offload / name).read_bytes(), self.logs[name])
        partials = list(self.partial.iterdir())
        self.assertTrue(partials, "the interrupted file should be kept in the partial directory")
        for partial in partials:
            self.assertNotIn(partial.name, visible)
            self.assertLess(partial.stat().st_size, len(self.logs[partial.name]))

        rc, out = self.run_offload()
        self.assertEqual(rc, 0, out)
        self.assert_copied()
        self.assertFalse(self.partial.exists() and any(self.partial.iterdir()))

    def test_stale_partials_are_removed(self):
        self.partial.mkdir(parents=True)
        stale = self.partial / "bot1_fleet1_20261120T010000.goby"
        stale.write_bytes(b"x" * 100)
        day_and_a_bit = time.time() - 25 * 3600
        os.utime(stale, (day_and_a_bit, day_and_a_bit))
        recent = self.partial / "bot1_fleet1_20261202T010000.goby"
        recent.write_bytes(b"x" * 100)

        rc, out = self.run_offload()
        self.assertEqual(rc, 0, out)
        self.assertFalse(stale.exists())
        self.assertTrue(recent.exists())

    def run_post_offload(self):
        return subprocess.run(
            ["bash", str(POST_SCRIPT), str(self.log_dir), str(self.staging), str(self.archive)],
            env=self.env, capture_output=True, text=True, timeout=60)

    def test_archive_step_moves_staging_and_keeps_modification_times(self):
        result = self.run_post_offload()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(list(self.staging.iterdir()), [])
        for name, data in self.logs.items():
            self.assertEqual((self.archive / name).read_bytes(), data)
            self.assertEqual((self.archive / name).stat().st_mtime, OLD_MTIME)

    def test_archive_step_leaves_staging_while_a_hub_copies(self):
        holder = self.hold_lock()
        try:
            result = self.run_post_offload()
        finally:
            self.release_lock(holder)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("still copying", result.stdout)
        self.assertEqual(sorted(p.name for p in self.staging.iterdir()), sorted(self.logs))

    def test_purge_spares_staging_inside_the_log_dir_while_a_hub_copies(self):
        staging = self.log_dir / "staging"
        staging.mkdir()
        week_old = int(time.time()) - 10 * 86400
        staged = staging / "bot1_fleet1_20261120T010000.goby"
        debug = self.log_dir / "old_debug.txt"
        for path in (staged, debug):
            path.write_bytes(b"x")
            os.utime(path, (week_old, week_old))

        holder = subprocess.Popen(["flock", str(self.log_dir / "staging.lock"), "sleep", "60"],
                                  start_new_session=True)
        try:
            time.sleep(0.5)
            result = subprocess.run(
                ["bash", str(POST_SCRIPT), str(self.log_dir), str(staging), str(self.archive)],
                env=self.env, capture_output=True, text=True, timeout=60)
        finally:
            self.release_lock(holder)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(staged.exists())
        self.assertFalse(debug.exists())


class CloudHubUploadScriptTest(unittest.TestCase):
    """jaiahub-dataoffload-cloudhub.sh, with the CloudHub a local directory behind the stub ssh."""

    CLOUDHUB_UNREACHABLE = 69
    BYTES_MARKER = "jaia-cloudhub: bytes to send:"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = pathlib.Path(self.tmp.name)
        self.hub_offload = root / "hub" / "bot_offload"
        self.cloudhub_offload = root / "cloudhub" / "bot_offload"
        (self.hub_offload / "ctd_archive").mkdir(parents=True)
        self.files = {"bot1_fleet1_a.goby": 3000, "bot2_fleet1_b.goby": 2000,
                      "ctd_archive/bot1_c.unb": 500}
        for name, size in self.files.items():
            (self.hub_offload / name).write_bytes(os.urandom(size))
        # never uploaded
        (self.hub_offload / "bot1_fleet1_a.h5").write_bytes(os.urandom(700))
        (self.hub_offload / ".rsync-partial").mkdir()
        (self.hub_offload / ".rsync-partial" / "bot1_fleet1_d.goby").write_bytes(os.urandom(900))

        stubs = root / "stubs"
        stubs.mkdir()
        write_executable(stubs / "ssh", STUB_SSH)
        self.env = dict(os.environ)
        self.env["PATH"] = f"{stubs}:{self.env['PATH']}"
        self.root = root

    def tearDown(self):
        self.tmp.cleanup()

    def run_script(self, *options, env=None):
        done = subprocess.run(
            ["bash", str(CLOUDHUB_SCRIPT), *options, "offload", str(self.hub_offload),
             "192.0.2.1", str(self.cloudhub_offload), "1", "10000", "60"],
            env=env or self.env, capture_output=True, text=True, timeout=60)
        return done.returncode, done.stdout + done.stderr

    def measured(self, *options):
        rc, out = self.run_script("--measure", *options)
        self.assertEqual(rc, 0, out)
        lines = [line for line in out.splitlines() if line.startswith(self.BYTES_MARKER)]
        self.assertEqual(len(lines), 1, out)
        return int(lines[0][len(self.BYTES_MARKER):])

    def uploaded(self):
        return sorted(str(path.relative_to(self.cloudhub_offload))
                      for path in self.cloudhub_offload.rglob("*") if path.is_file())

    def test_measuring_counts_what_an_upload_would_send_and_sends_nothing(self):
        self.assertEqual(self.measured(), sum(self.files.values()))
        self.assertEqual(self.uploaded(), [])

    def test_an_upload_sends_everything_but_hidden_and_hdf5_files(self):
        rc, out = self.run_script()
        self.assertEqual(rc, 0, out)
        self.assertEqual(self.uploaded(), sorted(self.files))
        self.assertEqual(self.measured(), 0)

    def test_files_from_sends_only_the_files_listed(self):
        listed = self.root / "files"
        listed.write_text("ctd_archive/bot1_c.unb\nbot1_fleet1_a.goby\nremoved_since.goby\n")
        self.assertEqual(self.measured("--files-from", str(listed)), 3500)

        rc, out = self.run_script("--files-from", str(listed))
        self.assertEqual(rc, 0, out)
        self.assertEqual(self.uploaded(), ["bot1_fleet1_a.goby", "ctd_archive/bot1_c.unb"])
        self.assertEqual(self.measured(), 2000)

    def test_an_unreachable_cloudhub_has_its_own_exit_code(self):
        failing = self.root / "failing"
        failing.mkdir()
        write_executable(failing / "ssh", "#!/bin/bash\nexit 255\n")
        env = dict(self.env)
        env["PATH"] = f"{failing}:{env['PATH']}"
        for options in ((), ("--measure",)):
            rc, out = self.run_script(*options, env=env)
            self.assertEqual(rc, self.CLOUDHUB_UNREACHABLE, out)
            self.assertNotIn(self.BYTES_MARKER, out)


class CloudHubMinimalToS3Test(unittest.TestCase):
    """jaia-cloudhub-minimal-to-s3.sh, with S3 a local directory and hubs uploading through the
    stub ssh. "/" stands in for the S3 mount, as it is always a mount point."""

    BYTES_MARKER = "jaia-cloudhub: bytes to send:"
    NAME = "bot1_fleet1_20261204T010203_minimal.goby"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = pathlib.Path(self.tmp.name)
        self.hub_minimal = root / "hub" / "bot_minimal"
        self.hub_minimal.mkdir(parents=True)
        self.staging = root / "cloudhub" / "bot_minimal"
        self.staging.mkdir(parents=True)
        self.s3 = root / "s3" / "bot_minimal"
        self.log = os.urandom(300000)
        stubs = root / "stubs"
        stubs.mkdir()
        write_executable(stubs / "ssh", STUB_SSH)
        self.env = dict(os.environ)
        self.env["PATH"] = f"{stubs}:{self.env['PATH']}"
        self.root = root

    def tearDown(self):
        self.tmp.cleanup()

    def hub_has(self, size):
        (self.hub_minimal / self.NAME).write_bytes(self.log[:size])

    def upload(self, *options):
        done = subprocess.run(
            ["bash", str(CLOUDHUB_SCRIPT), *options, "minimal", str(self.hub_minimal),
             "192.0.2.1", str(self.staging), "1", "10000", "60"],
            env=self.env, capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        return done.stdout

    def measured(self):
        out = self.upload("--measure")
        return int([l for l in out.splitlines() if l.startswith(self.BYTES_MARKER)][0]
                   [len(self.BYTES_MARKER):])

    def move(self, idle_seconds=0, mount="/", env=None):
        done = subprocess.run(
            ["bash", str(TO_S3_SCRIPT), str(self.staging), str(self.s3), mount, str(idle_seconds)],
            env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        return done.stdout

    def assert_placeholder(self, size):
        staged = self.staging / self.NAME
        self.assertEqual(staged.stat().st_size, size)
        self.assertEqual(staged.stat().st_blocks, 0)

    def test_an_idle_log_moves_to_s3_and_leaves_a_placeholder(self):
        self.hub_has(100000)
        self.upload()
        self.move()
        self.assertEqual((self.s3 / self.NAME).read_bytes(), self.log[:100000])
        self.assertEqual((self.s3 / self.NAME).stat().st_mtime,
                         (self.hub_minimal / self.NAME).stat().st_mtime)
        self.assert_placeholder(100000)
        self.assertEqual(self.measured(), 0)

    def test_a_log_still_being_written_stays_on_disk(self):
        self.hub_has(100000)
        self.upload()
        self.move(idle_seconds=3600)
        self.assertFalse((self.s3 / self.NAME).exists())
        self.assertEqual((self.staging / self.NAME).read_bytes(), self.log[:100000])

    def test_a_grown_log_sends_and_moves_only_what_s3_lacks(self):
        self.hub_has(100000)
        self.upload()
        self.move()
        self.hub_has(300000)
        self.assertIn("Literal data: 200,000 bytes", self.upload())
        self.move()
        self.assertEqual((self.s3 / self.NAME).read_bytes(), self.log)
        self.assert_placeholder(300000)

    def test_a_shorter_copy_never_replaces_a_longer_one_in_s3(self):
        self.s3.mkdir(parents=True)
        (self.s3 / self.NAME).write_bytes(self.log)
        (self.staging / self.NAME).write_bytes(self.log[:100000])
        self.move()
        self.assertEqual((self.s3 / self.NAME).read_bytes(), self.log)
        self.assert_placeholder(300000)

    def test_logs_already_in_s3_are_not_sent_again(self):
        self.s3.mkdir(parents=True)
        (self.s3 / self.NAME).write_bytes(self.log[:200000])
        self.move()
        self.assert_placeholder(200000)
        self.hub_has(200000)
        self.assertEqual(self.measured(), 0)

    def test_nothing_in_s3_is_renamed_or_deleted(self):
        # as on the CloudHub, whose role has no s3:DeleteObject, which an s3fs rename needs too
        refusing = self.root / "refusing"
        refusing.mkdir()
        for tool in ("mv", "rm"):
            write_executable(refusing / tool, textwrap.dedent(f"""\
                #!/bin/bash
                for arg in "$@"; do
                    if [[ "$arg" == {self.s3}/* ]]; then
                        echo "{tool}: $arg: Operation not permitted" >&2
                        exit 1
                    fi
                done
                exec /usr/bin/{tool} "$@"
                """))
        env = dict(os.environ)
        env["PATH"] = f"{refusing}:{env['PATH']}"
        self.hub_has(100000)
        self.upload()
        self.move(env=env)
        self.hub_has(300000)
        self.upload()
        out = self.move(env=env)
        self.assertNotIn("Operation not permitted", out)
        self.assertEqual(sorted(p.name for p in self.s3.iterdir()), [self.NAME])
        self.assertEqual((self.s3 / self.NAME).read_bytes(), self.log)
        self.assert_placeholder(300000)

    def test_a_cut_short_upload_is_finished_from_the_copy_kept_here(self):
        self.hub_has(100000)
        self.upload()
        self.move()
        self.hub_has(300000)
        self.upload()
        # an earlier pass built the whole copy, but S3 got only part of it
        (self.staging / ".s3_work" / self.NAME).write_bytes(self.log)
        (self.s3 / self.NAME).write_bytes(self.log[:150000])
        self.move()
        self.assertEqual((self.s3 / self.NAME).read_bytes(), self.log)
        self.assertFalse((self.staging / ".s3_work" / self.NAME).exists())
        self.assert_placeholder(300000)

    def test_nothing_moves_while_s3_is_not_mounted(self):
        self.hub_has(100000)
        self.upload()
        out = self.move(mount=str(self.root))
        self.assertIn("is not mounted", out)
        self.assertFalse(self.s3.exists())
        self.assertEqual((self.staging / self.NAME).read_bytes(), self.log[:100000])


if __name__ == "__main__":
    unittest.main()
