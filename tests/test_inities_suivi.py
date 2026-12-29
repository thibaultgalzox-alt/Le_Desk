"""Suivi en direct des initiés sans habitude de calendrier."""
import math, os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts"))
import inities_suivi as S


def fait(t, dep, qui="0000000042", v=50000, role="DO", plan=0):
    return [t, dep, qui, v, "X", "", dep, "", role, 100, 10.0, 1000, plan]


def cours(mois, o, c, avant=30, vol=1e7):
    L = [[f"2026-12-{d:02d}", 10, 10, 10, vol] for d in range(1, avant + 1)]
    return L + [[f"{mois}-04", o, o, o, vol], [f"{mois}-28", c, c, c, vol]]


class Suivi(unittest.TestCase):
    def setUp(self):
        S._T = {"2026": {t: ["42"] for t in "ABCDEF"}, "2027": {t: ["42"] for t in "ABCDEF"}}

    def tearDown(self):
        S._T = None

    def test_filtres(self):
        F = [fait("A", "2026-12-10"), fait("B", "2026-12-10", role="T"), fait("C", "2026-12-10", plan=1), fait("D", "2026-12-10", v=500),
             fait("E", "2026-12-10", qui="7"), fait("F", "2025-11-01"), fait("G", "2026-12-10"), fait("A", "2027-01-01")]
        self.assertEqual(S.candidats(F, "2027-01-01"), ["A"])

    def test_rien_avant_le_debut(self):
        self.assertEqual(S.maj({"faits": [fait("A", "2026-12-10")]}, "2026-12-30", lambda L: self.fail("aucune lecture attendue")), [])

    def test_mois_complet_et_panier_fige(self):
        E = {"faits": [fait(t, "2026-12-10") for t in "ABCDE"]}
        C = {t: cours("2027-01", 10, 11) for t in "ABCDE"}
        C["QQQ"] = cours("2027-01", 100, 105)
        lire = lambda L: {t: C.get(t) for t in L}
        S.maj(E, "2027-01-01", lire)
        self.assertEqual(sorted(E["suivi"][0]["panier"]), list("ABCDE"))
        E["faits"].append(fait("F", "2026-12-20"))
        S.maj(E, "2027-01-15", lire)
        self.assertEqual(len(E["suivi"][0]["panier"]), 5)      # jamais réécrit
        S.maj(E, "2027-02-01", lire)
        m = E["suivi"][0]
        self.assertAlmostEqual(m["brut"], 10.0); self.assertAlmostEqual(m["qqq"], 5.0)
        self.assertAlmostEqual(m["frais"], 0.3, places=2)      # moitié d'un aller-retour à 0,6 % (100 M$ par jour)
        self.assertEqual(S.resume(E["suivi"])["mois"], 1)

    def test_peu_liquide_ecarte(self):
        self.assertEqual(S.panier(["A"], {"A": cours("2027-01", 10, 11, vol=1e5)}, "2027-01-01"), {})

    def test_cours_manquants(self):
        m = {"mois": "2027-01", "panier": {"A": 0.006, "B": 0.006}}
        self.assertFalse(S.bilan_mois(m, None, {"A": cours("2027-01", 1, 2), "QQQ": cours("2027-01", 1, 1)}))
        self.assertNotIn("net", m)


if __name__ == "__main__":
    unittest.main()
