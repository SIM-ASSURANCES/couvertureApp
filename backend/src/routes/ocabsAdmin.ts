import { Router } from "express";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { asyncHandler } from "../util.js";
import { requireAuth, requireSuperAdminBranche } from "../auth.js";
import { lireBeneficiaire } from "../services/beneficiaireDeces.js";
import { CODES_PRODUITS_OCABS, PACKS_OCABS, formatJour, jourUtc, lireDonneesOcabs, packDuCode } from "../services/ocabs.js";
import { genererAttestationOcabsPdf } from "../services/ocabsAttestation.js";

// =====================================================================
// Suivi admin des adhésions O'CABS (2026-12-30) : adhérents, primes jour par jour, commissions et
// montant à reverser par mois. Réservé au super-administrateur (global ou de la branche
// Incendie/Accident) : on y voit des montants financiers du partenaire.
// =====================================================================

export const ocabsAdminRouter = Router();
ocabsAdminRouter.use(requireAuth("admin"), requireSuperAdminBranche("INCENDIE_ACCIDENT"));

const CODES = [...CODES_PRODUITS_OCABS];
const arrondi = (n: number) => Math.round(n * 100) / 100;

/** "AAAA-MM" → [premier jour, premier jour du mois suivant) ; défaut : mois en cours. */
function bornesMois(mois: unknown): { debut: Date; fin: Date; mois: string } | null {
  const texte = typeof mois === "string" && mois ? mois : new Date().toISOString().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(texte)) return null;
  const [a, m] = texte.split("-").map(Number);
  return { debut: new Date(Date.UTC(a, m - 1, 1)), fin: new Date(Date.UTC(a, m, 1)), mois: texte };
}

/** Totaux d'un ensemble de lignes PrimeJourOcabs, regroupés par pack. */
async function totauxParPack(where: Prisma.PrimeJourOcabsWhereInput) {
  const lignes = await prisma.primeJourOcabs.groupBy({
    by: ["souscriptionId", "statut"],
    where,
    _count: { _all: true },
    _sum: { montant: true, commission: true, montantAReverser: true },
  });
  const ids = [...new Set(lignes.map((l) => l.souscriptionId))];
  const produits = ids.length
    ? await prisma.souscription.findMany({ where: { id: { in: ids } }, select: { id: true, produit: { select: { code: true } } } })
    : [];
  const codeDe = new Map(produits.map((p) => [p.id, p.produit.code]));
  const vide = () => ({ joursPreleves: 0, joursEchec: 0, primes: 0, commission: 0, aReverser: 0, adherentsPayants: 0 });
  const parPack = new Map(Object.values(PACKS_OCABS).map((p) => [p.code, vide()]));
  for (const l of lignes) {
    const t = parPack.get(codeDe.get(l.souscriptionId) ?? "");
    if (!t) continue;
    if (l.statut === "preleve") {
      t.joursPreleves += l._count._all;
      t.primes += l._sum.montant ?? 0;
      t.commission += l._sum.commission ?? 0;
      t.aReverser += l._sum.montantAReverser ?? 0;
      t.adherentsPayants += 1;
    } else {
      t.joursEchec += l._count._all;
    }
  }
  const packs = Object.values(PACKS_OCABS).map((p) => {
    const t = parPack.get(p.code)!;
    return { code: p.code, libelle: p.libelle, tauxCommission: p.tauxCommission, primeJour: p.primeJour, ...t, commission: arrondi(t.commission), aReverser: arrondi(t.aReverser) };
  });
  const total = packs.reduce(
    (acc, p) => ({
      joursPreleves: acc.joursPreleves + p.joursPreleves,
      joursEchec: acc.joursEchec + p.joursEchec,
      primes: acc.primes + p.primes,
      commission: arrondi(acc.commission + p.commission),
      aReverser: arrondi(acc.aReverser + p.aReverser),
      adherentsPayants: acc.adherentsPayants + p.adherentsPayants,
    }),
    vide()
  );
  return { packs, total };
}

