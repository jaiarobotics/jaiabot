#!/usr/bin/env python3
"""Checks that section links in the Doxygen pages land on the heading they name.

Doxygen (MARKDOWN_ID_STYLE = GITHUB) derives a heading's anchor from its text and keeps one
namespace of anchors for the whole documentation set: the second heading with the same text
gets "-1" appended, the third "-2", across all pages. A link to "#anchor" or "page.md#anchor"
is resolved by the anchor alone, so when two pages share a heading the link goes to whichever
page Doxygen read first. A section link is therefore only safe when its heading text is used
on a single page.
"""

import re
import unicodedata
import unittest
from collections import defaultdict
from pathlib import Path

MARKDOWN_DIR = Path(__file__).resolve().parents[2] / "doc" / "markdown"

FENCE = re.compile(r"^\s*(```|~~~)")
ATX_HEADING = re.compile(r"^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$")
EXPLICIT_ID = re.compile(r"\{#([A-Za-z][\w-]*)\}\s*$")
CODE_SPAN = re.compile(r"`[^`]*`")
LINK = re.compile(r"\[[^\]]*\]\(\s*<?([^)\s>]*)>?(?:\s+\"[^\"]*\")?\s*\)")


def slug(heading):
    """Derives the anchor Doxygen and GitHub generate for a heading.

    Args:
        heading (str): The heading text, without the leading `#` characters.

    Returns:
        str: The anchor, before any "-N" suffix for repeated headings.
    """
    result = ""
    for character in heading:
        if character.isspace() or character == "-":
            result += "-"
        elif character != "_" and unicodedata.category(character)[0] in "PS":
            continue
        else:
            result += character.lower()
    return result


def prose_lines(text):
    """Yields the lines of a markdown page that are outside fenced code blocks.

    Args:
        text (str): The markdown source of the page.

    Yields:
        Tuple[int, str]: The line number, starting at 1, and the line.
    """
    fence = None
    for number, line in enumerate(text.splitlines(), start=1):
        match = FENCE.match(line)
        if match:
            if fence is None:
                fence = match.group(1)
            elif fence == match.group(1):
                fence = None
            continue
        if fence is None:
            yield number, line


class Page:
    """The headings and section links of one markdown page.

    Attributes:
        anchors (Dict[str, str]): Each anchor a link can use on this page, mapped to the slug
            of its heading. Repeated headings follow the GitHub numbering within the page.
        slugs (Set[str]): The slugs of all headings on this page.
        links (List[Tuple[int, str, str]]): Line number, target file name ("" for this page)
            and anchor of every section link to a markdown page.
    """

    def __init__(self, text):
        self.anchors = {}
        self.slugs = set()
        self.links = []
        counts = defaultdict(int)
        for number, line in prose_lines(text):
            heading = ATX_HEADING.match(line)
            if heading:
                title = heading.group(2)
                explicit = EXPLICIT_ID.search(title)
                if explicit:
                    self.anchors[explicit.group(1)] = explicit.group(1)
                    self.slugs.add(explicit.group(1))
                    continue
                heading_slug = slug(title)
                anchor = heading_slug
                if counts[heading_slug]:
                    anchor = "{}-{}".format(heading_slug, counts[heading_slug])
                counts[heading_slug] += 1
                self.anchors[anchor] = heading_slug
                self.slugs.add(heading_slug)
                continue
            for target in LINK.findall(CODE_SPAN.sub("", line)):
                if "#" not in target or "://" in target:
                    continue
                file_name, anchor = target.split("#", 1)
                if file_name == "" or file_name.endswith(".md"):
                    self.links.append((number, Path(file_name).name, anchor))


def find_broken_links(pages):
    """Finds the section links that do not land on the heading they name.

    Args:
        pages (Dict[str, Page]): The pages of the documentation set, by file name.

    Returns:
        List[str]: One message per broken link.
    """
    pages_with_slug = defaultdict(set)
    for name, page in pages.items():
        for heading_slug in page.slugs:
            pages_with_slug[heading_slug].add(name)

    problems = []
    for name, page in sorted(pages.items()):
        for number, file_name, anchor in page.links:
            target_name = file_name or name
            where = "{}:{}: link to {}#{}".format(name, number, file_name, anchor)
            target = pages.get(target_name)
            if target is None:
                problems.append("{}: no such page".format(where))
                continue
            if anchor not in target.anchors:
                problems.append("{}: no heading on {} has that anchor".format(where, target_name))
                continue
            others = sorted(pages_with_slug[target.anchors[anchor]] - {target_name})
            if others:
                problems.append("{}: the same heading is also on {}, so Doxygen may link there. "
                                "Give the heading text that no other page uses".format(
                                    where, ", ".join(others)))
    return problems


