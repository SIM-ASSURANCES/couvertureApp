import { Router, type Response } from "express";
import { analyserSinistreIA } from "../services/fraudeIA.js";
import { z } from "zod";
import type { Prisma, SinistreRelax, Souscription } from "@prisma/client";
import { prisma } from "../db.js";
import { asyncHandler } from "../util.js";
import { apiError, apiOk, requireScope, withIdempotency, type PartnerRequest } from "../apiKey.js";
import { resoudreProduitPourPartenaire } from "../services/cataloguePartenaire.js";
import { normaliserTelephone, resoudreOuCreerClient } from "../services/clients.js";
import { lireBeneficiaire } from "../services/beneficiaireDeces.js";
import {
  DELAI_DECLARATION_PRIME_JOURS,
  PACKS_OCABS,
  enregistrerPrimeJour,
  formatJour,
  jourEstCouvert,
  jourUtc,
  lireDonneesOcabs,
  lireJour,
  notifierOcabs,
  numeroContratOcabs,
  packDuCode,
  recalculerCumulsOcabs,
  type DonneesOcabs,
  type ProfilOcabs,
} from "../services/ocabs.js";
import { ASSISTANCE_SIM, genererAttestationOcabsPdf } from "../services/ocabsAttestation.js";
import { numeroSinistre } from "./client.js";

// =====================================================================
// API O'CABS — /api/partner/v1/ocabs/* (2026-12-30). Montée dans routes/partnerApi.ts APRÈS
// l'authentification par clé : `req.partner` est posé, et seule une clé de canal `ocabs` arrive ici
// (garde dans partnerApi.ts). Logique métier : services/ocabs.ts. Toute erreur renvoie un code stable
// et un message en français affichable tel quel à l'utilisateur (format apiError habituel).
// =====================================================================

export const ocabsApiRouter = Router();

const CODES_OCABS = Object.values(PACKS_OCABS).map((p) => p.code);

const dataUrlImage = z
  .string()
  .max(2_000_000)
  .regex(/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+=*$/, "Image invalide");

const telephoneSchema = z
  .string()
  .trim()
  .min(8)
  .max(20)
  .refine((t) => /^\d{10}$/.test(normaliserTelephone(t)), "Numéro de téléphone invalide (10 chiffres attendus).");

const LIBELLES_STATUT_SINISTRE: Record<string, string> = {
  declare: "Déclaré",
  en_cours: "En cours d'instruction",
  traite: "Accepté",
  rejete: "Refusé",
};

type SouscriptionOcabs = Souscription & { produit: { code: string } };

/** Adhésion du partenaire de la clé, par id ou numéro de contrat — null si absente ou d'un autre partenaire. */
async function chargerAdhesion(req: PartnerRequest, idOuNumero: string): Promise<SouscriptionOcabs | null> {
  return prisma.souscription.findFirst({
    where: {
      partenaireId: req.partner!.partenaireId,
      produit: { code: { in: CODES_OCABS } },
      OR: [{ id: idOuNumero }, { numeroPolice: idOuNumero }],
    },
    include: { produit: { select: { code: true } } },
  });
}

function adhesionIntrouvable(res: Response) {
  return apiError(res, 404, "adhesion_introuvable", "Adhésion introuvable.");
}

/** Représentation publique d'une adhésion (jours couverts calculés par l'appelant pour les listes). */
function vueAdhesion(
  s: SouscriptionOcabs,
  couverture: { joursCouverts: number; dernierJourCouvert: Date | null; couvertAujourdhui: boolean }
) {
  const pack = packDuCode(s.produit.code)!;
  const o = lireDonneesOcabs(s.donneesSpecifiques);
  return {
    id: s.id,
    numeroContrat: s.numeroPolice,
    pack: { code: pack.code, profil: pack.profil, libelle: pack.libelle, primeJour: pack.primeJour },
    statut: s.statutAbonnement === "resilie" ? "resiliee" : "active",
    adherent: {
      identifiantOcabs: o?.identifiantOcabs ?? null,
      nom: s.nom,
      prenom: s.prenom,
      telephone: s.telephone,
      dateNaissance: s.dateNaissance ? formatJour(s.dateNaissance) : null,
      immatriculation: o?.immatriculation ?? null,
    },
    beneficiaire: lireBeneficiaire(s.donneesSpecifiques),
    dateEffet: s.dateDebut,
    dateResiliation: o?.resiliation?.date ?? null,
    couverture: {
      couvertAujourdhui: couverture.couvertAujourdhui,
      dernierJourCouvert: couverture.dernierJourCouvert ? formatJour(couverture.dernierJourCouvert) : null,
      joursCouverts: couverture.joursCouverts,
    },
    totaux: { primesPrelevees: s.montantPrime },
    attestationUrl: `/api/partner/v1/ocabs/adhesions/${s.id}/attestation`,
    creeLe: s.createdAt,
  };
}

