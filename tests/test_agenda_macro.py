"""Agenda : importance propre à TRADY et seconde source des chiffres macro (22 déc. 2026)."""
import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts"))
import journal as J


def ev(titre, pays, quand, **d):
    return {"id": "x", "quand": quand, "donnees": dict({"titreOriginal": titre, "pays": pays}, **d)}


def lg(nom, devise, quand, actuel, prec="", pays=None):
    return {"EventName": nom, "CurrencyCode": devise, "CountryName": pays, "FullDate": quand, "ActualValue": actuel, "PreviousValue": prec}


class Importance(unittest.TestCase):
    def test_echelle(self):
        for t, p, tv, att in [("PCE Price Index MoM", "US", 0, 1), ("Core PCE Price Index MoM", "US", 1, 1), ("USDA Pork Net Export Sales", "US", 0, -1),
                              ("3-Month Bill Auction Allotted at High", "US", 0, -1), ("10-Year Note Auction Bid-to-Cover", "US", 0, 0),
                              ("Foreign Direct Investment (YTD) YoY", "CN", 1, 0), ("Initial Jobless Claims", "US", 0, 0), ("Interest Rate", "US", 1, 1),
                              ("S&P Global Manufacturing PMI Flash", "DE", 1, 1), ("S&P Global Construction PMI", "EU", 0, -1)]:
            self.assertEqual(J.pertinence(t, p, tv), att, t)


class SecondeSource(unittest.TestCase):
    def pose(self, e, *L):
        J.completer_macro([e], L); return e["donnees"].get("publie")

    def test_pmi(self):
        e = ev("S&P Global Manufacturing PMI Flash", "DE", "2026-12-16T08:30:00Z")
        self.assertEqual(self.pose(e, lg("S&P Global Manufacturing PMI", "EUR", "2026-12-16T09:00:00", "52.1", "53.0"),
                                   lg("S&P Global Manufacturing PMI", "EUR", "2026-12-16T08:30:00", "52.3", "55.1", "Germany")), 52.3)
        self.assertEqual(e["donnees"]["precedent"], 55.1)
        e = ev("S&P Global Services PMI Flash", "GB", "2026-12-16T09:30:00Z")
        self.assertEqual(self.pose(e, lg("S&P Global/CIPS Services PMI", "GBP", "2026-12-16T09:30:00", "50.5", "53.3")), 50.5)

    def test_refus(self):
        q = "2026-12-15T13:30:00Z"
        self.assertIsNone(self.pose(ev("PPI MoM", "US", q), lg("PPI y/y", "USD", q[:19], "2.9")))                    # autre variante
        self.assertIsNone(self.pose(ev("PPI MoM", "US", q), lg("Core PPI m/m", "USD", q[:19], "0.4")))              # autre indicateur
        self.assertIsNone(self.pose(ev("PPI MoM", "US", q, precedent=0.1), lg("PPI m/m", "USD", q[:19], "0.4", "2.0")))  # précédent contradictoire
        self.assertIsNone(self.pose(ev("PPI MoM", "US", q), lg("PPI m/m", "USD", "2026-12-14T13:30:00", "0.4")))    # autre jour
        self.assertIsNone(self.pose(ev("Foreign Direct Investment (YTD) YoY", "CN", "2026-12-22T07:00:00Z"),
                                    lg("Foreign Direct Investment YTD y/y", "CNY", "2026-12-23T01:00:00", "")))       # pas encore publié
        self.assertIsNone(self.pose(ev("ISM Manufacturing PMI", "US", q), lg("S&P Global Manufacturing PMI", "USD", q[:19], "52")))

    def test_nombre(self):
        self.assertEqual(J.nombre("-2.4%"), -2.4); self.assertIsNone(J.nombre("12.5 K")); self.assertIsNone(J.nombre(""))


class Depots(unittest.TestCase):
    def test_a_lire(self):
        self.assertTrue(J.a_lire({"forme": "8-K", "rubriques": ["3.02", "9.01"]}))
        self.assertFalse(J.a_lire({"forme": "8-K/A", "rubriques": ["9.01"]}))
        self.assertFalse(J.a_lire({"forme": "6-K", "routine": True})); self.assertTrue(J.a_lire({"forme": "6-K"}))

    def test_page_de_garde(self):
        g = "FORM 6-K REPORT Form 20-F x Form 40-F o Indicate by check mark if permitted by Regulation S-T Rule 101(b)(7): o  "
        self.assertEqual(J.corps_6k(g), ""); self.assertTrue(J.corps_6k(g + "The board approved a new plan. " * 9).startswith("The board"))


if __name__ == "__main__":
    unittest.main()
