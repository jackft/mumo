"""The first-class symbolic layer, verified against the real game13 fixture
(the same packed .mumo the app's demo and TS test suite use)."""
import pytest
from pathlib import Path
from mumo import MumoDoc, ratifier_status_at

GAME13 = Path(__file__).resolve().parents[2] / 'packages/mumo/public/symbol/game13.mumo'

pytestmark = pytest.mark.skipif(not GAME13.exists(), reason='game13 fixture not present')


@pytest.fixture(scope='module')
def g13() -> MumoDoc:
    return MumoDoc.from_mumo(str(GAME13))


def test_interpretations_parse_with_sources_and_anchors(g13):
    cells = g13.interpretations()
    by_name = {c['name']: c for c in cells if c['name']}
    assert 'defaultCode' in by_name
    assert by_name['defaultCode']['source'].startswith('defaultCode =')
    # anchored cells carry transcript context (speaker is a suggestion only)
    assert by_name['defaultCode']['participant'] == 'DIR'
    assert by_name['defaultCode']['start_s'] is not None
    # epistemic status round-trips
    statuses = {c['epistemic_status'] for c in cells}
    assert 'observed' in statuses


def test_relations_and_entities_round_trip(g13):
    assert any(e['type'] == 'button' for e in g13.entities())
    cell_ids = {c['id'] for c in g13.interpretations()}
    # analyst evidence stays as relations from propositions
    supported = g13.relations('supported-by')
    assert supported and all(r['source'] in cell_ids for r in supported)
    # the pre-unification stance relations are gone — stances are acts
    assert g13.relations('expressed-by') == []


def test_grounding_acts_are_one_tidy_table(g13):
    acts = g13.grounding_acts()
    assert acts, 'fixture has grounding acts'
    for a in acts:
        assert set(a) == {'act_id', 'cell_id', 'participant_id', 'act', 'stance', 'computed',
                          'mode', 'phase', 'at_s', 'utt_id', 'evidence', 'replaces', 'replaced_by'}
        assert a['participant_id'], 'every fixture act is attributed'
        assert a['stance'] in ('holds', 'disputes', 'trouble')
    # all four act kinds occur in the session
    assert {a['act'] for a in acts} == {'introduce', 'acknowledge', 'trouble', 'reject'}
    # said (anchored in the transcript) and done (cites keypad entries) both occur
    assert {a['mode'] for a in acts} >= {'said', 'done'}
    # presentation vs acceptance is derived from order
    assert {a['phase'] for a in acts} >= {'presents', 'accepts'}
    done = [a for a in acts if a['mode'] == 'done']
    assert all(a['evidence'] and a['at_s'] is not None for a in done)


def test_reference_stances_match_app_semantics(g13):
    """Per-participant stance via the reference ratifier_status_at — the same
    rule the app uses: a participant's latest act decides."""
    acts = g13.grounding_acts()
    cells = {c['name']: c['id'] for c in g13.interpretations() if c['name']}
    participants = {p['label']: p['id'] for p in g13._raw['participants'].values()}

    def stance(cell_name, label, at_s=None):
        rows = [a for a in acts
                if a['cell_id'] == cells[cell_name] and a['participant_id'] == participants[label]]
        return ratifier_status_at(rows, at_s)

    assert stance('defaultCode', 'DIR') == 'known'
    assert stance('defaultCode', 'ACT') == 'known'
    # before DIR says it, nobody holds it
    assert stance('defaultCode', 'DIR', at_s=1.0) is None
    # ACT loses the starting code ("what's the code?") until DIR repeats it
    assert stance('defaultCode', 'ACT', at_s=110.0) == 'trouble'
    assert stance('defaultCode', 'ACT', at_s=125.0) == 'known'
    # the misread rule: DIR's alone at first, taken up by ACT, questioned
    # by ACT once the keypad contradicts it, then replaced for both
    assert stance('mistakenExisting9Wrap', 'ACT', at_s=120.0) is None
    assert stance('mistakenExisting9Wrap', 'ACT', at_s=170.0) == 'known'
    assert stance('mistakenExisting9Wrap', 'ACT', at_s=290.0) == 'trouble'
    assert stance('mistakenExisting9Wrap', 'DIR') == 'challenged'
    assert stance('mistakenExisting9Wrap', 'ACT') == 'challenged'


def test_grounding_measures_match_the_app(g13):
    by_name = {m['name']: m for m in g13.grounding_measures()}
    confirmed = by_name['confirmedCode']
    # ACT proposes the green code; DIR rejects it, puts the misread 1534 in
    # its place (ACT goes along: dropped), and comes round after 1534 fails
    assert confirmed['introduced_by'] == ['ACT']
    assert confirmed['in_common_ground'] is True
    assert confirmed['uptake_mode'] == 'said'
    assert confirmed['replaced_by'] == 'misreadWrapRule'
    assert (confirmed['introduced_at'] < confirmed['disputed_at'] < confirmed['dropped_at']
            < confirmed['repaired_at'])
    assert confirmed['grounded_at'] == pytest.approx(confirmed['repaired_at'])
    assert confirmed['grounded_at'] == pytest.approx(confirmed['introduced_at'] + confirmed['latency_s'])
    # the misread code was shared, contested when the keypad rejected it,
    # and dropped when DIR reread the rule
    misread = by_name['misreadWrapRule']
    assert misread['state'] == 'dropped' and misread['in_common_ground'] is False
    assert misread['replaced_by'] == 'confirmedCode'
    assert misread['grounded_at'] < misread['disputed_at'] < misread['dropped_at']
    assert misread['dropped_at'] == pytest.approx(confirmed['repaired_at'])
    assert by_name['mistakenExisting9Wrap']['replaced_by'] == 'wrapAbove9'
    assert by_name['reportedKeypadColor']['replaced_by'] == 'keypadColor'


