"""Table fixe des liens Agenda -> titres de la watchlist (8 déc. 2026).
Ecrit data/meta/liens.json (dépôt de données). Le Worker (liensPoser) et l'appli (lienAu) l'appliquent tels quels, sans IA.
Règle : seulement des liens établis et publics (concurrent direct, client ou fournisseur majeur, poids lourd d'un ETF,
sensibilité macro de manuel). Dans le doute, pas de lien. Usage : python3 liens.py chemin/vers/le_desk_data"""
import json, sys, collections
C = "concurrent"
GROUPES = [  # concurrents directs entre eux : [tickers], raison
  (["NVDA", "AMD"], "concurrent (puces pour l'IA)"),
  (["AMD", "INTC"], "concurrent (processeurs)"),
  (["ADI", "TXN", "NXPI", "MCHP", "ON", "STM", "IFX.DE"], "concurrent (puces analogiques et embarquées)"),
  (["QCOM", "SWKS", "QRVO"], "concurrent (puces radio des téléphones)"),
  (["MU", "WDC", "SNDK"], "concurrent (mémoire)"),
  (["ASML", "ASML.AS", "AMAT", "LRCX", "KLAC", "TEL"], "équipementier des fondeurs, mêmes clients"),
  (["MSFT", "AMZN", "GOOG", "GOOGL", "ORCL"], "concurrent (cloud)"),
  (["META", "GOOG", "GOOGL", "RDDT", "SNAP", "PINS"], "concurrent (publicité en ligne)"),
  (["CRWV", "NBIS", "IREN"], "concurrent (location de serveurs pour l'IA)"),
  (["ORCL", "WDAY", "SAP", "SAP.DE"], "concurrent (logiciels de gestion et RH)"),
  (["ADSK", "PTC", "DSY.PA"], "concurrent (logiciels de conception)"),
  (["ZS", "PANW", "NET", "FTNT"], "concurrent (cybersécurité des réseaux)"),
  (["IONQ", "RGTI", "QBTS"], "concurrent (ordinateur quantique)"),
  (["LLY", "NVO", "NOVO-B.CO", "NOVO_B"], "concurrent (traitements de l'obésité et du diabète)"),
  (["UNH", "CVS", "ELV", "CI", "HUM", "CNC", "MOH"], "concurrent (assurance santé américaine)"),
  (["DXCM", "ABT", "PODD"], "concurrent (suivi du diabète)"),
  (["MRNA", "BNTX", "PFE", "NVAX"], "concurrent (vaccins)"),
  (["CEG", "VST", "TLN", "NRG"], "concurrent (production d'électricité aux États-Unis)"),
  (["CCJ", "NXE", "UEC", "KAP.L"], "concurrent (uranium)"),
  (["NEM", "AEM", "B", "GOLD", "KGC", "AU"], "concurrent (mines d'or)"),
  (["APD", "LIN", "AI.PA"], "concurrent (gaz industriels)"),
  (["CELH", "MNST"], "concurrent (boissons énergisantes)"),
  (["STLAP", "STLA", "STLAM.MI", "GM", "F", "RNO.PA", "VOW3.DE"], "concurrent (constructeur automobile)"),
  (["TTE", "TTE.PA", "XOM", "CVX", "SHEL", "SHEL.L", "BP", "BP.L", "ENI.MI"], "concurrent (major pétrolière)"),
  (["SMCI", "DELL", "HPE"], "concurrent (serveurs)"),
  (["BABA", "JD", "PDD"], "concurrent (commerce en ligne chinois)"),
  (["IBM", "ACN"], "concurrent (conseil et services informatiques)"),
  (["NXI", "NXI.PA", "KOF.PA"], "concurrent (promotion immobilière en France)"),
]
PAIRES = [  # source (société de l'événement) -> cible, raison vue depuis la cible
  # clients qui commandent des puces pour l'IA : leurs résultats et leurs investissements disent la demande
  *[(s, "NVDA", "{s} est un gros client (centres de données)") for s in ["MSFT", "AMZN", "GOOG", "GOOGL", "META", "ORCL"]],
  *[(s, "AMD", "{s} est client (puces pour l'IA)") for s in ["MSFT", "META", "ORCL"]],
  *[(s, "AVGO", "{s} est client (puces sur mesure)") for s in ["GOOG", "GOOGL", "META"]],
  ("MSFT", "CRWV", "{s} est son principal client"), ("MSFT", "IREN", "{s} est client (serveurs pour l'IA)"),
  ("NVDA", "CRWV", "loue des serveurs équipés des puces {s}"), ("NVDA", "SMCI", "assemble des serveurs avec les puces {s}"),
  ("NVDA", "TSM", "fabrique les puces de {s}"), ("NVDA", "MU", "{s} est client (mémoire HBM)"),
  ("NVDA", "AVGO", "concurrent (puces pour l'IA)"),
  ("AMD", "TSM", "fabrique les puces de {s}"), ("AVGO", "TSM", "fabrique les puces de {s}"),
  ("AAPL", "TSM", "fabrique les puces de {s}"), ("QCOM", "TSM", "fabrique les puces de {s}"),
  ("AAPL", "SWKS", "{s} est son principal client"), ("AAPL", "QCOM", "{s} est client (modems)"), ("AAPL", "AVGO", "{s} est client (puces radio)"),
  ("TSM", "NVDA", "{s} fabrique ses puces"), ("TSM", "AMD", "{s} fabrique ses puces"), ("TSM", "AAPL", "{s} fabrique ses puces"),
  ("TSM", "AVGO", "{s} fabrique ses puces"), ("TSM", "ASML", "{s} est un gros client (machines de gravure)"),
  ("TSM", "INTC", "concurrent (fabrication de puces)"), ("INTC", "TSM", "concurrent (fabrication de puces)"),
  ("INTC", "ASML", "{s} est client (machines de gravure)"), ("MU", "NVDA", "{s} lui fournit la mémoire HBM"),
  ("WMT", "SYM", "{s} est son principal client (entrepôts automatisés)"), ("PEP", "CELH", "{s} le distribue et en est actionnaire"),
  *[(s, "SMH", "{s} pèse lourd dans cet ETF") for s in ["NVDA", "TSM", "AVGO"]],
]
MACRO = [  # pays, motif du titre officiel (regex), importance mini, liens
  {"pays": "US", "re": "^Interest Rate$", "imp": 1, "lies": [["US10Y", "taux longs, suivent la Fed"], ["DXY", "dollar, suit l'écart de taux"], ["EURUSD", "euro contre dollar, suit l'écart de taux"], ["XAUUSD", "or, sensible aux taux réels"]]},
  {"pays": "US", "re": "^(Core )?Inflation Rate (MoM|YoY)$|^Non Farm Payrolls$", "imp": 1, "lies": [["US10Y", "taux longs, réagissent à ce chiffre"], ["DXY", "dollar, réagit à ce chiffre"]]},
  {"pays": "US", "re": "^PPI MoM$|^Retail Sales MoM$|^Unemployment Rate$", "imp": 1, "lies": [["US10Y", "taux longs, réagissent à ce chiffre"]]},
  {"pays": "EU", "re": "^ECB Interest Rate Decision$|^Deposit Facility Rate$", "imp": 1, "lies": [["EURUSD", "euro contre dollar, suit la BCE"]]},
  {"pays": "CN", "re": "^Industrial Production YoY$|^(NBS|RatingDog|Caixin) Manufacturing PMI$|^Imports YoY$", "imp": 1, "lies": [["COPPER", "cuivre : la Chine en consomme environ la moitié"]]},
  {"pays": "CN", "re": "^Retail Sales YoY$", "imp": 1, "lies": [["BABA", "consommation chinoise, son marché"]]},
  {"pays": "US", "re": "^EIA Crude Oil Stocks Change$", "imp": 0, "lies": [["TTE", "pétrolière, suit le prix du baril"]]},
]
soc = collections.defaultdict(dict)
for G, r in GROUPES:
  for s in G:
    for t in G:
      if t != s: soc[s].setdefault(t, r)
for s, t, r in PAIRES: soc[s][t] = r
out = {"maj": "2026-12-08", "aide": "Généré par Le_Desk/scripts/liens.py, ne pas modifier à la main.",
       "types": ["resultats", "evenement_societe", "conference"],
       "societes": {s: [[t, r] for t, r in sorted(d.items())] for s, d in sorted(soc.items())}, "macro": MACRO}
p = (sys.argv[1] if len(sys.argv) > 1 else ".") + "/data/meta/liens.json"
json.dump(out, open(p, "w"), ensure_ascii=False, indent=1); open(p, "a").write("\n")
print(p, len(out["societes"]), "sociétés sources")
