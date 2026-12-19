"""Fraîcheur de la macro (18 déc. 2026) : « en retard » se mesure contre la dernière clôture réelle, pas contre la date du brief."""
import os, sys, unittest
from datetime import datetime
from unittest import mock
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scripts'))
import macro


def figer(s):
    return mock.patch.object(macro, 'maintenant', lambda: datetime.strptime(s, '%Y-%m-%d %H:%M').replace(tzinfo=macro.PARIS))


def ligne(i, date):
    return {'id': i, 'nom': i, 'date': date, 'valeur': 100.0, 'unite': 'pts', 'dec': 2, 'serie': [99.0, 100.0]}


class Fraicheur(unittest.TestCase):
    def test_vendredi_13h_ligne_de_jeudi_est_a_jour(self):
        # cas réel : à 13h le 18 déc., la dernière clôture est celle du 17 ; la barre du 18 (partielle) est ignorée
        m = {'items': [ligne('SPX', '2026-12-17')]}
        pts = [('2026-12-16', 98.0), ('2026-12-17', 100.0), ('2026-12-18', 101.0)]
        with figer('2026-12-18 13:00'), mock.patch.dict(macro.__dict__, {'yahoo': lambda s: (pts, 'Yahoo Finance')}):
            fixed, still = macro.complete(m)
        self.assertEqual(still, [])
        self.assertTrue(m['items'][0]['ajour'])
        self.assertEqual(m['items'][0]['date'], '2026-12-17')

    def test_ligne_ancienne_est_completee(self):
        m = {'items': [ligne('SPX', '2026-12-15')]}
        pts = [('2026-12-15', 98.0), ('2026-12-16', 99.0), ('2026-12-17', 100.0), ('2026-12-18', 101.0)]
        with figer('2026-12-18 08:10'), mock.patch.dict(macro.__dict__, {'yahoo': lambda s: (pts, 'Yahoo Finance')}):
            fixed, still = macro.complete(m)
        self.assertEqual(fixed, ['SPX'])
        self.assertEqual(m['items'][0]['date'], '2026-12-17')
        self.assertEqual(m['items'][0]['valeur'], 100.0)
        self.assertEqual(still, [])

    def test_source_en_panne_et_ligne_trop_vieille_est_en_retard(self):
        m = {'items': [ligne('SPX', '2026-12-15')]}
        def boum(s): raise RuntimeError('panne')
        with figer('2026-12-18 13:00'), mock.patch.dict(macro.__dict__, {'yahoo': boum}):
            fixed, still = macro.complete(m)
        self.assertEqual([x['id'] for x in still], ['SPX'])
        self.assertFalse(m['items'][0]['ajour'])

    def test_source_en_panne_mais_ligne_de_la_veille_ouvree_pas_en_retard(self):
        m = {'items': [ligne('SPX', '2026-12-17')]}
        def boum(s): raise RuntimeError('panne')
        with figer('2026-12-18 13:00'), mock.patch.dict(macro.__dict__, {'yahoo': boum}):
            fixed, still = macro.complete(m)
        self.assertEqual(still, [])

    def test_lundi_matin_la_cloture_attendue_est_celle_de_vendredi(self):
        m = {'items': [ligne('SPX', '2026-12-18')]}
        def boum(s): raise RuntimeError('panne')
        with figer('2026-12-21 08:10'), mock.patch.dict(macro.__dict__, {'yahoo': boum}):
            fixed, still = macro.complete(m)
        self.assertEqual(still, [])

    def test_apres_23h_la_barre_du_jour_compte(self):
        m = {'items': [ligne('SPX', '2026-12-17')]}
        pts = [('2026-12-17', 100.0), ('2026-12-18', 101.0)]
        with figer('2026-12-18 23:05'), mock.patch.dict(macro.__dict__, {'yahoo': lambda s: (pts, 'Yahoo Finance')}):
            fixed, still = macro.complete(m)
        self.assertEqual(m['items'][0]['date'], '2026-12-18')

    def test_barre_partielle_de_la_veille_est_corrigee(self):
        # un ancien passage a écrit la barre partielle du 18 ; le 18 à 13h la source fait foi : retour au 17
        it = ligne('SPX', '2026-12-18'); it['valeur'] = 100.5; it['serie'] = [99.0, 100.0, 100.5]
        pts = [('2026-12-16', 99.0), ('2026-12-17', 100.0), ('2026-12-18', 100.5)]
        with figer('2026-12-18 13:00'), mock.patch.dict(macro.__dict__, {'yahoo': lambda s: (pts, 'Yahoo Finance')}):
            macro.complete({'items': [it]})
        self.assertEqual((it['date'], it['valeur'], it['serie']), ('2026-12-17', 100.0, [99.0, 100.0]))

    def test_courbe_calculee_et_2ans_du_tresor(self):
        m = {'items': [ligne('US10Y', '2026-12-15'), ligne('US2Y', '2026-12-15'), ligne('CURVE', '2026-12-15')]}
        m['items'][0].update(valeur=4.9, serie=[4.8, 4.9], unite='%'); m['items'][1].update(valeur=4.7, serie=[4.6, 4.7], unite='%')
        m['items'][2].update(unite='pts', valeur=0.2, serie=[0.2, 0.2])
        y10 = [('2026-12-16', 4.95), ('2026-12-17', 4.97)]; t2 = [('2026-12-16', 4.7), ('2026-12-17', 4.75)]
        with figer('2026-12-18 13:00'), mock.patch.dict(macro.__dict__, {'yahoo': lambda s: (y10, 'Yahoo Finance'), 'treasury': lambda c: (t2, 'Trésor américain')}):
            fixed, still = macro.complete(m)
        self.assertEqual(m['items'][2]['valeur'], 0.22)
        self.assertEqual(m['items'][2]['date'], '2026-12-17')
        self.assertIn('CURVE', fixed)

    def test_bloc_retard_retire_quand_plus_rien_en_retard(self):
        a = {'titre': 'Plusieurs lignes macro ont des données en retard', 'texte': 'x'}
        self.assertTrue(macro.est_retard(a))
        self.assertIsNone(macro.bloc([]))

    def test_fr10y_ajoute_et_2ans_cache(self):
        m = {'items': [ligne('US10Y', '2026-12-17'), ligne('US2Y', '2026-12-17')]}
        macro.preparer(m); macro.preparer(m)
        self.assertEqual([x['id'] for x in m['items']], ['US10Y', 'FR10Y', 'US2Y'])
        self.assertTrue(m['items'][2]['cache'])
        fr = [('2026-12-16', 3.4), ('2026-12-17', 3.45)]
        with figer('2026-12-18 13:00'), mock.patch.dict(macro.__dict__, {'stooq': lambda s: (fr, 'Stooq'), 'yahoo': lambda s: ([], 'Y'), 'treasury': lambda c: ([], 'T')}):
            fixed, still = macro.complete(m)
        self.assertEqual(m['items'][1]['valeur'], 3.45)
        self.assertEqual(m['items'][1]['var1j'], 0.05)

    def test_regime_suit_les_chiffres(self):
        m = {'items': [ligne('SPX', '2026-12-18'), ligne('NDQ', '2026-12-18'), ligne('VIX', '2026-12-18')]}
        m['items'][0].update(valeur=7301.33, var1j=1.46); m['items'][1].update(valeur=27826.76, var1j=1.53); m['items'][2].update(valeur=17.39, var1j=-14.67)
        r = macro.regime(m)
        self.assertIn('17,39', r['texte']); self.assertIn('+1,53 %', r['texte']); self.assertNotIn('22', r['texte'])
        self.assertTrue(r['titre'].startswith('Les actions rebondissent fortement'))

    def test_analyse_neutre_et_alerte(self):
        m = {'items': [ligne('VIX', '2026-12-18'), ligne('FR10Y', '2026-12-18'), ligne('BUND10Y', '2026-12-18')]}
        m['items'][0].update(valeur=35.0, var1j=12.0, serie=[20, 21, 22, 22, 23, 24, 30, 35])
        m['items'][1].update(valeur=4.5, var1j=0.0, unite='%'); m['items'][2].update(valeur=3.2, var1j=0.0, unite='%')
        s = macro.analyser(m)
        self.assertEqual(m['items'][0]['analyse']['ton'], 'attention')
        self.assertEqual(s['ton'], 'attention')
        self.assertIn('pas un conseil', s['texte'])
        m['items'][0].update(valeur=12.0, var1j=0.0); m['items'][1]['valeur'] = 3.6
        self.assertEqual(macro.analyser(m)['ton'], 'neutre')


if __name__ == '__main__':
    unittest.main()
