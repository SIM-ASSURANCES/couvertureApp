import { Router } from "express";
import { ocabsApiRouter } from "./ocabsApi.js";
import type { Response } from "express";
import { z, ZodError } from "zod";
import { Prisma, TypeDocument } from "@prisma/client";
import type { Produit } from "@prisma/client";
import { prisma } from "../db.js";
import { asyncHandler } from "../util.js";
import {
  requireApiKey,
  requireScope,
  withIdempotency,
  journaliserRequetesPartenaire,
  apiOk,
  apiError,
  type PartnerRequest,
} from "../apiKey.js";
import { partnerLimiter } from "../security.js";
import {
  resoudreProduitPourPartenaire,
  catalogueDuPartenaire,
  PRODUITS_SOUSCRIPTION_API,
  PRODUITS_API_CALCULES,
  filtreProduitsDuCanal,
  calculerCommissionApi,
  souscriptionGeneriqueDejaConfirmee,
  type ResolutionProduit,
} from "../services/cataloguePartenaire.js";
import { dateDebutPremiereActivation } from "../services/notify.js";
import { confirmerEcheance } from "../services/paiementWave.js";
import { ErreurOrangeMoney, ouvrirPaiementOrangeMoney, synchroniserOrangeMoneyPour } from "../services/paiementOrangeMoney.js";
import { contratsOrangeDuTelephone, lancerRenouvellementOrange, offreRenouvellementOrange } from "../services/renouvellementOrange.js";
import { orangeMoneyDisponible, orangeMoneySandboxDisponible } from "../services/orangeMoney.js";
import {
  affichageProduitOrange,
  decompositionDuTarif,
  delaiCarenceOrangeHeures,
  CODES_PRODUITS_API_ORANGE,
  CONFIRMATION_CONSTRUCTION_INCENDIE,
  dureeAccidentsOrangeMois,
  dureeContratOrangeAffichee,
  dureeIncendieOrangeDeFormule,
  dureeIncendieOrangeMois,
  estProduitOrange,
  liensDocuments,
  garantiesVoyageOrangePourPrime,
  PRODUITS_API_ORANGE,
} from "../services/partnerOrangeProducts.js";
import { optionsRenouvellement, produitAChoixDeFormule } from "../services/renouvellementFormule.js";
import {
  djoganaDisponible,
  rechercherPayeurDjogana,
  envoyerOtpDjogana,
  validerOtpDjogana,
  creerPaiementDjogana,
} from "../services/djogana.js";
import { notifyPartenaire } from "../services/notifications.js";
import { renderCartePngGenerique, CarteIndisponibleError } from "../services/carteRender.js";
import { noveliaConfigure, produitAvecCarteNovelia } from "../services/novelia.js";
import { bordereauEmis, telechargerFichierCarte } from "../services/carteNovelia.js";
import { emettreWebhook } from "../services/partnerWebhook.js";
import { analyserSouscriptionApiIA } from "../services/fraudeIA.js";
import { openapiPartnerV1 } from "../openapi/partnerV1.js";
import { openapiOcabsV1 } from "../openapi/ocabsV1.js";
import { genererPdfContrat, typeContratDuProduit } from "./contrats.js";
import { chargerDonneesFacture, emettreFacture } from "../services/facture.js";
import { renderFactureHtml } from "../services/factureHtml.js";
import { htmlToPdf } from "../services/pdf.js";
import { normaliserTelephone, resoudreOuCreerClient } from "../services/clients.js";
import { aGarantieDeces, avecBeneficiaire, beneficiaireAStocker } from "../services/beneficiaireDeces.js";
import { capitalDecesDuTarif, dureeMoisDuTarif, estProduitRaf } from "../services/garantieDecesFraisMedicaux.js";
import { refusSiCumulRelaxAccidents } from "../services/cumulRelaxAccidents.js";
import { calculerCotation, ErreurCotation, garantiesCotation, type ProduitCotation, type ResultatCotation } from "../services/cotations.js";
import { construireDonneesSpecifiques, primeNetteDuDevis, resultatAStocker } from "../services/donneesSouscription.js";
import { beneficiaireRequisPourDevis, verifierBeneficiaire } from "../services/beneficiaireDeces.js";
import {
  AGE_MAX_ASSURE_PRINCIPAL,
  AGE_MIN_ASSURE_PRINCIPAL,
  VALIDATION_SANTE,
  ageRevolu,
  estProduitSante,
  ficheSanteSchema,
  paiementBloqueParValidation,
  personneAssureeSanteSchema,
  questionnaireSanteSchema,
  type ReponsesSante,
  validerFichesPersonnesSante,
  validerPersonnesAssureesSante,
  verifierQuestionnaireSante,
} from "../services/assurancesSante.js";

// =====================================================================
// API partenaire — routeur `/api/partner/v1`.
//
//   GET  /v1/openapi.json | /v1/docs            — spec + Redoc (public)
//   GET  /v1/ping                               — vérifie la clé
//   GET  /v1/catalogue | /v1/produits/:code     — catalogue
//   POST /v1/devis                              — calcule une prime
//   POST /v1/souscriptions                      — crée (option B, sans Wave)
//   POST /v1/souscriptions/:id/confirmer-paiement
//   GET  /v1/souscriptions[/:id[/evenements]]   — lecture
//   GET  /v1/souscriptions/:id/carte.png | contrat.pdf
//
// Auth par clé API (src/apiKey.ts), limiteur dédié (security.ts),
// journalisation (PartnerApiRequest), webhooks sortants (services/partnerWebhook.ts).
// =====================================================================

export const partnerApiRouter = Router();

// --- Documentation : PUBLIQUE (déclarée avant requireApiKey) ---
partnerApiRouter.get("/v1/openapi.json", (_req, res) => {
  res.json(openapiPartnerV1);
});
partnerApiRouter.get("/v1/docs", (_req, res) => {
  res.type("html").send(
    `<!doctype html><html lang="fr"><head><meta charset="utf-8">` +
      `<title>API partenaire SIM Assurances</title>` +
      `<meta name="viewport" content="width=device-width, initial-scale=1">` +
      `</head><body style="margin:0">` +
      `<redoc spec-url="openapi.json"></redoc>` +
      `<script src="https://cdn.redoc.ly/redoc/latest/bundles/redoc.standalone.js"></script>` +
      `</body></html>`
  );
});

// Documentation de l'API O'CABS — publique elle aussi (aucune donnée, seulement le contrat d'interface).
partnerApiRouter.get("/v1/ocabs/openapi.json", (_req, res) => {
  res.json(openapiOcabsV1);
});
partnerApiRouter.get("/v1/ocabs/docs", (_req, res) => {
  res.type("html").send(
    `<!doctype html><html lang="fr"><head><meta charset="utf-8">` +
      `<title>API O'CABS — SIM Assurances</title>` +
      `<meta name="viewport" content="width=device-width, initial-scale=1">` +
      `</head><body style="margin:0">` +
      `<redoc spec-url="openapi.json"></redoc>` +
      `<script src="https://cdn.redoc.ly/redoc/latest/bundles/redoc.standalone.js"></script>` +
      `</body></html>`
  );
});

// Limite d'abord (par IP tant que req.partner n'est pas encore posé — voir
// security.ts::partnerLimiter — pour que les tentatives avec une clé
// invalide soient elles aussi comptabilisées, audit sécurité 2026-09-11),
// PUIS authentifie (pose req.partner, la limite bascule alors par clé pour
// la suite de la requête), PUIS journalise.
partnerApiRouter.use(partnerLimiter);
partnerApiRouter.use(requireApiKey());
partnerApiRouter.use(journaliserRequetesPartenaire());

// API O'CABS (2026-12-30) : une clé de canal « ocabs » n'atteint que /v1/ping et /v1/ocabs/* ; les autres
// clés n'atteignent jamais /v1/ocabs/*. Deux API, un seul socle (clé, limiteur, journal, idempotence).
partnerApiRouter.use((req: PartnerRequest, res, next) => {
  const routeOcabs = req.path === "/v1/ocabs" || req.path.startsWith("/v1/ocabs/");
  const estOcabs = req.partner?.canal === "ocabs";
  if (estOcabs && !routeOcabs && req.path !== "/v1/ping") {
    return apiError(res, 403, "canal_api_invalide", "Cette clé est réservée à l'API O'CABS (/v1/ocabs).");
  }
  if (!estOcabs && routeOcabs) {
    return apiError(res, 403, "canal_api_invalide", "L'API O'CABS demande une clé O'CABS.");
  }
  next();
});
partnerApiRouter.use("/v1/ocabs", ocabsApiRouter);

/** Produits vendus à la période (curseur de durée) — les autres sont payés en une fois. */
const PRODUITS_CYCLE = new Set(["relaxmoto", "relaxauto"]);
const MAX_PERIODES = 12;

// Produits que `POST /v1/souscriptions` sait créer : voir PRODUITS_SOUSCRIPTION_API
// (services/cataloguePartenaire.ts), aussi exposé au catalogue (`souscriptionApi`).

// Data URL image bornée + regex stricte — même régime que routes/public.ts
// (aucun caractère de sortie d'attribut HTML jusqu'au rendu PDF/carte).
const dataUrlImage = z
  .string()
  .max(2_000_000)
  .regex(/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+=*$/, "Image invalide");

/** Traduit un échec de résolution produit en réponse HTTP normalisée. */
function erreurResolution(res: Response, raison: Exclude<ResolutionProduit, { ok: true }>["raison"]): Response {
  switch (raison) {
    case "inconnu":
      return apiError(res, 404, "produit_inconnu", "Produit inconnu ou inactif.");
    case "non_autorise":
      return apiError(res, 403, "produit_non_autorise", "Ce produit n'est pas rattaché à votre compte partenaire.");
    case "desactive":
      return apiError(res, 403, "produit_desactive", "Ce produit est désactivé pour votre compte partenaire.");
  }
}

// ─────────────────────────────────────────────────────────────────────
// GET /v1/ping
// ─────────────────────────────────────────────────────────────────────
partnerApiRouter.get(
  "/v1/ping",
  asyncHandler(async (req: PartnerRequest, res) => {
    const p = await prisma.partenaire.findUnique({
      where: { id: req.partner!.partenaireId },
      select: { id: true, nomCommerce: true, nomResponsable: true },
    });
    apiOk(res, {
      environnement: req.partner!.env,
      scopes: req.partner!.scopes,
      partenaire: p,
      horodatage: new Date().toISOString(),
    });
  })
);

// ─────────────────────────────────────────────────────────────────────
// GET /v1/catalogue
// ─────────────────────────────────────────────────────────────────────
partnerApiRouter.get(
  "/v1/catalogue",
  requireScope("catalogue:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const produits = await catalogueDuPartenaire(req.partner!.partenaireId, req.partner!.canal);
    apiOk(res, produits, { total: produits.length });
  })
);

// ─────────────────────────────────────────────────────────────────────
// GET /v1/produits/:code
// ─────────────────────────────────────────────────────────────────────
partnerApiRouter.get(
  "/v1/produits/:code",
  requireScope("catalogue:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const resol = await resoudreProduitPourPartenaire(req.partner!.partenaireId, req.params.code, req.partner!.canal);
    if (!resol.ok) return erreurResolution(res, resol.raison);

    const catalogue = await catalogueDuPartenaire(req.partner!.partenaireId, req.partner!.canal);
    const fiche = catalogue.find((p) => p.code === req.params.code);
    if (!fiche) return erreurResolution(res, "non_autorise");
    apiOk(res, fiche);
  })
);

// ─────────────────────────────────────────────────────────────────────
// POST /v1/devis
// ─────────────────────────────────────────────────────────────────────
const devisSchema = z.object({
  produit: z.string().min(1),
  /** Libellé de la formule (TarifProduit.libelleVariante) — optionnel si le produit n'en a qu'une. */
  formule: z.string().min(1).optional(),
  /** Nombre de périodes souscrites d'avance — RelaxMoto/RelaxAuto uniquement. */
  nombrePeriodes: z.number().int().min(1).max(MAX_PERIODES).optional(),
  /**
   * Paramètres de tarification des produits « calculés » (RelaxVoyage, RelaxAccidents générale, SecurHome,
   * SecurHome+, SecurPro, SecurMoto, Santé) — mêmes champs que le devis partageable (services/cotations.ts).
   */
  entrees: z.record(z.string(), z.unknown()).optional(),
});

/** Produits dont la « formule » du barème se place dans `entrees.formule` (le partenaire peut l'envoyer à la racine). */
const FORMULE_DANS_ENTREES = new Set(["relaxvoyage", "sante_solo", "sante_duo", "sante_famille"]);