/** Tableau de bord du mois : adhérents, primes, commission O'CABS, montant à reverser à SIM. */
ocabsAdminRouter.get(
  "/resume",
  asyncHandler(async (req, res) => {
    const bornes = bornesMois(req.query.mois);
    if (!bornes) return res.status(400).json({ error: "Mois invalide (AAAA-MM)." });
    const aujourdhui = jourUtc(new Date());
    const [actifs, nouvelles, resiliees, couvertsAujourdhui, mois] = await Promise.all([
      prisma.souscription.groupBy({
        by: ["produitId"],
        where: { produit: { code: { in: CODES } }, statutAbonnement: "actif" },
        _count: { _all: true },
      }),
      prisma.souscription.count({ where: { produit: { code: { in: CODES } }, dateDebut: { gte: bornes.debut, lt: bornes.fin } } }),
      prisma.souscription.count({ where: { produit: { code: { in: CODES } }, statutAbonnement: "resilie" } }),
      prisma.primeJourOcabs.count({ where: { jour: aujourdhui, statut: "preleve" } }),
      totauxParPack({ jour: { gte: bornes.debut, lt: bornes.fin } }),
    ]);
    const produits = await prisma.produit.findMany({ where: { code: { in: CODES } }, select: { id: true, code: true } });
    const codeProduit = new Map(produits.map((p) => [p.id, p.code]));
    const actifsParPack = Object.fromEntries(Object.values(PACKS_OCABS).map((p) => [p.code, 0]));
    for (const g of actifs) actifsParPack[codeProduit.get(g.produitId) ?? ""] = g._count._all;
    res.json({
      mois: bornes.mois,
      adherents: {
        actifs: Object.values(actifsParPack).reduce((a, b) => a + b, 0),
        actifsParPack,
        nouveauxDuMois: nouvelles,
        resilies: resiliees,
        couvertsAujourdhui,
      },
      ...mois,
    });
  })
);

/** Relevé du mois jour par jour (base du reversement mensuel) — exporté en Excel par la page admin. */
ocabsAdminRouter.get(
  "/releve",
  asyncHandler(async (req, res) => {
    const bornes = bornesMois(req.query.mois);
    if (!bornes) return res.status(400).json({ error: "Mois invalide (AAAA-MM)." });
    const lignes = await prisma.primeJourOcabs.findMany({
      where: { jour: { gte: bornes.debut, lt: bornes.fin } },
      orderBy: [{ jour: "asc" }, { createdAt: "asc" }],
      select: {
        jour: true,
        statut: true,
        montant: true,
        commission: true,
        montantAReverser: true,
        reference: true,
        motifEchec: true,
        souscription: { select: { numeroPolice: true, nom: true, prenom: true, telephone: true, donneesSpecifiques: true, produit: { select: { code: true } } } },
      },
    });
    res.json({
      mois: bornes.mois,
      lignes: lignes.map((l) => ({
        jour: formatJour(l.jour),
        numeroContrat: l.souscription.numeroPolice,
        pack: packDuCode(l.souscription.produit.code)?.libelle ?? l.souscription.produit.code,
        adherent: [l.souscription.prenom, l.souscription.nom].filter(Boolean).join(" "),
        telephone: l.souscription.telephone,
        identifiantOcabs: lireDonneesOcabs(l.souscription.donneesSpecifiques)?.identifiantOcabs ?? null,
        statut: l.statut,
        montant: l.montant,
        commission: arrondi(l.commission),
        aReverser: arrondi(l.montantAReverser),
        reference: l.reference,
        motifEchec: l.motifEchec,
      })),
    });
  })
);

