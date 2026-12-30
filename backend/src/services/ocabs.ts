import { randomBytes } from "crypto";
import { Prisma, type PrismaClient, type Souscription } from "@prisma/client";
import { prisma } from "../db.js";
import { emettreWebhook } from "./partnerWebhook.js";
import type { EvenementWebhook } from "../apiKey.js";

// =====================================================================
// API dédiée à O'CABS (2026-12-30) — packs Chauffeur et Livreur.
// Offre : « OFFRE OCABS.pdf » (14/12/2026). Décisions de l'utilisateur :
//   - jour sans prélèvement = jour NON couvert ;
//   - prise d'effet immédiate à la validation ;
//   - code SMS de consentement envoyé et vérifié par O'CABS (SIM garde la preuve) ;
//   - commission O'CABS : Chauffeur 10 %, Livreur 20 % de la prime HT ;
//   - pas de carte de prise en charge Novelia.
//
// Une adhésion = une Souscription générique (produit `ocabs_pack_*`, canal API) restée ouverte :
// `dateFin` = fin du dernier jour payé, `montantPrime` = cumul des primes prélevées. Le détail
// jour par jour est dans PrimeJourOcabs. Ces produits sont `apiOnly` et SANS sous-branche : ils ne
// figurent ni dans les parcours publics ni dans les statistiques générales (dont le calcul suppose
// une prime fixe par souscription) — la page admin « O'CABS » les suit à part.
// Abidjan vit en UTC toute l'année : un « jour » est une date UTC.
// =====================================================================

export type ProfilOcabs = "chauffeur" | "livreur";

export interface GarantieOcabs {
  produit: string; // produit SIM de base (affiché en en-tête de bloc)
  libelle: string;
  valeur: string;
  detail?: string;
}

export interface PackOcabs {
  profil: ProfilOcabs;
  code: string;
  libelle: string;
  application: string;
  primeJour: number; // TTC
  primeHT: number;
  accessoires: number;
  taxes: number;
  tauxCommission: number; // fraction de la prime HT
  capitalDeces: number;
  garanties: GarantieOcabs[];
  exclusions: string[];
  donneesObligatoires: string[];
}

const EXCLUSIONS_COMMUNES = [
  "Accident survenu en dehors d'un jour couvert (jour dont la prime n'a pas été prélevée).",
  "Conduite sous l'emprise d'alcool ou de stupéfiants, ou sans permis valide.",
  "Faits intentionnels de l'assuré, rixes, participation à des courses ou paris.",
  "Guerre, émeutes, catastrophes naturelles.",
  "Ce pack ne remplace pas l'assurance obligatoire du véhicule.",
];

export const PACKS_OCABS: Record<ProfilOcabs, PackOcabs> = {
  chauffeur: {
    profil: "chauffeur",
    code: "ocabs_pack_chauffeur",
    libelle: "Pack Chauffeur",
    application: "O'CABS Pro",
    primeJour: 225,
    primeHT: 205,
    accessoires: 11,
    taxes: 9,
    tauxCommission: 0.1,
    capitalDeces: 1_000_000,
    garanties: [
      { produit: "RelaxAccidents", libelle: "Frais médicaux", valeur: "300 000 FCFA" },
      { produit: "RelaxAccidents", libelle: "Arrêt de travail (indemnité journalière)", valeur: "5 000 FCFA / jour", detail: "30 jours maximum" },
      { produit: "RelaxAccidents", libelle: "Invalidité permanente", valeur: "1 000 000 FCFA", detail: "Partielle ou totale" },
      { produit: "RelaxAccidents", libelle: "Décès accidentel", valeur: "1 000 000 FCFA", detail: "Versé à vos ayants droit" },
      { produit: "HospitCash", libelle: "Hospitalisation", valeur: "25 000 FCFA / jour", detail: "30 jours maximum par an, franchise de 3 jours par cas, versé au centre médical" },
    ],
    exclusions: EXCLUSIONS_COMMUNES,
    donneesObligatoires: ["identifiantOcabs", "nom", "prenom", "telephone", "beneficiaire.nom", "beneficiaire.telephone", "consentement"],
  },
  livreur: {
    profil: "livreur",
    code: "ocabs_pack_livreur",
    libelle: "Pack Livreur",
    application: "O'CABS Pro",
    primeJour: 200,
    primeHT: 168,
    accessoires: 18,
    taxes: 14,
    tauxCommission: 0.2,
    capitalDeces: 500_000,
    garanties: [
      { produit: "RelaxMoto", libelle: "Frais médicaux", valeur: "250 000 FCFA" },
      { produit: "RelaxMoto", libelle: "Arrêt de travail (indemnité journalière)", valeur: "3 500 FCFA / jour", detail: "30 jours maximum" },
      { produit: "RelaxMoto", libelle: "Invalidité permanente", valeur: "500 000 FCFA", detail: "Partielle ou totale" },
      { produit: "RelaxMoto", libelle: "Décès accidentel", valeur: "500 000 FCFA", detail: "Versé à vos ayants droit" },
      { produit: "SecurMoto", libelle: "Réparation de la moto après un accident", valeur: "250 000 FCFA", detail: "Par sinistre et par année" },
    ],
    exclusions: EXCLUSIONS_COMMUNES,
    donneesObligatoires: ["identifiantOcabs", "nom", "prenom", "telephone", "immatriculation", "beneficiaire.nom", "beneficiaire.telephone", "consentement"],
  },
};

