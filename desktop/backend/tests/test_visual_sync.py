import pytest

from desktop.backend.common.side_import import remap


def test_cut_and_replay_do_not_stretch_through_a_pause():
    source = [{"start":1, "end":4, "text":"first"}, {"start":5,"end":6,"text":"omit"}]
    spans = [dict(start=0,end=3,source=0,speed=1),
             dict(start=10,end=12,source=0,speed=2)]
    assert remap(source, spans, 0) == [
        {"start":1,"end":3,"text":"first"}, {"start":10.5,"end":12,"text":"first"}]


def test_visual_timeline_with_inset_and_replay():
    np = pytest.importorskip("numpy")
    from desktop.backend.worker.visual_sync import find_region, match
    ref = np.random.default_rng(10).integers(0,256,(150,9,16),dtype=np.uint8)
    recording = ref[np.r_[0:30, [29]*18, 30:60:2, 90:120, 6:36]]
    spans = match(ref,recording)
    assert len(spans) == 4
    assert [s["speed"] for s in spans] == pytest.approx([1,2,1,1],abs=.15)
    assert spans[-1]["source"] == pytest.approx(2,abs=1)
    assert not match(ref,np.repeat(ref[:1],30,axis=0))
    inset = np.zeros((12,54,96),dtype=np.uint8)
    inset[:,9:45,16:80] = ref[:12].repeat(4,axis=1).repeat(4,axis=2)
    assert find_region(inset,ref) == pytest.approx([1/6,1/6,2/3,2/3],abs=.04)
