#!/usr/bin/env python3
"""Contrôle du tri du danger avec les cours de la SEC, sociétés disparues comprises (REGLES.md, dernier point).

  python3 scripts/scanner_test/disparues.py ETOILES_DONNEES 2012 2019

Deux cours par mois et par CUSIP (ftd.parquet de la branche de la note en étoiles). Danger = écart type des 6 dernières variations
(4 au moins), rangé en cinquièmes à chaque date. Résultat : variation jusqu'au cours suivant (8 à 25 jours). Divisions d'actions écartées."""
import json, sys
import polars as pl
D, a, b = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
sy = set(x.split(" ")[0] for x in pl.read_parquet(D + "/symboles.parquet")["ISSUERTRADINGSYMBOL"].drop_nulls().to_list())
f = pl.read_parquet(D + "/ftd.parquet").filter(pl.col("sym").is_in(list(sy)) & (pl.col("px") > 0))
f = f.with_columns(pl.col("date").cast(pl.String).str.to_date("%Y%m%d").alias("j")).sort("cusip", "j")
f = f.with_columns(pl.col("j").shift(1).over("cusip").alias("j0"), pl.col("px").shift(1).over("cusip").alias("p0"), pl.col("j").max().over("cusip").alias("dernier"))
f = f.with_columns((pl.col("px") / pl.col("p0")).alias("x"), (pl.col("j") - pl.col("j0")).dt.total_days().alias("e"))
div = pl.lit(False)
for k in (2, 3, 4, 5, 10, 1.5):
    div = div | ((pl.col("x") * k - 1).abs() < .04) | ((pl.col("x") / k - 1).abs() < .04)
f = f.with_columns(pl.when(pl.col("e").is_between(8, 25) & ~div & pl.col("x").is_between(.02, 20)).then(pl.col("x").log()).alias("lr"))
f = f.with_columns(pl.col("lr").rolling_std(6, min_samples=4).over("cusip").alias("v"), pl.col("lr").shift(-1).over("cusip").exp().alias("suite"))
f = f.with_columns((pl.col("mois") * 10 + pl.col("fin").cast(pl.Int64)).alias("d"))
g = f.filter(pl.col("v").is_not_null() & pl.col("suite").is_not_null() & (pl.col("px") >= 1) & (pl.col("mois") // 100).is_between(a, b))
g = g.with_columns((((pl.col("v").rank("ordinal").over("d") - 1) * 5 / pl.len().over("d")).floor().cast(pl.Int64) + 1).alias("cinq"),
                   (pl.col("dernier") < pl.date(2026, 5, 1)).alias("disparue"))
def tab(h):
    r = h.group_by("cinq").agg(pl.len().alias("n"), ((pl.col("suite") <= .9).mean() * 100).round(1).alias("chute10"), ((pl.col("suite") <= .8).mean() * 100).round(2).alias("chute20"),
                               ((pl.col("suite") - 1).mean() * 100).round(2).alias("moy"), ((pl.col("suite") - 1).median() * 100).round(2).alias("med")).sort("cinq")
    return r.to_dicts()
out = {"du": a, "au": b, "cusips": g["cusip"].n_unique(), "cusips_disparus": g.filter("disparue")["cusip"].n_unique(), "toutes": tab(g), "disparues": tab(g.filter("disparue"))}
print(json.dumps(out, ensure_ascii=False, indent=1))