/** Couverture de plusieurs adhésions en 2 requêtes (listes). */
async function couverturesDe(ids: string[]) {
  const aujourdhui = jourUtc(new Date());
  const [groupes, duJour] = await Promise.all([
    ids.length
      ? prisma.primeJourOcabs.groupBy({
          by: ["souscriptionId"],
          where: { souscriptionId: { in: ids }, statut: "preleve" },
          _count: { _all: true },
          _max: { jour: true },
        })
      : [],
    ids.length
      ? prisma.primeJourOcabs.findMany({
          where: { souscriptionId: { in: ids }, statut: "preleve", jour: aujourdhui },
          select: { souscriptionId: true },
        })
      : [],
  ]);
  const couvertsAujourdhui = new Set(duJour.map((l) => l.souscriptionId));
  const parId = new Map(groupes.map((g) => [g.souscriptionId, g]));
  return (id: string) => ({
    joursCouverts: parId.get(id)?._count._all ?? 0,
    dernierJourCouvert: parId.get(id)?._max.jour ?? null,
    couvertAujourdhui: couvertsAujourdhui.has(id),
  });
}

// ─────────────────────────────────────────────────────────────────────
// GET /v1/ocabs/catalogue?profil=chauffeur|livreur
// ─────────────────────────────────────────────────────────────────────
ocabsApiRouter.get(
  "/catalogue",
  requireScope("catalogue:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const profil = req.query.profil;
    if (profil !== undefined && profil !== "chauffeur" && profil !== "livreur") {
      return apiError(res, 400, "profil_invalide", "Profil inconnu : « chauffeur » ou « livreur » attendu.");
    }
    const packs = profil ? [PACKS_OCABS[profil as ProfilOcabs]] : Object.values(PACKS_OCABS);
    const offres = [];
    for (const pack of packs) {
      const resol = await resoudreProduitPourPartenaire(req.partner!.partenaireId, pack.code, req.partner!.canal);
      offres.push({
        code: pack.code,
        profil: pack.profil,
        libelle: pack.libelle,
        application: pack.application,
        disponible: resol.ok,
        prime: {
          montantTTC: pack.primeJour,
          periodicite: "jour",
          primeHT: pack.primeHT,
          accessoires: pack.accessoires,
          taxes: pack.taxes,
          modeCollecte: "Prélevée sur les gains par O'CABS, avec l'accord de l'adhérent.",
        },
        garanties: pack.garanties,
        exclusions: pack.exclusions,
        couverture:
          "Prise d'effet immédiate à la validation. Chaque jour dont la prime est prélevée est couvert de 00 h 00 à 23 h 59 ; un jour sans prélèvement n'est pas couvert.",
        donneesObligatoires: pack.donneesObligatoires,
        conditionsUrl: null,
      });
    }
    apiOk(res, offres, { assistance: ASSISTANCE_SIM });
  })
);

