"""Tests des calculs financiers communs (frais, statistiques). Lancés par GitHub Actions avant chaque déploiement.
python3 -m unittest discover -s tests"""
import math, os, random, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts"))
import mesure_commune as mc


class Frais(unittest.TestCase):
    def test_reference_trade_republic(self):
        # 2 ordres à 1 € sur 400 € = 0,5 %, plus 0,1 % d'écart pour un titre liquide
        self.assertAlmostEqual(mc.REF, 0.006, places=9)
        self.assertAlmostEqual(mc.REF_PCT, 0.6, places=6)

    def test_taille_de_ligne(self):
        self.assertAlmostEqual(mc.aller_retour(100), 0.021, places=9)   # petite ligne : 2 % de frais fixes
        self.assertAlmostEqual(mc.aller_retour(800), 0.0035, places=9)

    def test_ecart_selon_liquidite(self):
        self.assertEqual(mc.ecart_rt(8.5), 0.001)
        self.assertEqual(mc.ecart_rt(7.5), 0.003)
        self.assertEqual(mc.ecart_rt(6.8), 0.006)
        self.assertEqual(mc.ecart_rt(6.2), 0.012)
        self.assertTrue(math.isnan(mc.ecart_rt(5.5)))      # moins de 1 M$ par jour : écarté
        self.assertEqual(mc.ecart_rt(None), mc.ECART_DEFAUT)

    def test_inities_test_garde_ses_frais(self):
        # avant le moteur commun : 0,5 % fixes + écart ; doit rester identique
        self.assertAlmostEqual(mc.fixe_rt(), 0.005, places=9)


class Statistiques(unittest.TestCase):
    def test_serie_independante(self):
        rnd = random.Random(1)
        x = [rnd.gauss(0.001, 0.01) for _ in range(2000)]
        r = mc.resume_serie(x)
        self.assertLess(abs(r["tNW"] - r["tNaif"]), 0.6)   # sans chevauchement, les deux t se ressemblent

    def test_chevauchement_corrige(self):
        # positions gardées 10 jours : chaque jour cumule 10 rendements quotidiens qui se recouvrent
        rnd = random.Random(2)
        e = [rnd.gauss(0.0005, 0.01) for _ in range(3010)]
        x = [sum(e[i:i + 10]) for i in range(3000)]
        r = mc.resume_serie(x, retards=9)
        self.assertLess(abs(r["tNW"]), abs(r["tNaif"]) / 2)   # le t naïf surestime fortement la confiance

    def test_bootstrap(self):
        b = mc.bootstrap_blocs([0.01] * 50 + [0.02] * 50, bloc=5, tirages=300)
        self.assertEqual(b["p"], 0.0)
        self.assertLess(b["ic90"][0], b["ic90"][1] + 1e-12)

    def test_trop_court(self):
        self.assertIsNone(mc.nw_t([1.0, 2.0]))

    def test_ols_nw(self):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("numpy absent")
        rnd = np.random.default_rng(3)
        X = np.column_stack([np.ones(500), rnd.normal(size=500)])
        y = 0.5 + 2.0 * X[:, 1] + rnd.normal(scale=0.1, size=500)
        b, t, r2 = mc.ols_nw(y, X, retards=5)
        self.assertAlmostEqual(b[1], 2.0, places=1)
        self.assertGreater(r2, 0.99)


if __name__ == "__main__":
    unittest.main()