def test_grounding_policy_default(g13):
    assert g13.grounding_policy == {'quorum': 2}


def test_dyadic_lens_is_derivable(g13):
    """Grounding is relational: dyadic CG between any pair is a trivial
    aggregation over the same rows — no app involvement needed."""
    acts = g13.grounding_acts()
    participants = {p['label']: p['id'] for p in g13._raw['participants'].values()}

    def in_dyadic_cg(cell_id, pa, pb):
        def st(p):
            return ratifier_status_at(
                [a for a in acts if a['cell_id'] == cell_id and a['participant_id'] == p])
        return st(pa) == 'known' and st(pb) == 'known'

    cells = {c['name']: c['id'] for c in g13.interpretations() if c['name']}
    # DIR says the confirmed code and ACT enters it — both hold it
    assert in_dyadic_cg(cells['confirmedCode'], participants['ACT'], participants['DIR'])


# --- parity with the app ------------------------------------------------------
# packages/mumo/tests/game13-logic-demo.test.ts writes the APP's derived
# readings for this fixture to tests/data/game13_grounding.json (and asserts
# against it). pymumo re-derives them independently from the raw document:
# every act and every measure must agree.

SNAPSHOT = Path(__file__).parent / 'data' / 'game13_grounding.json'


@pytest.fixture(scope='module')
def app_readings() -> dict:
    import json
    return json.loads(SNAPSHOT.read_text())


def _approx(value):
    return pytest.approx(value) if isinstance(value, float) else value


def test_acts_match_the_app_exactly(g13, app_readings):
    name = {c['id']: c['name'] for c in g13.interpretations()}
    label = {p['id']: p['label'] for p in g13._raw['participants'].values()}
    key = lambda a: (a['cell'], a['act_id'], a['stance'])
    ours = sorted(({
        'cell': name[a['cell_id']], 'act_id': a['act_id'],
        'participant': label.get(a['participant_id']), 'act': a['act'], 'stance': a['stance'],
        'computed': a['computed'], 'mode': a['mode'], 'phase': a['phase'], 'at_s': a['at_s'],
        'replaces': name.get(a['replaces']), 'replaced_by': name.get(a['replaced_by']),
    } for a in g13.grounding_acts()), key=key)
    theirs = sorted(app_readings['acts'], key=key)
    assert len(ours) == len(theirs)
    for mine, app in zip(ours, theirs):
        assert {k: _approx(v) for k, v in app.items()} == mine


def test_measures_match_the_app_exactly(g13, app_readings):
    from mumo.symbolic import resolved_quorum
    assert resolved_quorum(g13) == app_readings['quorum']
    ours = {m['name']: m for m in g13.grounding_measures()}
    assert set(ours) == {m['cell'] for m in app_readings['measures']}
    for app in app_readings['measures']:
        mine = ours[app['cell']]
        for field in ('state', 'in_common_ground', 'introduced_by', 'introduced_at',
                      'grounded_at', 'latency_s', 'uptake_mode', 'disputed_at',
                      'repaired_at', 'dropped_at', 'replaced_by', 'replaced_at',
                      'trouble_count', 'trouble_at', 'trouble_s'):
            assert mine[field] == _approx(app[field]), (app['cell'], field)


def test_dataframes_have_the_documented_columns(g13):
    pytest.importorskip('pandas')
    from mumo import grounding_acts_df, grounding_measures_df
    acts = grounding_acts_df(g13)
    assert len(acts) == len(g13.grounding_acts())
    assert {'stance', 'mode', 'phase', 'at_s', 'replaces', 'replaced_by'} <= set(acts.columns)
    measures = grounding_measures_df(g13)
    assert {'latency_s', 'state', 'dropped_at', 'replaced_by'} <= set(measures.columns)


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
    logic = ('<mm:logic>'
             '<mm:proposition id="p1"><mm:source>thanks(viv)</mm:source></mm:proposition>'
             f'<mm:act id="a-words" target="p1" participant="{who}" type="introduce" said="{textlet}"></mm:act>'
             f'<mm:act id="a-utt" target="p1" participant="{who}" type="acknowledge" said="{record}"></mm:act>'
             f'<mm:act id="a-gone" target="p1" participant="{who}" type="acknowledge" said="no-such-id"></mm:act>'
             '</mm:logic></mm:mumo_data>')
    path = tmp_path / 'said.mmeaf'
    path.write_text(small.read_text(encoding='utf-8').replace('</mm:mumo_data>', logic), encoding='utf-8')
    acts = {a['act_id']: a for a in mumo.MumoDoc(str(path)).grounding_acts()}
    assert acts['a-words']['utt_id'] == textlet_utt and acts['a-words']['mode'] == 'said'
    assert acts['a-utt']['utt_id'] == record_utt and acts['a-utt']['mode'] == 'said'
    assert acts['a-gone']['utt_id'] is None and acts['a-gone']['mode'] == 'untimed'
