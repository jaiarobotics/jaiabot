#!/usr/bin/env python3
"""Fail unless a web app's bundle was built, is not empty and is run by the index.html beside it"""

import argparse
import sys
from html.parser import HTMLParser
from pathlib import Path

# A script element with any other type is a data block, which the browser does not run
EXECUTABLE_SCRIPT_TYPES = ("", "module", "text/javascript", "application/javascript")


class ScriptSources(HTMLParser):
    """Collect the src of every script element the page runs"""

    def __init__(self):
        super().__init__()
        self.sources = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        script_type = (attributes.get("type") or "").strip().lower()
        if tag == "script" and attributes.get("src") and script_type in EXECUTABLE_SCRIPT_TYPES:
            self.sources.append(attributes["src"])


def find_problem(bundle: Path):
    """Check that the bundle was built and that the page beside it runs it

    Args:
        bundle (Path): Path to the bundle webpack wrote

    Returns:
        str | None: What is wrong with the bundle, or None when the page runs it
    """
    if not bundle.is_file():
        return f"webpack did not write the bundle {bundle}"
    if bundle.stat().st_size == 0:
        return f"The bundle {bundle} is empty"

    index_html = bundle.with_name("index.html")
    if not index_html.is_file():
        return f"webpack did not write {index_html}, the page that loads {bundle.name}"

    page = ScriptSources()
    page.feed(index_html.read_text(encoding="utf-8"))
    page.close()
    if not {bundle.name, "./" + bundle.name} & set(page.sources):
        return f"{index_html} does not load {bundle.name}"

    return None


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path, help="path to the bundle webpack wrote")
    sys.exit(find_problem(parser.parse_args().bundle))