/**
 * Prix d'un produit « calculé » par le moteur de devis partagé (services/cotations.ts) — jamais lu dans
 * la requête. Répond 400 et renvoie `null` si les paramètres sont invalides ou le barème indisponible.
 */
async function calculerDevisApi(
  res: Response,
  code: ProduitCotation,
  formule: string | undefined,
  entreesBrutes: Record<string, unknown> | undefined
): Promise<ResultatCotation | null> {
  const entrees: Record<string, unknown> = { ...(entreesBrutes ?? {}) };
  if (formule !== undefined && entrees.formule === undefined && FORMULE_DANS_ENTREES.has(code)) entrees.formule = formule;
  try {
    return await calculerCotation(code, entrees);
  } catch (e) {
    if (e instanceof ZodError) {
      apiError(res, 400, "entrees_invalides", "Paramètres de tarification invalides pour ce produit (voir « details »).", e.errors);
      return null;
    }
    if (e instanceof ErreurCotation) {
      apiError(res, 400, "devis_invalide", e.message);
      return null;
    }
    throw e;
  }
}

partnerApiRouter.post(
  "/v1/devis",
  requireScope("catalogue:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const data = devisSchema.parse(req.body);

    const resol = await resoudreProduitPourPartenaire(req.partner!.partenaireId, data.produit, req.partner!.canal);
    if (!resol.ok) return erreurResolution(res, resol.raison);
    const { produit } = resol;

    // Produits « calculés » (inaccessibles tant qu'ils ne sont pas exposés, voir PRODUITS_EXPOSES_API) : même moteur que le devis partageable, paramètres dans `entrees`.
    if (PRODUITS_API_CALCULES.has(produit.code)) {
      const code = produit.code as ProduitCotation;
      const calcul = await calculerDevisApi(res, code, data.formule, data.entrees);
      if (!calcul) return;
      // Prime à l'unité de franc : la base stocke des montants entiers (SecurPro peut calculer 13 085,25).
      const primeAPayer = Math.round(calcul.primeTTC);
      const primeHT = await primeNetteDuDevis(code, calcul);
      const commissionApi = await calculerCommissionApi(produit, primeHT);
      const debut = dateDebutPremiereActivation(code);
      const delaiAttente = debut.getTime() > Date.now() + 1000;
      return apiOk(res, {
        produit: { code: produit.code, libelle: produit.libelle, kycRequis: produit.sousBranche === "ASSURANCES_ACCIDENTS" },
        formule: calcul.libelleFormule,
        cycleFacturation: null,
        nombrePeriodes: 1,
        prime: primeAPayer,
        primeUnitaire: primeAPayer,
        primeHT,
        capitalGaranti: calcul.capitalGaranti,
        garanties: garantiesCotation(code, calcul.entrees, calcul.resultat, calcul.capitalGaranti),
        // Détail de la prime (lignes de garanties, accessoires, taxes) pour SecurHome+, SecurPro et SecurMoto ;
        // les produits à tarif fixe n'ont pas de détail ligne à ligne.
        detail: calcul.resultat,
        entrees: calcul.entrees,
        beneficiaireRequis: beneficiaireRequisPourDevis(code, calcul.resultat),
        // Assurances Santé : aucune couverture avant la validation de la demande par SIM Assurances.
        validationRequise: estProduitSante(code),
        priseEffet: {
          delaiAttente72h: delaiAttente,
          dateEstimee: debut.toISOString(),
          description: delaiAttente
            ? "Prise d'effet 24h après confirmation du paiement (produits Accidents)."
            : "Prise d'effet immédiate à la confirmation du paiement.",
        },
        commissionApi: { montant: commissionApi, montantAReverser: primeAPayer - commissionApi },
      });
    }

    const tarifs = await prisma.tarifProduit.findMany({
      where: { produitId: produit.id },
      orderBy: { prime: "asc" },
    });
    if (tarifs.length === 0) {
      return apiError(
        res,
        501,
        "devis_calcule_non_supporte",
        "Ce produit n'a pas de barème exploitable pour un devis via l'API."
      );
    }

    let tarif;
    if (data.formule) {
      tarif = tarifs.find((t) => t.libelleVariante === data.formule);
      if (!tarif) {
        return apiError(
          res,
          400,
          "formule_inconnue",
          `Formule inconnue. Formules disponibles : ${tarifs.map((t) => t.libelleVariante ?? "(unique)").join(", ")}.`
        );
      }
    } else if (tarifs.length === 1) {
      tarif = tarifs[0];
    } else {
      return apiError(
        res,
        400,
        "formule_requise",
        `Ce produit a plusieurs formules : ${tarifs.map((t) => t.libelleVariante).join(", ")}.`
      );
    }

    const estCycle = PRODUITS_CYCLE.has(produit.code);
    if (data.nombrePeriodes !== undefined && !estCycle) {
      return apiError(
        res,
        400,
        "nombre_periodes_non_applicable",
        "« nombrePeriodes » ne s'applique qu'à RelaxMoto / RelaxAuto."
      );
    }
    const nombrePeriodes = estCycle ? data.nombrePeriodes ?? 1 : 1;

    const prime = tarif.prime * nombrePeriodes;
    const primeHT = Math.round((tarif.primeHT ?? tarif.prime) * nombrePeriodes);
    const commissionApi = await calculerCommissionApi(produit, primeHT);
    const debut = dateDebutPremiereActivation(produit.code);
    const delaiAttente = debut.getTime() > Date.now() + 1000;

    apiOk(res, {
      produit: {
        code: produit.code,
        libelle: produit.libelle,
        kycRequis: produit.sousBranche === "ASSURANCES_ACCIDENTS" || produit.code === PRODUITS_API_ORANGE.ACCIDENTS,
      },
      formule: tarif.libelleVariante,
      cycleFacturation: estCycle ? tarif.libelleVariante : null,
      nombrePeriodes,
      prime,
      primeUnitaire: tarif.prime,
      primeHT,
      capitalGaranti: tarif.capitalGaranti,
      ...(estProduitOrange(produit.code)
        ? {
            dureeContrat: dureeContratOrangeAffichee(produit.code, undefined, dureeIncendieOrangeDeFormule(tarif.libelleVariante)),
            decompositionPrime: decompositionDuTarif(tarif),
            ...affichageProduitOrange(produit.code),
          }
        : {}),
      garanties:
        produit.code === PRODUITS_API_ORANGE.VOYAGE
          ? garantiesVoyageOrangePourPrime(tarif.prime, tarif.donneesSpecifiques)
          : tarif.donneesSpecifiques ?? null,
      priseEffet: {
        delaiAttente72h: delaiAttente,
        dateEstimee: debut.toISOString(),
        description:
          produit.code === PRODUITS_API_ORANGE.VOYAGE
            ? "Prise d'effet à la date de départ du voyage."
            : delaiAttente
              ? "Prise d'effet 24 h après la confirmation du paiement (délai de carence)."
              : "Prise d'effet immédiate à la confirmation du paiement.",
      },
      commissionApi: {
        montant: commissionApi,
        montantAReverser: estProduitOrange(produit.code) ? 0 : prime - commissionApi,
      },
    });
  })
);

// ─────────────────────────────────────────────────────────────────────
// POST /v1/souscriptions  (option B : le partenaire encaisse lui-même)
//
// Crée la souscription en attente de confirmation. Aucune interaction Wave :
// la couverture n'est activée qu'à POST /v1/souscriptions/:id/confirmer-paiement.
// ─────────────────────────────────────────────────────────────────────
// Trajet RelaxVoyage (même contrôle que le parcours public).
const voyageSchema = z.object({
  typePiece: z.enum(["CNI", "Permis", "Passeport"]).optional(),
  compagnie: z.string().min(1).max(120),
  lieuDepart: z.string().min(1).max(120),
  lieuArrivee: z.string().min(1).max(120),
  // Facultatif depuis le 2026-12-12 (comme le parcours public) ; vide = absent.
  numeroTicket: z.string().trim().max(60).optional().transform((v) => v || undefined),
  dateDepart: z.coerce.date(),
  numeroPersonneContact: z.string().min(6).max(40),
});

// Commerce / logement assuré — SecurHome+ et SecurPro (facultatif, imprimé sur le contrat).
const commerceSchema = z.object({
  nomCommercial: z.string().max(200).optional(),
  ville: z.string().max(120).optional(),
  communeQuartier: z.string().max(120).optional(),
  refFacture: z.string().max(120).optional(),
});

// Assurances Santé : dossier médical de la demande, validé par SIM Assurances avant tout paiement.
const santeSchema = z.object({
  ficheSante: ficheSanteSchema,
  /** Personnes couvertes en plus du souscripteur (Solo : aucune ; Duo : le conjoint ; Famille : conjoint + 3 enfants max). */
  personnesAssurees: z.array(personneAssureeSanteSchema).max(4).default([]),
  /** Réponses au questionnaire médical, une entrée par personne assurée (souscripteur en tête). */
  questionnaireSante: questionnaireSanteSchema,
});

const formulaireAccidentsOrangeSchema = z.object({
  profession: z.enum(["livreur", "moto_taxi", "autre"]),
  ville: z.string().trim().min(1).max(120),
  commune: z.string().trim().min(1).max(120),
  // Tout ce que NOVELIA demande est obligatoire (2026-12-04), avec prospect.civilite et .numeroPieceIdentite.
  adresse: z.string().trim().min(1).max(200),
  typePiece: z.enum(["CNI", "Passeport", "Autres"]),
  beneficiaire: z.object({
    nom: z.string().trim().min(2).max(120),
    telephone: z.string().trim().min(6).max(40),
  }),
  signature: dataUrlImage,
});

const formulaireIncendieOrangeSchema = z
  .object({
    // Remplace le type de construction (2026-12-03) : le contrat exclut le bois et les toits en paille ou plastique.
    confirmeConstructionAssurable: z.literal(true, {
      errorMap: () => ({ message: `« confirmeConstructionAssurable » doit valoir true : ${CONFIRMATION_CONSTRUCTION_INCENDIE}` }),
    }),
    // Plus demandé (2026-12-03), encore accepté d'une intégration.
    numeroPieceIdentite: z.string().trim().max(60).optional(),
    // Une seule facture, CIE ou SODECI : référence obligatoire (2026-12-04), photo facultative.
    referenceFactureCieSodeci: z.string().trim().max(120).optional(),
    factureCieSodeciUrl: dataUrlImage.optional(),
    // Anciens champs séparés (avant le 2026-11-30), encore acceptés pour ne pas casser une intégration.
    referenceFactureCie: z.string().trim().max(120).optional(),
    referenceFactureSodeci: z.string().trim().max(120).optional(),
    factureCieUrl: dataUrlImage.optional(),
    factureSodeciUrl: dataUrlImage.optional(),
    nombrePieces: z.number().int().min(1).max(100),
    ville: z.string().trim().min(1).max(120),
    commune: z.string().trim().min(1).max(120),
    quartier: z.string().trim().min(1).max(120),
    signature: dataUrlImage,
  })
  .transform((d) => ({
    ...d,
    reference:
      d.referenceFactureCieSodeci || [d.referenceFactureCie, d.referenceFactureSodeci].filter(Boolean).join(" / ") || null,
    photos: (d.factureCieSodeciUrl ? [d.factureCieSodeciUrl] : [d.factureCieUrl, d.factureSodeciUrl]).filter(
      (url): url is string => !!url
    ),
  }))
  .refine((d) => !!d.reference, {
    message: "La référence de la facture CIE/SODECI est obligatoire.",
    path: ["referenceFactureCieSodeci"],
  });

const formulaireVoyageOrangeSchema = z.object({
  compagnie: z.string().trim().min(1).max(120),
  lieuDepart: z.string().trim().min(1).max(120),
  lieuArrivee: z.string().trim().min(1).max(120),
  dateDepart: z.coerce.date(),
  beneficiaire: z.object({
    nom: z.string().trim().min(2).max(120),
    telephone: z.string().trim().min(6).max(40),
  }),
  signature: dataUrlImage,
});