export const CODES_PRODUITS_OCABS = new Set(Object.values(PACKS_OCABS).map((p) => p.code));

export function estProduitOcabs(code: string | null | undefined): boolean {
  return !!code && CODES_PRODUITS_OCABS.has(code);
}

export function packDuCode(code: string): PackOcabs | null {
  return Object.values(PACKS_OCABS).find((p) => p.code === code) ?? null;
}

/**
 * Un jour payé peut être déclaré le jour même ou le lendemain (lot quotidien), jamais plus tard :
 * sinon un jour pourrait être « payé » après coup, une fois l'accident survenu.
 */
export const DELAI_DECLARATION_PRIME_JOURS = 1;

// ─── Jours (UTC = heure d'Abidjan) ────────────────────────────────────

export function jourUtc(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function formatJour(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** "AAAA-MM-JJ" → Date à minuit UTC, ou null si la date n'existe pas. */
export function lireJour(texte: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texte)) return null;
  const d = new Date(`${texte}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) || formatJour(d) !== texte ? null : d;
}

const JOUR_MS = 24 * 3600 * 1000;

export function finDuJour(jour: Date): Date {
  return new Date(jour.getTime() + JOUR_MS - 1);
}

// ─── Données stockées dans Souscription.donneesSpecifiques.ocabs ──────

export interface DonneesOcabs {
  profil: ProfilOcabs;
  identifiantOcabs: string;
  immatriculation?: string | null;
  consentement: {
    acceptationConditions: true;
    methode: "code_sms";
    referenceVerification: string;
    horodatage: string;
    versionConditions?: string | null;
    enregistreLe: string;
  };
  resiliation?: { date: string; motif: string | null } | null;
}

export function lireDonneesOcabs(donnees: unknown): DonneesOcabs | null {
  const o = (donnees as { ocabs?: DonneesOcabs } | null)?.ocabs;
  return o && typeof o === "object" ? o : null;
}

export function numeroContratOcabs(): string {
  return `POL-OCB-${new Date().getUTCFullYear()}-${randomBytes(5).toString("hex").toUpperCase()}`;
}

// ─── Couverture et cumuls ─────────────────────────────────────────────

export async function jourEstCouvert(souscriptionId: string, jour: Date): Promise<boolean> {
  const ligne = await prisma.primeJourOcabs.findUnique({
    where: { souscriptionId_jour: { souscriptionId, jour: jourUtc(jour) } },
    select: { statut: true },
  });
  return ligne?.statut === "preleve";
}

/**
 * Recalcule les cumuls de la souscription depuis les jours payés (source de vérité unique) :
 * prime cumulée, commission, montant à reverser, échéance = fin du dernier jour payé.
 */
export async function recalculerCumulsOcabs(souscriptionId: string): Promise<void> {
  const agg = await prisma.primeJourOcabs.aggregate({
    where: { souscriptionId, statut: "preleve" },
    _sum: { montant: true, commission: true, montantAReverser: true },
    _max: { jour: true },
  });
  const s = await prisma.souscription.findUnique({ where: { id: souscriptionId }, select: { dateDebut: true } });
  await prisma.souscription.update({
    where: { id: souscriptionId },
    data: {
      montantPrime: agg._sum.montant ?? 0,
      commissionCalculee: agg._sum.commission ?? 0,
      montantCommissionApi: Math.round(agg._sum.commission ?? 0),
      montantAReverser: Math.round(agg._sum.montantAReverser ?? 0),
      // Aucun jour payé : l'échéance reste la prise d'effet (affichée comme non couverte).
      dateFin: agg._max.jour ? finDuJour(agg._max.jour) : s?.dateDebut ?? new Date(),
    },
  });
}

export type ResultatPrime =
  | { ok: true; code: "enregistre" | "deja_enregistre" | "mis_a_jour"; couvert: boolean }
  | { ok: false; code: string; message: string };

export interface LignePrime {
  jour: string;
  statut: "preleve" | "echec";
  montant?: number;
  reference?: string | null;
  motifEchec?: string | null;
}

/**
 * Enregistre la prime d'un jour pour une adhésion. N'écrit jamais deux fois le même jour ; un échec
 * peut devenir « prélevé » dans le délai de déclaration, un jour prélevé ne redevient jamais un échec
 * (un remboursement se traite hors API).
 */
export async function enregistrerPrimeJour(
  s: Pick<Souscription, "id" | "dateDebut" | "statutAbonnement" | "donneesSpecifiques"> & { produit: { code: string } },
  ligne: LignePrime,
  maintenant = new Date()
): Promise<ResultatPrime> {
  const pack = packDuCode(s.produit.code);
  if (!pack) return { ok: false, code: "adhesion_inconnue", message: "Cette adhésion n'est pas un pack O'CABS." };
  const jour = lireJour(ligne.jour);
  if (!jour) return { ok: false, code: "jour_invalide", message: "Date du jour invalide (format attendu AAAA-MM-JJ)." };

  const aujourdhui = jourUtc(maintenant);
  if (jour.getTime() > aujourdhui.getTime()) {
    return { ok: false, code: "jour_futur", message: "On ne peut pas déclarer la prime d'un jour à venir." };
  }
  if (s.dateDebut && jour.getTime() < jourUtc(s.dateDebut).getTime()) {
    return { ok: false, code: "jour_avant_adhesion", message: "Ce jour est antérieur à la prise d'effet de l'adhésion." };
  }
  const limite = aujourdhui.getTime() - DELAI_DECLARATION_PRIME_JOURS * JOUR_MS;
  if (ligne.statut === "preleve" && jour.getTime() < limite) {
    return {
      ok: false,
      code: "jour_trop_ancien",
      message: "Un jour payé doit être déclaré au plus tard le lendemain : ce jour ne peut plus être couvert.",
    };
  }
  const resiliation = lireDonneesOcabs(s.donneesSpecifiques)?.resiliation;
  if (s.statutAbonnement === "resilie" && resiliation && jour.getTime() > jourUtc(new Date(resiliation.date)).getTime()) {
    return { ok: false, code: "adhesion_resiliee", message: "L'adhésion est résiliée : ce jour ne peut plus être couvert." };
  }
  if (ligne.statut === "preleve" && ligne.montant !== pack.primeJour) {
    return {
      ok: false,
      code: "montant_invalide",
      message: `Le montant prélevé doit être de ${pack.primeJour} FCFA pour le ${pack.libelle}.`,
    };
  }

  const preleve = ligne.statut === "preleve";
  const commission = preleve ? pack.primeHT * pack.tauxCommission : 0;
  const valeurs = {
    statut: ligne.statut,
    montant: preleve ? pack.primeJour : 0,
    primeHT: preleve ? pack.primeHT : 0,
    commission,
    montantAReverser: preleve ? pack.primeJour - commission : 0,
    reference: ligne.reference?.trim() || null,
    motifEchec: preleve ? null : ligne.motifEchec?.trim() || null,
  };

  const existante = await prisma.primeJourOcabs.findUnique({
    where: { souscriptionId_jour: { souscriptionId: s.id, jour } },
  });
  if (existante) {
    if (existante.statut === ligne.statut) return { ok: true, code: "deja_enregistre", couvert: existante.statut === "preleve" };
    if (existante.statut === "preleve") {
      return { ok: false, code: "deja_preleve", message: "Ce jour est déjà payé : il ne peut pas passer en échec." };
    }
    await prisma.primeJourOcabs.update({ where: { id: existante.id }, data: valeurs });
    return { ok: true, code: "mis_a_jour", couvert: preleve };
  }
  try {
    await prisma.primeJourOcabs.create({ data: { souscriptionId: s.id, jour, ...valeurs } });
  } catch (e) {
    // Deux lots simultanés pour le même jour : l'index unique a tranché, l'autre ligne fait foi.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return { ok: true, code: "deja_enregistre", couvert: await jourEstCouvert(s.id, jour) };
    }
    throw e;
  }
  return { ok: true, code: "enregistre", couvert: preleve };
}

// ─── Webhooks ─────────────────────────────────────────────────────────

/** Émet un webhook vers la clé O'CABS qui a créé l'adhésion (sans effet si aucune URL n'est configurée). */
export function notifierOcabs(apiKeyId: string | null | undefined, evenement: EvenementWebhook, payload: Record<string, unknown>) {
  if (!apiKeyId) return;
  emettreWebhook(apiKeyId, evenement, payload).catch((e) => console.error("[ocabs] webhook", evenement, e));
}

// ─── Produits (créés au démarrage, comme ceux d'Orange) ──────────────

/**
 * Crée les deux packs s'ils manquent. Ce qui existe n'est pas écrasé (activation, libellé), hormis les
 * invariants : hors des parcours publics (`apiOnly`, sans sous-branche) et taux de commission décidé.
 */
export async function seedProduitsOcabs(client: PrismaClient): Promise<void> {
  for (const [ordre, pack] of Object.values(PACKS_OCABS).entries()) {
    const invariants = { apiOnly: true, sousBranche: null, tauxCommission: pack.tauxCommission, tauxCommissionApi: pack.tauxCommission };
    const produit = await client.produit.upsert({
      where: { code: pack.code },
      update: invariants,
      create: {
        code: pack.code,
        libelle: `O'CABS — ${pack.libelle}`,
        branche: "INCENDIE_ACCIDENT",
        typePaiement: "WAVE",
        actif: true,
        ordre: 20 + ordre,
        ...invariants,
      },
    });
    await client.tarifProduit.upsert({
      where: { produitId_libelleVariante: { produitId: produit.id, libelleVariante: "jour" } },
      update: {},
      create: {
        produitId: produit.id,
        libelleVariante: "jour",
        prime: pack.primeJour,
        primeHT: pack.primeHT,
        fg: pack.accessoires,
        taxes: pack.taxes,
        capitalGaranti: pack.capitalDeces,
        commission: 0,
        donneesSpecifiques: { garanties: pack.garanties } as unknown as Prisma.InputJsonValue,
      },
    });
  }
}

