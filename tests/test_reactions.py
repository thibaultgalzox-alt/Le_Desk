"""Tests des calculs de la réaction mesurée (scripts/reactions.py, bloc 2, 16 déc. 2026)."""
import datetime, os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import reactions as R

UTC = datetime.timezone.utc


def serie5(debut, n, prix):
    return [(debut + 300 * i, prix(i)) for i in range(n)]


class Mesure(unittest.TestCase):
    def test_unites(self):
        self.assertEqual(R.mesure("pct", 100, 101), 1.0)
        self.assertEqual(R.mesure("pts", 15.0, 16.25), 1.25)
        self.assertEqual(R.mesure("pb", 4.20, 4.27), 7.0)      # taux 10 ans : 0,07 point = 7 points de base
        self.assertIsNone(R.mesure("pct", 0, 1))

    def test_cours_a_l_instant(self):
        pts = serie5(1000 * 300, 10, lambda i: 100 + i)      # barre i finit à (1000 + i + 1) * 300
        self.assertEqual(R.px(pts, 1003 * 300), 102)           # 3 barres finies : la 3e (i = 2)
        self.assertIsNone(R.px(pts, 1000 * 300))               # aucune barre finie
        self.assertIsNone(R.px(pts, 1010 * 300 + R.FRAIS + 1))  # dernier cours trop vieux : marché fermé

    def test_intra_sans_regard_vers_le_futur(self):
        t0 = 2000 * 300
        pts = serie5(t0 - 3600, 12 + 12 + 1, lambda i: 100.0 if i < 12 else 110.0)   # saut juste après l'événement
        R.C5.clear(); R.C5[("X", "5d")] = pts
        d = {}
        maint = datetime.datetime.fromtimestamp(t0 + 3600 + 600, UTC)
        R.remplir_intra(d, "X", "pct", t0, maint, "5d")
        self.assertEqual(d["5m"], 10.0)        # base = cours juste avant l'événement (100), pas après
        self.assertEqual(d["1h"], 10.0)

    def test_intra_en_attente(self):
        t0 = 3000 * 300
        R.C5.clear(); R.C5[("Y", "5d")] = serie5(t0 - 3600, 14, lambda i: 50.0)   # cours jusqu'à t0 + 10 min seulement
        d = {}
        R.remplir_intra(d, "Y", "pct", t0, datetime.datetime.fromtimestamp(t0 + 700, UTC), "5d")
        self.assertIn("5m", d)
        self.assertNotIn("30m", d)            # pas encore mesurable : rien d'inventé

    def test_fermeture_heure_ete(self):
        d = datetime.date(2026, 7, 1)
        self.assertEqual(R.fermeture("NVDA", d).astimezone(UTC).hour, 20)    # 16h à New York en été
        d = datetime.date(2026, 12, 1)
        self.assertEqual(R.fermeture("NVDA", d).astimezone(UTC).hour, 21)
        self.assertEqual(R.fermeture("MC.PA", d).astimezone(UTC).strftime("%H:%M"), "16:30")

    def test_clotures(self):
        jours = [datetime.date(2026, 12, k) for k in (7, 8, 9, 10, 11, 14, 15, 16, 17)]
        R.CJ.clear(); R.CJ[("Z", "3mo")] = [(d, 100.0 + i) for i, d in enumerate(jours)]
        t0 = datetime.datetime(2026, 12, 9, 8, 30, tzinfo=R.NY).timestamp()   # avant l'ouverture du 9
        d = {}
        R.remplir_jour(d, "Z", "pct", t0, datetime.datetime(2026, 12, 20, tzinfo=UTC), "3mo")
        self.assertEqual(d["clot"], R.mesure("pct", 101, 102))   # clôture du 9 contre celle du 8
        self.assertEqual(d["j1"], R.mesure("pct", 101, 103))
        self.assertEqual(d["j5"], R.mesure("pct", 101, 107))
        t1 = datetime.datetime(2026, 12, 9, 16, 5, tzinfo=R.NY).timestamp()   # après la clôture : réaction le 10
        d = {}
        R.remplir_jour(d, "Z", "pct", t1, datetime.datetime(2026, 12, 20, tzinfo=UTC), "3mo")
        self.assertEqual(d["clot"], R.mesure("pct", 102, 103))

    def test_cloture_du_jour_pas_finie(self):
        jours = [datetime.date(2026, 12, 8), datetime.date(2026, 12, 9)]
        R.CJ.clear(); R.CJ[("W", "3mo")] = [(d, 100.0 + i) for i, d in enumerate(jours)]
        t0 = datetime.datetime(2026, 12, 9, 8, 30, tzinfo=R.NY).timestamp()
        d = {}
        R.remplir_jour(d, "W", "pct", t0, datetime.datetime(2026, 12, 9, 15, 0, tzinfo=R.NY), "3mo")
        self.assertNotIn("clot", d)            # cours en séance : pas une clôture


class Consensus(unittest.TestCase):
    def test_attendu_fige_avant_parution(self):
        q = datetime.datetime(2026, 12, 10, 13, 30, tzinfo=UTC)
        e = {"id": "cal:macro:1", "type": "chiffre_macro", "quand": "2026-12-10T13:30:00Z", "titre": "x",
             "donnees": {"pays": "US", "titreOriginal": "CPI", "attendu": 0.3, "precedent": 0.2}}
        R.init(None, None, None, q - datetime.timedelta(days=2))
        rec = R.nouvelle(e)
        R.maj_faits(rec, e, q - datetime.timedelta(days=2))
        e["donnees"]["attendu"] = 0.2
        R.maj_faits(rec, e, q - datetime.timedelta(hours=1))
        # après la parution, la source change encore son attendu : le figé ne bouge plus
        e["donnees"].update(attendu=0.4, publie=0.5)
        R.maj_faits(rec, e, q + datetime.timedelta(minutes=10))
        self.assertEqual(rec["faits"]["attenduFige"], 0.2)
        self.assertEqual(len(rec["faits"]["consensus"]), 2)
        R.surprise(rec)
        self.assertAlmostEqual(rec["calculs"]["surprise"], 0.3)

    def test_nombres(self):
        self.assertEqual(R.num("$1.23"), 1.23)
        self.assertEqual(R.num("($0.15)"), -0.15)
        self.assertEqual(R.num("-0.4"), -0.4)
        self.assertIsNone(R.num("N/A"))


class Fusion(unittest.TestCase):
    def test_rien_de_mesure_n_est_perdu(self):
        a = {"id": "x", "quand": "Q", "jid": ["a"], "faits": {"consensus": [{"a": "2", "attendu": 1}]}, "calculs": {"m": {"SP": {"5m": 0.1}}}}
        b = {"id": "x", "quand": "Q", "jid": ["b"], "faits": {"consensus": [{"a": "1", "attendu": 2}]}, "calculs": {"m": {"SP": {"clot": 0.5}, "NQ": {"1h": 1.0}}}}
        r = R.fusion_fiche(a, b)
        self.assertEqual(r["calculs"]["m"]["SP"], {"5m": 0.1, "clot": 0.5})
        self.assertEqual(r["calculs"]["m"]["NQ"], {"1h": 1.0})
        self.assertEqual([x["a"] for x in r["faits"]["consensus"]], ["1", "2"])
        self.assertEqual(r["jid"], ["b", "a"])


if __name__ == "__main__":
    unittest.main()