const souscriptionSchema = z.object({
  produit: z.string().min(1),
  /**
   * = TarifProduit.libelleVariante : "mensuel"/"annuel" pour RelaxMoto/Auto, formule du barème pour les
   * RelaxAccidents Frais Médicaux, RelaxVoyage et Santé. Inutile pour les autres produits « calculés »
   * (leurs paramètres vont dans `entrees`). Exigée pour les produits standard tarifés par formule — vérifié plus bas.
   */
  formule: z.string().min(1).optional(),
  /** Périodes payées d'avance — RelaxMoto/RelaxAuto uniquement. */
  nombrePeriodes: z.number().int().min(1).max(MAX_PERIODES).optional(),
  /** Paramètres de tarification des 9 produits « calculés » — voir POST /v1/devis. */
  entrees: z.record(z.string(), z.unknown()).optional(),
  prospect: z.object({
    nom: z.string().min(1).max(120),
    prenom: z.string().min(1).max(120),
    telephone: z.string().min(6).max(30),
    dateNaissance: z.coerce.date().optional(),
    sexe: z.enum(["masculin", "feminin"]).optional(),
    civilite: z.enum(["M.", "MLLE", "MME"]).optional(),
    email: z.string().trim().email().max(160).optional(),
    ville: z.string().max(120).optional(),
    commune: z.string().max(120).optional(),
    adresse: z.string().max(200).optional(),
    numeroPieceIdentite: z.string().max(60).optional(),
  }),
  /** RelaxVoyage uniquement — trajet. */
  voyage: voyageSchema.optional(),
  /** SecurHome+ / SecurPro uniquement — commerce ou logement assuré. */
  commerce: commerceSchema.optional(),
  /** Assurances Santé uniquement — dossier médical. */
  sante: santeSchema.optional(),
  /** Données KYC propres aux trois produits disponibles via la clé API Orange Money. */
  formulaire: z.record(z.string(), z.unknown()).optional(),
  // Pièce d'identité exigée pour les 6 produits Accidents ; selfie exigé pour tous sauf RelaxVoyage ; rien pour
  // les Assurances Dommages et Santé (la pièce est déposée plus tard via le lien SMS de la demande Santé).
  // Vérifié par produit plus bas.
  pieceIdentiteUrl: dataUrlImage.optional(),
  selfieUrl: dataUrlImage.optional(),
  signature: dataUrlImage.optional(),
  // RelaxAccidents Frais Médicaux : case « je ne suis pas livreur » (produit grand public).
  declarePasLivreur: z.boolean().optional(),
  // Ancienne option Décès, supprimée le 2026-10-30 (Décès inclus dans la formule) : acceptée au
  // parsing pour répondre par une erreur explicite aux intégrations qui l'envoient encore.
  optionDeces: z.string().optional(),
  // Bénéficiaire de la garantie Décès — facultatif côté API (les intégrations existantes ne
  // l'envoient pas), imprimé sur le contrat quand il est fourni.
  beneficiaire: z.object({ nom: z.string().trim().min(2).max(120), telephone: z.string().trim().min(6).max(40) }).optional(),
});

type DonneesSouscriptionApi = z.infer<typeof souscriptionSchema>;

/** Corps d'une souscription : partagé avec l'aperçu Orange des super-admins (routes/partenaires.ts). */
export const souscriptionOrangeSchema = souscriptionSchema;

/**
 * Vendeur d'une souscription Orange : la clé API d'Orange, ou l'aperçu de l'administration
 * (`apiKeyId` null : ni notification au partenaire ni webhook, rien ne part vers Orange).
 */
export type VendeurOrange = { partenaireId: string; apiKeyId: string | null };

export async function souscrireProduitOrange(
  vendeur: VendeurOrange,
  res: Response,
  data: DonneesSouscriptionApi,
  produit: Produit
) {
  const formulaire = data.formulaire ?? {};
  let donneesSpecifiques: Record<string, unknown>;
  let documents: { type: TypeDocument; url: string }[] = [];
  let pieceIdentiteUrl: string | null = null;
  let formule: string | null = null;

  if (produit.code === PRODUITS_API_ORANGE.ACCIDENTS) {
    const parsed = formulaireAccidentsOrangeSchema.safeParse(formulaire);
    if (!parsed.success) {
      return apiError(res, 400, "formulaire_invalide", "Formulaire Accidents invalide.", parsed.error.flatten());
    }
    if (!data.pieceIdentiteUrl) {
      return apiError(res, 400, "piece_identite_requise", "La photo de la pièce d'identité est obligatoire.");
    }
    if (!data.selfieUrl) {
      return apiError(res, 400, "selfie_requis", "« selfieUrl » est obligatoire : la photo figure sur la carte de prise en charge.");
    }
    // Identité exigée par NOVELIA : sans elle, la carte ne serait jamais émise après le paiement.
    const { civilite, sexe, dateNaissance } = data.prospect;
    const numeroPieceIdentite = data.prospect.numeroPieceIdentite?.trim();
    const manquants = Object.entries({ civilite, sexe, dateNaissance, numeroPieceIdentite })
      .filter(([, valeur]) => !valeur)
      .map(([champ]) => `prospect.${champ}`);
    if (manquants.length) {
      return apiError(res, 400, "identite_incomplete", `Champs obligatoires pour la carte de prise en charge : ${manquants.join(", ")}.`);
    }
    if (dateNaissance! > new Date()) {
      return apiError(res, 400, "date_naissance_invalide", "La date de naissance ne peut pas être dans le futur.");
    }
    donneesSpecifiques = {
      profession: parsed.data.profession,
      ville: parsed.data.ville,
      commune: parsed.data.commune,
      communeQuartier: parsed.data.commune,
      adresse: parsed.data.adresse,
      signature: parsed.data.signature,
      garantieDeces: { capital: 100_000 },
      beneficiaire: parsed.data.beneficiaire,
    };
    pieceIdentiteUrl = data.pieceIdentiteUrl;
    documents = [
      { type: TypeDocument[parsed.data.typePiece], url: data.pieceIdentiteUrl },
      { type: TypeDocument.Selfie, url: data.selfieUrl },
    ];
  } else if (produit.code === PRODUITS_API_ORANGE.INCENDIE) {
    const parsed = formulaireIncendieOrangeSchema.safeParse(formulaire);
    if (!parsed.success) {
      return apiError(res, 400, "formulaire_invalide", "Formulaire Incendie habitation invalide.", parsed.error.flatten());
    }
    if (!data.formule) {
      return apiError(
        res,
        400,
        "formule_requise",
        "Choisissez une formule : « 500 » ou « 1000 » (2 mois), « 500_6mois » ou « 1000_6mois » (6 mois), « 500_12mois » ou « 1000_12mois » (1 an)."
      );
    }
    formule = data.formule;
    donneesSpecifiques = {
      confirmeConstructionAssurable: true,
      nombrePieces: parsed.data.nombrePieces,
      ville: parsed.data.ville,
      commune: parsed.data.commune,
      quartier: parsed.data.quartier,
      lieuHabitation: `${parsed.data.ville}, ${parsed.data.commune}, ${parsed.data.quartier}`,
      refFacture: parsed.data.reference,
      signature: parsed.data.signature,
    };
    documents = parsed.data.photos.map((url) => ({ type: TypeDocument.Facture, url }));
    data.prospect.numeroPieceIdentite = parsed.data.numeroPieceIdentite || data.prospect.numeroPieceIdentite;
  } else if (produit.code === PRODUITS_API_ORANGE.VOYAGE) {
    const parsed = formulaireVoyageOrangeSchema.safeParse(formulaire);
    if (!parsed.success) {
      return apiError(res, 400, "formulaire_invalide", "Formulaire Voyage invalide.", parsed.error.flatten());
    }
    const aujourdhui = new Date();
    aujourdhui.setHours(0, 0, 0, 0);
    const dateDepart = new Date(parsed.data.dateDepart);
    dateDepart.setHours(0, 0, 0, 0);
    if (dateDepart < aujourdhui) {
      return apiError(res, 400, "date_depart_invalide", "La date de départ ne peut pas être passée.");
    }
    if (!data.formule) {
      return apiError(res, 400, "formule_requise", "Choisissez une formule tarifaire Voyage.");
    }
    formule = data.formule;
    donneesSpecifiques = {
      compagnie: parsed.data.compagnie,
      lieuDepart: parsed.data.lieuDepart,
      lieuArrivee: parsed.data.lieuArrivee,
      dateDepart: parsed.data.dateDepart.toISOString(),
      numeroPersonneContact: parsed.data.beneficiaire.telephone,
      signature: parsed.data.signature,
      beneficiaire: parsed.data.beneficiaire,
    };
  } else {
    return apiError(res, 403, "produit_non_autorise", "Produit non disponible sur la clé Orange Money.");
  }

  const tarifs = await prisma.tarifProduit.findMany({
    where: { produitId: produit.id },
    orderBy: { prime: "asc" },
  });
  const tarif = formule
    ? tarifs.find((t) => t.libelleVariante === formule)
    : tarifs.length === 1
      ? tarifs[0]
      : undefined;
  if (!tarif) {
    return apiError(
      res,
      400,
      formule ? "formule_inconnue" : "formule_requise",
      formule
        ? `Formule inconnue. Formules disponibles : ${tarifs.map((t) => t.libelleVariante).join(", ")}.`
        : "Une formule tarifaire est requise."
    );
  }
  formule = tarif.libelleVariante;
  // Incendie : la durée vient de la formule choisie et reste figée sur la souscription.
  if (produit.code === PRODUITS_API_ORANGE.INCENDIE) donneesSpecifiques.dureeMois = dureeIncendieOrangeDeFormule(formule);
  const dureeIncendie = dureeIncendieOrangeMois(donneesSpecifiques);

  const commissionApi = await calculerCommissionApi(produit, tarif.primeHT ?? tarif.prime);
  const client = await resoudreOuCreerClient(data.prospect.telephone, data.prospect.nom, data.prospect.prenom);
  const s = await prisma.souscription.create({
    data: {
      produitId: produit.id,
      partenaireId: vendeur.partenaireId,
      clientId: client.id,
      nom: data.prospect.nom,
      prenom: data.prospect.prenom,
      telephone: data.prospect.telephone,
      dateNaissance: data.prospect.dateNaissance ?? null,
      sexe: data.prospect.sexe ?? null,
      civilite: data.prospect.civilite ?? null,
      email: data.prospect.email ?? null,
      ville: typeof donneesSpecifiques.ville === "string" ? donneesSpecifiques.ville : data.prospect.ville ?? null,
      commune: typeof donneesSpecifiques.commune === "string" ? donneesSpecifiques.commune : data.prospect.commune ?? null,
      adresse: typeof donneesSpecifiques.adresse === "string" ? donneesSpecifiques.adresse : data.prospect.adresse ?? null,
      numeroPieceIdentite: data.prospect.numeroPieceIdentite ?? null,
      pieceIdentiteUrl,
      montantPrime: tarif.prime,
      capitalGaranti: tarif.capitalGaranti,
      waveStatut: "en_attente",
      nombreEcheances: 1,
      donneesSpecifiques: donneesSpecifiques as Prisma.InputJsonValue,
      canalVente: "api",
      apiKeyId: vendeur.apiKeyId,
      montantCommissionApi: commissionApi,
      // Orange Money encaisse chez SIM : le partenaire n'a rien à reverser (et ne touche pas de commission).
      montantAReverser: 0,
      documents: { create: documents },
      paiements: {
        create: { numeroEcheance: 1, montant: tarif.prime, dateEcheance: new Date() },
      },
    },
    include: { paiements: true },
  });
  res.locals.souscriptionId = s.id;

  const dateDebut = dateDebutPremiereActivation(produit.code, donneesSpecifiques);
  const dateFinEstimee = new Date(dateDebut);
  if (produit.code === PRODUITS_API_ORANGE.VOYAGE) {
    dateFinEstimee.setHours(dateFinEstimee.getHours() + 24);
  } else if (produit.code === PRODUITS_API_ORANGE.ACCIDENTS) {
    dateFinEstimee.setMonth(dateFinEstimee.getMonth() + dureeAccidentsOrangeMois(donneesSpecifiques.profession));
  } else {
    dateFinEstimee.setMonth(dateFinEstimee.getMonth() + dureeIncendie);
  }

  if (vendeur.apiKeyId) {
    await notifyPartenaire(
      vendeur.partenaireId,
      "souscription",
      `Souscription API ${produit.libelle}`,
      `Nouvelle souscription ${produit.libelle} (${tarif.prime} FCFA) en attente du paiement Orange Money.`,
      "/partenaire/souscriptions"
    );
    await emettreWebhook(vendeur.apiKeyId, "souscription.creee", {
      souscriptionId: s.id,
      produit: produit.code,
      formule,
      statut: "en_attente_paiement",
      montantAPercevoir: tarif.prime,
      moyenPaiement: "orange_money",
    }).catch((e) => console.error("[partnerWebhook] souscription.creee", e));
  }

  return apiOk(res, {
    id: s.id,
    statut: "en_attente_paiement",
    produit: produit.code,
    formule,
    montantAPercevoir: tarif.prime,
    moyenPaiement: "orange_money",
    paiementUrlEndpoint: `/api/partner/v1/souscriptions/${s.id}/paiement-orange-money`,
    priseEffet: {
      dateEstimee: dateDebut.toISOString(),
      dateFinEstimee: dateFinEstimee.toISOString(),
      delaiCarenceHeures: delaiCarenceOrangeHeures(produit.code),
    },
    dureeContrat: dureeContratOrangeAffichee(produit.code, donneesSpecifiques.profession, dureeIncendie),
    garanties: tarif.donneesSpecifiques ?? null,
  }, undefined, 201);
}