// ─────────────────────────────────────────────────────────────────────
// POST /v1/ocabs/adhesions — consentement déjà vérifié par O'CABS (code SMS)
// ─────────────────────────────────────────────────────────────────────
const adhesionSchema = z
  .object({
    profil: z.enum(["chauffeur", "livreur"]),
    identifiantOcabs: z.string().trim().min(1).max(80),
    nom: z.string().trim().min(1).max(80),
    prenom: z.string().trim().min(1).max(120),
    telephone: telephoneSchema,
    dateNaissance: z.string().optional(),
    sexe: z.enum(["masculin", "feminin"]).optional(),
    numeroPieceIdentite: z.string().trim().max(60).optional(),
    ville: z.string().trim().max(80).optional(),
    immatriculation: z.string().trim().min(2).max(20).optional(),
    beneficiaire: z.object({
      nom: z.string().trim().min(2).max(120),
      telephone: telephoneSchema,
      lien: z.string().trim().max(60).optional(),
    }),
    consentement: z.object({
      acceptationConditions: z.literal(true, {
        errorMap: () => ({ message: "L'adhérent doit accepter les conditions." }),
      }),
      methode: z.literal("code_sms"),
      referenceVerification: z.string().trim().min(1).max(120),
      horodatage: z.string().datetime({ offset: true }),
      versionConditions: z.string().trim().max(40).optional(),
    }),
  })
  .superRefine((d, ctx) => {
    if (d.profil === "livreur" && !d.immatriculation) {
      ctx.addIssue({ code: "custom", path: ["immatriculation"], message: "L'immatriculation de la moto est obligatoire pour le Pack Livreur." });
    }
  });

/** Première erreur de validation, en message lisible (O'CABS l'affiche tel quel). */
function erreurValidation(res: Response, err: z.ZodError) {
  const premiere = err.issues[0];
  const champ = premiere?.path.join(".") || "requête";
  // Messages par défaut de zod (anglais) traduits : O'CABS affiche le message tel quel.
  const brut = premiere?.message ?? "";
  const message =
    brut === "Required" ? "champ obligatoire" : /^(Expected|Invalid|String must|Number must|Array must)/.test(brut) ? "valeur invalide" : brut || "valeur invalide";
  return apiError(res, 400, "donnees_invalides", `${champ} : ${message}`, err.issues);
}

ocabsApiRouter.post(
  "/adhesions",
  requireScope("souscriptions:write"),
  withIdempotency(),
  asyncHandler(async (req: PartnerRequest, res) => {
    const parsed = adhesionSchema.safeParse(req.body);
    if (!parsed.success) return erreurValidation(res, parsed.error);
    const d = parsed.data;

    const horodatage = new Date(d.consentement.horodatage);
    const ecart = Date.now() - horodatage.getTime();
    if (ecart < -5 * 60_000 || ecart > 24 * 3600_000) {
      return apiError(res, 400, "consentement_perime", "Le consentement doit dater de moins de 24 heures : faites revalider le code SMS.");
    }
    let dateNaissance: Date | undefined;
    if (d.dateNaissance) {
      const dn = lireJour(d.dateNaissance);
      if (!dn || dn.getTime() > Date.now()) return apiError(res, 400, "donnees_invalides", "dateNaissance : date invalide (AAAA-MM-JJ).");
      dateNaissance = dn;
    }

    const pack = PACKS_OCABS[d.profil];
    const resol = await resoudreProduitPourPartenaire(req.partner!.partenaireId, pack.code, req.partner!.canal);
    if (!resol.ok) {
      return apiError(res, 403, "pack_indisponible", `Le ${pack.libelle} n'est pas disponible pour le moment.`);
    }

    // Une seule adhésion active par compte O'CABS (tous packs confondus).
    const existante = await prisma.souscription.findFirst({
      where: {
        partenaireId: req.partner!.partenaireId,
        produit: { code: { in: CODES_OCABS } },
        statutAbonnement: "actif",
        donneesSpecifiques: { path: ["ocabs", "identifiantOcabs"], equals: d.identifiantOcabs },
      },
      select: { id: true, numeroPolice: true },
    });
    if (existante) {
      return apiError(res, 409, "adhesion_existante", "Cet utilisateur a déjà une adhésion active.", {
        adhesionId: existante.id,
        numeroContrat: existante.numeroPolice,
      });
    }

    const telephone = normaliserTelephone(d.telephone);
    const client = await resoudreOuCreerClient(telephone, d.nom, d.prenom);
    const maintenant = new Date();
    const donneesOcabs: DonneesOcabs = {
      profil: d.profil,
      identifiantOcabs: d.identifiantOcabs,
      immatriculation: d.immatriculation?.toUpperCase() ?? null,
      consentement: {
        acceptationConditions: true,
        methode: "code_sms",
        referenceVerification: d.consentement.referenceVerification,
        horodatage: horodatage.toISOString(),
        versionConditions: d.consentement.versionConditions ?? null,
        enregistreLe: maintenant.toISOString(),
      },
      resiliation: null,
    };
    const s = await prisma.souscription.create({
      data: {
        produitId: resol.produit.id,
        partenaireId: req.partner!.partenaireId,
        clientId: client.id,
        telephone,
        nom: d.nom,
        prenom: d.prenom,
        dateNaissance,
        sexe: d.sexe,
        numeroPieceIdentite: d.numeroPieceIdentite,
        ville: d.ville,
        montantPrime: 0,
        capitalGaranti: pack.capitalDeces,
        waveStatut: "confirme",
        statut: "complet",
        statutAbonnement: "actif",
        numeroPolice: numeroContratOcabs(),
        // Prise d'effet immédiate ; aucun jour n'est couvert tant que sa prime n'est pas déclarée.
        dateDebut: maintenant,
        dateFin: maintenant,
        canalVente: "api",
        apiKeyId: req.partner!.apiKeyId,
        donneesSpecifiques: {
          ocabs: donneesOcabs,
          garanties: pack.garanties,
          beneficiaire: { nom: d.beneficiaire.nom, telephone: normaliserTelephone(d.beneficiaire.telephone), ...(d.beneficiaire.lien ? { lien: d.beneficiaire.lien } : {}) },
        } as unknown as Prisma.InputJsonValue,
      },
      include: { produit: { select: { code: true } } },
    });

    const vue = vueAdhesion(s, { joursCouverts: 0, dernierJourCouvert: null, couvertAujourdhui: false });
    notifierOcabs(req.partner!.apiKeyId, "adhesion.activee", { adhesion: vue });
    apiOk(res, vue, undefined, 201);
  })
);

