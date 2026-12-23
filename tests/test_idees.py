"""Tests de la mesure des idées (départ, échéance, dividendes, divisions, devise, frais, verdict)."""
import datetime, os, sys, unittest
from zoneinfo import ZoneInfo
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts"))
import idees as I

NY, PA = ZoneInfo("America/New_York"), ZoneInfo("Europe/Paris")


def ts(d, hm, tz=NY):
    return datetime.datetime.fromisoformat(d + "T" + hm).replace(tzinfo=tz).timestamp()


def iso(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def serie(prix, debut="2027-01-04", tz=NY, cur="USD", oh=("09:30", "16:00"), vol=1e7, div=(), now=None):
    """prix : [(ouverture, clôture)] sur des jours de semaine à partir de `debut`"""
    B, d = [], datetime.date.fromisoformat(debut)
    for o, c in prix:
        while d.weekday() > 4:
            d += datetime.timedelta(1)
        B.append({"d": d.isoformat(), "o": o, "h": max(o, c) * 1.01, "l": min(o, c) * 0.99, "c": c, "k": 1.0, "v": vol})
        d += datetime.timedelta(1)
    f = now or B[-1]["d"]
    return {"cur": cur, "off": tz, "deb": ts(f, oh[0], tz), "fin": ts(f, oh[1], tz), "B": B, "div": list(div)}


def idee(at, **k):
    return dict({"id": "a", "t": "X", "at": iso(at), "sens": 1, "jours": 7, "e": {"p": 100, "b": 200}}, **k)


class Mesure(unittest.TestCase):
    def test_note_en_seance(self):
        S, Q = serie([(100, 101)] + [(101, 110)] * 6), serie([(200, 200)] * 7)
        m = I.mesurer(idee(ts("2027-01-04", "11:00")), S, Q, None, ts("2027-01-12", "18:00"))
        self.assertEqual((m["etat"], m["src"], m["d0"], m["d"]), ("fini", "note", "2027-01-04", "2027-01-11"))
        self.assertAlmostEqual(m["r"], 10); self.assertAlmostEqual(m["b"], 0)
        self.assertAlmostEqual(m["net"], 9.4)          # 0,6 % de frais

    def test_note_le_soir_part_a_l_ouverture_suivante(self):
        # résultats publiés après la clôture : le cours de la veille (100) n'est plus accessible, l'ouverture est à 120
        S, Q = serie([(100, 100), (120, 126)] + [(126, 126)] * 6), serie([(200, 200)] * 8)
        m = I.mesurer(idee(ts("2027-01-04", "17:00")), S, Q, None, ts("2027-01-13", "18:00"))
        self.assertEqual((m["src"], m["d0"]), ("ouverture", "2027-01-05")); self.assertAlmostEqual(m["r"], 5)

    def test_note_le_week_end(self):
        S, Q = serie([(50, 55)] * 6), serie([(200, 200)] * 6)
        m = I.mesurer(idee(ts("2027-01-02", "11:00")), S, Q, None, ts("2027-01-11", "18:00"))
        self.assertEqual((m["src"], m["d0"]), ("ouverture", "2027-01-04")); self.assertAlmostEqual(m["r"], 10)

    def test_cours_note_impossible_remplace_par_la_cloture(self):
        S, Q = serie([(100, 101)] * 6), serie([(200, 200)] * 6)
        m = I.mesurer(idee(ts("2027-01-04", "11:00"), e={"p": 50, "b": 200}), S, Q, None, ts("2027-01-11", "18:00"))
        self.assertEqual(m["src"], "cloture"); self.assertAlmostEqual(m["p0"], 101)

    def test_seance_inachevee_ignoree(self):
        S, Q = serie([(100, 101), (101, 150)]), serie([(200, 200)] * 2)
        m = I.mesurer(idee(ts("2027-01-04", "11:00")), S, Q, None, ts("2027-01-05", "12:00"))
        self.assertEqual((m["etat"], m["d"]), ("cours", "2027-01-04"))
        self.assertEqual(I.mesurer(idee(ts("2027-01-05", "11:00")), S, Q, None, ts("2027-01-05", "12:00"))["etat"], "attente")

    def test_seance_du_jour_finie_quand_yahoo_annonce_deja_la_suivante(self):
        S = serie([(100, 101), (101, 102)], now="2027-01-06")
        self.assertEqual(len(I.closes(S, ts("2027-01-05", "19:00"))), 2)

    def test_changement_d_heure_ne_deplace_pas_le_depart(self):
        at = ts("2027-03-12", "15:45")   # 15 minutes avant la clôture, l'heure change le 14 mars à New York
        S, Q = serie([(100, 100)] * 9, "2027-03-12"), serie([(200, 200)] * 9, "2027-03-12")
        self.assertEqual(I.mesurer(idee(at), S, Q, None, ts("2027-03-25", "18:00"))["src"], "note")

    def test_division_d_actions(self):
        # noté 1 000, division par 10 ensuite : Yahoo réécrit tout l'historique à 100
        S = serie([(100, 100)] * 3 + [(100, 105)] * 4, div=[("2027-01-07", 10)])
        m = I.mesurer(idee(ts("2027-01-04", "11:00"), e={"p": 1000, "b": 200}, seuil=900), S, serie([(200, 200)] * 7), None, ts("2027-01-12", "18:00"))
        self.assertEqual(m["src"], "note"); self.assertAlmostEqual(m["r"], 5); self.assertNotIn("seuilLe", m)

    def test_dividende_compte(self):
        S = serie([(100, 100)] * 7)
        for b in S["B"][:2]:
            b["k"] = 0.95        # dividende de 5 % détaché le troisième jour
        m = I.mesurer(idee(ts("2027-01-04", "11:00")), S, serie([(200, 200)] * 7), None, ts("2027-01-12", "18:00"))
        self.assertAlmostEqual(m["r"], 5.26, 1)

    def test_devise(self):
        # titre en euros stable, indice stable en dollars, l'euro perd 10 % : l'indice vaut plus en euros
        S = serie([(100, 100)] * 7, tz=PA, cur="EUR", oh=("09:00", "17:30"))
        F = serie([(1.10, 1.10)] * 5 + [(0.99, 0.99)] * 3, tz=ZoneInfo("Europe/London"))
        m = I.mesurer(idee(ts("2027-01-04", "11:00", PA)), S, serie([(200, 200)] * 7), F, ts("2027-01-12", "18:00"))
        self.assertAlmostEqual(m["r"], 0); self.assertAlmostEqual(m["b"], 11.11, 1)
        self.assertEqual(I.mesurer(idee(ts("2027-01-04", "11:00", PA)), S, serie([(200, 200)] * 7), None, ts("2027-01-12", "18:00"))["etat"], "illisible")

    def test_idee_a_la_baisse_seuil_et_arret(self):
        S, Q = serie([(100, 100), (100, 108), (108, 90)] + [(90, 90)] * 4), serie([(200, 200)] * 7)
        m = I.mesurer(idee(ts("2027-01-04", "11:00"), sens=-1, seuil=107, arret={"at": iso(ts("2027-01-05", "20:00"))}), S, Q, None, ts("2027-01-12", "18:00"))
        self.assertAlmostEqual(m["net"], 9.4); self.assertEqual(m["seuilLe"], "2027-01-05")
        self.assertAlmostEqual(m["arret"]["net"], -8.6)      # arrêtée au pire moment, mais mesurée jusqu'au bout
        self.assertAlmostEqual(m["pire"], -8)

    def test_titre_retire_de_la_cote(self):
        S = serie([(100, 50)] * 2)
        m = I.mesurer(idee(ts("2027-01-04", "11:00")), S, serie([(200, 200)] * 20), None, ts("2027-01-29", "18:00"))
        self.assertTrue(m["arrete"]); self.assertEqual(m["etat"], "fini"); self.assertAlmostEqual(m["r"], -50)

    def test_frais_plus_lourds_sur_petit_titre_et_petite_mise(self):
        S = serie([(1, 1)] * 20, vol=1000)
        self.assertAlmostEqual(I.frais(S, S["B"], 400, 1), 3.5); S = serie([(100, 100)] * 20)
        self.assertAlmostEqual(I.frais(S, S["B"], 100, 1), 2.1)


class Yahoo(unittest.TestCase):
    def test_cloture_europeenne_vide_le_soir(self):
        t = [ts("2027-01-04", "09:00", PA), ts("2027-01-05", "09:00", PA)]
        b = lambda rt: {"chart": {"result": [{"meta": {"currency": "EUR", "exchangeTimezoneName": "Europe/Paris", "regularMarketPrice": 12, "regularMarketTime": rt}, "timestamp": t,
             "indicators": {"quote": [{"open": [10, 11], "high": [10, 12], "low": [10, 11], "close": [10, None], "volume": [1, 1]}], "adjclose": [{"adjclose": [10, None]}]}}]}}
        self.assertEqual([x["c"] for x in I.lire_yahoo(b(ts("2027-01-05", "17:35", PA)))["B"]], [10, 12])
        self.assertEqual(len(I.lire_yahoo(b(ts("2027-01-06", "10:00", PA)))["B"]), 1)
        self.assertIsNone(I.lire_yahoo({"chart": {"result": None}}))


class Bilan(unittest.TestCase):
    def lot(self, nets, pas=14, typ="resultats", jours=14):
        d, X, M = datetime.date(2027, 1, 4), [], {}
        for k, n in enumerate(nets):
            i = typ + str(k); X.append({"id": i, "type": typ, "jours": jours}); M[i] = {"etat": "fini", "net": n, "d0": (d + datetime.timedelta(pas * k)).isoformat()}
        return X, M

    def test_trop_tot(self):
        X, M = self.lot([5] * 9)
        self.assertEqual(I.bilan(X, M)["types"]["resultats"]["verdict"], "tot")

    def test_dix_idees_le_meme_jour_ne_prouvent_rien(self):
        X, M = self.lot([5] * 30, pas=0)
        g = I.bilan(X, M)["tous"]
        self.assertEqual((g["n"], g["per"], g["verdict"]), (30, 1, "tot"))

    def test_regulier_contre_hasard(self):
        X, M = self.lot([3, 4, 2, 5, 3, 4, 2, 3, 5, 4]); Y, N = self.lot([9, -9, 8, -7, 9, -10, 8, -8, 9, -8], typ="graphique")
        B = I.bilan(X + Y, {**M, **N})["types"]
        self.assertEqual((B["resultats"]["verdict"], B["graphique"]["verdict"]), ("mieux", "hasard"))

    def test_bilan_vide(self):
        self.assertIsNone(I.bilan([], {})["tous"])

    def test_raison_verifiee_croisee_au_resultat(self):
        X, M = self.lot([5, -5]); X[0]["relu"] = {"v": "non"}; X[1]["relu"] = {"v": "oui"}
        self.assertEqual(I.bilan(X, M)["relu"], {"non+": 1, "oui-": 1})


class Evenements(unittest.TestCase):
    def test_faits_depuis_la_note(self):
        x = {"id": "a", "t": "X", "at": "2027-01-04T15:00:00Z"}; M = {"a": {"etat": "cours", "ech": "2027-02-01"}}
        e = lambda i, q, **k: dict({"id": i, "type": "resultats", "tickers": ["X"], "quand": q, "titre": i}, **k)
        J = {"data/journal/2027-01-04.json": {"evenements": [e("avant", "2027-01-04T14:00:00Z"), e("apres", "2027-01-04T21:00:00Z"), e("autre", "2027-01-04T21:00:00Z", tickers=["Y"]),
             e("routine", "2027-01-04T22:00:00Z", type="depot_reglementaire"), e("futur", "2027-01-09T22:00:00Z")]}}
        I.evenements([x], M, {}, J.get, ts("2027-01-05", "18:00"))
        self.assertEqual([y["id"] for y in M["a"]["ev"]], ["apres"]); self.assertEqual(M["a"]["evVu"], "2027-01-06")


if __name__ == "__main__":
    unittest.main()
