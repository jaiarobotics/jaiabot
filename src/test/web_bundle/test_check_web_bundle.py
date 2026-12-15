#!/usr/bin/env python3
"""Runs `src/web/check_web_bundle.py`, the check the web build makes on each bundle it writes."""

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO_DIR = Path(__file__).resolve().parents[3]
CHECK_SCRIPT = REPO_DIR / "src" / "web" / "check_web_bundle.py"


class CheckWebBundleTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app_dir = Path(tmp.name)
        self.bundle = self.app_dir / "bundle.js"

    def write_app(self, bundle="console.log(1)", index_html='<script defer src="bundle.js"></script>'):
        if bundle is not None:
            self.bundle.write_text(bundle)
        if index_html is not None:
            (self.app_dir / "index.html").write_text(index_html)

    def check(self, *args):
        return subprocess.run((sys.executable, str(CHECK_SCRIPT)) + args,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)

    def check_bundle(self):
        return self.check(str(self.bundle))

    def assert_refused(self, result, message):
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn(message, " ".join(result.stdout.split()))

    def test_accepts_a_bundle_its_page_loads(self):
        pages = [
            '<script defer src="bundle.js"></script>',
            "<script defer src=bundle.js></script>",
            "<script defer src=./bundle.js></script>",
            '<script src="bundle.js" type="module"></script>',
            "<script src=bundle.js type=module></script>",
            "<script\n    defer='defer'\n    src='./bundle.js'></script>",
            '<!-- <script src="main.js"></script> --><script src="bundle.js"></script>',
            '<!-- one --><script src="bundle.js"></script><!-- two -->',
            '<div title="<!--"></div><script src="bundle.js"></script>',
            "<div title='-->'></div><script src=\"bundle.js\"></script>",
            '<script src="bundle.js" type="text/javascript"></script>',
            '<script src="bundle.js" type=""></script>',
            '<SCRIPT SRC="bundle.js" TYPE="Module"></SCRIPT>',
            '<script src="bundle.js" type="text/ecmascript"></script>',
            '<script src="bundle.js" type=" application/x-javascript "></script>',
            '<script src="bundle.js" language="javascript"></script>',
            '<script src="bundle.js" type="module" nomodule></script>',
            '<template><script src="main.js"></script></template><script src="bundle.js"></script>',
        ]
        for index_html in pages:
            with self.subTest(index_html=index_html):
                self.write_app(index_html=index_html)

                result = self.check_bundle()

                self.assertEqual(result.returncode, 0, result.stdout)

    def test_refuses_a_missing_bundle(self):
        self.write_app(bundle=None)

        self.assert_refused(self.check_bundle(), "did not write the bundle")

    def test_refuses_an_empty_bundle(self):
        self.write_app(bundle="")

        self.assert_refused(self.check_bundle(), "is empty")

    def test_refuses_a_bundle_without_a_page(self):
        self.write_app(index_html=None)

        self.assert_refused(self.check_bundle(), "index.html, the page that loads bundle.js")

    def test_refuses_a_bundle_its_page_does_not_load(self):
        pages = [
            "<html></html>",
            '<script defer src="main.js"></script>',
            '<script defer src="notbundle.js"></script>',
            '<script defer src="bundle.json"></script>',
            '<script defer src="bundlexjs"></script>',
            '<script defer src="other/bundle.js"></script>',
            '<link href="bundle.js" rel="preload">',
            '<!-- <script src="bundle.js"></script> -->',
            '<!--\n<script src="bundle.js"></script>\n-->\n<script src="main.js"></script>',
            '<!-- one --><!-- <script src="bundle.js"></script> --><!-- two -->',
            '<script src="main.js"></script><!-- <script src="bundle.js"></script>',
            '<script src="bundle.js" type="application/json"></script>',
            '<script src="bundle.js" type="text/plain"></script>',
            '<script>const tag = \'<script src="bundle.js">\';</script>',
            '<div title=\'<script src="bundle.js">\'></div>',
            '<script src=""></script>',
            '<template><script src="bundle.js"></script></template>',
            '<template><template></template><script src="bundle.js"></script></template>',
            '<noscript><script src="bundle.js"></script></noscript>',
            '<script src="bundle.js" type="text/javascript; charset=utf-8"></script>',
            '<script src="bundle.js" language="vbscript"></script>',
            '<script src="bundle.js" nomodule></script>',
        ]
        for index_html in pages:
            with self.subTest(index_html=index_html):
                self.write_app(index_html=index_html)

                self.assert_refused(self.check_bundle(), "does not load bundle.js")

    def test_refuses_to_run_without_a_bundle_path(self):
        self.assert_refused(self.check(), "usage:")


if __name__ == "__main__":
    unittest.main()