// ─────────────────────────────────────────────────────────────────────
// GET /v1/ocabs/adhesions?identifiantOcabs=&telephone=&statut=
// ─────────────────────────────────────────────────────────────────────
ocabsApiRouter.get(
  "/adhesions",
  requireScope("souscriptions:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const { identifiantOcabs, telephone, statut } = req.query as Record<string, string | undefined>;
    const limite = Math.min(Math.max(Number(req.query.limite) || 50, 1), 200);
    const where: Prisma.SouscriptionWhereInput = {
      partenaireId: req.partner!.partenaireId,
      produit: { code: { in: CODES_OCABS } },
      ...(identifiantOcabs ? { donneesSpecifiques: { path: ["ocabs", "identifiantOcabs"], equals: identifiantOcabs } } : {}),
      ...(telephone ? { telephone: normaliserTelephone(telephone) } : {}),
      ...(statut === "active" ? { statutAbonnement: "actif" as const } : statut === "resiliee" ? { statutAbonnement: "resilie" as const } : {}),
    };
    const lignes = await prisma.souscription.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limite,
      include: { produit: { select: { code: true } } },
    });
    const couverture = await couverturesDe(lignes.map((l) => l.id));
    apiOk(res, lignes.map((l) => vueAdhesion(l, couverture(l.id))), { total: lignes.length });
  })
);

ocabsApiRouter.get(
  "/adhesions/:id",
  requireScope("souscriptions:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const s = await chargerAdhesion(req, req.params.id);
    if (!s) return adhesionIntrouvable(res);
    const couverture = await couverturesDe([s.id]);
    apiOk(res, vueAdhesion(s, couverture(s.id)));
  })
);