partnerApiRouter.post(
  "/v1/souscriptions",
  requireScope("souscriptions:write"),
  withIdempotency(),
  asyncHandler(async (req: PartnerRequest, res) => {
    const data = souscriptionSchema.parse(req.body);
    const partenaireId = req.partner!.partenaireId;

    const resol = await resoudreProduitPourPartenaire(partenaireId, data.produit, req.partner!.canal);
    if (!resol.ok) return erreurResolution(res, resol.raison);
    const { produit } = resol;

    if (!PRODUITS_SOUSCRIPTION_API.has(produit.code)) {
      return apiError(
        res,
        501,
        "produit_non_supporte_api",
        "La création de souscription via l'API n'est pas encore disponible pour ce produit."
      );
    }

    if (await souscriptionGeneriqueDejaConfirmee(produit.id, data.prospect.nom, data.prospect.telephone)) {
      return apiError(
        res,
        409,
        "souscription_doublon",
        "Une souscription confirmée existe déjà pour ce nom et ce numéro sur ce produit."
      );
    }
    if (req.partner!.canal === "orange_money") {
      return souscrireProduitOrange({ partenaireId, apiKeyId: req.partner!.apiKeyId }, res, data, produit);
    }
    // Un seul produit RelaxAccidents par client (RelaxVoyage excepté) — services/cumulRelaxAccidents.ts.
    const refusCumul = await refusSiCumulRelaxAccidents(produit.code, data.prospect.telephone);
    if (refusCumul) return apiError(res, 409, refusCumul.code, refusCumul.error);

    // Les 9 produits « calculés » ont leur propre parcours (prime issue du moteur de devis).
    if (PRODUITS_API_CALCULES.has(produit.code)) return souscrireProduitCalcule(req, res, data, produit);

    // Produits tarifés par formule : formule et KYC (pièce + selfie) obligatoires.
    if (!data.formule) return apiError(res, 400, "formule_requise", "Le champ « formule » est obligatoire pour ce produit.");
    if (!data.pieceIdentiteUrl || !data.selfieUrl) {
      return apiError(res, 400, "kyc_requis", "« pieceIdentiteUrl » et « selfieUrl » sont obligatoires pour ce produit.");
    }
    const pieceIdentiteUrl = data.pieceIdentiteUrl;
    const selfieUrl = data.selfieUrl;

    const tarif = await prisma.tarifProduit.findFirst({
      where: { produitId: produit.id, libelleVariante: data.formule },
    });
    if (!tarif) {
      const dispo = await prisma.tarifProduit.findMany({
        where: { produitId: produit.id },
        select: { libelleVariante: true },
        orderBy: { prime: "asc" },
      });
      return apiError(
        res,
        400,
        "formule_inconnue",
        `Formule inconnue. Formules disponibles : ${dispo.map((t) => t.libelleVariante).join(", ")}.`
      );
    }

    const estCycle = PRODUITS_CYCLE.has(produit.code);
    if (data.nombrePeriodes !== undefined && !estCycle) {
      return apiError(
        res,
        400,
        "nombre_periodes_non_applicable",
        "« nombrePeriodes » ne s'applique qu'à RelaxMoto / RelaxAuto."
      );
    }
    if (estCycle && data.formule !== "mensuel" && data.formule !== "annuel") {
      return apiError(res, 400, "formule_inconnue", "Formule attendue pour ce produit : « mensuel » ou « annuel ».");
    }
    const nombrePeriodes = estCycle ? data.nombrePeriodes ?? 1 : 1;

    // L'option Décès n'existe plus (2026-10-30) : le Décès est inclus dans la formule des
    // RelaxAccidents Frais Médicaux. Une intégration qui l'envoie encore reçoit une erreur
    // explicite plutôt qu'un montant différent de celui qu'elle attendait.
    if (data.optionDeces) {
      return apiError(
        res,
        400,
        "option_deces_supprimee",
        "L'option Décès n'existe plus : la garantie Décès est incluse dans la formule de RelaxAccidents Frais Médicaux. Retirez le champ « optionDeces »."
      );
    }
    // Capital Décès de la formule, lu sur la ligne de barème et figé sur la souscription.
    const capitalDeces = estProduitRaf(produit.code) ? capitalDecesDuTarif(tarif) : null;
    // Formule de 6 ou 12 mois (grand public) : durée figée sur la souscription.
    const dureeMois = estProduitRaf(produit.code) ? dureeMoisDuTarif(tarif) : null;

    // Le montant est recalculé ici depuis le tarif en base, jamais transmis.
    const prime = tarif.prime * nombrePeriodes;
    const primeHT = Math.round((tarif.primeHT ?? tarif.prime) * nombrePeriodes);
    const commissionApi = await calculerCommissionApi(produit, primeHT);
    const montantAReverser = prime - commissionApi;

    const donneesSpecifiques = avecBeneficiaire(
      data.signature || capitalDeces || dureeMois
        ? {
            signature: data.signature ?? null,
            ...(capitalDeces ? { garantieDeces: { capital: capitalDeces } } : {}),
            ...(dureeMois ? { dureeMois } : {}),
          }
        : undefined,
      beneficiaireAStocker(
        { beneficiaireNom: data.beneficiaire?.nom, beneficiaireTelephone: data.beneficiaire?.telephone },
        !!data.beneficiaire && aGarantieDeces(produit.code)
      )
    );

    const client = await resoudreOuCreerClient(data.prospect.telephone, data.prospect.nom, data.prospect.prenom);
    const s = await prisma.souscription.create({
      data: {
        produitId: produit.id,
        partenaireId,
        clientId: client.id,
        nom: data.prospect.nom,
        prenom: data.prospect.prenom,
        telephone: data.prospect.telephone,
        dateNaissance: data.prospect.dateNaissance ?? null,
        sexe: data.prospect.sexe ?? null,
        // Informations exigées par NOVELIA pour la carte de prise en charge (conservées quand fournies).
        civilite: data.prospect.civilite ?? null,
        ville: data.prospect.ville ?? null,
        commune: data.prospect.commune ?? null,
        adresse: data.prospect.adresse ?? null,
        numeroPieceIdentite: data.prospect.numeroPieceIdentite ?? null,
        montantPrime: prime,
        capitalGaranti: tarif.capitalGaranti,
        waveStatut: "en_attente",
        nombreEcheances: 1,
        cycleFacturation: estCycle ? (data.formule as "mensuel" | "annuel") : null,
        nombrePeriodes,
        pieceIdentiteUrl,
        donneesSpecifiques,
        canalVente: "api",
        apiKeyId: req.partner!.apiKeyId,
        montantCommissionApi: commissionApi,
        montantAReverser,
        documents: { create: { type: "Selfie", url: selfieUrl } },
        paiements: {
          create: { numeroEcheance: 1, montant: prime, dateEcheance: new Date() },
        },
      },
      include: { paiements: true },
    });
    res.locals.souscriptionId = s.id;

    await notifyPartenaire(
      partenaireId,
      "souscription",
      `Souscription API ${produit.libelle}`,
      `Nouvelle souscription ${produit.libelle} (${prime} FCFA) via l'API — en attente de confirmation de paiement.`,
      "/partenaire/souscriptions"
    );
    await emettreWebhook(req.partner!.apiKeyId, "souscription.creee", {
      souscriptionId: s.id,
      produit: produit.code,
      formule: data.formule,
      statut: "en_attente_confirmation",
      montantAPercevoir: prime,
      montantAReverser,
    }).catch((e) => console.error("[partnerWebhook] souscription.creee", e));

    // Analyse anti-fraude IA (pièce d'identité ↔ selfie ↔ identité déclarée),
    // en fire-and-forget : ne bloque ni ne fait échouer la souscription.
    // Résultat purement indicatif, consultable côté admin.
    void analyserSouscriptionApiIA(s.id).catch((e) =>
      console.error("[fraudeIA] souscription API", e)
    );

    const debut = dateDebutPremiereActivation(produit.code);
    apiOk(
      res,
      {
        id: s.id,
        statut: "en_attente_confirmation",
        produit: produit.code,
        formule: data.formule,
        montantAPercevoir: prime,
        montantCommissionApi: commissionApi,
        montantAReverser,
        echeanceId: s.paiements[0]?.id ?? null,
        priseEffet: {
          delaiAttente72h: debut.getTime() > Date.now() + 1000,
          dateEstimee: debut.toISOString(),
        },
      },
      undefined,
      201
    );
  })
);

/**
 * Souscription d'un des 9 produits « calculés » (RelaxVoyage, RelaxAccidents générale, SecurHome, SecurHome+,
 * SecurPro, SecurMoto, Santé Solo/Duo/Famille). La prime vient du moteur de devis (jamais de la requête) ;
 * les données sont écrites dans la même forme que sur le parcours public (services/donneesSouscription.ts),
 * donc contrat, carte et facture se génèrent à la confirmation comme pour tout autre canal.
 *
 * Assurances Santé : la souscription est une DEMANDE (`validationStatut: en_attente`) que SIM Assurances
 * valide avant tout paiement — le client reçoit alors le lien de dépôt des pièces par SMS.
 */
