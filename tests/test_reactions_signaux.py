import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import reactions_signaux as s


def test_apres():
    assert abs(s.apres({"clot": 10.0, "j5": 21.0}, "j5") - 0.1) < 1e-12
    assert s.apres({"clot": "h5", "j5": 1.0}, "j5") is None


def test_centile_passe_sans_futur():
    assert s.centile_passe(list(range(10)), 5) is None          # moins de 30 cas passés : pas de seuil
    assert s.centile_passe(list(range(100)), 0) == 69


def test_frais_retires():
    r = s.juger("x", [(f"2026-01-{i:02d}", 0.006) for i in range(1, 21)], "j1")
    assert r["netMoyPct"] == 0.0
