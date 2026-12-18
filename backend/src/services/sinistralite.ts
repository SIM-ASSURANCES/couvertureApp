// Sinistralité (ratio S/P) de la branche Assurances Accidents & Dommages (2026-12-17).
//
// Demande de l'utilisateur : « dans la page sinistre ajoute un bouton pour que l'admin, après avoir
// traité un sinistre, l'enregistre dans le système pour calculer le S/P ». L'admin saisit le montant
// réglé de chaque sinistre traité (SinistreRelax.montantRegle) ; ce service rapproche ces montants des
// primes, produit par produit.
//
//   S/P = sinistres réglés / primes encaissées
//
// - Primes : échéances PAYÉES (Paiement.statut = paye, renouvellements compris) des produits gérés par
//   la branche, datées par leur date de paiement ; produits historiques Incendie / Accident : prime des
//   contrats confirmés, datée par la souscription (ils n'ont pas de table d'échéances).
// - Sinistres : montants réglés des sinistres traités, datés par la date du règlement.
// Même logique que le S/P de la branche IMF (routes/imfPartenairesReseau.ts, GET /sinistres/stats).

import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { produitsDeGestion } from "./sousBranches.js";

const INCENDIE_HISTORIQUE = { code: "incendie_historique", libelle: "Incendie Habitation en Inclusion" };
const ACCIDENT_HISTORIQUE = { code: "accident_historique", libelle: "Accidents (historique)" };

export interface LigneSinistralite {
  code: string;
  libelle: string;
  primes: number;
  sinistres: number;
  nombreSinistres: number;
  /** null quand aucune prime n'est encaissée sur la période (ratio non calculable). */
  ratio: number | null;
}

export interface Sinistralite {
  annee: number | null;
  global: Omit<LigneSinistralite, "code" | "libelle">;
  parProduit: LigneSinistralite[];
  /**
   * Sinistres DÉCLARÉS (datés par leur survenance) sur la période, rejetés exclus — indicateur
   * « Nombre de sinistres » du tableau de bord (2026-12-18). `global.nombreSinistres` ne compte,
   * lui, que les sinistres réglés (base du coût moyen et du S/P).
   */
  declares: { total: number; enCours: number; regles: number; rejetes: number };
}

/** Période de calcul : bornes inclusive (gte) / exclusive (lt), chacune facultative. */
export type PeriodeSinistralite = { gte?: Date; lt?: Date } | undefined;

export function bornesAnnee(annee: number | null): PeriodeSinistralite {
  if (annee == null) return undefined;
  return { gte: new Date(Date.UTC(annee, 0, 1)), lt: new Date(Date.UTC(annee + 1, 0, 1)) };
}

const ratio = (sinistres: number, primes: number) => (primes > 0 ? sinistres / primes : null);

