#!/usr/bin/env python3
"""Fail unless a web app's bundle was built, is not empty and is run by the index.html beside it"""

import argparse
import sys
from html.parser import HTMLParser
from pathlib import Path

# The JavaScript MIME type essences of the HTML standard. A script element with any other type
# is a data block, which the browser does not run
JAVASCRIPT_TYPES = {
    "application/ecmascript", "application/javascript", "application/x-ecmascript",
    "application/x-javascript", "text/ecmascript", "text/javascript", "text/javascript1.0",
    "text/javascript1.1", "text/javascript1.2", "text/javascript1.3", "text/javascript1.4",
    "text/javascript1.5", "text/jscript", "text/livescript", "text/x-ecmascript",
    "text/x-javascript",
}

# Their content is not run: a template's is inert, and a noscript's is shown only without scripting
INERT_ELEMENTS = {"template", "noscript"}


def runs(attributes: dict):
    """Tell whether the browser runs a script element with these attributes

    Args:
        attributes (dict): The element's attributes, by lower-case name

    Returns:
        bool: True if the element is a classic or module script that a current browser runs
    """
    script_type = attributes.get("type")
    if script_type is None and attributes.get("language"):
        script_type = "text/" + attributes["language"]
    script_type = (script_type or "").strip().lower()
    if script_type == "module":
        return True
    is_classic = script_type == "" or script_type in JAVASCRIPT_TYPES
    return is_classic and "nomodule" not in attributes


class ScriptSources(HTMLParser):
    """Collect the src of every script element the page runs"""

    def __init__(self):
        super().__init__()
        self.sources = []
        self.inert_depth = 0

    def handle_starttag(self, tag, attrs):
        if tag in INERT_ELEMENTS:
            self.inert_depth += 1
            return
        attributes = dict(attrs)
        if tag == "script" and not self.inert_depth and attributes.get("src") and runs(attributes):
            self.sources.append(attributes["src"])

    def handle_endtag(self, tag):
        if tag in INERT_ELEMENTS and self.inert_depth:
            self.inert_depth -= 1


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
