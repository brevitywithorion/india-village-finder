import json
import sys
from pathlib import Path

SCRAPER = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SCRAPER))

import config  # noqa: E402
import enrich_native_names as enn  # noqa: E402


class FakeEngine:
    def __init__(self):
        self.calls = []

    def translit_word(self, word, topk=1):
        self.calls.append(word)
        return {"ml": ["തെറ്റ്"]}


def setup_names(tmp_path, monkeypatch):
    osm = tmp_path / "osm.json"
    overrides = tmp_path / "overrides.json"
    osm.write_text(json.dumps({"ml": {"Aluva": "ആലുവ"}}), encoding="utf-8")
    overrides.write_text(json.dumps({"ml": {"thrissur": "തൃശ്ശൂർ"}}), encoding="utf-8")
    monkeypatch.setattr(config, "OSM_NAMES_FILE", tmp_path / "osm.json")
    monkeypatch.setattr(config, "OVERRIDES_FILE", overrides)
    web = tmp_path / "kerala" / "web" / "data"
    web.mkdir(parents=True)
    (web / "names.json").write_text(
        json.dumps({"1": "ആലുവ", "2": "തൃശ്ശൂർ", "3": "കൊച്ചി"}), encoding="utf-8"
    )
    (web / "villages.json").write_text(
        json.dumps(
            {"rows": [["Aluva", None, "1"], ["Thrissur", None, "2"], [" Kochi ", None, "3"]]}
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(enn, "ROOT", tmp_path)
    monkeypatch.setattr(enn, "CACHE_FILE", tmp_path / "cache.json")
    engine = FakeEngine()
    monkeypatch.setattr(enn, "get_engine", lambda lang, beam: engine)
    return engine


def test_evaluate_scores_model_instead_of_seeds(tmp_path, monkeypatch):
    engine = setup_names(tmp_path, monkeypatch)
    cache = {"ml:kochi": "കൊച്ചി"}
    result = enn.evaluate("kerala", "ml", 4, cache)

    assert sorted(engine.calls) == ["Aluva", "Thrissur"]
    assert result["n"] == 3
    assert result["exact"] == 100 / 3
    assert result["charAcc"] < 100

    # A rerun uses the cached model output, never the seed names.
    engine.calls.clear()
    assert enn.evaluate("kerala", "ml", 4, cache) == result
    assert engine.calls == []


def test_generation_still_prefers_seeds_with_cache(tmp_path, monkeypatch):
    engine = setup_names(tmp_path, monkeypatch)
    cache = {"ml:aluva": "തെറ്റ്"}
    out = enn.transliterate("ml", ["Aluva", "Thrissur", "", "  "], beam=4, cache=cache)
    assert out == {"Aluva": "ആലുവ", "Thrissur": "തൃശ്ശൂർ"}
    assert engine.calls == []
    assert enn.transliterate("ml", [], beam=4, cache={}, use_seeds=False) == {}
