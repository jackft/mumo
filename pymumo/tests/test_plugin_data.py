"""A plugin nobody at mumo wrote, read from Python. The document is written
by packages/serialization/tests/third-party-plugin-data.test.ts: an
argument-mapping plugin with its own annotation types, relation types,
entity kinds and settings, none of which this package knows by name."""
from pathlib import Path

import pytest

import mumo

FIXTURE = Path(__file__).parent / 'data' / 'third_party_plugin.mmeaf'


@pytest.fixture(scope='module')
def doc():
    return mumo.MumoDoc(str(FIXTURE))


def test_its_annotation_types_are_listed_with_every_feature(doc):
    claims = {a['id']: a for a in doc.all_annotations('argmap.claim')}
    assert set(claims) == {'c1', 'c2', 'c3'}
    assert claims['c1']['features'] == {'text': 'the code is seven', 'confidence': 0.75, 'tags': ['inference']}
    assert claims['c1']['anchors'] == [{'type': 'time', 'start_ms': 1250, 'end_ms': 2500}]
    assert claims['c2']['features'] == {'text': 'no it is not', 'disputed': True}
    assert claims['c2']['anchors'] == []
    assert claims['c3']['features'] == {'text': 'seven'}


def test_an_event_on_a_tier_keeps_its_features_tier_and_time(doc):
    [event] = doc.all_annotations('concede')
    assert event['id'] == 'ev1'
    assert event['tier'] == 'moves'
    assert event['time'] == (2.0, 3.0)
    assert event['features'] == {'strength': 2, 'about': {'claim': 'c1'}}


def test_utterances_are_not_annotations(doc):
    assert all(a['tier'] != 'A' for a in doc.all_annotations())
    assert len(doc.utterances) == 1


def test_its_relations_and_entities(doc):
    assert doc.relations('argmap.rebuts') == [{'id': 'r1', 'type': 'argmap.rebuts', 'source': 'c2', 'target': 'c1'}]
    [scheme] = [e for e in doc.entities() if e['type'] == 'argmap.scheme']
    assert scheme['name'] == 'from authority'
    assert scheme['props'] == {'strength': 2}


def test_the_document_says_which_plugin_wrote_it(doc):
    assert doc.plugins_used == {'argmap': {
        'version': '1.2.0',
        'types': ['argmap.claim', 'argmap.instantiates', 'argmap.rebuts', 'argmap.scheme'],
    }}


def test_its_settings(doc):
    assert doc.plugin_data['argmap'] == {'layout': 'tree', 'weights': [1, 2.5]}


# -- format version ----------------------------------------------------------

def _with_version(tmp_path, version: str, rewrite=lambda text: text):
    import re
    text = FIXTURE.read_text(encoding='utf-8')
    text = re.sub(r'format_version="\d+"', f'format_version="{version}"', text)
    path = tmp_path / 'versioned.mmeaf'
    path.write_text(rewrite(text), encoding='utf-8')
    return str(path)


def test_reports_the_version_a_file_was_written_in():
    assert mumo.MumoDoc(str(FIXTURE)).format_version == mumo.FORMAT_VERSION


def test_refuses_a_file_from_a_newer_mumo(tmp_path):
    with pytest.raises(mumo.NewerFormatError, match='newer version of mumo'):
        mumo.MumoDoc(_with_version(tmp_path, str(mumo.FORMAT_VERSION + 1)))


def test_upgrades_a_version_1_act(tmp_path):
    logic = ('<mm:logic><mm:act id="act-1" target="c1" participant="p1" act="acknowledge"></mm:act></mm:logic>'
             '</mm:mumo_data>')
    path = _with_version(tmp_path, '1', lambda text: text.replace('</mm:mumo_data>', logic))
    doc = mumo.MumoDoc(path)
    assert doc.format_version == 1
    act = next(a for a in doc.all_annotations('grounding-act') if a['id'] == 'act-1')
    assert act['features']['act'] == 'acknowledge'