// ─── Sinistres : notification d'O'CABS à chaque changement côté SIM ──

/**
 * Pousse l'état d'un dossier de sinistre vers O'CABS (statut, pièces manquantes, règlement) — sans effet
 * si le sinistre ne vient pas d'une adhésion O'CABS. Appelé par les routes admin des sinistres.
 */
export async function notifierSinistreOcabs(sinistreId: string): Promise<void> {
  const sin = await prisma.sinistreRelax.findUnique({
    where: { id: sinistreId },
    include: { souscription: { select: { id: true, numeroPolice: true, apiKeyId: true, produit: { select: { code: true } } } } },
  });
  const s = sin?.souscription;
  if (!sin || !s || !estProduitOcabs(s.produit.code)) return;
  notifierOcabs(s.apiKeyId, "sinistre.statut_modifie", {
    sinistre: {
      id: sin.id,
      numeroDossier: sin.numeroSinistre,
      adhesionId: s.id,
      numeroContrat: s.numeroPolice,
      statut: sin.statut,
      piecesManquantes: sin.piecesManquantes,
      motifRejet: sin.motifRejet,
      montantRegle: sin.montantRegle,
      dateReglement: sin.dateReglement,
      misAJourLe: sin.updatedAt,
    },
  });
}

// ─── Contrôle quotidien des jours non payés ──────────────────────────