async function souscrireProduitCalcule(
  req: PartnerRequest,
  res: Response,
  data: DonneesSouscriptionApi,
  produit: Produit
): Promise<Response | void> {
  const code = produit.code as ProduitCotation;
  const partenaireId = req.partner!.partenaireId;
  const sante = estProduitSante(code);
  const p = data.prospect;

  // Pièces d'identité : exigées pour les produits Accidents (la pièce pour RelaxVoyage ; pièce + selfie pour
  // RelaxAccidents générale) ; facultatives pour les Assurances Dommages et Santé.
  if ((code === "relaxvoyage" || code === "relaxaccidents") && !data.pieceIdentiteUrl) {
    return apiError(res, 400, "kyc_requis", "« pieceIdentiteUrl » est obligatoire pour ce produit.");
  }
  if (code === "relaxaccidents" && !data.selfieUrl) {
    return apiError(res, 400, "kyc_requis", "« selfieUrl » est obligatoire pour ce produit.");
  }
  if (p.dateNaissance && p.dateNaissance > new Date()) {
    return apiError(res, 400, "date_naissance_invalide", "La date de naissance ne peut pas être dans le futur.");
  }

  // Trajet RelaxVoyage.
  if (code === "relaxvoyage") {
    if (!data.voyage) {
      return apiError(res, 400, "voyage_requis", "Le bloc « voyage » (compagnie, trajet, date de départ, contact ; ticket facultatif) est obligatoire pour RelaxVoyage.");
    }
    const aujourdhui = new Date();
    aujourdhui.setUTCHours(0, 0, 0, 0);
    if (data.voyage.dateDepart < aujourdhui) {
      return apiError(res, 400, "date_depart_passee", "La date de départ ne peut pas être passée.");
    }
  }

  // Bénéficiaire de la garantie Décès : exigé pour RelaxVoyage et RelaxAccidents générale.
  const exigeBeneficiaire = aGarantieDeces(code);
  const erreurBeneficiaire = verifierBeneficiaire(
    { beneficiaireNom: data.beneficiaire?.nom, beneficiaireTelephone: data.beneficiaire?.telephone },
    exigeBeneficiaire
  );
  if (erreurBeneficiaire) return apiError(res, 400, "beneficiaire_requis", erreurBeneficiaire);

  // Assurances Santé : mêmes contrôles que le formulaire public (âge, fiche, personnes assurées, questionnaire).
  let reponsesSante: ReponsesSante[] = [];
  if (sante) {
    if (!data.sante) {
      return apiError(res, 400, "sante_requis", "Le bloc « sante » (ficheSante, personnesAssurees, questionnaireSante) est obligatoire pour ce produit.");
    }
    if (!p.dateNaissance) {
      return apiError(res, 400, "date_naissance_requise", "La date de naissance du souscripteur est obligatoire pour les Assurances Santé.");
    }
    const age = ageRevolu(p.dateNaissance);
    if (age < AGE_MIN_ASSURE_PRINCIPAL || age > AGE_MAX_ASSURE_PRINCIPAL) {
      return apiError(res, 400, "age_non_eligible", `L'assuré principal doit avoir entre ${AGE_MIN_ASSURE_PRINCIPAL} et ${AGE_MAX_ASSURE_PRINCIPAL} ans.`);
    }
    if (!p.sexe) return apiError(res, 400, "sexe_requis", "Le sexe du souscripteur est obligatoire pour les Assurances Santé.");
    const erreurPersonnes = validerPersonnesAssureesSante(code as "sante_solo" | "sante_duo" | "sante_famille", data.sante.personnesAssurees);
    if (erreurPersonnes) return apiError(res, 400, "personnes_assurees_invalides", erreurPersonnes);
    const erreurFiches = validerFichesPersonnesSante(data.sante.personnesAssurees);
    if (erreurFiches) return apiError(res, 400, "fiches_invalides", erreurFiches);
    const verification = verifierQuestionnaireSante(p.sexe, data.sante.personnesAssurees, data.sante.questionnaireSante);
    if ("erreur" in verification) return apiError(res, 400, "questionnaire_invalide", verification.erreur);
    reponsesSante = verification.reponses;
  }

  // Prime : toujours recalculée ici depuis le barème, jamais transmise.
  const calcul = await calculerDevisApi(res, code, data.formule, data.entrees);
  if (!calcul) return;

  if (sante) {
    // Une demande déjà déposée (en attente de validation, ou validée mais pas encore payée) n'est pas doublée.
    const demandeEnCours = await prisma.souscription.findFirst({
      where: {
        produitId: produit.id,
        nom: { equals: p.nom.trim(), mode: "insensitive" },
        telephone: p.telephone.trim(),
        waveStatut: { not: "confirme" },
        validationStatut: { in: [VALIDATION_SANTE.EN_ATTENTE, VALIDATION_SANTE.VALIDEE] },
      },
      select: { id: true },
    });
    if (demandeEnCours) {
      return apiError(res, 409, "demande_en_cours", "Une demande est déjà en cours pour ce nom et ce numéro sur ce produit.");
    }
  }

  // Montant entier : le même que celui du devis et de `Souscription.montantPrime` (colonne entière).
  const prime = Math.round(calcul.primeTTC);
  const primeHT = await primeNetteDuDevis(code, calcul);
  const commissionApi = await calculerCommissionApi(produit, primeHT);
  const montantAReverser = prime - commissionApi;

  const donneesBase =
    sante && data.sante
      ? {
          signature: data.signature ?? null,
          formule: calcul.entrees.formule,
          tauxPriseEnCharge: (calcul.resultat as { tauxPriseEnCharge?: number }).tauxPriseEnCharge,
          personnesAssurees: data.sante.personnesAssurees,
          // Fiche de l'assuré principal et questionnaire de chaque personne assurée — données de santé,
          // relues uniquement par l'admin qui valide la demande.
          ficheSante: data.sante.ficheSante,
          questionnaireSante: {
            personnes: reponsesSante.map((reponses) => ({ reponses })),
            declareExactEtSincere: true,
            signeLe: new Date().toISOString(),
          },
        }
      : construireDonneesSpecifiques(code, calcul.entrees, calcul.resultat, {
          nom: p.nom,
          prenom: p.prenom,
          signature: data.signature ?? null,
          ville: data.commerce?.ville ?? p.ville ?? null,
          communeQuartier: data.commerce?.communeQuartier ?? null,
          refFacture: data.commerce?.refFacture ?? null,
          nomCommercial: data.commerce?.nomCommercial ?? null,
          typePiece: data.voyage?.typePiece ?? null,
          compagnie: data.voyage?.compagnie,
          lieuDepart: data.voyage?.lieuDepart,
          lieuArrivee: data.voyage?.lieuArrivee,
          numeroTicket: data.voyage?.numeroTicket,
          dateDepart: data.voyage?.dateDepart,
          numeroPersonneContact: data.voyage?.numeroPersonneContact,
        });
  const donneesSpecifiques = avecBeneficiaire(
    donneesBase,
    beneficiaireAStocker({ beneficiaireNom: data.beneficiaire?.nom, beneficiaireTelephone: data.beneficiaire?.telephone }, exigeBeneficiaire)
  );

  const client = await resoudreOuCreerClient(p.telephone, p.nom, p.prenom);
  const s = await prisma.souscription.create({
    data: {
      produitId: produit.id,
      partenaireId,
      clientId: client.id,
      nom: p.nom,
      prenom: p.prenom,
      telephone: p.telephone,
      email: sante ? p.email ?? null : undefined,
      dateNaissance: p.dateNaissance ?? null,
      sexe: p.sexe ?? null,
      civilite: p.civilite ?? null,
      ville: p.ville ?? null,
      commune: p.commune ?? null,
      adresse: p.adresse ?? null,
      numeroPieceIdentite: p.numeroPieceIdentite ?? null,
      montantPrime: prime,
      capitalGaranti: calcul.capitalGaranti,
      waveStatut: "en_attente",
      // Assurances Santé : demande soumise à la validation d'un admin, sans paiement immédiat.
      validationStatut: sante ? VALIDATION_SANTE.EN_ATTENTE : null,
      nombreEcheances: 1,
      pieceIdentiteUrl: data.pieceIdentiteUrl ?? null,
      donneesSpecifiques: JSON.parse(JSON.stringify(donneesSpecifiques)),
      resultat: resultatAStocker(code, calcul.entrees, calcul.resultat),
      canalVente: "api",
      apiKeyId: req.partner!.apiKeyId,
      montantCommissionApi: commissionApi,
      montantAReverser,
      ...(data.selfieUrl ? { documents: { create: { type: "Selfie", url: data.selfieUrl } } } : {}),
      paiements: { create: { numeroEcheance: 1, montant: prime, dateEcheance: new Date() } },
    },
    include: { paiements: true },
  });
  res.locals.souscriptionId = s.id;

  const statut = sante ? "en_attente_validation" : "en_attente_confirmation";
  await notifyPartenaire(
    partenaireId,
    "souscription",
    sante ? `Demande API ${produit.libelle}` : `Souscription API ${produit.libelle}`,
    sante
      ? `Nouvelle demande ${produit.libelle} (${prime} FCFA) via l'API — en attente de validation par SIM Assurances.`
      : `Nouvelle souscription ${produit.libelle} (${prime} FCFA) via l'API — en attente de confirmation de paiement.`,
    "/partenaire/souscriptions"
  );
  await emettreWebhook(req.partner!.apiKeyId, "souscription.creee", {
    souscriptionId: s.id,
    produit: produit.code,
    formule: calcul.libelleFormule,
    statut,
    montantAPercevoir: prime,
    montantAReverser,
  }).catch((e) => console.error("[partnerWebhook] souscription.creee", e));

  // Analyse anti-fraude IA : seulement si une pièce ET un selfie ont été fournis.
  if (data.pieceIdentiteUrl && data.selfieUrl) {
    void analyserSouscriptionApiIA(s.id).catch((e) => console.error("[fraudeIA] souscription API", e));
  }

  const debut = dateDebutPremiereActivation(code);
  return apiOk(
    res,
    {
      id: s.id,
      statut,
      produit: produit.code,
      formule: calcul.libelleFormule,
      montantAPercevoir: prime,
      montantCommissionApi: commissionApi,
      montantAReverser,
      // Santé : le paiement n'est possible qu'après validation (voir confirmer-paiement).
      echeanceId: sante ? null : s.paiements[0]?.id ?? null,
      validationRequise: sante,
      priseEffet: {
        delaiAttente72h: debut.getTime() > Date.now() + 1000,
        dateEstimee: debut.toISOString(),
      },
    },
    undefined,
    201
  );
}

// ─────────────────────────────────────────────────────────────────────
// POST /v1/souscriptions/:id/confirmer-paiement
//
// Le partenaire déclare avoir encaissé la prime. Rejoue exactement ce que
// fait le webhook Wave sur le parcours public (confirmerEcheance) : police,
// dates (délai 72h le cas échéant), carte, compte + SMS client, commission.
// ─────────────────────────────────────────────────────────────────────
const confirmerPaiementSchema = z.object({
  referencePaiement: z.string().min(1).max(120),
  /** Doit être STRICTEMENT égal à la prime due (aucune tolérance). */
  montantPercu: z.number().int().positive(),
  datePaiement: z.coerce.date().optional(),
});

/** Refus d'une clé qui n'est pas la clé Orange Money ; `null` si l'appel peut continuer. */
function refusSiPasCleOrange(req: PartnerRequest, res: Response): Response | null {
  if (req.partner!.canal === "orange_money") return null;
  return apiError(res, 403, "canal_api_invalide", "Cette opération exige une clé API Orange Money dédiée.");
}

/** Conditions d'un paiement Orange Money (clé dédiée, bac à sable en test, service configuré). */
function refusPaiementOrange(req: PartnerRequest, res: Response): Response | null {
  const refus = refusSiPasCleOrange(req, res);
  if (refus) return refus;
  if (req.partner!.env === "test" && !orangeMoneySandboxDisponible()) {
    return apiError(
      res,
      503,
      "orange_money_sandbox_indisponible",
      "Une clé API de test exige un bac à sable Orange Money configuré."
    );
  }
  if (!orangeMoneyDisponible()) {
    return apiError(res, 503, "orange_money_indisponible", "Orange Money n'est pas configuré sur cette application.");
  }
  return null;
}

/** Page affichée au client au retour d'Orange (le partenaire suit le statut par l'API). */
function retourOrangeUrl(): string {
  const base = (process.env.APP_PUBLIC_URL || "http://localhost:5173").replace(/\/+$/, "");
  return `${base}/?paiement=orange_money`;
}

partnerApiRouter.post(
  "/v1/souscriptions/:id/paiement-orange-money",
  requireScope("souscriptions:write"),
  withIdempotency(),
  asyncHandler(async (req: PartnerRequest, res) => {
    if (refusPaiementOrange(req, res)) return;
    const s = await souscriptionApiDuPartenaire(req);
    if (!s || !CODES_PRODUITS_API_ORANGE.includes(s.produit.code as (typeof CODES_PRODUITS_API_ORANGE)[number])) {
      return apiError(res, 404, "souscription_inconnue", "Souscription Orange Money introuvable pour ce partenaire.");
    }
    if (s.waveStatut === "confirme") {
      return apiError(res, 409, "deja_confirmee", "Cette souscription est déjà payée.");
    }
    const echeance = await prisma.paiement.findFirst({
      where: { souscriptionId: s.id, numeroEcheance: 1, estRenouvellement: false },
    });
    if (!echeance) return apiError(res, 500, "echeance_absente", "Aucune échéance à payer pour cette souscription.");
    if (echeance.statut === "paye") return apiError(res, 409, "deja_payee", "Cette échéance est déjà payée.");

    res.locals.souscriptionId = s.id;
    try {
      const paymentUrl = await ouvrirPaiementOrangeMoney({
        cible: "echeance",
        cibleId: echeance.id,
        montant: echeance.montant,
        retourUrl: retourOrangeUrl(),
      });
      return apiOk(res, { souscriptionId: s.id, paymentUrl, montant: echeance.montant });
    } catch (error) {
      if (!(error instanceof ErreurOrangeMoney)) throw error;
      return apiError(res, 502, "orange_money_erreur", error.message);
    }
  })
);