def load_pages(directory):
    return {path.name: Page(path.read_text(encoding="utf-8"))
            for path in sorted(directory.glob("page*.md"))}


class SlugTest(unittest.TestCase):
    def test_lowercases_and_hyphenates(self):
        self.assertEqual(slug("Install Docker"), "install-docker")

    def test_drops_punctuation_but_keeps_underscores_and_hyphens(self):
        self.assertEqual(slug("Working with images locally (Linux platforms only)"),
                         "working-with-images-locally-linux-platforms-only")
        self.assertEqual(slug("Appendix: Advanced Use"), "appendix-advanced-use")
        self.assertEqual(slug("jaia_tool pre-flight"), "jaia_tool-pre-flight")

    def test_keeps_each_space_as_a_hyphen(self):
        self.assertEqual(slug("Bot / Hub"), "bot--hub")


class PageTest(unittest.TestCase):
    def test_numbers_repeated_headings_within_a_page(self):
        page = Page("# Title\n## Stop\ntext\n## Stop\n")
        self.assertEqual(page.anchors, {"title": "title", "stop": "stop", "stop-1": "stop"})

    def test_ignores_headings_and_links_in_code(self):
        page = Page("# Title\n```\n# not a heading\n[a](#nowhere)\n```\n`[b](#nowhere)`\n")
        self.assertEqual(page.slugs, {"title"})
        self.assertEqual(page.links, [])

    def test_collects_links_to_this_page_and_to_other_pages(self):
        page = Page("# Title\n[a](#title) [b](page002_other.md#there) [c](https://example.com/#x)\n")
        self.assertEqual(page.links, [(2, "", "title"), (2, "page002_other.md", "there")])

    def test_uses_an_explicit_id(self):
        page = Page("# Title\n## Stop {#halt}\n")
        self.assertIn("halt", page.anchors)
        self.assertNotIn("stop", page.anchors)


class FindBrokenLinksTest(unittest.TestCase):
    def test_accepts_a_link_to_a_heading_used_on_one_page(self):
        pages = {"page001_a.md": Page("# A\n[go](#setup)\n## Setup\n"),
                 "page002_b.md": Page("# B\n[go](page001_a.md#setup)\n")}
        self.assertEqual(find_broken_links(pages), [])

    def test_rejects_a_link_to_a_heading_used_on_two_pages(self):
        pages = {"page001_a.md": Page("# A\n## Introduction\n"),
                 "page002_b.md": Page("# B\n[go](#introduction)\n## Introduction\n")}
        problems = find_broken_links(pages)
        self.assertEqual(len(problems), 1)
        self.assertIn("page002_b.md:2", problems[0])
        self.assertIn("page001_a.md", problems[0])

    def test_rejects_a_numbered_anchor_when_another_page_shares_the_heading(self):
        pages = {"page001_a.md": Page("# A\n## Stop\n"),
                 "page002_b.md": Page("# B\n[go](#stop-1)\n## Stop\n## Stop\n")}
        self.assertEqual(len(find_broken_links(pages)), 1)

    def test_rejects_a_link_to_a_missing_heading(self):
        pages = {"page001_a.md": Page("# A\n[go](#configure)\n## Congfigure\n")}
        problems = find_broken_links(pages)
        self.assertEqual(len(problems), 1)
        self.assertIn("no heading", problems[0])

    def test_rejects_a_link_to_a_missing_page(self):
        pages = {"page001_a.md": Page("# A\n[go](page009_gone.md#setup)\n")}
        problems = find_broken_links(pages)
        self.assertEqual(len(problems), 1)
        self.assertIn("no such page", problems[0])

    def test_allows_a_shared_heading_that_nothing_links_to(self):
        pages = {"page001_a.md": Page("# A\n## Example\n"),
                 "page002_b.md": Page("# B\n## Example\n")}
        self.assertEqual(find_broken_links(pages), [])


class DocumentationTest(unittest.TestCase):
    def test_pages_are_found(self):
        self.assertGreater(len(load_pages(MARKDOWN_DIR)), 10)

    def test_section_links_land_on_their_own_heading(self):
        problems = find_broken_links(load_pages(MARKDOWN_DIR))
        self.assertEqual(problems, [], "\n" + "\n".join(problems))


if __name__ == "__main__":
    unittest.main()