ocabsApiRouter.get(
  "/adhesions/:id/attestation",
  requireScope("documents:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const s = await chargerAdhesion(req, req.params.id);
    if (!s) return adhesionIntrouvable(res);
    const pdf = await genererAttestationOcabsPdf(s);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="attestation-${s.numeroPolice}.pdf"`);
    res.send(pdf);
  })
);

/** Couverture d'un jour donné (défaut : aujourd'hui). */
ocabsApiRouter.get(
  "/adhesions/:id/couverture",
  requireScope("souscriptions:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const s = await chargerAdhesion(req, req.params.id);
    if (!s) return adhesionIntrouvable(res);
    const jour = req.query.jour ? lireJour(String(req.query.jour)) : jourUtc(new Date());
    if (!jour) return apiError(res, 400, "jour_invalide", "Date du jour invalide (format attendu AAAA-MM-JJ).");
    apiOk(res, { adhesionId: s.id, jour: formatJour(jour), couvert: await jourEstCouvert(s.id, jour) });
  })
);

/** Historique des prélèvements (90 derniers jours par défaut). */
ocabsApiRouter.get(
  "/adhesions/:id/paiements",
  requireScope("souscriptions:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const s = await chargerAdhesion(req, req.params.id);
    if (!s) return adhesionIntrouvable(res);
    const jours = Math.min(Math.max(Number(req.query.jours) || 90, 1), 400);
    const depuis = new Date(jourUtc(new Date()).getTime() - (jours - 1) * 24 * 3600 * 1000);
    const lignes = await prisma.primeJourOcabs.findMany({
      where: { souscriptionId: s.id, jour: { gte: depuis } },
      orderBy: { jour: "desc" },
    });
    apiOk(
      res,
      lignes.map((l) => ({
        jour: formatJour(l.jour),
        statut: l.statut,
        montant: l.montant,
        reference: l.reference,
        motifEchec: l.motifEchec,
        enregistreLe: l.createdAt,
      })),
      { total: lignes.length, primesPreleveesDepuisAdhesion: s.montantPrime }
    );
  })
);

ocabsApiRouter.post(
  "/adhesions/:id/resilier",
  requireScope("souscriptions:write"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const motif = z.object({ motif: z.string().trim().max(300).optional() }).safeParse(req.body ?? {});
    if (!motif.success) return erreurValidation(res, motif.error);
    const s = await chargerAdhesion(req, req.params.id);
    if (!s) return adhesionIntrouvable(res);
    if (s.statutAbonnement === "resilie") return apiError(res, 409, "deja_resiliee", "Cette adhésion est déjà résiliée.");
    const o = lireDonneesOcabs(s.donneesSpecifiques)!;
    const resiliation = { date: new Date().toISOString(), motif: motif.data.motif ?? null };
    const maj = await prisma.souscription.update({
      where: { id: s.id },
      data: {
        statutAbonnement: "resilie",
        donneesSpecifiques: { ...(s.donneesSpecifiques as object), ocabs: { ...o, resiliation } } as Prisma.InputJsonValue,
      },
      include: { produit: { select: { code: true } } },
    });
    const vue = vueAdhesion(maj, (await couverturesDe([s.id]))(s.id));
    notifierOcabs(s.apiKeyId, "adhesion.resiliee", { adhesion: vue });
    apiOk(res, vue);
  })
);

// ─────────────────────────────────────────────────────────────────────
// POST /v1/ocabs/primes — lot des prélèvements (quotidien)
// ─────────────────────────────────────────────────────────────────────
const lotPrimesSchema = z.object({
  primes: z
    .array(
      z.object({
        adhesionId: z.string().trim().min(1).max(60),
        jour: z.string(),
        statut: z.enum(["preleve", "echec"]),
        montant: z.number().int().min(0).max(100_000).optional(),
        reference: z.string().trim().max(120).optional(),
        motifEchec: z.string().trim().max(300).optional(),
      })
    )
    .min(1)
    .max(2000),
});

ocabsApiRouter.post(
  "/primes",
  requireScope("souscriptions:write"),
  withIdempotency(),
  asyncHandler(async (req: PartnerRequest, res) => {
    const parsed = lotPrimesSchema.safeParse(req.body);
    if (!parsed.success) return erreurValidation(res, parsed.error);

    const cles = [...new Set(parsed.data.primes.map((p) => p.adhesionId))];
    const adhesions = await prisma.souscription.findMany({
      where: {
        partenaireId: req.partner!.partenaireId,
        produit: { code: { in: CODES_OCABS } },
        OR: [{ id: { in: cles } }, { numeroPolice: { in: cles } }],
      },
      select: { id: true, numeroPolice: true, dateDebut: true, statutAbonnement: true, donneesSpecifiques: true, produit: { select: { code: true } } },
    });
    const parCle = new Map<string, (typeof adhesions)[number]>();
    for (const a of adhesions) {
      parCle.set(a.id, a);
      if (a.numeroPolice) parCle.set(a.numeroPolice, a);
    }

    const resultats = [];
    const touchees = new Set<string>();
    for (const ligne of parsed.data.primes) {
      const a = parCle.get(ligne.adhesionId);
      if (!a) {
        resultats.push({ adhesionId: ligne.adhesionId, jour: ligne.jour, ok: false, code: "adhesion_introuvable", message: "Adhésion introuvable." });
        continue;
      }
      const r = await enregistrerPrimeJour(a, ligne);
      if (r.ok && r.code !== "deja_enregistre") touchees.add(a.id);
      resultats.push({ adhesionId: a.id, numeroContrat: a.numeroPolice, jour: ligne.jour, ...r });
    }
    for (const id of touchees) await recalculerCumulsOcabs(id);

    const rejetees = resultats.filter((r) => !r.ok).length;
    apiOk(res, resultats, {
      total: resultats.length,
      acceptees: resultats.length - rejetees,
      rejetees,
      regle: `Un jour payé se déclare au plus tard ${DELAI_DECLARATION_PRIME_JOURS} jour après ; un jour sans prélèvement n'est pas couvert.`,
    });
  })
);