/**
 * Pour la veille (par défaut), liste les adhésions actives sans prime prélevée et prévient O'CABS par UN
 * webhook `prime.manquante` par clé. La veille peut encore être déclarée jusqu'à minuit (délai J+1) :
 * c'est un rappel, après quoi le jour reste non couvert. Lancé à 10 h par le cron (index.ts).
 */
export async function signalerPrimesManquantes(jour = new Date(jourUtc(new Date()).getTime() - JOUR_MS)): Promise<{ adhesions: number }> {
  const j = jourUtc(jour);
  const adhesions = await prisma.souscription.findMany({
    where: {
      produit: { code: { in: [...CODES_PRODUITS_OCABS] } },
      statutAbonnement: "actif",
      dateDebut: { lte: finDuJour(j) },
      primesOcabs: { none: { jour: j, statut: "preleve" } },
    },
    select: {
      id: true,
      numeroPolice: true,
      apiKeyId: true,
      donneesSpecifiques: true,
      primesOcabs: { where: { jour: j }, select: { statut: true, motifEchec: true } },
    },
  });
  const parCle = new Map<string, typeof adhesions>();
  for (const a of adhesions) {
    if (!a.apiKeyId) continue;
    parCle.set(a.apiKeyId, [...(parCle.get(a.apiKeyId) ?? []), a]);
  }
  for (const [apiKeyId, liste] of parCle) {
    notifierOcabs(apiKeyId, "prime.manquante", {
      jour: formatJour(j),
      dateLimiteDeclaration: formatJour(new Date(j.getTime() + DELAI_DECLARATION_PRIME_JOURS * JOUR_MS)),
      adhesions: liste.map((a) => ({
        adhesionId: a.id,
        numeroContrat: a.numeroPolice,
        identifiantOcabs: lireDonneesOcabs(a.donneesSpecifiques)?.identifiantOcabs ?? null,
        etat: a.primesOcabs[0]?.statut === "echec" ? "echec" : "non_declaree",
        motifEchec: a.primesOcabs[0]?.motifEchec ?? null,
      })),
    });
  }
  return { adhesions: adhesions.length };
}
