import json, math, os, sys, tempfile, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import danger as D
import scanner as S


class Danger(unittest.TestCase):
    def test_vol(self):
        adj = [100 * (1.02 if i % 2 else 1) for i in range(61)]
        self.assertAlmostEqual(D.vol60(adj), math.log(1.02), places=6)
        self.assertIsNone(D.vol60(adj[:40]))

    def test_risque(self):
        # valeurs de la période cachée : 1,5 % par jour = risque faible, 5 % par jour = très élevé
        self.assertEqual([D.niveau(D.risque(v, False)) for v in (.007, .015, .022, .032, .055)], [1, 2, 3, 4, 5])
        self.assertGreater(D.risque(.02, True), D.risque(.02, False))
        self.assertTrue(all(D.risque(a / 1000, False) < D.risque((a + 1) / 1000, False) for a in range(5, 90)))

    def test_dates(self):
        self.assertTrue(D.comptes_proches("2027-01-07", "2026-12-28"))
        self.assertFalse(D.comptes_proches("2027-02-07", "2026-12-28"))
        self.assertIsNone(D.comptes_proches("2026-12-01", "2026-12-28"))
        self.assertIsNone(D.comptes_proches(None, "2026-12-28"))

    def test_chute(self):
        j = [f"2026-01-{i:02d}" for i in range(1, 16)]; adj = [100.0] * 15; adj[4] = 85
        self.assertAlmostEqual(D.chute(adj, j, "2026-01-02"), -.15)
        self.assertIsNone(D.chute(adj, j, "2026-01-08"))

    def test_seance_en_cours_ecartee(self):
        q = {k: [10, 11] for k in ("open", "high", "low", "close", "volume")}
        r = {"chart": {"result": [{"meta": {"gmtoffset": 0, "currency": "USD", "currentTradingPeriod": {"regular": {"end": 86400 + 1000}}}, "timestamp": [100, 86400 + 100], "indicators": {"quote": [q]}}]}}
        self.assertEqual(len(D.lire_yahoo(r, 86400 + 500)["d"]), 1)
        self.assertEqual(len(D.lire_yahoo(r, 86400 + 5000)["d"]), 2)

    def test_scanner_ecarte(self):
        base = tempfile.mkdtemp(); d = os.path.join(base, "data")
        sig = [{"id": "accel", "titre": "Croissance", "texte": ""}, {"id": "valo", "titre": "Bas", "texte": ""}]
        it = {t: {"nom": t, "signaux": sig, "fiable": True, "type": "action"} for t in ("SUR", "RISQ", "PETIT", "EU.PA", "PEU.L")}
        D.ecrire(os.path.join(d, "meta/libIndex.json"), {"items": it})
        D.ecrire(os.path.join(d, "cache/cal2.json"), {"rows": [{"s": t, "d": "2027-01-04"} for t in it]})
        D.ecrire(os.path.join(d, "meta/danger.json"), {"au": "2026-12-28", "items": {"SUR": [2, 5.0, 0, 1, 0], "RISQ": [5, 45.0, 1, 1, 0], "PETIT": [2, 5.0, 0, 1, 1]}, "hors": {"EU.PA": 0, "PEU.L": 1}})
        sys.argv = ["scanner.py", base, "2026-12-29"]; S.main()
        o = json.load(open(os.path.join(d, "meta/scanner.json")))
        self.assertEqual([x["t"] for x in o["retenus"]], ["EU.PA", "SUR"])
        self.assertEqual({x["t"] for x in o["ecartes"]}, {"RISQ", "PETIT", "PEU.L"})
        self.assertEqual([x["t"] for x in o["retenus"] if x["sansRisque"]], ["EU.PA"])
        self.assertEqual([bool(D.EUROPE.search(t)) for t in ("AIR.PA", "AZN.L", "BRK.B", "BIO.B", "NVDA")], [True, True, False, False, False])


if __name__ == "__main__":
    unittest.main()