partnerApiRouter.post(
  "/v1/souscriptions/:id/confirmer-paiement",
  requireScope("souscriptions:write"),
  withIdempotency(),
  asyncHandler(async (req: PartnerRequest, res) => {
    if (req.partner!.canal === "orange_money") {
      return apiError(
        res,
        403,
        "paiement_orange_requis",
        "Cette clé est limitée au paiement Orange Money. Utilisez /paiement-orange-money."
      );
    }
    const data = confirmerPaiementSchema.parse(req.body);

    const s = await prisma.souscription.findFirst({
      where: {
        id: req.params.id,
        partenaireId: req.partner!.partenaireId,
        canalVente: "api",
        // Une clé standard ne doit pas pouvoir encaisser une vente Orange (Orange Money seulement).
        produit: filtreProduitsDuCanal(req.partner!.canal),
      },
      include: { paiements: true, produit: { select: { code: true } } },
    });
    if (!s) return apiError(res, 404, "souscription_inconnue", "Souscription introuvable pour ce partenaire.");
    res.locals.souscriptionId = s.id;

    if (s.waveStatut === "confirme") {
      return apiError(res, 409, "deja_confirmee", "Cette souscription est déjà confirmée.");
    }
    // Assurances Santé : une demande doit être validée par SIM Assurances avant tout paiement.
    if (paiementBloqueParValidation(s.validationStatut)) {
      return apiError(
        res,
        409,
        "validation_requise",
        s.validationStatut === VALIDATION_SANTE.REFUSEE
          ? "Cette demande a été refusée par SIM Assurances : aucun paiement ne peut être confirmé."
          : "Cette demande Santé est en attente de validation par SIM Assurances : le paiement ne peut être confirmé qu'après validation."
      );
    }
    if (data.montantPercu !== s.montantPrime) {
      return apiError(
        res,
        400,
        "montant_incoherent",
        `Le montant perçu (${data.montantPercu}) doit être strictement égal à la prime due (${s.montantPrime}).`
      );
    }

    const echeance = s.paiements.find((p) => p.numeroEcheance === 1);
    if (!echeance) {
      return apiError(res, 500, "echeance_absente", "Aucune échéance à confirmer sur cette souscription.");
    }

    const waveTransactionId = `API-${data.referencePaiement}`;
    await prisma.souscription.update({
      where: { id: s.id },
      data: { referencePaiementPartenaire: data.referencePaiement },
    });
    await prisma.paiement.update({
      where: { id: echeance.id },
      data: { waveTransactionId },
    });

    await confirmerEcheance({ ...echeance, waveTransactionId });

    const apres = await prisma.souscription.findUniqueOrThrow({
      where: { id: s.id },
      select: {
        waveStatut: true,
        numeroPolice: true,
        dateDebut: true,
        dateFin: true,
        montantAReverser: true,
      },
    });

    const apiKeyId = req.partner!.apiKeyId;
    await emettreWebhook(apiKeyId, "paiement.recu", {
      souscriptionId: s.id,
      referencePaiement: data.referencePaiement,
      montant: data.montantPercu,
    }).catch((e) => console.error("[partnerWebhook] paiement.recu", e));
    if (apres.waveStatut === "confirme") {
      await emettreWebhook(apiKeyId, "souscription.confirmee", {
        souscriptionId: s.id,
        produit: s.produit.code,
        numeroPolice: apres.numeroPolice,
        dateDebut: apres.dateDebut,
        dateFin: apres.dateFin,
        montantAReverser: apres.montantAReverser,
      }).catch((e) => console.error("[partnerWebhook] souscription.confirmee", e));
      await emettreWebhook(apiKeyId, "contrat.disponible", {
        souscriptionId: s.id,
        numeroPolice: apres.numeroPolice,
        ...liensDocuments(s.id, s.produit.code),
      }).catch((e) => console.error("[partnerWebhook] contrat.disponible", e));
    }

    apiOk(res, {
      id: s.id,
      statut: apres.waveStatut === "confirme" ? "confirmee" : "en_attente_confirmation",
      numeroPolice: apres.numeroPolice,
      dateDebut: apres.dateDebut,
      dateFin: apres.dateFin,
      montantAReverser: apres.montantAReverser,
      documents: apres.waveStatut === "confirme" ? liensDocuments(s.id, s.produit.code) : null,
    });
  })
);

// ─────────────────────────────────────────────────────────────────────
// Renouvellement par l'API (2026-11-24)
//
//   GET  /v1/souscriptions/:id/renouvellement                         — offre (formules, montants, commission)
//   POST /v1/souscriptions/:id/renouvellement                         — lance { modePaiement, formule? }
//   POST /v1/souscriptions/:id/renouvellement/:renouvellementId/confirmer
//
// Deux modes de paiement :
//  - "peya_pay"   : le client paie SIM avec Peya pay. Le lancement envoie un code par SMS au client ;
//                   la confirmation { code } débite son compte. SIM doit alors au partenaire sa
//                   commission (20 % de la prime nette).
//  - "partenaire" : le partenaire encaisse lui-même, puis confirme { referencePaiement, montantPercu },
//                   comme à la souscription ; il reverse à SIM la prime moins sa commission (20 %).
// Les règles sont celles de l'espace client : mêmes formules et mêmes montants
// (services/renouvellementFormule.ts), même confirmation (services/paiementWave.ts::confirmerEcheance :
// police, dates, carte NOVELIA, facture, SMS).
// ─────────────────────────────────────────────────────────────────────
const TAUX_COMMISSION_RENOUVELLEMENT_API = 0.2;

type SouscriptionRenouvelable = Parameters<typeof optionsRenouvellement>[0] & {
  id: string;
  waveStatut: string | null;
  telephone: string;
  numeroPolice: string | null;
  dateFin: Date | null;
};

async function souscriptionApiDuPartenaire(req: PartnerRequest) {
  return prisma.souscription.findFirst({
    where: {
      id: req.params.id,
      partenaireId: req.partner!.partenaireId,
      canalVente: "api",
      produit: filtreProduitsDuCanal(req.partner!.canal),
    },
    include: { produit: { select: { code: true } } },
  });
}

/** Raison pour laquelle le contrat ne se renouvelle pas par l'API ; `null` s'il le peut. */
function motifNonRenouvelable(s: SouscriptionRenouvelable): string | null {
  if (s.waveStatut !== "confirme" || !s.numeroPolice) return "Cette souscription n'est pas encore confirmée.";
  // Produits Orange : jamais par Peya pay ni par encaissement partenaire — voir la route renouvellement-orange-money.
  if (!produitAChoixDeFormule(s.produit.code) || estProduitOrange(s.produit.code)) return "Ce produit ne se renouvelle pas par l'API.";
  return null;
}

/** Formules proposées, avec montant, prime nette, commission (20 %) et montant à reverser si le partenaire encaisse. */
async function offreRenouvellementApi(s: SouscriptionRenouvelable) {
  const { options, formuleActuelle } = await optionsRenouvellement(s);
  const tarifs = await prisma.tarifProduit.findMany({ where: { produitId: s.produitId } });
  return {
    formuleActuelle,
    options: options.map((o) => {
      const t = tarifs.find((x) => x.libelleVariante === o.formule);
      // Part nette du barème, appliquée au montant de l'option (qui compte déjà les périodes).
      const primeNette = t && t.prime > 0 ? Math.round((o.montant * (t.primeHT ?? t.prime)) / t.prime) : o.montant;
      const commission = Math.round(primeNette * TAUX_COMMISSION_RENOUVELLEMENT_API);
      return {
        formule: o.formule,
        libelle: o.libelle,
        details: o.details,
        montant: o.montant,
        primeNette,
        commission,
        montantAReverserSiEncaisseParPartenaire: o.montant - commission,
      };
    }),
  };
}

/** Échéance de renouvellement API encore impayée (une seule à la fois par souscription). */
function renouvellementApiEnAttente(souscriptionId: string) {
  return prisma.paiement.findFirst({
    where: { souscriptionId, estRenouvellement: true, modePaiementApi: { not: null }, statut: "en_attente" },
    orderBy: { createdAt: "desc" },
  });
}

function vueRenouvellement(p: {
  id: string;
  modePaiementApi: string | null;
  formuleRenouvellement: string | null;
  montant: number;
  commissionApi: number | null;
  montantAReverser: number | null;
  statut: string;
  createdAt: Date;
}) {
  return {
    renouvellementId: p.id,
    modePaiement: p.modePaiementApi,
    formule: p.formuleRenouvellement,
    montant: p.montant,
    commission: p.commissionApi,
    // Mode "partenaire" : à reverser à SIM. Mode "peya_pay" : null (SIM doit la commission au partenaire).
    montantAReverser: p.montantAReverser,
    statut: p.statut === "paye" ? "payee" : "en_attente",
    creeLe: p.createdAt,
  };
}

partnerApiRouter.get(
  "/v1/souscriptions/:id/renouvellement",
  requireScope("souscriptions:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const s = await souscriptionApiDuPartenaire(req);
    if (!s) return apiError(res, 404, "souscription_inconnue", "Souscription introuvable pour ce partenaire.");
    res.locals.souscriptionId = s.id;
    const enCours = await renouvellementApiEnAttente(s.id);
    if (req.partner!.canal === "orange_money") {
      const produit = await prisma.produit.findUniqueOrThrow({ where: { id: s.produitId }, select: { code: true, libelle: true } });
      return apiOk(res, {
        souscriptionId: s.id,
        produit: s.produit.code,
        numeroPolice: s.numeroPolice,
        dateFin: s.dateFin,
        modesPaiement: ["orange_money"],
        ...(await offreRenouvellementOrange({ ...s, produit })),
        renouvellementEnCours: enCours ? vueRenouvellement(enCours) : null,
      });
    }
    const motif = motifNonRenouvelable(s);
    apiOk(res, {
      souscriptionId: s.id,
      produit: s.produit.code,
      numeroPolice: s.numeroPolice,
      dateFin: s.dateFin,
      renouvelable: !motif,
      motif,
      modesPaiement: [...(djoganaDisponible() ? ["peya_pay"] : []), "partenaire"],
      tauxCommission: TAUX_COMMISSION_RENOUVELLEMENT_API,
      ...(motif ? { formuleActuelle: null, options: [] } : await offreRenouvellementApi(s)),
      renouvellementEnCours: enCours ? vueRenouvellement(enCours) : null,
    });
  })
);

const lancerRenouvellementSchema = z.object({
  modePaiement: z.enum(["peya_pay", "partenaire"]),
  /** Formule de la prochaine période ; absente = formule actuelle. */
  formule: z.string().trim().min(1).max(40).optional(),
});

partnerApiRouter.post(
  "/v1/souscriptions/:id/renouvellement",
  requireScope("souscriptions:write"),
  withIdempotency(),
  asyncHandler(async (req: PartnerRequest, res) => {
    const data = lancerRenouvellementSchema.parse(req.body ?? {});
    const s = await souscriptionApiDuPartenaire(req);
    if (!s) return apiError(res, 404, "souscription_inconnue", "Souscription introuvable pour ce partenaire.");
    res.locals.souscriptionId = s.id;
    const motif = motifNonRenouvelable(s);
    if (motif) return apiError(res, 409, "non_renouvelable", motif);

    const offre = await offreRenouvellementApi(s);
    const formuleCible = data.formule ?? offre.formuleActuelle;
    const choix = offre.options.find((o) => o.formule === formuleCible);
    if (!choix) {
      return apiError(
        res,
        400,
        "formule_inconnue",
        `Formule attendue pour ce produit : ${offre.options.map((o) => `« ${o.formule} »`).join(" ou ")}.`
      );
    }

    // Peya pay : le client doit avoir un compte, vérifié AVANT de créer l'échéance.
    if (data.modePaiement === "peya_pay") {
      if (!djoganaDisponible()) {
        return apiError(res, 503, "peya_pay_indisponible", "Peya pay n'est pas disponible pour le moment.");
      }
      try {
        const compte = await rechercherPayeurDjogana(s.telephone);
        if (compte.compte === null) {
          return apiError(
            res,
            409,
            "compte_peya_pay_absent",
            `Aucun compte Peya pay pour le numéro du client (${compte.gsm}) : il doit d'abord en créer un, ou le partenaire encaisse lui-même (modePaiement « partenaire »).`
          );
        }
      } catch (e) {
        return apiError(res, 502, "peya_pay_erreur", `Peya pay indisponible : ${e instanceof Error ? e.message : "erreur inconnue"}`);
      }
    }

    // Une seule demande en cours : une échéance API impayée est remplacée par la nouvelle — jamais
    // une échéance déjà débitée chez Peya pay (djoganaTransactionId), qui garde la trace du débit.
    await prisma.paiement.deleteMany({
      where: {
        souscriptionId: s.id,
        estRenouvellement: true,
        modePaiementApi: { not: null },
        statut: { not: "paye" },
        djoganaTransactionId: null,
      },
    });
    const dernier = await prisma.paiement.findFirst({ where: { souscriptionId: s.id }, orderBy: { numeroEcheance: "desc" } });
    const p = await prisma.paiement.create({
      data: {
        souscriptionId: s.id,
        numeroEcheance: (dernier?.numeroEcheance ?? 0) + 1,
        montant: choix.montant,
        dateEcheance: new Date(),
        estRenouvellement: true,
        formuleRenouvellement: data.formule ?? null,
        modePaiementApi: data.modePaiement,
        commissionApi: choix.commission,
        montantAReverser: data.modePaiement === "partenaire" ? choix.montantAReverserSiEncaisseParPartenaire : null,
      },
    });

    if (data.modePaiement === "peya_pay") {
      try {
        await envoyerOtpDjogana(s.telephone);
      } catch (e) {
        await prisma.paiement.delete({ where: { id: p.id } });
        return apiError(res, 502, "peya_pay_erreur", `Peya pay n'a pas pu envoyer le code : ${e instanceof Error ? e.message : "erreur inconnue"}`);
      }
    }

    const confirmerUrl = `/api/partner/v1/souscriptions/${s.id}/renouvellement/${p.id}/confirmer`;
    apiOk(res, {
      ...vueRenouvellement(p),
      souscriptionId: s.id,
      formule: formuleCible,
      primeNette: choix.primeNette,
      confirmerUrl,
      etapeSuivante:
        data.modePaiement === "peya_pay"
          ? "Le client a reçu un code Peya pay par SMS : envoyez-le à confirmerUrl dans { code }."
          : "Encaissez la prime, puis envoyez { referencePaiement, montantPercu } à confirmerUrl.",
    }, undefined, 201);
  })
);

