"""Every section the app can write is one pymumo has decided about.

The list comes from the app's writer (packages/serialization/tests/
sections-python-parity.test.ts publishes it). A section added there fails
here until it is read by _parse.py or declared in UNREAD_SECTIONS with the
reason — so the Python reader cannot fall behind the format unnoticed."""
import json
from pathlib import Path

from mumo._parse import READ_SECTIONS, UNREAD_SECTIONS

WRITTEN = set(json.loads((Path(__file__).parent / 'data' / 'mm_sections.json').read_text()))


def test_every_written_section_is_read_or_declared_unread():
    undecided = WRITTEN - READ_SECTIONS - set(UNREAD_SECTIONS)
    assert not undecided, f'the app writes sections pymumo has not decided about: {sorted(undecided)}'


def test_nothing_is_declared_that_the_app_no_longer_writes():
    assert not (READ_SECTIONS | set(UNREAD_SECTIONS)) - WRITTEN


def test_a_section_is_read_or_unread_not_both():
    assert not READ_SECTIONS & set(UNREAD_SECTIONS)


def test_every_section_said_to_be_read_is_looked_for_by_the_parser():
    source = (Path(__file__).parent.parent / 'src' / 'mumo' / '_parse.py').read_text()
    for section in READ_SECTIONS:
        assert f"_q('{section}')" in source, section
