import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { produitsDeGestion, sousBrancheDeGestion, type SousBrancheAssurance } from "./sousBranches.js";

/**
 * Données des graphiques du tableau de bord admin (refonte visuelle 2026-12-30) :
 * évolution mensuelle des souscriptions confirmées et classement des partenaires.
 * Mêmes règles que /assurances-branche/souscriptions/agregat : souscription
 * générique `waveStatut = confirme`, Accident historique `confirme`, Incendie
 * historique `complet`, datées par `createdAt`. Calculs en base (GROUP BY),
 * jamais de rapatriement des lignes.
 */

type Cle = "accidents" | "dommages" | "sante";
const CLE_PAR_SOUS_BRANCHE: Record<SousBrancheAssurance, Cle> = {
  ASSURANCES_ACCIDENTS: "accidents",
  ASSURANCES_DOMMAGES: "dommages",
  ASSURANCES_SANTE: "sante",
};

export interface PointMensuel {
  mois: string; // "AAAA-MM"
  accidents: { nombre: number; montant: number };
  dommages: { nombre: number; montant: number };
  sante: { nombre: number; montant: number };
}

/** Premier jour du mois, `decalage` mois avant le mois courant (UTC = heure d'Abidjan). */
function debutMois(decalage: number, maintenant = new Date()): Date {
  return new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth() - decalage, 1));
}

function cleMois(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Les `nbMois` derniers mois (mois courant inclus), du plus ancien au plus récent, tous présents même vides. */
export async function evolutionMensuelle(nbMois: number, sousBranche?: SousBrancheAssurance): Promise<PointMensuel[]> {
  const debut = debutMois(nbMois - 1);
  const points = new Map<string, PointMensuel>();
  for (let i = nbMois - 1; i >= 0; i--) {
    const mois = cleMois(debutMois(i));
    points.set(mois, {
      mois,
      accidents: { nombre: 0, montant: 0 },
      dommages: { nombre: 0, montant: 0 },
      sante: { nombre: 0, montant: 0 },
    });
  }
  const ajouter = (mois: string, cle: Cle, nombre: number, montant: number) => {
    const p = points.get(mois);
    if (!p) return;
    p[cle].nombre += nombre;
    p[cle].montant += montant;
  };

  const produits = await prisma.produit.findMany({
    where: produitsDeGestion(sousBranche),
    select: { id: true, code: true, sousBranche: true },
  });
  const clePar = new Map<string, Cle>();
  for (const p of produits) {
    const sb = sousBrancheDeGestion(p) as SousBrancheAssurance | null;
    if (sb && CLE_PAR_SOUS_BRANCHE[sb]) clePar.set(p.id, CLE_PAR_SOUS_BRANCHE[sb]);
  }

  type Ligne = { cle: string; mois: string; nombre: number; montant: number };
  const [generique, accident, incendie] = await Promise.all([
    clePar.size === 0
      ? Promise.resolve([] as Ligne[])
      : prisma.$queryRaw<Ligne[]>`
          SELECT "produitId" AS cle, to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS mois,
                 COUNT(*)::int AS nombre, COALESCE(SUM("montantPrime"), 0)::float8 AS montant
          FROM "Souscription"
          WHERE "waveStatut" = 'confirme' AND "createdAt" >= ${debut}
            AND "produitId" IN (${Prisma.join([...clePar.keys()])})
          GROUP BY 1, 2`,
    !sousBranche || sousBranche === "ASSURANCES_ACCIDENTS"
      ? prisma.$queryRaw<Ligne[]>`
          SELECT 'accident' AS cle, to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS mois,
                 COUNT(*)::int AS nombre, COALESCE(SUM("montantPrime"), 0)::float8 AS montant
          FROM "SouscriptionAccident"
          WHERE "waveStatut" = 'confirme' AND "createdAt" >= ${debut}
          GROUP BY 1, 2`
      : Promise.resolve([] as Ligne[]),
    !sousBranche || sousBranche === "ASSURANCES_DOMMAGES"
      ? prisma.$queryRaw<Ligne[]>`
          SELECT 'incendie' AS cle, to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS mois,
                 COUNT(*)::int AS nombre, COALESCE(SUM("montantPrime"), 0)::float8 AS montant
          FROM "SouscriptionIncendie"
          WHERE "statut" = 'complet' AND "createdAt" >= ${debut}
          GROUP BY 1, 2`
      : Promise.resolve([] as Ligne[]),
  ]);

  for (const l of generique) {
    const cle = clePar.get(l.cle);
    if (cle) ajouter(l.mois, cle, Number(l.nombre), Number(l.montant));
  }
  for (const l of accident) ajouter(l.mois, "accidents", Number(l.nombre), Number(l.montant));
  for (const l of incendie) ajouter(l.mois, "dommages", Number(l.nombre), Number(l.montant));

  return [...points.values()];
}

export interface LignePartenaire {
  partenaireId: string;
  nom: string;
  nombre: number;
  montant: number;
}

/** Partenaires classés par chiffre d'affaires (puis nombre) sur la période — les `limite` premiers. */
export async function classementPartenaires(
  periode: { gte?: Date; lte?: Date },
  sousBranche: SousBrancheAssurance | undefined,
  limite: number
): Promise<LignePartenaire[]> {
  const createdAt = periode.gte || periode.lte ? periode : undefined;
  const produits = await prisma.produit.findMany({ where: produitsDeGestion(sousBranche), select: { id: true } });

  const [generique, accident, incendie] = await Promise.all([
    produits.length === 0
      ? Promise.resolve([])
      : prisma.souscription.groupBy({
          by: ["partenaireId"],
          where: { produitId: { in: produits.map((p) => p.id) }, waveStatut: "confirme", createdAt },
          _count: true,
          _sum: { montantPrime: true },
        }),
    !sousBranche || sousBranche === "ASSURANCES_ACCIDENTS"
      ? prisma.souscriptionAccident.groupBy({
          by: ["partenaireId"],
          where: { waveStatut: "confirme", createdAt },
          _count: true,
          _sum: { montantPrime: true },
        })
      : Promise.resolve([]),
    !sousBranche || sousBranche === "ASSURANCES_DOMMAGES"
      ? prisma.souscriptionIncendie.groupBy({
          by: ["partenaireId"],
          where: { statut: "complet", createdAt },
          _count: true,
          _sum: { montantPrime: true },
        })
      : Promise.resolve([]),
  ]);

  const totaux = new Map<string, { nombre: number; montant: number }>();
  for (const g of [...generique, ...accident, ...incendie]) {
    const t = totaux.get(g.partenaireId) ?? { nombre: 0, montant: 0 };
    t.nombre += g._count;
    t.montant += g._sum.montantPrime ?? 0;
    totaux.set(g.partenaireId, t);
  }
  const tete = [...totaux.entries()]
    .sort(([, a], [, b]) => b.montant - a.montant || b.nombre - a.nombre)
    .slice(0, limite);
  if (tete.length === 0) return [];

  const partenaires = await prisma.partenaire.findMany({
    where: { id: { in: tete.map(([id]) => id) } },
    select: { id: true, nomCommerce: true, nomResponsable: true },
  });
  const nomPar = new Map(partenaires.map((p) => [p.id, p.nomResponsable || p.nomCommerce]));
  return tete.map(([partenaireId, t]) => ({ partenaireId, nom: nomPar.get(partenaireId) ?? "—", ...t }));
}