/** Liste des adhérents (recherche nom, téléphone, contrat, identifiant O'CABS). */
ocabsAdminRouter.get(
  "/adhesions",
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const statut = req.query.statut === "actif" || req.query.statut === "resilie" ? req.query.statut : undefined;
    const pack = typeof req.query.pack === "string" && CODES_PRODUITS_OCABS.has(req.query.pack) ? req.query.pack : undefined;
    const page = Math.max(Number(req.query.page) || 1, 1);
    const parPage = 50;
    const where: Prisma.SouscriptionWhereInput = {
      produit: { code: pack ? pack : { in: CODES } },
      ...(statut ? { statutAbonnement: statut } : {}),
      ...(q
        ? {
            OR: [
              { nom: { contains: q, mode: "insensitive" } },
              { prenom: { contains: q, mode: "insensitive" } },
              { telephone: { contains: q.replace(/\s/g, "") } },
              { numeroPolice: { contains: q, mode: "insensitive" } },
              { donneesSpecifiques: { path: ["ocabs", "identifiantOcabs"], equals: q } },
            ],
          }
        : {}),
    };
    const [total, lignes] = await Promise.all([
      prisma.souscription.count({ where }),
      prisma.souscription.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * parPage,
        take: parPage,
        include: { produit: { select: { code: true } }, partenaire: { select: { nomCommerce: true } } },
      }),
    ]);
    const ids = lignes.map((l) => l.id);
    const aujourdhui = jourUtc(new Date());
    const [jours, duJour, echecs] = ids.length
      ? await Promise.all([
          prisma.primeJourOcabs.groupBy({ by: ["souscriptionId"], where: { souscriptionId: { in: ids }, statut: "preleve" }, _count: { _all: true }, _max: { jour: true } }),
          prisma.primeJourOcabs.findMany({ where: { souscriptionId: { in: ids }, statut: "preleve", jour: aujourdhui }, select: { souscriptionId: true } }),
          prisma.primeJourOcabs.groupBy({ by: ["souscriptionId"], where: { souscriptionId: { in: ids }, statut: "echec" }, _count: { _all: true } }),
        ])
      : [[], [], []];
    const parId = new Map(jours.map((j) => [j.souscriptionId, j]));
    const echecsParId = new Map(echecs.map((e) => [e.souscriptionId, e._count._all]));
    const couverts = new Set(duJour.map((d) => d.souscriptionId));
    res.json({
      total,
      page,
      parPage,
      adhesions: lignes.map((l) => {
        const o = lireDonneesOcabs(l.donneesSpecifiques);
        return {
          id: l.id,
          numeroContrat: l.numeroPolice,
          pack: packDuCode(l.produit.code)?.libelle ?? l.produit.code,
          packCode: l.produit.code,
          nom: l.nom,
          prenom: l.prenom,
          telephone: l.telephone,
          identifiantOcabs: o?.identifiantOcabs ?? null,
          immatriculation: o?.immatriculation ?? null,
          partenaire: l.partenaire?.nomCommerce ?? null,
          statut: l.statutAbonnement,
          dateEffet: l.dateDebut,
          joursCouverts: parId.get(l.id)?._count._all ?? 0,
          joursEchec: echecsParId.get(l.id) ?? 0,
          dernierJourCouvert: parId.get(l.id)?._max.jour ? formatJour(parId.get(l.id)!._max.jour!) : null,
          couvertAujourdhui: couverts.has(l.id),
          primesCumulees: l.montantPrime,
          commissionCumulee: arrondi(l.commissionCalculee ?? 0),
        };
      }),
    });
  })
);

/** Détail d'une adhésion : identité, consentement, bénéficiaire, 90 derniers jours, sinistres. */
ocabsAdminRouter.get(
  "/adhesions/:id",
  asyncHandler(async (req, res) => {
    const s = await prisma.souscription.findFirst({
      where: { id: req.params.id, produit: { code: { in: CODES } } },
      include: {
        produit: { select: { code: true } },
        partenaire: { select: { nomCommerce: true } },
        sinistres: { select: { id: true, numeroSinistre: true, typeEvenement: true, dateSurvenance: true, statut: true, piecesManquantes: true }, orderBy: { createdAt: "desc" } },
      },
    });
    if (!s) return res.status(404).json({ error: "Adhésion introuvable." });
    const depuis = new Date(jourUtc(new Date()).getTime() - 89 * 24 * 3600 * 1000);
    const jours = await prisma.primeJourOcabs.findMany({ where: { souscriptionId: s.id, jour: { gte: depuis } }, orderBy: { jour: "desc" } });
    const o = lireDonneesOcabs(s.donneesSpecifiques);
    res.json({
      id: s.id,
      numeroContrat: s.numeroPolice,
      pack: packDuCode(s.produit.code)?.libelle ?? s.produit.code,
      nom: s.nom,
      prenom: s.prenom,
      telephone: s.telephone,
      dateNaissance: s.dateNaissance,
      partenaire: s.partenaire?.nomCommerce ?? null,
      statut: s.statutAbonnement,
      dateEffet: s.dateDebut,
      ocabs: o,
      beneficiaire: lireBeneficiaire(s.donneesSpecifiques),
      primesCumulees: s.montantPrime,
      commissionCumulee: arrondi(s.commissionCalculee ?? 0),
      aReverserCumule: s.montantAReverser ?? 0,
      jours: jours.map((j) => ({ jour: formatJour(j.jour), statut: j.statut, montant: j.montant, reference: j.reference, motifEchec: j.motifEchec })),
      sinistres: s.sinistres,
    });
  })
);

ocabsAdminRouter.get(
  "/adhesions/:id/attestation",
  asyncHandler(async (req, res) => {
    const s = await prisma.souscription.findFirst({ where: { id: req.params.id, produit: { code: { in: CODES } } }, include: { produit: { select: { code: true } } } });
    if (!s) return res.status(404).json({ error: "Adhésion introuvable." });
    const pdf = await genererAttestationOcabsPdf(s);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="attestation-${s.numeroPolice}.pdf"`);
    res.send(pdf);
  })
);