// ─────────────────────────────────────────────────────────────────────
// Sinistres
// ─────────────────────────────────────────────────────────────────────
async function vueSinistre(sin: SinistreRelax, s: { id: string; numeroPolice: string | null }) {
  const jour = jourUtc(sin.dateSurvenance);
  const couvert = await jourEstCouvert(s.id, jour);
  // Le lot du jour arrive au plus tard le lendemain : tant qu'il peut encore arriver, on ne conclut pas.
  const enAttente = !couvert && jour.getTime() >= jourUtc(new Date()).getTime() - DELAI_DECLARATION_PRIME_JOURS * 24 * 3600 * 1000;
  return {
    id: sin.id,
    numeroDossier: sin.numeroSinistre,
    adhesionId: s.id,
    numeroContrat: s.numeroPolice,
    typeEvenement: sin.typeEvenement,
    dateSurvenance: sin.dateSurvenance,
    statut: sin.statut,
    libelleStatut: LIBELLES_STATUT_SINISTRE[sin.statut] ?? sin.statut,
    piecesManquantes: sin.piecesManquantes,
    motifRejet: sin.motifRejet,
    montantRegle: sin.montantRegle,
    dateReglement: sin.dateReglement,
    couvertureDuJour: couvert ? "couvert" : enAttente ? "en_attente_du_prelevement" : "non_couvert",
    piecesRecues: sin.photosAccidentUrls.length,
    declareLe: sin.createdAt,
    misAJourLe: sin.updatedAt,
  };
}

const sinistreSchema = z.object({
  adhesionId: z.string().trim().min(1).max(60),
  typeEvenement: z.enum(["accident_corporel", "hospitalisation", "deces", "invalidite", "dommage_moto", "autre"]),
  dateSurvenance: z.string().datetime({ offset: true }),
  lieu: z.string().trim().max(200).optional(),
  referenceCourse: z.string().trim().max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  pieces: z.array(dataUrlImage).max(5).optional(),
});

