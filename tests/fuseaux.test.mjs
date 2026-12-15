// Tests des fuseaux horaires et des heures d'événements du serveur (Paris, New York, heure d'été).
// Lancés par GitHub Actions avant chaque déploiement du Worker : node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const src = readFileSync(new URL("../cloudflare/agenda-worker.js", import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "worker-"));
const f = join(dir, "w.mjs");
writeFileSync(f, src + "\nexport { fDecal, evAt, fYmd, fJourPrec };\n");
const W = await import(f);
const H = 36e5;

test("décalage Paris : +1 h l'hiver, +2 h l'été", () => {
  assert.equal(W.fDecal(Date.UTC(2026, 11, 15, 12), "Europe/Paris"), 1 * H);
  assert.equal(W.fDecal(Date.UTC(2026, 6, 15, 12), "Europe/Paris"), 2 * H);
});

test("décalage New York : -5 h l'hiver, -4 h l'été", () => {
  assert.equal(W.fDecal(Date.UTC(2026, 11, 15, 12), "America/New_York"), -5 * H);
  assert.equal(W.fDecal(Date.UTC(2026, 6, 15, 12), "America/New_York"), -4 * H);
});

test("semaines décalées de mars : New York à l'heure d'été avant Paris", () => {
  // 20 mars 2026 : New York est passé à l'heure d'été (8 mars), Paris pas encore (29 mars) : 5 h d'écart au lieu de 6
  const t = Date.UTC(2026, 2, 20, 12);
  assert.equal(W.fDecal(t, "Europe/Paris") - W.fDecal(t, "America/New_York"), 5 * H);
});

test("heure d'événement donnée en heure de Paris", () => {
  const now = Date.UTC(2026, 11, 10);
  assert.equal(W.evAt({ jour: "16 déc.", heure: "14:30" }, now), Date.UTC(2026, 11, 16, 13, 30));
  assert.equal(W.evAt({ jour: "16 juil.", heure: "14:30" }, Date.UTC(2026, 6, 1)), Date.UTC(2026, 6, 16, 12, 30));
});

test("résultats après la clôture US : 22h05 à Paris ; avant l'ouverture : 12h30", () => {
  const now = Date.UTC(2026, 11, 10);
  assert.equal(W.evAt({ jour: "17 déc.", heure: "après la clôture" }, now), Date.UTC(2026, 11, 17, 21, 5));
  assert.equal(W.evAt({ jour: "17 déc.", heure: "avant l'ouverture" }, now), Date.UTC(2026, 11, 17, 11, 30));
});

test("changement d'année : un événement de janvier vu en décembre tombe l'année suivante", () => {
  assert.equal(W.evAt({ jour: "5 janv.", heure: "14:30" }, Date.UTC(2026, 11, 20)), Date.UTC(2027, 0, 5, 13, 30));
});

test("sans heure : pas d'heure inventée", () => {
  assert.equal(W.evAt({ jour: "16 déc.", heure: "" }, Date.UTC(2026, 11, 10)), null);
});

test("jour précédent", () => {
  assert.equal(W.fJourPrec("2027-01-01"), "2026-12-31");
  assert.equal(W.fJourPrec("2028-03-01"), "2028-02-29");
});