export async function calculerSinistralite(annee: number | null, periodeLibre?: PeriodeSinistralite): Promise<Sinistralite> {
  // Période libre (filtre Du/Au du tableau de bord) prioritaire sur l'année.
  const periode = periodeLibre && (periodeLibre.gte || periodeLibre.lt) ? periodeLibre : bornesAnnee(annee);
  const produits = await prisma.produit.findMany({
    where: produitsDeGestion(),
    select: { id: true, code: true, libelle: true },
  });
  const ids = produits.map((p) => p.id);

  const [primesGeneriques, incendie, accident, sinistres, parStatut] = await Promise.all([
    // Somme par produit en base (une jointure) plutôt que le rapatriement de chaque échéance.
    ids.length === 0
      ? Promise.resolve([] as { produitId: string; total: bigint | null }[])
      : prisma.$queryRaw<{ produitId: string; total: bigint | null }[]>`
          SELECT s."produitId" AS "produitId", SUM(p."montant") AS total
          FROM "Paiement" p
          JOIN "Souscription" s ON s."id" = p."souscriptionId"
          WHERE p."statut" = 'paye'
            AND s."produitId" IN (${Prisma.join(ids)})
            ${periode?.gte ? Prisma.sql`AND p."datePaiement" >= ${periode.gte}` : Prisma.empty}
            ${periode?.lt ? Prisma.sql`AND p."datePaiement" < ${periode.lt}` : Prisma.empty}
          GROUP BY s."produitId"`,
    prisma.souscriptionIncendie.aggregate({
      where: { statut: "complet", createdAt: periode },
      _sum: { montantPrime: true },
    }),
    prisma.souscriptionAccident.aggregate({
      where: { waveStatut: "confirme", createdAt: periode },
      _sum: { montantPrime: true },
    }),
    prisma.sinistreRelax.findMany({
      where: { statut: "traite", montantRegle: { not: null }, dateReglement: periode },
      select: { produitType: true, montantRegle: true, souscription: { select: { produitId: true } } },
    }),
    prisma.sinistreRelax.groupBy({
      by: ["statut"],
      where: { dateSurvenance: periode },
      _count: true,
    }),
  ]);

  // Clé = id produit (générique) ou code historique.
  const lignes = new Map<string, LigneSinistralite>();
  const parId = new Map(produits.map((p) => [p.id, p]));
  const ligne = (cle: string, code: string, libelle: string) => {
    let l = lignes.get(cle);
    if (!l) {
      l = { code, libelle, primes: 0, sinistres: 0, nombreSinistres: 0, ratio: null };
      lignes.set(cle, l);
    }
    return l;
  };

  for (const g of primesGeneriques) {
    const p = parId.get(g.produitId);
    if (p) ligne(p.id, p.code, p.libelle).primes += Number(g.total ?? 0);
  }
  if (incendie._sum.montantPrime) {
    ligne(INCENDIE_HISTORIQUE.code, INCENDIE_HISTORIQUE.code, INCENDIE_HISTORIQUE.libelle).primes += incendie._sum.montantPrime;
  }
  if (accident._sum.montantPrime) {
    ligne(ACCIDENT_HISTORIQUE.code, ACCIDENT_HISTORIQUE.code, ACCIDENT_HISTORIQUE.libelle).primes += accident._sum.montantPrime;
  }
  for (const s of sinistres) {
    let l: LigneSinistralite | undefined;
    if (s.produitType === "incendie") l = ligne(INCENDIE_HISTORIQUE.code, INCENDIE_HISTORIQUE.code, INCENDIE_HISTORIQUE.libelle);
    else if (s.produitType === "accident") l = ligne(ACCIDENT_HISTORIQUE.code, ACCIDENT_HISTORIQUE.code, ACCIDENT_HISTORIQUE.libelle);
    else {
      const p = s.souscription ? parId.get(s.souscription.produitId) : undefined;
      // Produit hors gestion de la branche (ne devrait pas arriver) : compté à part plutôt qu'ignoré.
      l = p ? ligne(p.id, p.code, p.libelle) : ligne("autre", "autre", "Autres produits");
    }
    l.sinistres += s.montantRegle ?? 0;
    l.nombreSinistres += 1;
  }

  const parProduit = [...lignes.values()]
    .map((l) => ({ ...l, ratio: ratio(l.sinistres, l.primes) }))
    .sort((a, b) => b.primes - a.primes || b.sinistres - a.sinistres);
  const primes = parProduit.reduce((t, l) => t + l.primes, 0);
  const totalSinistres = parProduit.reduce((t, l) => t + l.sinistres, 0);
  const nombreSinistres = parProduit.reduce((t, l) => t + l.nombreSinistres, 0);
  const compte = (st: string) => parStatut.find((g) => g.statut === st)?._count ?? 0;
  const rejetes = compte("rejete");
  const tousStatuts = parStatut.reduce((t, g) => t + g._count, 0);
  return {
    annee: periodeLibre && (periodeLibre.gte || periodeLibre.lt) ? null : annee,
    declares: {
      total: tousStatuts - rejetes,
      enCours: compte("declare") + compte("en_cours"),
      regles: compte("traite"),
      rejetes,
    },
    global: { primes, sinistres: totalSinistres, nombreSinistres, ratio: ratio(totalSinistres, primes) },
    parProduit,
  };
}