ocabsApiRouter.post(
  "/sinistres",
  requireScope("souscriptions:write"),
  withIdempotency(),
  asyncHandler(async (req: PartnerRequest, res) => {
    const parsed = sinistreSchema.safeParse(req.body);
    if (!parsed.success) return erreurValidation(res, parsed.error);
    const d = parsed.data;
    const s = await chargerAdhesion(req, d.adhesionId);
    if (!s) return adhesionIntrouvable(res);
    const dateSurvenance = new Date(d.dateSurvenance);
    if (dateSurvenance.getTime() > Date.now() + 5 * 60_000) {
      return apiError(res, 400, "date_future", "La date du sinistre ne peut pas être dans le futur.");
    }
    if (s.dateDebut && dateSurvenance.getTime() < s.dateDebut.getTime()) {
      return apiError(res, 422, "avant_adhesion", "Le sinistre est antérieur à la prise d'effet de l'adhésion.");
    }
    if (d.typeEvenement === "dommage_moto" && s.produit.code !== PACKS_OCABS.livreur.code) {
      return apiError(res, 422, "garantie_absente", "La réparation de la moto n'est couverte que par le Pack Livreur.");
    }
    const entete = [
      "[O'CABS]",
      d.referenceCourse ? `Course : ${d.referenceCourse}` : null,
      d.lieu ? `Lieu : ${d.lieu}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const cree = await prisma.sinistreRelax.create({
      data: {
        produitType: "generique",
        souscriptionId: s.id,
        numeroSinistre: "TMP",
        typeEvenement: d.typeEvenement,
        dateSurvenance,
        description: [entete, d.description].filter(Boolean).join("\n"),
        photosAccidentUrls: d.pieces ?? [],
      },
    });
    const sin = await prisma.sinistreRelax.update({
      where: { id: cree.id },
      data: { numeroSinistre: numeroSinistre("ocabs", cree.id) },
    });
    // Même analyse indicative que les déclarations de l'espace client (jamais bloquante).
    analyserSinistreIA(sin.id).catch((e) => console.error("[fraudeIA]", e));
    apiOk(res, await vueSinistre(sin, s), undefined, 201);
  })
);

async function chargerSinistre(req: PartnerRequest, idOuNumero: string) {
  return prisma.sinistreRelax.findFirst({
    where: {
      OR: [{ id: idOuNumero }, { numeroSinistre: idOuNumero }],
      souscription: { partenaireId: req.partner!.partenaireId, produit: { code: { in: CODES_OCABS } } },
    },
    include: { souscription: { select: { id: true, numeroPolice: true } } },
  });
}

ocabsApiRouter.get(
  "/sinistres",
  requireScope("souscriptions:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const adhesionId = req.query.adhesionId ? String(req.query.adhesionId) : undefined;
    const lignes = await prisma.sinistreRelax.findMany({
      where: {
        souscription: {
          partenaireId: req.partner!.partenaireId,
          produit: { code: { in: CODES_OCABS } },
          ...(adhesionId ? { OR: [{ id: adhesionId }, { numeroPolice: adhesionId }] } : {}),
        },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { souscription: { select: { id: true, numeroPolice: true } } },
    });
    const vues = [];
    for (const l of lignes) vues.push(await vueSinistre(l, l.souscription!));
    apiOk(res, vues, { total: vues.length });
  })
);

ocabsApiRouter.get(
  "/sinistres/:id",
  requireScope("souscriptions:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const sin = await chargerSinistre(req, req.params.id);
    if (!sin) return apiError(res, 404, "sinistre_introuvable", "Dossier de sinistre introuvable.");
    apiOk(res, await vueSinistre(sin, sin.souscription!));
  })
);

/** Ajout de pièces (réponse aux « pièces manquantes ») — 10 pièces au plus par dossier. */
ocabsApiRouter.post(
  "/sinistres/:id/pieces",
  requireScope("souscriptions:write"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const parsed = z.object({ pieces: z.array(dataUrlImage).min(1).max(5) }).safeParse(req.body);
    if (!parsed.success) return erreurValidation(res, parsed.error);
    const sin = await chargerSinistre(req, req.params.id);
    if (!sin) return apiError(res, 404, "sinistre_introuvable", "Dossier de sinistre introuvable.");
    if (sin.statut === "traite" || sin.statut === "rejete") {
      return apiError(res, 409, "dossier_clos", "Ce dossier est clos : il n'accepte plus de pièces.");
    }
    const toutes = [...sin.photosAccidentUrls, ...parsed.data.pieces];
    if (toutes.length > 10) return apiError(res, 400, "trop_de_pieces", "Un dossier accepte 10 pièces au plus.");
    const maj = await prisma.sinistreRelax.update({ where: { id: sin.id }, data: { photosAccidentUrls: toutes } });
    apiOk(res, await vueSinistre(maj, sin.souscription!));
  })
);
