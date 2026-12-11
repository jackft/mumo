"""The first-class symbolic layer: the grounding rules, and parity with the
app on a shared fixture."""
import pytest
from pathlib import Path
from mumo import MumoDoc


def _approx(value):
    return pytest.approx(value) if isinstance(value, float) else value


# --- the rules themselves (no document needed) --------------------------------

def _act(participant, stance, at_s):
    return {'participant_id': participant, 'stance': stance, 'at_s': at_s}


def test_latest_act_decides_and_ties_favour_the_dispute():
    from mumo import ratifier_status_at as status
    assert status([]) is None
    assert status([_act('a', 'holds', 10)]) == 'known'
    assert status([_act('a', 'holds', 10)], at_s=5) is None
    assert status([_act('a', 'holds', 10), _act('a', 'disputes', 20)]) == 'challenged'
    assert status([_act('a', 'holds', 10), _act('a', 'disputes', 20)], at_s=15) == 'known'
    # repair: a holds-act strictly after the dispute
    assert status([_act('a', 'disputes', 20), _act('a', 'holds', 30)]) == 'known'
    assert status([_act('a', 'disputes', 20), _act('a', 'holds', 20)]) == 'challenged'
    # untimed acts count as "before everything"
    assert status([_act('a', 'disputes', None), _act('a', 'holds', 1)]) == 'known'
    assert status([_act('a', 'holds', None), _act('a', 'disputes', None)]) == 'challenged'
    assert status([_act('a', 'holds', None)], at_s=0) == 'known'


def test_state_distinguishes_contested_from_dropped():
    from mumo import common_ground_state_at as state
    shared = [_act('a', 'holds', 10), _act('b', 'holds', 20)]
    assert state([], 2) == 'none'
    assert state(shared, 2, at_s=15) == 'partial'
    assert state(shared, 2) == 'cg'
    assert state(shared, 3) == 'partial'                      # quorum is the lens
    one_lets_go = shared + [_act('a', 'disputes', 50)]
    assert state(one_lets_go, 2) == 'contested'               # b still holds it
    assert state(one_lets_go + [_act('b', 'disputes', 60)], 2) == 'dropped'
    # an act with no participant counts for no one
    assert state([_act(None, 'disputes', 5), _act('a', 'holds', 10)], 2) == 'partial'


# --- the rules' edge cases: a second document both implementations read ----------

EDGES = Path(__file__).parent / 'data' / 'grounding_edges.mumo'
EDGES_SNAPSHOT = Path(__file__).parent / 'data' / 'grounding_edges.json'


def test_edge_cases_match_the_app_exactly():
    """Untimed acts, an act by a deleted participant, an untimed replacement
    and a quorum of 'all' (built by grounding-parity-edges.test.ts)."""
    import json
    from mumo.symbolic import resolved_quorum
    doc = MumoDoc.from_mumo(str(EDGES))
    app = json.loads(EDGES_SNAPSHOT.read_text())
    assert doc.grounding_policy == {'quorum': 'all'}
    assert resolved_quorum(doc) == app['quorum']

    name = {c['id']: c['name'] for c in doc.interpretations()}
    label = {p['id']: p['label'] for p in doc._raw['participants'].values()}
    key = lambda a: (a['cell'], a['act_id'], a['stance'])
    ours = sorted(({
        'cell': name[a['cell_id']], 'act_id': a['act_id'],
        'participant': label.get(a['participant_id']), 'act': a['act'], 'stance': a['stance'],
        'computed': a['computed'], 'mode': a['mode'], 'phase': a['phase'], 'at_s': a['at_s'],
        'replaces': name.get(a['replaces']), 'replaced_by': name.get(a['replaced_by']),
    } for a in doc.grounding_acts()), key=key)
    theirs = sorted(app['acts'], key=key)
    assert len(ours) == len(theirs)
    for mine, expected in zip(ours, theirs):
        assert {k: _approx(v) for k, v in expected.items()} == mine

    measures = {m['name']: m for m in doc.grounding_measures()}
    assert set(measures) == {m['cell'] for m in app['measures']}
    for expected in app['measures']:
        mine = measures[expected['cell']]
        for field, value in expected.items():
            if field != 'cell':
                assert mine[field] == _approx(value), (expected['cell'], field)


# --- an act is where what it was said at is ------------------------------------

def test_an_act_takes_the_place_of_what_it_was_said_at(tmp_path):
    """`said` names a textlet (the words), or an utterance / token record —
    the act has no anchor of its own."""
    import mumo
    small = Path(__file__).parent / 'fixtures' / 'test.mmeaf'
    textlet, textlet_utt = '1783311612992-61154q19265p', '1783311184358-2o3z3w2j6j5t'
    record, record_utt = '1783311415414-1q4r452w1m2e', '1783311184358-5x52273d033c'
    who = '1783311190973-731o352a2o4l'
    def act(act_id, kind, said):
        return (f'<mm:annotation id="{act_id}" type="grounding-act">'
                f'<mm:feature name="target">p1</mm:feature><mm:feature name="participant">{who}</mm:feature>'
                f'<mm:feature name="act">{kind}</mm:feature><mm:feature name="said">{said}</mm:feature></mm:annotation>')
    logic = ('<mm:annotation id="p1" type="interpretation"><mm:feature name="source">thanks(viv)</mm:feature></mm:annotation>'
             + act('a-words', 'introduce', textlet) + act('a-utt', 'acknowledge', record)
             + act('a-gone', 'acknowledge', 'no-such-id') + '</mm:annotations>')
    path = tmp_path / 'said.mmeaf'
    path.write_text(small.read_text(encoding='utf-8').replace('</mm:annotations>', logic), encoding='utf-8')
    acts = {a['act_id']: a for a in mumo.MumoDoc(str(path)).grounding_acts()}
    assert acts['a-words']['utt_id'] == textlet_utt and acts['a-words']['mode'] == 'said'
    assert acts['a-utt']['utt_id'] == record_utt and acts['a-utt']['mode'] == 'said'
    assert acts['a-gone']['utt_id'] is None and acts['a-gone']['mode'] == 'untimed'