const confirmerRenouvellementSchema = z.object({
  /** Mode « peya_pay » : code reçu par SMS par le client. */
  code: z.string().trim().min(3).max(10).optional(),
  /** Mode « partenaire » : référence de votre encaissement et montant perçu (= montant exact). */
  referencePaiement: z.string().trim().min(1).max(120).optional(),
  montantPercu: z.number().int().positive().optional(),
});

partnerApiRouter.post(
  "/v1/souscriptions/:id/renouvellement/:renouvellementId/confirmer",
  requireScope("souscriptions:write"),
  withIdempotency(),
  asyncHandler(async (req: PartnerRequest, res) => {
    // Sinon la clé Orange pourrait déclarer elle-même un encaissement, donc renouveler sans Orange Money.
    if (req.partner!.canal === "orange_money") {
      return apiError(
        res,
        403,
        "paiement_orange_requis",
        "Cette clé est limitée au paiement Orange Money. Utilisez /renouvellement-orange-money."
      );
    }
    const data = confirmerRenouvellementSchema.parse(req.body ?? {});
    const s = await souscriptionApiDuPartenaire(req);
    if (!s) return apiError(res, 404, "souscription_inconnue", "Souscription introuvable pour ce partenaire.");
    res.locals.souscriptionId = s.id;
    const p = await prisma.paiement.findFirst({
      where: { id: req.params.renouvellementId, souscriptionId: s.id, estRenouvellement: true, modePaiementApi: { not: null } },
    });
    if (!p) return apiError(res, 404, "renouvellement_inconnu", "Renouvellement introuvable pour cette souscription.");

    if (p.statut !== "paye") {
      if (p.modePaiementApi === "peya_pay") {
        if (!data.code) return apiError(res, 400, "code_requis", "Indiquez le code Peya pay reçu par le client (champ « code »).");
        try {
          const otp = await validerOtpDjogana(s.telephone, data.code);
          if (!otp.valide) return apiError(res, 400, "code_invalide", otp.message || "Code Peya pay invalide.");
          const debit = await creerPaiementDjogana(s.telephone, p.montant, p.id);
          if (!debit.reussi) return apiError(res, 402, "paiement_refuse", debit.message || "Paiement Peya pay refusé.");
          await prisma.paiement.update({ where: { id: p.id }, data: { djoganaTransactionId: debit.transactionId } });
        } catch (e) {
          return apiError(res, 502, "peya_pay_erreur", `Peya pay indisponible : ${e instanceof Error ? e.message : "erreur inconnue"}`);
        }
        await confirmerEcheance(p);
      } else {
        if (!data.referencePaiement || data.montantPercu === undefined) {
          return apiError(res, 400, "champs_requis", "Indiquez « referencePaiement » et « montantPercu ».");
        }
        if (data.montantPercu !== p.montant) {
          return apiError(
            res,
            400,
            "montant_incoherent",
            `Le montant perçu (${data.montantPercu}) doit être strictement égal au montant du renouvellement (${p.montant}).`
          );
        }
        const waveTransactionId = `API-REN-${data.referencePaiement}`;
        await prisma.paiement.update({
          where: { id: p.id },
          data: { referencePaiementPartenaire: data.referencePaiement, waveTransactionId },
        });
        await confirmerEcheance({ ...p, waveTransactionId });
      }

      const apresP = await prisma.paiement.findUniqueOrThrow({ where: { id: p.id } });
      const apresS = await prisma.souscription.findUniqueOrThrow({
        where: { id: s.id },
        select: { numeroPolice: true, dateFin: true },
      });
      const apiKeyId = req.partner!.apiKeyId;
      const evenement = {
        souscriptionId: s.id,
        renouvellementId: p.id,
        type: "renouvellement",
        modePaiement: p.modePaiementApi,
        montant: p.montant,
        commission: p.commissionApi,
        montantAReverser: p.montantAReverser,
        referencePaiement: apresP.referencePaiementPartenaire,
      };
      await emettreWebhook(apiKeyId, "paiement.recu", evenement).catch((e) => console.error("[partnerWebhook] paiement.recu", e));
      if (apresP.statut === "paye") {
        await emettreWebhook(apiKeyId, "souscription.renouvelee", {
          ...evenement,
          numeroPolice: apresS.numeroPolice,
          dateFin: apresS.dateFin,
        }).catch((e) => console.error("[partnerWebhook] souscription.renouvelee", e));
        await emettreWebhook(apiKeyId, "contrat.disponible", {
          souscriptionId: s.id,
          numeroPolice: apresS.numeroPolice,
          ...liensDocuments(s.id, s.produit.code),
        }).catch((e) => console.error("[partnerWebhook] contrat.disponible", e));
      }
    }

    // Réponse (aussi pour un renouvellement déjà payé : appel rejoué).
    const finalP = await prisma.paiement.findUniqueOrThrow({ where: { id: p.id } });
    const finalS = await prisma.souscription.findUniqueOrThrow({
      where: { id: s.id },
      select: { numeroPolice: true, dateFin: true },
    });
    apiOk(res, {
      ...vueRenouvellement(finalP),
      souscriptionId: s.id,
      statut: finalP.statut === "paye" ? "renouvelee" : "en_attente",
      numeroPolice: finalS.numeroPolice,
      dateFin: finalS.dateFin,
      numeroFacture: finalP.numeroFacture,
      documents: finalP.statut === "paye" ? liensDocuments(s.id, s.produit.code) : null,
    });
  })
);

// ─────────────────────────────────────────────────────────────────────
// Renouvellement sur la clé Orange Money (2026-12-07)
//
//   POST /v1/renouvellement/contrats                         — { telephone } → contrats du client
//   POST /v1/souscriptions/:id/renouvellement-orange-money   — { formule? } → lien de paiement
//   GET  /v1/souscriptions/:id/renouvellement/:renouvellementId — suivi du paiement
//
// Le téléphone passe dans le corps (POST) et jamais dans l'adresse, pour ne pas rester dans les journaux.
// ─────────────────────────────────────────────────────────────────────
const contratsDuTelephoneSchema = z.object({
  telephone: z
    .string()
    .trim()
    .max(30)
    .refine((t) => normaliserTelephone(t).length >= 8, "Numéro de téléphone invalide"),
});

partnerApiRouter.post(
  "/v1/renouvellement/contrats",
  requireScope("souscriptions:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    if (refusSiPasCleOrange(req, res)) return;
    const parsed = contratsDuTelephoneSchema.safeParse(req.body ?? {});
    if (!parsed.success) return apiError(res, 400, "telephone_invalide", "Indiquez le numéro de téléphone du client (champ « telephone »).");
    apiOk(res, { contrats: await contratsOrangeDuTelephone(req.partner!.partenaireId, parsed.data.telephone) });
  })
);

const renouvellementOrangeSchema = z.object({
  /** Durée choisie (Incendie) ; absente = reconduction à l'identique. */
  formule: z.string().trim().min(1).max(40).optional(),
});

partnerApiRouter.post(
  "/v1/souscriptions/:id/renouvellement-orange-money",
  requireScope("souscriptions:write"),
  withIdempotency(),
  asyncHandler(async (req: PartnerRequest, res) => {
    if (refusPaiementOrange(req, res)) return;
    const data = renouvellementOrangeSchema.parse(req.body ?? {});
    const s = await souscriptionApiDuPartenaire(req);
    if (!s) return apiError(res, 404, "souscription_inconnue", "Souscription Orange Money introuvable pour ce partenaire.");
    res.locals.souscriptionId = s.id;
    const produit = await prisma.produit.findUniqueOrThrow({ where: { id: s.produitId }, select: { code: true, libelle: true } });
    const lancement = await lancerRenouvellementOrange({ ...s, produit }, data.formule, retourOrangeUrl());
    if (!lancement.ok) return apiError(res, lancement.statut, lancement.code, lancement.message);
    return apiOk(res, {
      renouvellementId: lancement.renouvellementId,
      souscriptionId: s.id,
      numeroPolice: s.numeroPolice,
      formule: lancement.formule,
      duree: lancement.duree,
      montant: lancement.montant,
      statut: "en_attente",
      paymentUrl: lancement.paymentUrl,
      statutUrl: `/api/partner/v1/souscriptions/${s.id}/renouvellement/${lancement.renouvellementId}`,
    }, undefined, 201);
  })
);

partnerApiRouter.get(
  "/v1/souscriptions/:id/renouvellement/:renouvellementId",
  requireScope("souscriptions:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    if (refusSiPasCleOrange(req, res)) return;
    const s = await souscriptionApiDuPartenaire(req);
    if (!s) return apiError(res, 404, "souscription_inconnue", "Souscription introuvable pour ce partenaire.");
    res.locals.souscriptionId = s.id;
    const recherche = {
      where: { id: req.params.renouvellementId, souscriptionId: s.id, estRenouvellement: true, modePaiementApi: "orange_money" },
    };
    let p = await prisma.paiement.findFirst(recherche);
    if (!p) return apiError(res, 404, "renouvellement_inconnu", "Renouvellement introuvable pour cette souscription.");
    if (p.statut !== "paye") {
      // Filet si la notification d'Orange n'est pas arrivée.
      await synchroniserOrangeMoneyPour("echeance", p.id);
      p = (await prisma.paiement.findFirst(recherche)) ?? p;
    }
    const apres = await prisma.souscription.findUniqueOrThrow({ where: { id: s.id }, select: { numeroPolice: true, dateFin: true } });
    apiOk(res, {
      ...vueRenouvellement(p),
      souscriptionId: s.id,
      statut: p.statut === "paye" ? "renouvelee" : "en_attente",
      numeroPolice: apres.numeroPolice,
      dateFin: apres.dateFin,
      numeroFacture: p.numeroFacture,
      documents: p.statut === "paye" ? liensDocuments(s.id, s.produit.code) : null,
    });
  })
);

// ─────────────────────────────────────────────────────────────────────
// Lecture des souscriptions du partenaire (canal API uniquement)
// ─────────────────────────────────────────────────────────────────────

type StatutPublic = "en_attente_validation" | "refusee" | "en_attente_confirmation" | "confirmee" | "echouee";

/** État exposé côté partenaire, dérivé de `waveStatut` et (Assurances Santé) de `validationStatut`. */
function statutPublic(waveStatut: string | null, validationStatut: string | null): StatutPublic {
  if (waveStatut === "confirme") return "confirmee";
  if (validationStatut === VALIDATION_SANTE.REFUSEE) return "refusee";
  if (validationStatut === VALIDATION_SANTE.EN_ATTENTE) return "en_attente_validation";
  if (waveStatut === "echoue") return "echouee";
  return "en_attente_confirmation";
}

type LigneSouscription = {
  id: string;
  produitId: string;
  cycleFacturation: string | null;
  waveStatut: string | null;
  validationStatut: string | null;
  nom: string | null;
  prenom: string | null;
  telephone: string;
  montantPrime: number;
  montantCommissionApi: number | null;
  montantAReverser: number | null;
  numeroPolice: string | null;
  dateDebut: Date | null;
  dateFin: Date | null;
  referencePaiementPartenaire: string | null;
  createdAt: Date;
  produit: { code: string; libelle: string };
};

function vueSouscription(s: LigneSouscription) {
  return {
    id: s.id,
    produit: s.produit.code,
    produitLibelle: s.produit.libelle,
    formule: s.cycleFacturation,
    statut: statutPublic(s.waveStatut, s.validationStatut),
    nom: s.nom,
    prenom: s.prenom,
    telephone: s.telephone,
    montantPrime: s.montantPrime,
    montantCommissionApi: s.montantCommissionApi,
    montantAReverser: s.montantAReverser,
    numeroPolice: s.numeroPolice,
    dateDebut: s.dateDebut,
    dateFin: s.dateFin,
    referencePaiementPartenaire: s.referencePaiementPartenaire,
    createdAt: s.createdAt,
  };
}

const listeSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).optional(),
  statut: z.enum(["en_attente_validation", "refusee", "en_attente_confirmation", "confirmee", "echouee"]).optional(),
  produit: z.string().min(1).optional(),
  depuis: z.coerce.date().optional(),
});

/** Filtre Prisma d'un statut public : `waveStatut` + (Assurances Santé) `validationStatut`. */
function filtreStatutPublic(statut: StatutPublic): Prisma.SouscriptionWhereInput {
  switch (statut) {
    case "confirmee":
      return { waveStatut: "confirme" };
    case "en_attente_validation":
      return { waveStatut: { not: "confirme" }, validationStatut: VALIDATION_SANTE.EN_ATTENTE };
    case "refusee":
      return { waveStatut: { not: "confirme" }, validationStatut: VALIDATION_SANTE.REFUSEE };
    case "echouee":
      return { waveStatut: "echoue", NOT: { validationStatut: { in: [VALIDATION_SANTE.EN_ATTENTE, VALIDATION_SANTE.REFUSEE] } } };
    case "en_attente_confirmation":
      return {
        waveStatut: "en_attente",
        OR: [{ validationStatut: null }, { validationStatut: VALIDATION_SANTE.VALIDEE }],
      };
  }
}

partnerApiRouter.get(
  "/v1/souscriptions",
  requireScope("souscriptions:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const q = listeSchema.parse(req.query);

    let produitId: string | undefined;
    if (q.produit) {
      const resol = await resoudreProduitPourPartenaire(req.partner!.partenaireId, q.produit, req.partner!.canal);
      if (!resol.ok) return erreurResolution(res, resol.raison);
      produitId = resol.produit.id;
    }

    const where: Prisma.SouscriptionWhereInput = {
      partenaireId: req.partner!.partenaireId,
      canalVente: "api",
      produit: filtreProduitsDuCanal(req.partner!.canal),
    };
    if (produitId) where.produitId = produitId;
    if (q.statut) Object.assign(where, filtreStatutPublic(q.statut));
    if (q.depuis) where.createdAt = { gte: q.depuis };

    const lignes = await prisma.souscription.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      include: { produit: { select: { code: true, libelle: true } } },
    });

    const page = lignes.slice(0, q.limit);
    const nextCursor = lignes.length > q.limit ? page[page.length - 1]?.id ?? null : null;

    apiOk(res, page.map(vueSouscription), { limit: q.limit, nextCursor });
  })
);

partnerApiRouter.get(
  "/v1/souscriptions/:id",
  requireScope("souscriptions:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const s = await prisma.souscription.findFirst({
      where: {
        id: req.params.id,
        partenaireId: req.partner!.partenaireId,
        canalVente: "api",
        produit: filtreProduitsDuCanal(req.partner!.canal),
      },
      include: {
        produit: { select: { code: true, libelle: true } },
        documents: { select: { type: true, createdAt: true } },
      },
    });
    if (!s) return apiError(res, 404, "souscription_inconnue", "Souscription introuvable pour ce partenaire.");

    apiOk(res, {
      ...vueSouscription(s),
      capitalGaranti: s.capitalGaranti,
      // Assurances Santé : null pour les autres produits ; le motif de refus reste interne.
      validationStatut: s.validationStatut,
      nombrePeriodes: s.nombrePeriodes,
      sexe: s.sexe,
      dateNaissance: s.dateNaissance,
      garanties: s.donneesSpecifiques ?? null,
      ...(estProduitOrange(s.produit.code)
        ? {
            dureeContrat: dureeContratOrangeAffichee(
              s.produit.code,
              (s.donneesSpecifiques as { profession?: unknown } | null)?.profession,
              dureeIncendieOrangeMois(s.donneesSpecifiques)
            ),
          }
        : {}),
      documents: s.documents.map((d) => ({ type: d.type, depuisLe: d.createdAt })),
      // Carte, contrat et facture à télécharger — seulement une fois la souscription confirmée.
      telechargements: s.waveStatut === "confirme" ? liensDocuments(s.id, s.produit.code) : null,
    });
  })
);

partnerApiRouter.get(
  "/v1/souscriptions/:id/evenements",
  requireScope("souscriptions:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const s = await prisma.souscription.findFirst({
      where: {
        id: req.params.id,
        partenaireId: req.partner!.partenaireId,
        canalVente: "api",
        produit: filtreProduitsDuCanal(req.partner!.canal),
      },
      include: { paiements: { orderBy: { numeroEcheance: "asc" } } },
    });
    if (!s) return apiError(res, 404, "souscription_inconnue", "Souscription introuvable pour ce partenaire.");

    const evenements: { type: string; date: Date; reference?: string | null }[] = [
      { type: "creee", date: s.createdAt },
    ];
    for (const p of s.paiements) {
      if (p.statut === "paye" && p.datePaiement) {
        evenements.push({
          type: p.estRenouvellement ? "renouvellement_confirme" : "paiement_confirme",
          date: p.datePaiement,
          reference: p.waveTransactionId,
        });
      }
    }
    if (s.dateDebut) evenements.push({ type: "couverture_debut", date: s.dateDebut });
    if (s.renouveleAt) evenements.push({ type: "renouvelee", date: s.renouveleAt });

    evenements.sort((a, b) => a.date.getTime() - b.date.getTime());
    apiOk(res, evenements);
  })
);

// ─────────────────────────────────────────────────────────────────────
// Documents
// ─────────────────────────────────────────────────────────────────────

partnerApiRouter.get(
  "/v1/souscriptions/:id/carte.png",
  requireScope("documents:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const s = await prisma.souscription.findFirst({
      where: {
        id: req.params.id,
        partenaireId: req.partner!.partenaireId,
        canalVente: "api",
        produit: filtreProduitsDuCanal(req.partner!.canal),
      },
      select: { id: true, waveStatut: true, numeroPolice: true, produit: { select: { code: true } } },
    });
    if (!s) return apiError(res, 404, "souscription_inconnue", "Souscription introuvable pour ce partenaire.");

    // API standard (2026-12-03), même règle que dans l'application : jamais la carte du système à la
    // place de celle de NOVELIA. L'API Orange Money garde son comportement.
    if (
      req.partner!.canal !== "orange_money" &&
      s.waveStatut === "confirme" &&
      noveliaConfigure() &&
      produitAvecCarteNovelia(s.produit.code)
    ) {
      const bordereau = await bordereauEmis(s.id);
      if (!bordereau) {
        return apiError(
          res,
          409,
          "carte_novelia_en_attente",
          estProduitOrange(s.produit.code)
            ? "La carte de prise en charge est en cours d'émission par NOVELIA. Réessayez plus tard : l'assuré n'est pas prévenu par SMS."
            : "La carte de prise en charge est en cours d'émission par NOVELIA. Réessayez plus tard ; l'assuré est prévenu par SMS si elle est émise avec retard."
        );
      }
      const fichier = await telechargerFichierCarte(bordereau);
      if (!fichier || !["pdf", "png", "jpg"].includes(fichier.extension)) {
        return apiError(res, 502, "carte_novelia_indisponible", "NOVELIA est momentanément indisponible. Réessayez dans quelques minutes.");
      }
      res.setHeader("Content-Type", fichier.type);
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="carte-${(s.numeroPolice || "sim").replace(/[^a-zA-Z0-9-_]+/g, "-")}.${fichier.extension}"`
      );
      res.setHeader("Cache-Control", "private, no-store");
      return res.send(fichier.contenu);
    }

    try {
      const { png, matricule } = await renderCartePngGenerique(s.id);
      res.setHeader("Content-Type", "image/png");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="carte-${(matricule || "sim").replace(/[^a-zA-Z0-9-_]+/g, "-")}.png"`
      );
      res.send(png);
    } catch (e) {
      if (e instanceof CarteIndisponibleError) return apiError(res, e.status, e.code, e.message);
      throw e;
    }
  })
);

/** Route qui confirme le paiement selon la clé : la clé Orange ne peut pas utiliser confirmer-paiement. */
function routeDePaiement(req: PartnerRequest): string {
  return `POST /v1/souscriptions/:id/${req.partner!.canal === "orange_money" ? "paiement-orange-money" : "confirmer-paiement"}`;
}

/**
 * Contrat PDF — même document que celui de l'espace admin / client, construit côté serveur à partir de
 * la base seule (routes/contrats.ts::genererPdfContrat). Disponible dès que la souscription est confirmée.
 */
partnerApiRouter.get(
  "/v1/souscriptions/:id/contrat.pdf",
  requireScope("documents:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const s = await prisma.souscription.findFirst({
      where: {
        id: req.params.id,
        partenaireId: req.partner!.partenaireId,
        canalVente: "api",
        produit: filtreProduitsDuCanal(req.partner!.canal),
      },
      select: { id: true, waveStatut: true, produit: { select: { code: true } } },
    });
    if (!s) return apiError(res, 404, "souscription_inconnue", "Souscription introuvable pour ce partenaire.");
    if (s.waveStatut !== "confirme") {
      return apiError(res, 409, "souscription_non_confirmee", `Le contrat est disponible après la confirmation du paiement (${routeDePaiement(req)}).`);
    }
    const type = typeContratDuProduit(s.produit.code);
    const resultat = type ? await genererPdfContrat(type, s.id) : null;
    if (!resultat) return apiError(res, 404, "contrat_indisponible", "Contrat introuvable pour cette souscription.");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${resultat.nomFichier}"`);
    res.send(resultat.pdf);
  })
);

/** Paiements confirmés d'une souscription API du partenaire, numérotés (factures émises au besoin). */
async function facturesDeLaSouscription(souscriptionId: string) {
  // Paiements confirmés sans numéro (antérieurs à la facturation) : numérotés à la première consultation,
  // comme dans l'espace client (routes/factures.ts).
  const sansNumero = await prisma.paiement.findMany({
    where: { souscriptionId, statut: "paye", numeroFacture: null },
    orderBy: { datePaiement: "asc" },
    select: { id: true },
  });
  for (const { id } of sansNumero) await emettreFacture(id, { rattrapage: true });
  return prisma.paiement.findMany({
    where: { souscriptionId, statut: "paye", numeroFacture: { not: null } },
    orderBy: [{ datePaiement: "desc" }, { numeroEcheance: "desc" }],
    select: { id: true, numeroFacture: true, datePaiement: true, montant: true, estRenouvellement: true, periodeDebut: true, periodeFin: true },
  });
}

/** Liste des factures d'une souscription (une par paiement confirmé : souscription puis chaque renouvellement). */
partnerApiRouter.get(
  "/v1/souscriptions/:id/factures",
  requireScope("documents:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const s = await prisma.souscription.findFirst({
      where: {
        id: req.params.id,
        partenaireId: req.partner!.partenaireId,
        canalVente: "api",
        produit: filtreProduitsDuCanal(req.partner!.canal),
      },
      select: { id: true },
    });
    if (!s) return apiError(res, 404, "souscription_inconnue", "Souscription introuvable pour ce partenaire.");
    const factures = await facturesDeLaSouscription(s.id);
    apiOk(
      res,
      factures.map((f) => ({
        paiementId: f.id,
        numeroFacture: f.numeroFacture,
        datePaiement: f.datePaiement,
        montant: f.montant,
        estRenouvellement: f.estRenouvellement,
        periodeDebut: f.periodeDebut,
        periodeFin: f.periodeFin,
        url: `/api/partner/v1/souscriptions/${s.id}/facture.pdf?paiementId=${f.id}`,
      })),
      { total: factures.length }
    );
  })
);

/**
 * Facture PDF — la plus récente par défaut, ou celle d'un paiement précis (`?paiementId=`). Même document
 * que l'espace client (services/facture.ts + factureHtml.ts).
 */
partnerApiRouter.get(
  "/v1/souscriptions/:id/facture.pdf",
  requireScope("documents:read"),
  asyncHandler(async (req: PartnerRequest, res) => {
    const paiementId = typeof req.query.paiementId === "string" ? req.query.paiementId : undefined;
    const s = await prisma.souscription.findFirst({
      where: {
        id: req.params.id,
        partenaireId: req.partner!.partenaireId,
        canalVente: "api",
        produit: filtreProduitsDuCanal(req.partner!.canal),
      },
      select: { id: true },
    });
    if (!s) return apiError(res, 404, "souscription_inconnue", "Souscription introuvable pour ce partenaire.");
    const factures = await facturesDeLaSouscription(s.id);
    if (factures.length === 0) {
      return apiError(res, 409, "souscription_non_confirmee", `La facture est émise après la confirmation du paiement (${routeDePaiement(req)}).`);
    }
    // Un paiementId d'une autre souscription est refusé comme inconnu : ne pas révéler quels identifiants existent.
    const cible = paiementId ? factures.find((f) => f.id === paiementId) : factures[0];
    if (!cible) return apiError(res, 404, "facture_inconnue", "Aucune facture pour ce paiement sur cette souscription.");
    const donnees = await chargerDonneesFacture(cible.id);
    if (!donnees) return apiError(res, 404, "facture_inconnue", "Facture indisponible pour ce paiement.");
    const pdf = await htmlToPdf(renderFactureHtml(donnees));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${donnees.numeroFacture}.pdf"`);
    res.send(pdf);
  })
);
