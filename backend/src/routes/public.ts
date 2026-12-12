import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { prisma } from "../db.js";
import { asyncHandler } from "../util.js";
import {
  initiateWavePayment,
  newFormulaireToken,
  numeroPoliceIncendieSynthetique,
  genererMotDePasseClient,
  lienClientRelax,
  messageClientRelax,
  sendSMS,
  messageIncendie,
  lienFormulaire,
  messageAccidentEchec,
} from "../services/notify.js";
import { notifyPartenaire } from "../services/notifications.js";
import { verifyWaveSignature, type RawBodyRequest } from "../security.js";
import { confirmerAccident, verifierPaiementAccident } from "../services/accident.js";
import { refFactureDisponible, MAX_USAGES_REF_FACTURE } from "../services/incendie.js";
import { confirmerEcheance, verifierPaiementEcheance } from "../services/paiementWave.js";
import {
  rechercherPayeurDjogana,
  envoyerOtpDjogana,
  validerOtpDjogana,
  creerPaiementDjogana,
  numeroLocal,
  djoganaDisponible,
  MESSAGE_DJOGANA_INDISPONIBLE,
} from "../services/djogana.js";
import { orangeMoneyDisponible, MESSAGE_ORANGE_MONEY_INDISPONIBLE } from "../services/orangeMoney.js";
import {
  appliquerStatutOrangeMoney,
  ErreurOrangeMoney,
  ouvrirPaiementOrangeMoney,
  synchroniserOrangeMoneyPour,
  synchroniserTentativeOrangeMoney,
  urlDuSite,
  urlEchecDepuisRetour,
} from "../services/paiementOrangeMoney.js";
import {
  parseFormuleRelaxAccidentsGenerale,
  formuleRelaxAccidentsGenerale,
  surchargeMoyenDeplacementRelaxAccidentsGenerale,
  surchargeMoyenDeplacementDetailRelaxAccidentsGenerale,
} from "../services/relaxAccidentsGenerale.js";
import { calculerSecurpro, messageCapitalPlafonne, messageCapitalRefuse, type SecurproInput } from "../services/tarificationImf.js";
import { calculerSecurhome, type SecurhomeInput } from "../services/securhomeDommages.js";
import { calculerSecurMoto, type SecurMotoInput, type AgeMoto } from "../services/securMoto.js";
import { DDE_CAPITAUX, DE_CAPITAUX, BDG_CAPITAUX, VOL_CAISSE_CAPITAUX, capitalDansListe } from "../services/capitauxDommages.js";
import { estProduitCotation, estCotationSansPaiementDirect, garantiesCotation, LIBELLES_PRODUIT_COTATION, type ProduitCotation } from "../services/cotations.js";
import { construireDonneesSpecifiques, resultatAStocker } from "../services/donneesSouscription.js";
import {
  champsDommagesSchema,
  verifierChampsDommages,
  donneesChampsDommages,
  documentsChampsDommages,
} from "../services/champsDommages.js";
import { refusSiEspaceClientExistant } from "../services/accesClient.js";
import { refusSiCumulRelaxAccidents } from "../services/cumulRelaxAccidents.js";
import { marqueSansPaiement, partenaireSansPaiement } from "../services/paiementDesactive.js";
import { capitalDecesDuTarif, dureeMoisDuTarif, estProduitRaf, MESSAGE_OPTION_DECES_SUPPRIMEE } from "../services/garantieDecesFraisMedicaux.js";
import { aGarantieDeces, avecBeneficiaire, beneficiaireAStocker, beneficiaireRequisPourDevis, champsBeneficiaire, verifierBeneficiaire } from "../services/beneficiaireDeces.js";
import { appliquerPeriodicite, cycleDommagesSchema, detailMensuelTarifFixe, primeMensuelle } from "../services/periodiciteDommages.js";
import { resoudreOuCreerClient } from "../services/clients.js";
import { retourPaiementRecent, MESSAGE_LIEN_RETOUR_EXPIRE } from "../services/retourPaiement.js";
import {
  PRODUITS_SANTE,
  estProduitSante,
  estSanteIndividuelleRetiree,
  MESSAGE_SANTE_INDIVIDUELLE_RETIREE,
  personneAssureeSanteSchema,
  tauxPriseEnChargeDuTarif,
  validerPersonnesAssureesSante,
  lirePersonnesAssureesSante,
  paiementBloqueParValidation,
  VALIDATION_SANTE,
  ficheSanteSchema,
  questionnaireSanteSchema,
  validerFichesPersonnesSante,
  verifierQuestionnaireSante,
  type ReponsesSante,
ageRevolu,
  AGE_MIN_ASSURE_PRINCIPAL,
  AGE_MAX_ASSURE_PRINCIPAL,
  type PersonneAssureeSante,
} from "../services/assurancesSante.js";

const PRODUITS_RELAX = ["relaxmoto", "relaxauto"] as const;
function isProduitRelax(p: string): p is (typeof PRODUITS_RELAX)[number] {
  return (PRODUITS_RELAX as readonly string[]).includes(p);
}

/**
 * RelaxMoto/RelaxAuto peuvent être souscrits pour plusieurs cycles d'avance.
 * Plafond volontaire : 12 mois ou 12 ans, au-delà la couverture n'aurait plus
 * de sens commercial et le montant deviendrait aberrant en cas de saisie
 * erronée. Doit rester aligné sur le curseur du formulaire
 * (frontend/src/pages/public/Souscription.tsx).
 */
const MAX_PERIODES_RELAX = 12;

// Data URL image (signature, pièce d'identité, selfie) : régime commun à tous
// les schémas publics ci-dessous — bornée en taille et validée par regex
// stricte (et non startsWith, qui ne borne que le début de la chaîne), pour
// qu'aucun caractère de sortie d'attribut HTML (guillemet, chevron) ne
// puisse s'y glisser jusqu'au rendu PDF/carte (voir services/contractHtml.ts,
// services/carteHtml.ts).
const dataUrlImage = z
  .string()
  .max(2_000_000)
  .regex(/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+=*$/, "Image invalide");

// Champ date facultatif : le frontend envoie souvent une chaîne vide ""
// plutôt que d'omettre le champ (état React initialisé à "" et jamais
// rempli) — `z.coerce.date()` la transformerait en "Invalid Date" et ferait
// échouer tout le schéma ("Données invalides") au lieu de traiter le champ
// comme absent.
const optionalDate = z.preprocess(
  (v) => (v === "" || v == null ? undefined : v),
  z.coerce.date().optional()
);

// Moyen de paiement choisi par le client — Wave (redirection, comportement
// historique) ou Djogana/Peya Pay (validation par OTP, sans redirection, voir
// POST /public/paiement-djogana/*) ou Orange Money (page Orange hébergée, ouverte
// APRÈS la création par POST /public/paiement-orange-money/initier). Hors Wave,
// les routes /initiate* créent la souscription en attente sans rien encaisser.
// Partagé par tous les schémas de souscription payante ci-dessous.
const moyenPaiementField = { moyenPaiement: z.enum(["wave", "djogana", "orange_money"]).default("wave") };

// Produits à formule unique payée en une fois (pas d'échéancier récurrent),
// bâtis sur le même modèle générique Produit/TarifProduit/Souscription —
// refonte Assurances Accidents/Dommages (voir routes /initiate-formule ci-dessous).
const PRODUITS_FORMULE = [
  "relaxaccidents_fraismedicaux",
  "relaxaccidents_fraismedicaux_livreurs",
  "relaxvoyage",
  "relaxaccidents",
  "securhome",
  // Assurances Santé (2026-10-08) : Solo, Duo, Famille — voir services/assurancesSante.ts.
  ...PRODUITS_SANTE,
] as const;
function isProduitFormule(p: string): p is (typeof PRODUITS_FORMULE)[number] {
  return (PRODUITS_FORMULE as readonly string[]).includes(p);
}

// RelaxAccidents Frais Médicaux existe en deux produits distincts partageant
// tarifs, formulaire et garanties : la version « grand public » (exclut les
// livreurs, d'où la case à cocher) et la version « Livreurs/Taxis » (les
// couvre justement — aucune déclaration). Voir services/garantieDecesFraisMedicaux.ts.
function estRafLivreurs(p: string): boolean {
  return p === "relaxaccidents_fraismedicaux_livreurs";
}

// Produits à devis calculé dynamiquement (pas de TarifProduit) — SecurHome+,
// SecurPro et SecurMoto (Assurances Dommages). RelaxAccidents générale est
// passée à un tarif fixe (refonte 2026-08-31, voir
// services/relaxAccidentsGenerale.ts) : elle rejoint désormais PRODUITS_FORMULE
// ci-dessus.
const PRODUITS_CALCUL_DYNAMIQUE = ["securhome_dommages", "securpro_dommages", "securmoto"] as const;
function isProduitCalculDynamique(p: string): p is (typeof PRODUITS_CALCUL_DYNAMIQUE)[number] {
  return (PRODUITS_CALCUL_DYNAMIQUE as readonly string[]).includes(p);
}

// Routes génériques partagées (dépôt de documents, infos, contrat) — accessibles
// aux produits récurrents (Relax), à formule unique, et à devis calculé.
function isProduitGenerique(p: string): boolean {
  return isProduitRelax(p) || isProduitFormule(p) || isProduitCalculDynamique(p);
}

type QrChamp = "qrIncendie1000Token" | "qrIncendie2000Token" | "qrAccidentToken";

/**
 * Résout un token QR Incendie/Accident, qu'il appartienne au partenaire
 * lui-même ou à l'un de ses agents de distribution — les deux partagent le
 * même espace de tokens (les trois colonnes qrXxxToken). Une souscription
 * scannée via le QR d'un agent reste rattachée au partenaire (facturation
 * inchangée) mais porte en plus `agentDistributionId` pour le suivi par agent.
 * Un agent désactivé (ou son partenaire) ne résout plus.
 */
async function resoudrePartenaireOuAgent(
  token: string
): Promise<{ partenaireId: string; agentDistributionId: string | null; qrChamp: QrChamp } | null> {
  const p = await prisma.partenaire.findFirst({
    where: {
      statut: "actif",
      orangeMoneyOnly: false,
      OR: [{ qrIncendie1000Token: token }, { qrIncendie2000Token: token }, { qrAccidentToken: token }],
    },
  });
  if (p) {
    const qrChamp: QrChamp =
      p.qrIncendie1000Token === token ? "qrIncendie1000Token" : p.qrIncendie2000Token === token ? "qrIncendie2000Token" : "qrAccidentToken";
    return { partenaireId: p.id, agentDistributionId: null, qrChamp };
  }
  const a = await prisma.agentDistribution.findFirst({
    where: {
      statut: "actif",
      partenaire: { statut: "actif", orangeMoneyOnly: false },
      OR: [{ qrIncendie1000Token: token }, { qrIncendie2000Token: token }, { qrAccidentToken: token }],
    },
  });
  if (a) {
    const qrChamp: QrChamp =
      a.qrIncendie1000Token === token ? "qrIncendie1000Token" : a.qrIncendie2000Token === token ? "qrIncendie2000Token" : "qrAccidentToken";
    return { partenaireId: a.partenaireId, agentDistributionId: a.id, qrChamp };
  }
  return null;
}

/**
 * Résout un QR sur le modèle générique QrCode (précis, sélecteur de
 * sousBranche, ou QR unique "choix de l'Assurance") pour un produit donné —
 * pattern partagé par tous les produits/routes génériques (Relax,
 * RelaxAccidents Frais Médicaux/RelaxVoyage, RelaxAccidents générale,
 * SecurHome/SecurPro Dommages, et le repli du QR sélecteur pour Incendie).
 *
 * Un QR entièrement "vide" (`produitId: null, sousBranche: null`) est le
 * nouveau QR unique par partenaire (refonte du 2026-08-07) : le prospect a
 * choisi son Assurance puis son produit via GET /qr/:token, mais le token
 * scanné reste le même du début à la fin — ce troisième cas du OR doit donc
 * matcher N'IMPORTE QUEL produit, contrairement aux deux premiers qui sont
 * scopés à un produit/une sousBranche précis.
 */
async function resoudreQrCodeGenerique(codeProduit: string, token: string) {
  const produit = await prisma.produit.findUnique({ where: { code: codeProduit } });
  if (!produit) return null;
  const qr = await prisma.qrCode.findFirst({
    where: {
      token,
      actif: true,
      partenaire: { statut: "actif", orangeMoneyOnly: false },
      OR: [
        { produitId: produit.id },
        ...(produit.sousBranche ? [{ produitId: null, sousBranche: produit.sousBranche }] : []),
        { produitId: null, sousBranche: null },
      ],
    },
    include: { partenaire: true },
  });
  if (!qr) return null;
  if (qr.agentDistributionId) {
    const agent = await prisma.agentDistribution.findUnique({ where: { id: qr.agentDistributionId } });
    if (!agent || agent.statut !== "actif") return null;
  }
  return { produit, qr };
}

/**
 * Un client (identifié par nom/raison sociale + téléphone — la plupart de ces
 * produits ne collectent pas de date de naissance fiable, contrairement à
 * Accident) ne peut souscrire qu'une seule fois à un PRODUIT donné UNE FOIS
 * SA SOUSCRIPTION CONFIRMÉE : le renouvellement se fait ensuite via relance
 * admin (voir POST /assurances-branche/souscriptions/:id/relance-renouvellement),
 * pas une nouvelle souscription. Une souscription encore en attente de
 * paiement (jamais aboutie) ne bloque rien — le prospect peut retenter
 * librement. Comparaison insensible à la casse/aux espaces.
 */
async function souscriptionDejaExistante(
  produitId: string,
  nom: string,
  telephone: string
): Promise<boolean> {
  const existante = await prisma.souscription.findFirst({
    where: {
      produitId,
      nom: { equals: nom.trim(), mode: "insensitive" },
      telephone: telephone.trim(),
      waveStatut: "confirme",
    },
  });
  return !!existante;
}

const MESSAGE_DOUBLON =
  "Une souscription existe déjà pour ce nom et ce numéro sur ce produit. Le renouvellement se fait automatiquement 2 semaines avant l'échéance — contactez votre partenaire.";

/**
 * Défense en profondeur : le chooser public grise déjà les produits
 * désactivés pour ce partenaire (voir construireChooserProduits), mais un
 * appel direct à une route /initiate ne passe pas forcément par lui — vérifie
 * ici aussi avant de créer la souscription.
 */
async function produitDesactivePourPartenaire(partenaireId: string, produitId: string): Promise<boolean> {
  const p = await prisma.partenaire.findUnique({
    where: { id: partenaireId },
    select: { produitsDesactives: { where: { id: produitId }, select: { id: true } } },
  });
  return !!p && p.produitsDesactives.length > 0;
}

const MESSAGE_PRODUIT_DESACTIVE = "Ce produit n'est plus disponible chez ce partenaire.";

/**
 * Construit la réponse "chooser" (liste des produits d'une sousBranche) —
 * partagée par le QR sélecteur classique (sousBranche figée sur le QrCode) et
 * le nouveau QR unique (sousBranche choisie dynamiquement via ?sousBranche=,
 * voir GET /qr/:token).
 */
export async function construireChooserProduits(
  sousBranche: string,
  partenaire: { id: string; nomCommerce: string }
) {
  const [tousProduits, avecDesactives] = await Promise.all([
    prisma.produit.findMany({
      where: { sousBranche, apiOnly: false },
      orderBy: { ordre: "asc" },
    }),
    // Produits désactivés spécifiquement pour CE partenaire (en plus de
    // Produit.actif, qui est global) — voir POST /partenaires/:id/produits/:produitId/statut.
    prisma.partenaire.findUnique({
      where: { id: partenaire.id },
      select: { produitsDesactives: { select: { id: true } } },
    }),
  ]);
  const desactivesIds = new Set((avecDesactives?.produitsDesactives ?? []).map((d) => d.id));
  // Santé Solo/Duo/Famille retirées de la vente : absentes du choix (QR et espace client).
  const produits = tousProduits.filter((p) => !estSanteIndividuelleRetiree(p.code));
  // Un seul aller-retour DB pour tous les produits de la sous-branche (audit
  // perf 2026-09-11 — remplace un findFirst par produit, exécuté à CHAQUE
  // scan de QR public, point d'entrée le plus fréquenté de toute l'app) :
  // trié par prime croissante, donc le premier tarif rencontré pour un
  // produitId donné est forcément le moins cher (celui qu'on veut afficher).
  const produitIds = produits.map((p) => p.id);
  const tousLesTarifs = produitIds.length
    ? await prisma.tarifProduit.findMany({
        where: { produitId: { in: produitIds } },
        orderBy: { prime: "asc" },
        select: { produitId: true, prime: true, capitalGaranti: true },
      })
    : [];
  const tarifDefautParProduit = new Map<string, { prime: number; capitalGaranti: number }>();
  for (const t of tousLesTarifs) {
    if (!tarifDefautParProduit.has(t.produitId)) {
      tarifDefautParProduit.set(t.produitId, { prime: t.prime, capitalGaranti: t.capitalGaranti });
    }
  }
  const items = produits.map((p) => {
    const tarifDefaut = tarifDefautParProduit.get(p.id);
    return {
      code: p.code,
      libelle: p.libelle,
      disponible: p.actif && !desactivesIds.has(p.id),
      montantPrime: tarifDefaut?.prime ?? null,
      capitalGaranti: tarifDefaut?.capitalGaranti ?? null,
    };
  });
  return {
    type: "chooser" as const,
    sousBranche,
    partenaire: { id: partenaire.id, nomCommerce: partenaire.nomCommerce },
    produits: items,
  };
}

/**
 * Assurances proposées après le scan d'un QR unique, dans l'ordre d'affichage.
 * Source unique : sert à la fois les options affichées au prospect et les
 * valeurs acceptées en `?sousBranche=` (voir GET /qr/:token). Ajouter une
 * Assurance = une ligne ici ; ses produits sont ceux dont `Produit.sousBranche`
 * porte la même valeur (Santé : Solo, Duo, Famille — services/assurancesSante.ts).
 * Une Assurance sans produit affiche « bientôt disponible » côté client.
 */
const ASSURANCES_QR_UNIQUE = [
  { sousBranche: "ASSURANCES_ACCIDENTS", libelle: "Assurances Accidents" },
  { sousBranche: "ASSURANCES_DOMMAGES", libelle: "Assurances Dommages" },
  { sousBranche: "ASSURANCES_SANTE", libelle: "Assurances Santé" },
] as const;

export const publicRouter = Router();

/**
 * Logo d'une IMF envoyé depuis l'onglet « Logo » (2026-11-24). Public (affiché dans l'espace agent, y
 * compris l'appli mobile, d'où la politique cross-origin) ; `?telecharger=1` force le téléchargement.
 */
publicRouter.get(
  "/imf-logos/:imfId",
  asyncHandler(async (req, res) => {
    const imf = await prisma.imf.findUnique({ where: { id: req.params.imfId }, select: { code: true, logoFichier: true } });
    const m = imf?.logoFichier ? /^data:(image\/(png|jpeg|webp));base64,(.+)$/.exec(imf.logoFichier) : null;
    if (!imf || !m) return res.status(404).json({ error: "Logo introuvable" });
    res.setHeader("Content-Type", m[1]);
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.query.telecharger) {
      const ext = m[2] === "jpeg" ? "jpg" : m[2];
      const nom = `logo-${imf.code}`.replace(/[^A-Za-z0-9_-]/g, "_");
      res.setHeader("Content-Disposition", `attachment; filename="${nom}.${ext}"`);
    }
    res.send(Buffer.from(m[3], "base64"));
  })
);

/**
 * Garde central de Peya pay (Djogana) : refuse, AVANT toute création de
 * souscription en attente, un paiement Peya pay quand ce moyen n'est pas
 * réellement utilisable (production sans identifiants — sinon le mode stub,
 * OTP fixe "0000", validerait un paiement jamais encaissé). Couvre d'un coup
 * tous les handlers /initiate* actuels et futurs ainsi que les routes
 * /paiement-djogana/*. Voir services/djogana.ts::djoganaDisponible.
 */
publicRouter.use((req, res, next) => {
  const veutDjogana =
    req.path.startsWith("/paiement-djogana/") ||
    (req.method === "POST" && (req.body as { moyenPaiement?: unknown } | undefined)?.moyenPaiement === "djogana");
  if (veutDjogana && !djoganaDisponible()) {
    return res.status(503).json({ error: MESSAGE_DJOGANA_INDISPONIBLE });
  }
  // Même garde pour Orange Money : sans identifiants (ou bac à sable en production), refus AVANT
  // de créer une souscription en attente que le client ne pourrait pas payer.
  const veutOrangeMoney =
    req.path.startsWith("/paiement-orange-money/") ||
    (req.method === "POST" && (req.body as { moyenPaiement?: unknown } | undefined)?.moyenPaiement === "orange_money");
  if (veutOrangeMoney && !orangeMoneyDisponible()) {
    return res.status(503).json({ error: MESSAGE_ORANGE_MONEY_INDISPONIBLE });
  }
  next();
});

/**
 * Moyens de paiement réellement proposables — le frontend masque Peya pay
 * quand `djogana` est faux (production sans identifiants), au lieu de
 * laisser le client choisir un moyen qui sera refusé.
 */
/**
 * Ce numéro doit-il se connecter à son espace client avant de souscrire ? Appelée par le formulaire de
 * souscription dès que le numéro est saisi, pour prévenir le client tout de suite plutôt qu'à la fin du
 * formulaire. Même règle que le refus 403 des routes de création (services/accesClient.ts) : un client
 * déjà connecté avec ce numéro n'est pas concerné.
 */
publicRouter.get(
  "/espace-client",
  asyncHandler(async (req, res) => {
    const telephone = typeof req.query.telephone === "string" ? req.query.telephone : "";
    const produit = typeof req.query.produit === "string" ? req.query.produit : "";
    if (telephone.replace(/\D/g, "").length < 8) return res.json({ connexionRequise: false, cumulInterdit: false });
    const refus = await refusSiEspaceClientExistant(req.headers.authorization, telephone);
    // `?produit=` : le produit en cours de souscription — dit si ce numéro détient déjà un autre produit
    // RelaxAccidents (un seul par client), pour l'annoncer dès la saisie du numéro.
    const cumul = produit ? await refusSiCumulRelaxAccidents(produit, telephone) : null;
    res.json({
      connexionRequise: !!refus,
      ...(refus ? { message: refus.error } : {}),
      cumulInterdit: !!cumul,
      ...(cumul ? { messageCumul: cumul.error } : {}),
    });
  })
);

/**
 * Même vérification, avec toute l'identité saisie (nom, prénoms, date de naissance, numéro de pièce) :
 * un client qui revient avec un autre numéro est reconnu dès la saisie. En POST pour que ces données
 * personnelles ne passent pas dans l'URL (journaux d'accès). Le GET ci-dessus reste pour les anciennes
 * applications mobiles.
 */
const verificationEspaceSchema = z.object({
  telephone: z.string().max(30).default(""),
  nom: z.string().max(120).optional(),
  prenom: z.string().max(160).optional(),
  dateNaissance: optionalDate,
  numeroPieceIdentite: z.string().max(60).optional(),
  produit: z.string().max(60).optional(),
});
publicRouter.post(
  "/espace-client",
  asyncHandler(async (req, res) => {
    const data = verificationEspaceSchema.parse(req.body ?? {});
    const telephoneComplet = data.telephone.replace(/\D/g, "").length >= 8;
    const refus = await refusSiEspaceClientExistant(req.headers.authorization, data);
    const cumul = data.produit && telephoneComplet ? await refusSiCumulRelaxAccidents(data.produit, data.telephone) : null;
    res.json({
      connexionRequise: !!refus,
      ...(refus ? { message: refus.error } : {}),
      cumulInterdit: !!cumul,
      ...(cumul ? { messageCumul: cumul.error } : {}),
    });
  })
);

/**
 * Partenaire d'origine d'un QR (token d'un QR générique, ou d'un QR historique d'un partenaire/agent) —
 * `null` si le token est inconnu. Sert uniquement à savoir si son paiement est désactivé.
 */
async function partenaireIdDuToken(token: string): Promise<string | null> {
  const qr = await prisma.qrCode.findFirst({ where: { token, actif: true }, select: { partenaireId: true } });
  if (qr) return qr.partenaireId;
  return (await resoudrePartenaireOuAgent(token))?.partenaireId ?? null;
}

publicRouter.get(
  "/moyens-paiement",
  asyncHandler(async (req, res) => {
    // `?qrToken=` (formulaire de souscription) ou `?devis=` (page d'un devis) : dit si le partenaire
    // d'origine a désactivé le paiement — le client souscrit alors sans payer (services/paiementDesactive.ts).
    const qrToken = typeof req.query.qrToken === "string" ? req.query.qrToken : "";
    const devis = typeof req.query.devis === "string" ? req.query.devis : "";
    let partenaireId: string | null = null;
    if (qrToken) partenaireId = await partenaireIdDuToken(qrToken);
    else if (devis) {
      partenaireId = (await prisma.cotation.findUnique({ where: { token: devis }, select: { partenaireId: true } }))?.partenaireId ?? null;
    }
    res.json({
      wave: true,
      djogana: djoganaDisponible(),
      orangeMoney: orangeMoneyDisponible(),
      paiementDesactive: await partenaireSansPaiement(partenaireId),
    });
  })
);

/** Tarifications accident disponibles */
publicRouter.get(
  "/tarifs/accident",
  asyncHandler(async (_req, res) => {
    const tarifs = await prisma.tarifAccident.findMany({
      orderBy: { prime: "asc" },
    });
    res.json(tarifs);
  })
);

/** Résout un QR token -> partenaire + produit + montantPrime */
publicRouter.get(
  "/qr/:token",
  asyncHandler(async (req, res) => {
    const token = req.params.token;

    // Modèle générique en priorité (RelaxMoto/RelaxAuto, et désormais les
    // produits migrés comme RelaxAccidents Frais Médicaux) — un token migré
    // garde exactement la même valeur, donc résout ici sans que les
    // partenaires n'aient à réimprimer leur QR physique.
    const qr = await prisma.qrCode.findFirst({
      where: { token, actif: true, partenaire: { statut: "actif", orangeMoneyOnly: false } },
      include: { produit: true, partenaire: { select: { id: true, nomCommerce: true } } },
    });
    if (qr) {
      // QR unique par partenaire (refonte 2026-08-07) : ni produit précis ni
      // sousBranche figée — le prospect choisit d'abord son Assurance
      // (Accidents ou Dommages), puis son produit. Le même token reste
      // scanné du début à la fin : le choix d'Assurance est transmis en
      // query (?sousBranche=...) lors du second appel à cette même route.
      if (!qr.produitId && !qr.sousBranche) {
        const assurance = ASSURANCES_QR_UNIQUE.find((a) => a.sousBranche === req.query.sousBranche);
        if (!assurance) {
          return res.json({
            type: "chooser-branche",
            partenaire: { id: qr.partenaire.id, nomCommerce: qr.partenaire.nomCommerce },
            options: ASSURANCES_QR_UNIQUE,
          });
        }
        return res.json(await construireChooserProduits(assurance.sousBranche, qr.partenaire));
      }

      // QR "sélecteur" classique (un par partenaire/Assurance, figé à la
      // création) : pas de produit précis, renvoie directement la liste des
      // produits de la sous-branche (refonte Assurances Accidents/Dommages).
      if (!qr.produitId && qr.sousBranche) {
        return res.json(await construireChooserProduits(qr.sousBranche, qr.partenaire));
      }

      const tarifDefaut = await prisma.tarifProduit.findFirst({
        where: { produitId: qr.produitId! },
        orderBy: { prime: "asc" },
      });
      return res.json({
        produit: qr.produit!.code,
        montantPrime: tarifDefaut?.prime ?? null,
        capitalGaranti: tarifDefaut?.capitalGaranti ?? null,
        partenaire: { id: qr.partenaire.id, nomCommerce: qr.partenaire.nomCommerce },
      });
    }

    // Repli sur le modèle historique (Incendie — pas encore migré cette session).
    const resolu = await resoudrePartenaireOuAgent(token);
    if (resolu) {
      const p = await prisma.partenaire.findUnique({ where: { id: resolu.partenaireId } });
      if (!p) return res.status(404).json({ error: "QR invalide ou inactif" });

      let produit: "incendie" | "accident";
      let montantPrime: number | null = null;
      let capitalGaranti: number | null = null;

      if (resolu.qrChamp === "qrIncendie1000Token") {
        produit = "incendie";
        montantPrime = 1000;
        capitalGaranti = 500000;
      } else if (resolu.qrChamp === "qrIncendie2000Token") {
        produit = "incendie";
        montantPrime = 2000;
        capitalGaranti = 1000000;
      } else {
        produit = "accident";
      }

      return res.json({
        produit,
        montantPrime,
        capitalGaranti,
        partenaire: { id: p.id, nomCommerce: p.nomCommerce },
      });
    }

    return res.status(404).json({ error: "QR invalide ou inactif" });
  })
);

/** Tarifications d'un produit générique (RelaxMoto/RelaxAuto) */
publicRouter.get(
  "/tarifs/:produit",
  asyncHandler(async (req, res) => {
    const code = req.params.produit;
    if (!isProduitGenerique(code)) return res.status(404).json({ error: "Produit inconnu" });
    const prod = await prisma.produit.findUnique({ where: { code } });
    if (!prod) return res.status(404).json({ error: "Produit inconnu" });
    // RelaxMoto/RelaxAuto se souscrivent par cycle : le tarif retenu au
    // paiement est cherché par `libelleVariante` ("annuel"/"mensuel"). Une
    // ligne sans variante — reliquat d'avant les cycles — s'afficherait donc
    // comme une formule que le client peut choisir mais qui ne sera jamais
    // facturée. On ne sert que les variantes réellement souscriptibles.
    const tarifs = await prisma.tarifProduit.findMany({
      where: {
        produitId: prod.id,
        ...(isProduitRelax(code) ? { libelleVariante: { in: ["annuel", "mensuel"] } } : {}),
      },
      orderBy: { prime: "asc" },
    });
    res.json(tarifs);
  })
);

/**
 * Barème SECURPRO (classe de risque → taux Incendie/plafond) — lecture seule,
 * non authentifiée. Réutilise la même table que l'admin IMF
 * (GET /api/imf/baremes/securpro, protégée admin+IMF) : une seule source de
 * vérité pour les taux, que la vente passe par un agent IMF ou par le QR
 * self-service SecurPro (Assurances Dommages).
 */
publicRouter.get(
  "/baremes/securpro",
  asyncHandler(async (_req, res) => {
    const rows = await prisma.baremeSecurpro.findMany({ orderBy: { classe: "asc" } });
    res.json(rows);
  })
);

/**
 * Incendie : enregistrement dès la saisie du téléphone.
 *
 * Deux chemins de résolution du QR coexistent :
 *  - QR précis historique (qrIncendie1000Token/qrIncendie2000Token, déjà
 *    imprimés) — la formule reste fixée par le token scanné, `montantAchat`
 *    est ignoré (rétro-compatibilité, comportement inchangé).
 *  - QR sélecteur "Assurances Dommages" (nouveau scénario) — plus de token
 *    dédié par formule : le client saisit le montant de son achat et la
 *    formule est déterminée ici, jamais confiance dans un montant/formule
 *    envoyé par le client (seuil 250 000 FCFA).
 */
const SEUIL_INCENDIE_FORMULE = 250_000;
const incSchema = z.object({
  qrToken: z.string(),
  telephone: z.string().min(6),
  nom: z.string().optional(),
  prenom: z.string().optional(),
  email: z.string().email().optional().or(z.literal("")),
  ville: z.string().min(1).optional(),
  commune: z.string().optional(),
  quartier: z.string().optional(),
  refFacture: z.string().min(1).optional(),
  montantAchat: z.number().int().min(0).optional(),
});

publicRouter.post(
  "/souscriptions/incendie",
  asyncHandler(async (req, res) => {
    const data = incSchema.parse(req.body);

    let partenaireId: string;
    let agentDistributionId: string | null;
    let montantPrime: number;
    let capitalGaranti: number;

    const resoluLegacy = await resoudrePartenaireOuAgent(data.qrToken);
    if (resoluLegacy && resoluLegacy.qrChamp !== "qrAccidentToken") {
      partenaireId = resoluLegacy.partenaireId;
      agentDistributionId = resoluLegacy.agentDistributionId;
      montantPrime = resoluLegacy.qrChamp === "qrIncendie1000Token" ? 1000 : 2000;
      capitalGaranti = montantPrime === 1000 ? 500000 : 1000000;
    } else {
      const resoluSelecteur = await resoudreQrCodeGenerique("incendie", data.qrToken);
      if (!resoluSelecteur) return res.status(404).json({ error: "QR Incendie invalide" });
      if (data.montantAchat == null) {
        return res.status(400).json({ error: "Montant de l'achat manquant." });
      }
      partenaireId = resoluSelecteur.qr.partenaireId;
      agentDistributionId = resoluSelecteur.qr.agentDistributionId;
      montantPrime = data.montantAchat < SEUIL_INCENDIE_FORMULE ? 1000 : 2000;
      capitalGaranti = montantPrime === 1000 ? 500000 : 1000000;
    }

    // Un client (téléphone — seul identifiant fiable à ce stade, `nom` n'est
    // rendu obligatoire que côté formulaire) ne peut souscrire qu'une seule
    // fois UNE FOIS SA SOUSCRIPTION COMPLÈTE (équivalent "confirmé" pour ce
    // produit, pas de paiement Wave) : le renouvellement se fait ensuite via
    // relance admin (nouvelle réf.facture requise), pas une nouvelle
    // souscription. Une souscription encore "en_cours" (jamais complétée) ne
    // bloque rien — le prospect peut retenter librement.
    if (await prisma.souscriptionIncendie.findFirst({ where: { telephone: data.telephone, statut: "complet" } })) {
      return res.status(409).json({ error: MESSAGE_DOUBLON });
    }

    // Champs désormais requis dès cette étape pour le nouveau scénario
    // (formulaire.tsx les rend obligatoires) — repli optionnel côté schéma
    // pour ne pas casser un éventuel appel via un ancien QR précis qui ne les
    // enverrait pas encore.
    const token = newFormulaireToken();

    // Un client qui a déjà un espace doit s'y connecter pour souscrire un autre produit (services/accesClient.ts).
    const refusEspaceClient = await refusSiEspaceClientExistant(req.headers.authorization, data);
    if (refusEspaceClient) return res.status(403).json(refusEspaceClient);
    const client = await resoudreOuCreerClient(data.telephone, data.nom, data.prenom);
    const s = await prisma.souscriptionIncendie.create({
      data: {
        partenaireId,
        agentDistributionId,
        clientId: client.id,
        telephone: data.telephone,
        nom: data.nom || null,
        prenom: data.prenom || null,
        email: data.email || null,
        ville: data.ville || null,
        commune: data.commune || null,
        quartier: data.quartier || null,
        refFacture: data.refFacture || null,
        montantAchat: data.montantAchat ?? null,
        montantPrime,
        capitalGaranti,
        statut: "en_cours",
        lienFormulaireToken: token,
        whatsappEnvoyeAt: new Date(),
      },
    });
    await sendSMS(
      data.telephone,
      messageIncendie(s.prenom, lienFormulaire("incendie", token))
    );
    await notifyPartenaire(
      partenaireId,
      "souscription",
      "Nouvelle souscription Incendie",
      `Nouveau client incendie (${montantPrime} FCFA) via votre QR code.`,
      "/partenaire/souscriptions"
    );
    res.status(201).json({ id: s.id, statut: s.statut, lienToken: token });
  })
);

/** Incendie : récupère la souscription via le token de lien (pré-remplissage du formulaire de complément) */
publicRouter.get(
  "/souscriptions/incendie/:token",
  asyncHandler(async (req, res) => {
    const s = await prisma.souscriptionIncendie.findUnique({
      where: { lienFormulaireToken: req.params.token },
      include: { partenaire: { select: { nomCommerce: true } } },
    });
    if (!s) return res.status(404).json({ error: "Lien invalide" });
    // Couverture 3 mois (comme Accident et les produits génériques à formule
    // unique) — reprend dateDebut/dateFin déjà stockés une fois la complétion
    // effectuée (voir PATCH ci-dessous), sinon les calcule pour l'affichage
    // (aperçu avant complétion). Corrigé d'un ancien calcul erroné à 1 an,
    // jamais stocké nulle part, seulement affiché ici.
    const debut = s.dateDebut ?? s.createdAt;
    const fin = s.dateFin ?? (() => { const d = new Date(debut); d.setMonth(d.getMonth() + 3); return d; })();
    res.json({
      id: s.id,
      nom: s.nom,
      prenom: s.prenom,
      email: s.email,
      telephone: s.telephone,
      refFacture: s.refFacture,
      ville: s.ville,
      commune: s.commune,
      quartier: s.quartier,
      numeroMaison: s.numeroMaison,
      signature: s.signature,
      dateNaissance: s.dateNaissance,
      pieceIdentiteUrl: s.pieceIdentiteUrl,
      selfieUrl: s.selfieUrl,
      montant: s.montantPrime,
      capitalGaranti: s.capitalGaranti,
      statut: s.statut,
      partenaire: s.partenaire.nomCommerce,
      numeroPolice: `POL-INC-${debut.getFullYear()}-${s.id.slice(0, 8).toUpperCase()}`,
      dateDebut: debut,
      dateFin: fin,
    });
  })
);

/** Incendie : complétion du formulaire via lien WhatsApp */
// Signature du souscripteur OBLIGATOIRE sur toute souscription Accidents & Dommages (demande du
// 2026-11-19) — vérifiée explicitement dans chaque route de création, pour renvoyer ce message plutôt que
// le « Données invalides » générique d'une erreur de schéma. Hors périmètre : branche IMF (décision
// utilisateur), API partenaire (vente B2B sans le client), créations par un administrateur.
const MESSAGE_SIGNATURE_OBLIGATOIRE =
  "Votre signature est obligatoire : signez dans le cadre prévu avant de valider la souscription.";

const completionIncendieSchema = z.object({
  nom: z.string().min(1).max(120).optional(),
  prenom: z.string().min(1).max(120).optional(),
  email: z.string().email().optional().or(z.literal("")),
  refFacture: z.string().min(1).max(120).optional(),
  commune: z.string().min(1).max(120).optional(),
  quartier: z.string().min(1).max(120).optional(),
  numeroMaison: z.string().max(60).optional(),
  signature: dataUrlImage.optional(),
  dateNaissance: optionalDate,
  pieceIdentiteUrl: dataUrlImage.optional(),
  selfieUrl: dataUrlImage.optional(),
});

publicRouter.patch(
  "/souscriptions/incendie/:token",
  asyncHandler(async (req, res) => {
    const s = await prisma.souscriptionIncendie.findUnique({
      where: { lienFormulaireToken: req.params.token },
    });
    if (!s) return res.status(404).json({ error: "Lien invalide" });
    const {
      nom, prenom, email, refFacture, commune, quartier, numeroMaison, signature,
      dateNaissance, pieceIdentiteUrl, selfieUrl,
    } = completionIncendieSchema.parse(req.body ?? {});
    if (!signature) return res.status(400).json({ error: MESSAGE_SIGNATURE_OBLIGATOIRE, code: "signature_requise" });

    // Renouvellement : une souscription déjà "complet" qui reçoit une NOUVELLE
    // complétion (relance admin, voir /souscriptions/incendie/:id/relance-
    // renouvellement) — la référence facture doit alors être neuve, jamais
    // celle déjà en base (contrairement à la toute première complétion, où
    // refFacture/commune peuvent avoir été saisis dès la souscription — voir
    // POST /souscriptions/incendie — et sont donc repris ici s'ils manquent).
    const estRenouvellement = s.statut === "complet";
    const refFactureFinale = estRenouvellement ? refFacture : refFacture || s.refFacture;
    const communeFinale = commune || s.commune;

    const tenteCompletion = !!(refFacture || commune || quartier || numeroMaison);
    if (tenteCompletion) {
      if (!refFactureFinale || !communeFinale || !quartier) {
        return res.status(400).json({
          error: estRenouvellement
            ? "Une nouvelle réf.facture (justifiant le renouvellement), la commune et le quartier sont obligatoires."
            : "Réf.facture, commune et quartier sont obligatoires.",
        });
      }
      if (!(await refFactureDisponible(refFactureFinale, s.id))) {
        return res.status(409).json({
          error: `Cette référence facture a déjà été utilisée ${MAX_USAGES_REF_FACTURE} fois.`,
        });
      }
    }

    const factureAjoutee = tenteCompletion && !s.refFacture;
    let commissionCalculee = s.commissionCalculee;
    if (factureAjoutee || (estRenouvellement && tenteCompletion)) {
      const params = await prisma.parametre.findUnique({ where: { id: 1 } });
      const primeHt = s.montantPrime === 1000
        ? (params?.primeHtIncendie1000 ?? 800)
        : (params?.primeHtIncendie2000 ?? 1600);
      commissionCalculee = primeHt * (params?.tauxCommissionIncendie ?? 0.20);
    }

    // Échéance (3 mois, comme Accident et les produits génériques à formule
    // unique) — recalculée à chaque complétion réelle (initiale ou
    // renouvellement) ; un renouvellement prolonge à partir de l'échéance
    // précédente si elle n'est pas encore expirée, sinon à partir d'aujourd'hui.
    let dateDebut = s.dateDebut;
    let dateFin = s.dateFin;
    if (tenteCompletion) {
      dateDebut = estRenouvellement && s.dateFin && s.dateFin > new Date() ? s.dateFin : new Date();
      dateFin = new Date(dateDebut);
      dateFin.setMonth(dateFin.getMonth() + 3);
    }

    // Première complétion réussie (jamais "complet" auparavant) : ouvre
    // l'espace client, comme pour tous les autres produits désormais — voir
    // paiementWave.ts::confirmerEcheance / services/accident.ts::confirmerAccident.
    const premiereCompletion = tenteCompletion && !estRenouvellement;
    const motDePasse = premiereCompletion ? genererMotDePasseClient() : null;

    const updated = await prisma.souscriptionIncendie.update({
      where: { id: s.id },
      data: {
        nom: nom ?? s.nom,
        prenom: prenom ?? s.prenom,
        email: email ?? s.email,
        refFacture: refFactureFinale,
        commune: communeFinale,
        quartier: quartier ?? s.quartier,
        numeroMaison: numeroMaison ?? s.numeroMaison,
        signature: signature ?? s.signature,
        dateNaissance: dateNaissance ? new Date(dateNaissance) : s.dateNaissance,
        pieceIdentiteUrl: pieceIdentiteUrl ?? s.pieceIdentiteUrl,
        selfieUrl: selfieUrl ?? s.selfieUrl,
        statut: tenteCompletion ? "complet" : s.statut,
        commissionCalculee,
        dateDebut,
        dateFin,
        renouvellementEnCoursDepuis: null,
        ...(estRenouvellement && tenteCompletion
          ? { renouveleAt: new Date(), nombrePaiements: { increment: 1 } }
          : {}),
        ...(motDePasse ? { clientPasswordHash: await bcrypt.hash(motDePasse, 10) } : {}),
      },
    });

    if (motDePasse && dateDebut) {
      const numeroPolice = numeroPoliceIncendieSynthetique(updated.id, dateDebut);
      await sendSMS(updated.telephone, messageClientRelax(numeroPolice, motDePasse, lienClientRelax()));
    }

    res.json({
      id: updated.id,
      statut: updated.statut,
      signature: updated.signature,
      pieceIdentiteUrl: updated.pieceIdentiteUrl,
      selfieUrl: updated.selfieUrl,
    });
  })
);

/** Accident : initiation du paiement Wave */
const accSchema = z.object({
  qrToken: z.string(),
  nom: z.string().min(1),
  prenom: z.string().min(1),
  telephone: z.string().min(6),
  dateNaissance: z.coerce.date(),
  tarifAccidentId: z.number().int().positive().optional(),
  signature: dataUrlImage.optional(),
  ...moyenPaiementField,
});

publicRouter.post(
  "/souscriptions/accident/initiate",
  asyncHandler(async (req, res) => {
    const data = accSchema.parse(req.body);
    if (!data.signature) return res.status(400).json({ error: MESSAGE_SIGNATURE_OBLIGATOIRE, code: "signature_requise" });
    const resolu = await resoudrePartenaireOuAgent(data.qrToken);
    if (!resolu || resolu.qrChamp !== "qrAccidentToken") {
      return res.status(404).json({ error: "QR Accidents invalide" });
    }

    // Une personne (nom + date de naissance) ne peut souscrire qu'une seule
    // fois — le renouvellement se fait ensuite, 2 semaines avant l'échéance,
    // par relance admin (met à jour la souscription existante, n'en crée pas
    // une nouvelle). Comparaison insensible à la casse/aux espaces sur le nom.
    // Seule une souscription CONFIRMÉE bloque un nouveau prospect — une
    // souscription encore en attente de paiement (jamais aboutie) ne compte
    // pas comme une "vraie" souscription, le prospect peut retenter librement.
    const doublon = await prisma.souscriptionAccident.findFirst({
      where: {
        nom: { equals: data.nom.trim(), mode: "insensitive" },
        dateNaissance: data.dateNaissance,
        waveStatut: "confirme",
      },
    });
    if (doublon) {
      return res.status(409).json({
        error:
          "Une souscription existe déjà pour ce nom et cette date de naissance. Le renouvellement se fait automatiquement 2 semaines avant l'échéance — contactez votre partenaire.",
      });
    }

    let montant = 500;
    let capitalGaranti = 100000;
    let tarifAcc: { commission: number } | null = null;

    if (data.tarifAccidentId) {
      const tarif = await prisma.tarifAccident.findUnique({
        where: { id: data.tarifAccidentId },
      });
      if (!tarif) return res.status(400).json({ error: "Tarif Accident invalide" });
      montant = tarif.prime;
      capitalGaranti = tarif.capitalGaranti;
      tarifAcc = tarif;
    } else {
      const defaultTarif = await prisma.tarifAccident.findFirst({
        orderBy: { prime: "asc" },
      });
      if (defaultTarif) {
        montant = defaultTarif.prime;
        capitalGaranti = defaultTarif.capitalGaranti;
        tarifAcc = defaultTarif;
      }
    }

    // Un client qui a déjà un espace doit s'y connecter pour souscrire un autre produit (services/accesClient.ts).
    const refusEspaceClient = await refusSiEspaceClientExistant(req.headers.authorization, data);
    if (refusEspaceClient) return res.status(403).json(refusEspaceClient);
    const client = await resoudreOuCreerClient(data.telephone, data.nom, data.prenom);
    const s = await prisma.souscriptionAccident.create({
      data: {
        partenaireId: resolu.partenaireId,
        agentDistributionId: resolu.agentDistributionId,
        clientId: client.id,
        nom: data.nom,
        prenom: data.prenom,
        telephone: data.telephone,
        dateNaissance: data.dateNaissance,
        montantPrime: montant,
        capitalGaranti,
        waveStatut: "en_attente",
        signature: data.signature,
      },
    });

    const appUrl = process.env.APP_PUBLIC_URL || "http://localhost:5173";
    const successUrl = `${appUrl}/s/accident/${data.qrToken}?paid=${s.id}`;
    const errorUrl = `${appUrl}/s/accident/${data.qrToken}?paiement=echec`;

    // Partenaire à paiement désactivé (Super Administrateur) : confirmation immédiate, sans Wave ni Djogana.
    const paiementDesactive = await partenaireSansPaiement(s.partenaireId);
    let checkoutUrl: string | null = null;
    let transactionId: string | null = null;

    if (!paiementDesactive && data.moyenPaiement !== "wave") {
      // Paiement Djogana : pas de redirection, le client valide un OTP puis
      // confirme via POST /public/paiement-djogana/confirmer (type "accident").
    } else if (paiementDesactive || !process.env.WAVE_API_KEY) {
      // Mode stub (dev / pas encore de clé) : confirmer immédiatement, via
      // confirmerAccident (comme le webhook Wave réel) plutôt qu'une
      // réimplémentation locale — sans quoi ce chemin divergeait du délai
      // d'attente de 72h et n'envoyait jamais les identifiants espace client.
      transactionId = paiementDesactive ? marqueSansPaiement(s.id) : `STUB-${s.id.slice(0, 8)}`;
      await confirmerAccident({ ...s, waveTransactionId: transactionId });
      checkoutUrl = successUrl;
    } else {
      // Mode Wave réel
      const wave = await initiateWavePayment(montant, s.id, successUrl, errorUrl);
      transactionId = wave.transactionId;
      checkoutUrl = wave.checkoutUrl;
      await prisma.souscriptionAccident.update({
        where: { id: s.id },
        data: { waveTransactionId: transactionId },
      });
    }

    await notifyPartenaire(
      resolu.partenaireId,
      "souscription",
      "Nouvelle souscription Accidents",
      `Nouveau client accident (${montant} FCFA) via votre QR code.`,
      "/partenaire/souscriptions"
    );

    res.status(201).json({
      souscriptionId: s.id,
      montant,
      capitalGaranti,
      checkoutUrl,
      // Paiement Djogana (pas de redirection Wave) : URL vers laquelle
      // naviguer côté client une fois le paiement confirmé par OTP.
      successUrl,
      transactionId,
      moyenPaiement: data.moyenPaiement,
    });
  })
);

/** Webhook Wave CI : confirme ou marque comme échoué */
publicRouter.post(
  "/wave/callback",
  asyncHandler(async (req, res) => {
    // Sécurité : vérifie que la requête provient bien de Wave via la signature HMAC.
    // Sans WAVE_WEBHOOK_SECRET configuré, on refuse tout callback plutôt que de
    // l'accepter sans vérification (fail-closed) — en mode stub (pas de
    // WAVE_API_KEY), ce webhook n'est de toute façon jamais appelé, la
    // confirmation se fait immédiatement à la création (voir plus haut).
    const webhookSecret =
      process.env.WAVE_WEBHOOK_SECRET || process.env.WAVE_HMAC_SECRET;
    if (!webhookSecret) {
      console.error(
        "[Wave callback] WAVE_WEBHOOK_SECRET non défini — callback refusé."
      );
      return res.status(401).json({ error: "Webhook non configuré" });
    }
    const valid = verifyWaveSignature(
      (req as RawBodyRequest).rawBody,
      req.headers["wave-signature"] as string | undefined,
      webhookSecret
    );
    if (!valid) {
      return res.status(401).json({ error: "Signature webhook invalide" });
    }

    // Wave CI envoie : { id, client_reference, payment_status, amount, currency, transaction_id }
    // Compatibilité format legacy : { souscriptionId, status }
    const body = req.body as {
      client_reference?: string;
      payment_status?: "succeeded" | "failed";
      id?: string;
      amount?: string | number;
      souscriptionId?: string;
      status?: "confirme" | "echoue";
    };

    const reference = body.client_reference ?? body.souscriptionId;
    if (!reference) return res.status(400).json({ error: "client_reference manquant" });

    const isConfirme =
      body.payment_status === "succeeded" || body.status === "confirme";

    // Le montant doit toujours être fourni sur une confirmation : sans lui,
    // le contrôle de cohérence ci-dessous (comparaison au montant attendu)
    // serait silencieusement sauté, ce qui permettrait de confirmer un
    // paiement sans jamais prouver le montant réellement payé.
    if (isConfirme && body.amount == null) {
      return res.status(400).json({ error: "amount manquant" });
    }

    const s = await prisma.souscriptionAccident.findUnique({
      where: { id: reference },
    });

    if (s) {
      const renouvellementEnCours = !!s.renouvellementEnCoursDepuis;
      // Idempotent — sauf si un renouvellement est en cours : la ligne est
      // déjà "confirme" (couverture existante), mais ce callback correspond à
      // un NOUVEAU paiement (celui du renouvellement), pas à celui déjà traité.
      if (s.waveStatut === "confirme" && !renouvellementEnCours) {
        return res.json({ ok: true, statut: "confirme" });
      }

      if (!isConfirme) {
        if (renouvellementEnCours) {
          // Échec du paiement de renouvellement : la couverture en cours
          // n'est pas remise en cause, on efface juste la tentative — l'admin
          // peut relancer à nouveau depuis la page Clients Accident.
          await prisma.souscriptionAccident.update({
            where: { id: s.id },
            data: { renouvellementEnCoursDepuis: null },
          });
          return res.json({ ok: true, statut: "renouvellement_echoue" });
        }
        await prisma.souscriptionAccident.update({
          where: { id: s.id },
          data: { waveStatut: "echoue" },
        });
        // Envoyer WhatsApp avec lien de relance
        const appUrl = process.env.APP_PUBLIC_URL || "http://localhost:5173";
        const partenaire = await prisma.partenaire.findUnique({
          where: { id: s.partenaireId },
          select: { qrAccidentToken: true },
        });
        if (partenaire?.qrAccidentToken) {
          const retryUrl = `${appUrl}/s/accident/${partenaire.qrAccidentToken}?retry=${s.id}`;
          await sendSMS(s.telephone, messageAccidentEchec(s.prenom, s.montantPrime, retryUrl));
        }
        return res.json({ ok: true, statut: "echoue" });
      }

      // Vérifie que le montant payé correspond bien à la prime attendue
      if (body.amount != null && Number(body.amount) !== s.montantPrime) {
        console.error(
          `[Wave callback] Montant incohérent pour ${s.id} : payé ${body.amount}, attendu ${s.montantPrime}`
        );
        return res.status(400).json({ error: "Montant payé incohérent" });
      }

      await confirmerAccident(s);
      return res.json({ ok: true, statut: "confirme" });
    }

    // Modèle générique par échéance (RelaxMoto/RelaxAuto) : client_reference = Paiement.id
    const p = await prisma.paiement.findUnique({ where: { id: reference } });
    if (!p) return res.status(404).json({ error: "Échéance introuvable" });

    if (p.statut === "paye") return res.json({ ok: true, statut: "paye" });

    if (!isConfirme) {
      await prisma.paiement.update({ where: { id: p.id }, data: { statut: "echoue" } });
      if (p.estRenouvellement) {
        // Échec d'un paiement de RENOUVELLEMENT (relance admin) : la
        // couverture en cours n'est pas remise en cause, on efface juste la
        // tentative — l'admin peut relancer à nouveau.
        await prisma.souscription.update({
          where: { id: p.souscriptionId },
          data: { renouvellementEnCoursDepuis: null },
        });
      }
      return res.json({ ok: true, statut: "echoue" });
    }

    if (body.amount != null && Number(body.amount) !== p.montant) {
      console.error(
        `[Wave callback] Montant incohérent pour échéance ${p.id} : payé ${body.amount}, attendu ${p.montant}`
      );
      return res.status(400).json({ error: "Montant payé incohérent" });
    }

    await confirmerEcheance(p);
    res.json({ ok: true, statut: "paye" });
  })
);

/**
 * Paiement Djogana (Peya Pay) — générique à tous les produits payants, voir
 * services/djogana.ts. `type`/`id` identifient la ligne à payer : "accident"
 * pointe vers SouscriptionAccident, "echeance" vers Paiement (tous les autres
 * produits, formule unique ou abonnement, passent par ce modèle générique).
 * Le montant n'est jamais pris dans la requête, toujours relu en base.
 */
const djoganaRefSchema = z.object({
  type: z.enum(["accident", "echeance"]),
  id: z.string().min(1),
  telephone: z.string().min(6),
});

/** Récupère (montant, téléphone attendu) pour une référence de paiement Djogana. */
async function resoudreReferenceDjogana(
  type: "accident" | "echeance",
  id: string
): Promise<{ montant: number; telephone: string } | null> {
  if (type === "accident") {
    const s = await prisma.souscriptionAccident.findUnique({
      where: { id },
      select: { montantPrime: true, telephone: true },
    });
    return s ? { montant: s.montantPrime, telephone: s.telephone } : null;
  }
  const p = await prisma.paiement.findUnique({
    where: { id },
    select: { montant: true, souscription: { select: { telephone: true, validationStatut: true } } },
  });
  // Assurances Santé : rien à payer tant que la demande n'est pas validée.
  if (!p || paiementBloqueParValidation(p.souscription.validationStatut)) return null;
  return { montant: p.montant, telephone: p.souscription.telephone };
}

const MESSAGE_RESERVE_ORANGE_MONEY = "Ce contrat se paie uniquement par Orange Money.";

/** Les produits de la clé API Orange (`apiOnly`) ne se paient jamais par Peya pay. */
async function echeanceReserveeAOrangeMoney(paiementId: string): Promise<boolean> {
  const p = await prisma.paiement.findFirst({
    where: { id: paiementId, souscription: { produit: { apiOnly: true } } },
    select: { id: true },
  });
  return p !== null;
}

/** Étape 1 : vérifie que le téléphone a un compte Djogana puis envoie l'OTP. */
publicRouter.post(
  "/paiement-djogana/otp",
  asyncHandler(async (req, res) => {
    const data = djoganaRefSchema.parse(req.body);
    const ref = await resoudreReferenceDjogana(data.type, data.id);
    if (!ref) return res.status(404).json({ error: "Paiement introuvable" });
    if (numeroLocal(ref.telephone) !== numeroLocal(data.telephone)) {
      return res.status(400).json({ error: "Numéro de téléphone incohérent avec la souscription" });
    }
    if (data.type === "echeance" && (await echeanceReserveeAOrangeMoney(data.id))) {
      return res.status(400).json({ error: MESSAGE_RESERVE_ORANGE_MONEY });
    }

    // Les appels à l'API Djogana ne doivent jamais remonter comme une 500
    // générique (invisible côté client) — on renvoie le message réel de
    // l'échec pour pouvoir diagnostiquer sans accès aux logs serveur.
    let compte;
    try {
      compte = await rechercherPayeurDjogana(data.telephone);
    } catch (e) {
      console.error("[Djogana] recherche payeur", e);
      return res.status(502).json({
        error: `Peya pay indisponible (recherche du compte) : ${e instanceof Error ? e.message : "erreur inconnue"}`,
      });
    }
    if (compte.compte === null) {
      console.warn(`[Djogana] compte introuvable pour ${compte.gsm} : ${compte.reponse}`);
      return res.status(404).json({
        error: `Aucun compte Peya pay trouvé pour le ${compte.gsm}. Le client doit d'abord en créer un. (Réponse Peya pay : ${compte.reponse})`,
      });
    }
    try {
      await envoyerOtpDjogana(data.telephone);
    } catch (e) {
      console.error("[Djogana] envoi OTP", e);
      return res.status(502).json({
        error: `Peya pay indisponible (envoi du code) : ${e instanceof Error ? e.message : "erreur inconnue"}`,
      });
    }
    res.json({ ok: true });
  })
);

/** Étape 2 : valide l'OTP, débite le compte du client et confirme la souscription. */
publicRouter.post(
  "/paiement-djogana/confirmer",
  asyncHandler(async (req, res) => {
    const data = djoganaRefSchema.extend({ otp: z.string().min(3).max(10) }).parse(req.body);

    if (data.type === "accident") {
      const s = await prisma.souscriptionAccident.findUnique({ where: { id: data.id } });
      if (!s) return res.status(404).json({ error: "Souscription introuvable" });
      if (numeroLocal(s.telephone) !== numeroLocal(data.telephone)) {
        return res.status(400).json({ error: "Numéro de téléphone incohérent avec la souscription" });
      }
      if (s.waveStatut === "confirme" && !s.renouvellementEnCoursDepuis) {
        return res.json({ statut: "paye" }); // déjà confirmé (idempotence)
      }
      const otp = await validerOtpDjogana(data.telephone, data.otp);
      if (!otp.valide) return res.status(400).json({ error: otp.message });
      const paiement = await creerPaiementDjogana(data.telephone, s.montantPrime, s.id);
      if (!paiement.reussi) {
        return res.status(402).json({ error: paiement.message || "Paiement refusé" });
      }
      await prisma.souscriptionAccident.update({
        where: { id: s.id },
        data: { djoganaTransactionId: paiement.transactionId },
      });
      await confirmerAccident(s);
      return res.json({ statut: "paye" });
    }

    const p = await prisma.paiement.findUnique({
      where: { id: data.id },
      include: { souscription: { select: { telephone: true, validationStatut: true } } },
    });
    if (!p) return res.status(404).json({ error: "Échéance introuvable" });
    // Vérifié AVANT tout débit Peya pay : confirmerEcheance refuserait ensuite
    // d'activer le contrat, mais le compte du client aurait déjà été prélevé.
    if (paiementBloqueParValidation(p.souscription.validationStatut)) {
      return res.status(403).json({ error: "Cette demande doit d'abord être validée par SIM Assurances." });
    }
    if (numeroLocal(p.souscription.telephone) !== numeroLocal(data.telephone)) {
      return res.status(400).json({ error: "Numéro de téléphone incohérent avec la souscription" });
    }
    if (p.statut === "paye") return res.json({ statut: "paye" }); // déjà confirmé (idempotence)
    // Vérifié lui aussi AVANT tout débit Peya pay.
    if (await echeanceReserveeAOrangeMoney(p.id)) {
      return res.status(400).json({ error: MESSAGE_RESERVE_ORANGE_MONEY });
    }

    const otp = await validerOtpDjogana(data.telephone, data.otp);
    if (!otp.valide) return res.status(400).json({ error: otp.message });
    const paiement = await creerPaiementDjogana(data.telephone, p.montant, p.id);
    if (!paiement.reussi) {
      return res.status(402).json({ error: paiement.message || "Paiement refusé" });
    }
    await prisma.paiement.update({
      where: { id: p.id },
      data: { djoganaTransactionId: paiement.transactionId },
    });
    await confirmerEcheance(p);
    res.json({ statut: "paye" });
  })
);

/**
 * Paiement Orange Money Web Payment — voir services/orangeMoney.ts et paiementOrangeMoney.ts.
 * Le formulaire crée d'abord la souscription en attente (/initiate*, moyenPaiement "orange_money"),
 * puis appelle /paiement-orange-money/initier avec la référence de la ligne à payer (même
 * convention type/id que Peya pay) et la page SIM où revenir. Le montant est toujours relu en base.
 *
 * Orange limite return_url/cancel_url/notif_url à 120 caractères : on lui donne donc des URL
 * courtes de CE serveur (/orange-money/retour|annulation/:tentative), qui redirigent ensuite vers
 * la page SIM mémorisée (validée : même origine que APP_PUBLIC_URL, jamais une URL arbitraire).
 */
const orangeMoneyInitSchema = z.object({
  type: z.enum(["accident", "echeance"]),
  id: z.string().min(1),
  retourUrl: z.string().url().max(2000),
});

publicRouter.post(
  "/paiement-orange-money/initier",
  asyncHandler(async (req, res) => {
    const data = orangeMoneyInitSchema.parse(req.body);
    if (!urlDuSite(data.retourUrl)) return res.status(400).json({ error: "URL de retour invalide" });

    // Même résolution que Peya pay : montant relu en base, Santé bloquée tant que non validée.
    const ref = await resoudreReferenceDjogana(data.type, data.id);
    if (!ref) return res.status(404).json({ error: "Paiement introuvable" });

    const dejaPaye =
      data.type === "echeance"
        ? (await prisma.paiement.findUnique({ where: { id: data.id }, select: { statut: true } }))?.statut === "paye"
        : await prisma.souscriptionAccident
            .findUnique({ where: { id: data.id }, select: { waveStatut: true, renouvellementEnCoursDepuis: true } })
            .then((s) => s?.waveStatut === "confirme" && !s.renouvellementEnCoursDepuis);
    if (dejaPaye) return res.json({ paymentUrl: data.retourUrl, dejaPaye: true });

    try {
      const paymentUrl = await ouvrirPaiementOrangeMoney({
        cible: data.type,
        cibleId: data.id,
        montant: ref.montant,
        retourUrl: data.retourUrl,
      });
      res.json({ paymentUrl });
    } catch (e) {
      if (!(e instanceof ErreurOrangeMoney)) throw e;
      res.status(502).json({ error: e.message });
    }
  })
);

/**
 * Notification Orange (notif_url) : { status, notif_token, txnid }, envoyée quand la transaction
 * se termine en SUCCESS ou FAILED. Orange ne signe pas ses notifications : le notif_token, reçu à
 * l'initiation et connu de nous seuls, prouve l'origine. Par prudence on redemande en plus l'état
 * réel à Orange (transactionstatus) ; on ne s'en remet au corps de la notification que si Orange
 * ne répond pas.
 */
publicRouter.post(
  "/orange-money/notification",
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as { status?: string; notif_token?: string; txnid?: string };
    if (!body.notif_token) return res.status(400).json({ error: "notif_token manquant" });
    const t = await prisma.tentativeOrangeMoney.findUnique({ where: { notifToken: String(body.notif_token) } });
    if (!t) return res.status(404).json({ error: "Transaction inconnue" });

    const issue =
      (await synchroniserTentativeOrangeMoney(t)) ??
      (await appliquerStatutOrangeMoney(t, String(body.status ?? "PENDING"), body.txnid ? String(body.txnid) : null));
    res.json({ ok: true, statut: issue });
  })
);

/** Retour du client depuis la page Orange : on demande l'état à Orange puis on renvoie vers la page SIM. */
publicRouter.get(
  "/orange-money/retour/:id",
  asyncHandler(async (req, res) => {
    const t = await prisma.tentativeOrangeMoney.findUnique({ where: { id: req.params.id } });
    if (!t) return res.redirect(302, process.env.APP_PUBLIC_URL || "/");
    const issue = await synchroniserTentativeOrangeMoney(t).catch(() => null);
    // Paiement encore en cours (PENDING) : la page SIM interroge /verify jusqu'à la confirmation.
    res.redirect(302, issue === "echoue" ? urlEchecDepuisRetour(t.retourUrl) : t.retourUrl);
  })
);

/** Annulation sur la page Orange : retour vers la page d'échec, d'où le client peut réessayer. */
publicRouter.get(
  "/orange-money/annulation/:id",
  asyncHandler(async (req, res) => {
    const t = await prisma.tentativeOrangeMoney.findUnique({ where: { id: req.params.id } });
    if (!t) return res.redirect(302, process.env.APP_PUBLIC_URL || "/");
    res.redirect(302, urlEchecDepuisRetour(t.retourUrl));
  })
);

/**
 * Vérifie l'état du paiement directement auprès de Wave et confirme si payé.
 * Appelé par le frontend au retour du paiement (filet de sécurité si le webhook
 * n'arrive pas). Renvoie le statut courant de la souscription.
 */
publicRouter.get(
  "/souscriptions/accident/:id/verify",
  asyncHandler(async (req, res) => {
    // Paiement Orange Money éventuel (filet si la notification n'est pas arrivée) — avant la relecture.
    await synchroniserOrangeMoneyPour("accident", req.params.id);
    const s = await prisma.souscriptionAccident.findUnique({
      where: { id: req.params.id },
    });
    if (!s) return res.status(404).json({ error: "Souscription introuvable" });

    const statut = await verifierPaiementAccident(s);
    res.json({ statut });
  })
);

/**
 * Informations publiques d'une souscription accident (pour flux de relance).
 * N'existe que pour RELANCER un paiement non abouti (le lien `?retry=<id>` n'est
 * envoyé par SMS qu'après un échec Wave) : une souscription déjà confirmée n'a
 * plus de raison d'être servie sans compte (audit sécurité 2026-10-05).
 */
publicRouter.get(
  "/souscriptions/accident/:id/info",
  asyncHandler(async (req, res) => {
    const s = await prisma.souscriptionAccident.findUnique({
      where: { id: req.params.id },
      include: {
        partenaire: { select: { nomCommerce: true } },
      },
    });
    if (!s || s.waveStatut === "confirme") return res.status(404).json({ error: "Souscription introuvable" });
    res.json({
      id: s.id,
      nom: s.nom,
      prenom: s.prenom,
      telephone: s.telephone,
      dateNaissance: s.dateNaissance,
      montant: s.montantPrime,
      capitalGaranti: s.capitalGaranti,
      waveStatut: s.waveStatut,
      partenaire: s.partenaire.nomCommerce,
      signature: s.signature,
    });
  })
);

/** Récupère les données du contrat après paiement Wave (accès public, lecture seule) */
publicRouter.get(
  "/souscriptions/accident/:id/contrat",
  asyncHandler(async (req, res) => {
    const s = await prisma.souscriptionAccident.findUnique({
      where: { id: req.params.id },
      include: { partenaire: { select: { nomCommerce: true } } },
    });
    if (!s || s.waveStatut !== "confirme") {
      return res.status(404).json({ error: "Contrat non disponible" });
    }
    // Lien de retour de paiement : valable 48 h (voir services/retourPaiement.ts).
    if (!retourPaiementRecent(s.updatedAt)) {
      return res.status(410).json({ error: MESSAGE_LIEN_RETOUR_EXPIRE, code: "lien_expire" });
    }
    res.json({
      souscriptionId: s.id,
      numeroPolice: s.numeroPolice,
      montant: s.montantPrime,
      capitalGaranti: s.capitalGaranti,
      dateDebut: s.dateDebut,
      dateFin: s.dateFin,
      dateNaissance: s.dateNaissance,
      nom: s.nom,
      prenom: s.prenom,
      telephone: s.telephone,
      partenaire: s.partenaire.nomCommerce,
      signature: s.signature,
      // Jamais les IMAGES de la pièce d'identité et du selfie par ce lien public
      // (identifiant seul = clé d'accès) : le client n'a besoin que de savoir
      // si le dépôt a déjà été fait (audit sécurité 2026-10-05).
      pieceIdentiteDeposee: !!s.pieceIdentiteUrl,
      selfieDeposee: !!s.selfieUrl,
    });
  })
);

/**
 * Dépôt de la pièce d'identité + du selfie pour établir la carte virtuelle de
 * prise en charge — uniquement après confirmation du paiement (le formulaire
 * de collecte n'apparaît côté client qu'à ce moment-là).
 */
const cartePhotosSchema = z.object({
  pieceIdentiteUrl: dataUrlImage,
  selfieUrl: dataUrlImage,
});

publicRouter.patch(
  "/souscriptions/accident/:id/carte-photos",
  asyncHandler(async (req, res) => {
    const data = cartePhotosSchema.parse(req.body);
    const s = await prisma.souscriptionAccident.findUnique({ where: { id: req.params.id } });
    if (!s || s.waveStatut !== "confirme") {
      return res.status(404).json({ error: "Souscription non disponible" });
    }
    // Cette route n'est protégée que par l'id de souscription (visible dans
    // l'URL de retour Wave, donc potentiellement dans des logs/historiques) :
    // le dépôt n'est donc accepté que dans les 48 h suivant le paiement
    // (audit sécurité 2026-10-05) — passé ce délai, un id récupéré ne permet
    // plus de faire figurer SA photo sur la carte de quelqu'un d'autre. Et une
    // fois les photos déposées une première fois, on refuse tout dépôt suivant
    // plutôt que de permettre un remplacement (fraude à l'identité).
    if (!retourPaiementRecent(s.updatedAt)) {
      return res.status(410).json({ error: MESSAGE_LIEN_RETOUR_EXPIRE, code: "lien_expire" });
    }
    if (s.pieceIdentiteUrl || s.selfieUrl) {
      return res.status(409).json({ error: "Les documents ont déjà été déposés pour cette souscription." });
    }
    const updated = await prisma.souscriptionAccident.update({
      where: { id: s.id },
      data: { pieceIdentiteUrl: data.pieceIdentiteUrl, selfieUrl: data.selfieUrl },
    });
    res.json({ id: updated.id, pieceIdentiteUrl: updated.pieceIdentiteUrl, selfieUrl: updated.selfieUrl });
  })
);

/**
 * RelaxMoto/RelaxAuto : initiation d'un abonnement à paiement échelonné.
 * `tarif.prime` est la prime annuelle de référence ; `cycle` détermine le
 * nombre d'échéances (5 hebdomadaires, 12 mensuelles, ou 1 annuelle) et leur
 * montant. Seule la 1ère échéance est payée immédiatement via Wave ; elle
 * active l'abonnement (police + carte de prise en charge).
 */
// Champs requis par l'intégration NOVELIA (services/novelia.ts) pour les 6
// produits Accidents (RelaxMoto/Auto, RelaxVoyage, RelaxAccidents Frais
// Médicaux[_livreurs]/générale) — partagés entre relaxSchema et formuleSchema.
const champsNovelia = {
  civilite: z.enum(["M.", "MLLE", "MME"]).optional(),
  ville: z.string().min(1).max(120).optional(),
  commune: z.string().min(1).max(120).optional(),
  adresse: z.string().min(1).max(200).optional(),
  numeroPieceIdentite: z.string().min(1).max(60).optional(),
};

const relaxSchema = z.object({
  qrToken: z.string(),
  nom: z.string().min(1),
  prenom: z.string().min(1),
  telephone: z.string().min(6),
  dateNaissance: optionalDate,
  // Affiché sur la carte de prise en charge (refonte Novelia).
  sexe: z.enum(["masculin", "feminin"]).optional(),
  cycle: z.enum(["mensuel", "annuel"]),
  // Nombre de cycles souscrits d'avance (2 = deux mois ou deux ans). Borné
  // ici : la prime et la durée de couverture en découlent directement, on ne
  // fait donc jamais confiance à une valeur arbitraire venue du client.
  nombrePeriodes: z.number().int().min(1).max(MAX_PERIODES_RELAX).optional(),
  // Bénéficiaire de la garantie Décès — exigé (voir services/beneficiaireDeces.ts).
  ...champsBeneficiaire,
  // Signée avant le paiement Wave — stockée dans `donneesSpecifiques` comme
  // pour RelaxAccidents Frais Médicaux/RelaxVoyage (le modèle générique n'a
  // pas de colonne `signature` dédiée), lue par mapperSouscriptionGenerique.
  signature: dataUrlImage.optional(),
  // Photo CNI/Permis + selfie (data URL), capturées depuis le téléphone du
  // souscripteur — voir documentSchema pour le dépôt effectif après création
  // de la souscription (id requis).
  ...champsNovelia,
  ...moyenPaiementField,
});

/**
 * SecurPro (Assurances Dommages) — réutilise TEL QUEL le moteur de calcul déjà
 * implémenté côté IMF (calculerSecurpro/BaremeSecurpro), vérifié conforme au
 * document TARIF SECURHOME+_SECURPRO.docx. Seul le canal de distribution
 * change (QR self-service plutôt qu'agent IMF) — mêmes taux, même barème
 * (GET /public/baremes/securpro ci-dessus), même rendu de contrat
 * (ContratSecurpro/renderContratSecurpro, étendu de nomCommercial/referenceCIE).
 * Enregistrée AVANT la route générique `/souscriptions/:produit/initiate`
 * ci-dessous (même piège d'ordre de routage Express que RelaxAccidents générale).
 */
const securproDommagesSchema = z.object({
  qrToken: z.string(),
  nom: z.string().min(1).max(120),
  prenom: z.string().min(1).max(120),
  nomCommercial: z.string().max(200).optional(),
  ville: z.string().min(1).max(120),
  communeQuartier: z.string().min(1).max(120),
  refFacture: z.string().min(1).max(120),
  telephone: z.string().min(6),
  signature: dataUrlImage.optional(),
  classe: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  statutOccupation: z.enum(["proprietaire", "locataire"]),
  valeurBatiment: z.number().finite().min(0).optional(),
  loyerMensuel: z.number().finite().min(0).optional(),
  contenu: z.number().finite().min(0),
  dansMarche: z.boolean(),
  gardien: z.boolean(),
  extincteur: z.boolean(),
  volContenu: z.boolean(),
  majorationVolContenu: z.boolean().optional(),
  volCaisseCapital: z.number().finite().optional(),
  majorationVolCaisse: z.boolean().optional(),
  ddeCapital: z.number().finite().optional(),
  deCapital: z.number().finite().optional(),
  bdgCapital: z.number().finite().optional(),
  // Périodicité de la prime choisie par le souscripteur (annuelle par défaut
  // pour les anciens clients) — voir services/periodiciteDommages.ts.
  cycle: cycleDommagesSchema,
  ...moyenPaiementField,
});

publicRouter.post(
  "/souscriptions/securpro_dommages/initiate",
  asyncHandler(async (req, res) => {
    const data = securproDommagesSchema.parse(req.body);
    if (!data.signature) return res.status(400).json({ error: MESSAGE_SIGNATURE_OBLIGATOIRE, code: "signature_requise" });

    if (data.statutOccupation === "proprietaire" && data.valeurBatiment == null) {
      return res.status(400).json({ error: "Valeur du bâtiment manquante." });
    }
    if (data.statutOccupation === "locataire" && data.loyerMensuel == null) {
      return res.status(400).json({ error: "Loyer mensuel manquant." });
    }
    if (
      !capitalDansListe(data.volCaisseCapital, VOL_CAISSE_CAPITAUX) ||
      !capitalDansListe(data.ddeCapital, DDE_CAPITAUX) ||
      !capitalDansListe(data.deCapital, DE_CAPITAUX) ||
      !capitalDansListe(data.bdgCapital, BDG_CAPITAUX)
    ) {
      return res.status(400).json({ error: "Capital choisi invalide pour une garantie." });
    }

    const resolu = await resoudreQrCodeGenerique("securpro_dommages", data.qrToken);
    if (!resolu) return res.status(404).json({ error: "QR invalide pour ce produit" });
    const { produit: prod, qr } = resolu;

    if (await produitDesactivePourPartenaire(qr.partenaireId, prod.id)) {
      return res.status(403).json({ error: MESSAGE_PRODUIT_DESACTIVE });
    }
    if (await souscriptionDejaExistante(prod.id, data.nom, data.telephone)) {
      return res.status(409).json({ error: MESSAGE_DOUBLON });
    }

    const baremeRow = await prisma.baremeSecurpro.findUnique({ where: { classe: data.classe } });
    if (!baremeRow) return res.status(400).json({ error: "Barème SECURPRO introuvable pour cette classe." });

    const input: SecurproInput = {
      classe: data.classe,
      statutOccupation: data.statutOccupation,
      valeurBatiment: data.valeurBatiment,
      loyerMensuel: data.loyerMensuel,
      contenu: data.contenu,
      dansMarche: data.dansMarche,
      gardien: data.gardien,
      extincteur: data.extincteur,
      volContenu: data.volContenu,
      majorationVolContenu: data.majorationVolContenu,
      volCaisseCapital: data.volCaisseCapital,
      majorationVolCaisse: data.majorationVolCaisse,
      ddeCapital: data.ddeCapital,
      deCapital: data.deCapital,
      bdgCapital: data.bdgCapital,
    };
    // Mode `plafonner` : un capital entre la limite assurable et le capital de
    // la classe est assuré À LA LIMITE (le client en est informé avant de
    // payer) ; au-delà du capital de la classe, SIM Assurances ne l'assure pas.
    const resultatAnnuel = calculerSecurpro(
      input,
      {
        classe: data.classe,
        limiteCapital: baremeRow.limiteCapital,
        tauxIncendie: baremeRow.tauxIncendie,
      },
      { plafonner: true }
    );

    if (resultatAnnuel.depassementPlafond) {
      return res.status(400).json({ error: messageCapitalRefuse(resultatAnnuel) });
    }
    // Barème annuel ; un contrat mensuel paie la prime annuelle ÷ 10 (voir
    // services/periodiciteDommages.ts). `resultat` est la prime d'UNE période.
    const resultat = appliquerPeriodicite(resultatAnnuel, data.cycle);

    // Un client qui a déjà un espace doit s'y connecter pour souscrire un autre produit (services/accesClient.ts).
    const refusEspaceClient = await refusSiEspaceClientExistant(req.headers.authorization, data);
    if (refusEspaceClient) return res.status(403).json(refusEspaceClient);
    const client = await resoudreOuCreerClient(data.telephone, data.nom, data.prenom);
    const s = await prisma.souscription.create({
      data: {
        produitId: prod.id,
        partenaireId: qr.partenaireId,
        agentDistributionId: qr.agentDistributionId,
        clientId: client.id,
        nom: data.nom,
        prenom: data.prenom,
        telephone: data.telephone,
        montantPrime: resultat.primeTTC,
        capitalGaranti: Math.round(resultat.capitauxTotaux),
        waveStatut: "en_attente",
        nombreEcheances: 1,
        donneesSpecifiques: {
          signature: data.signature ?? null,
          nom: data.nom,
          prenom: data.prenom,
          nomCommercial: data.nomCommercial ?? null,
          ville: data.ville,
          communeQuartier: data.communeQuartier,
          refFacture: data.refFacture,
          classe: data.classe,
          statutOccupation: data.statutOccupation,
          valeurBatiment: data.valeurBatiment ?? null,
          loyerMensuel: data.loyerMensuel ?? null,
          contenu: data.contenu,
          dansMarche: data.dansMarche,
          gardien: data.gardien,
          extincteur: data.extincteur,
          volContenu: data.volContenu,
          majorationVolContenu: data.majorationVolContenu ?? null,
          volCaisseCapital: data.volCaisseCapital ?? null,
          majorationVolCaisse: data.majorationVolCaisse ?? null,
          ddeCapital: data.ddeCapital ?? null,
          deCapital: data.deCapital ?? null,
          bdgCapital: data.bdgCapital ?? null,
          cycle: data.cycle,
        },
        resultat: JSON.parse(JSON.stringify(resultat)),
        paiements: {
          create: { numeroEcheance: 1, montant: resultat.primeTTC, dateEcheance: new Date() },
        },
      },
    });

    const echeance = await prisma.paiement.findUniqueOrThrow({
      where: { souscriptionId_numeroEcheance: { souscriptionId: s.id, numeroEcheance: 1 } },
    });

    const appUrl = process.env.APP_PUBLIC_URL || "http://localhost:5173";
    const successUrl = `${appUrl}/s/securpro_dommages/${data.qrToken}?paid=${echeance.id}`;
    const errorUrl = `${appUrl}/s/securpro_dommages/${data.qrToken}?paiement=echec`;

    // Partenaire à paiement désactivé (Super Administrateur) : confirmation immédiate, sans Wave ni Djogana.
    const paiementDesactive = await partenaireSansPaiement(s.partenaireId);
    let checkoutUrl: string | null = null;
    let transactionId: string | null = null;

    if (!paiementDesactive && data.moyenPaiement !== "wave") {
      // Paiement Djogana : pas de redirection, confirmé par OTP ensuite —
      // voir POST /public/paiement-djogana/confirmer (type "echeance").
    } else if (paiementDesactive || !process.env.WAVE_API_KEY) {
      transactionId = paiementDesactive ? marqueSansPaiement(echeance.id) : `STUB-${echeance.id.slice(0, 8)}`;
      await prisma.paiement.update({ where: { id: echeance.id }, data: { waveTransactionId: transactionId } });
      await confirmerEcheance({ ...echeance, waveTransactionId: transactionId });
      checkoutUrl = successUrl;
    } else {
      const wave = await initiateWavePayment(echeance.montant, echeance.id, successUrl, errorUrl);
      transactionId = wave.transactionId;
      checkoutUrl = wave.checkoutUrl;
      await prisma.paiement.update({ where: { id: echeance.id }, data: { waveTransactionId: transactionId } });
    }

    await notifyPartenaire(
      qr.partenaireId,
      "souscription",
      `Nouvelle souscription ${prod.libelle}`,
      `Nouveau client ${prod.libelle} (${resultat.primeTTC} FCFA) via votre QR code.`,
      "/partenaire/souscriptions"
    );

    res.status(201).json({
      souscriptionId: s.id,
      echeanceId: echeance.id,
      montant: resultat.primeTTC,
      resultat,
      // Capital assuré à la limite : le client en est averti sur l'écran de succès.
      avertissement: resultat.capitalPlafonne ? messageCapitalPlafonne(resultat) : null,
      checkoutUrl,
      successUrl,
      transactionId,
      moyenPaiement: data.moyenPaiement,
    });
  })
);

/**
 * SecurHome+ (Assurances Dommages) — moteur de calcul propre (aucun équivalent
 * IMF existant, contrairement à SecurPro), voir services/securhomeDommages.ts.
 * Enregistrée AVANT la route générique `/souscriptions/:produit/initiate`
 * ci-dessous (même piège d'ordre de routage Express que RelaxAccidents générale).
 */
const securhomeDommagesSchema = z.object({
  qrToken: z.string(),
  nom: z.string().min(1).max(120),
  prenom: z.string().min(1).max(120),
  ville: z.string().min(1).max(120),
  communeQuartier: z.string().min(1).max(120),
  refFacture: z.string().min(1).max(120),
  // Référence SODECI (facultative), lieu d'habitation précis et photo de la facture — exigés par
  // services/champsDommages.ts (2026-11-19).
  refSodeci: champsDommagesSchema.refSodeci,
  lieuHabitation: champsDommagesSchema.lieuHabitation,
  photoFacture: champsDommagesSchema.photoFacture,
  // Informatif uniquement — n'entre pas dans le calcul de la prime (confirmé
  // avec l'utilisateur).
  nombrePieces: z.number().int().min(0).optional(),
  telephone: z.string().min(6),
  signature: dataUrlImage.optional(),
  statutOccupation: z.enum(["proprietaire", "locataire"]),
  valeurBatiment: z.number().finite().min(0).optional(),
  loyerMensuel: z.number().finite().min(0).optional(),
  contenu: z.number().finite().min(0),
  gardien: z.boolean(),
  extincteur: z.boolean(),
  camera: z.boolean(),
  volContenu: z.boolean(),
  ddeCapital: z.number().finite().optional(),
  deCapital: z.number().finite().optional(),
  bdgCapital: z.number().finite().optional(),
  cycle: cycleDommagesSchema,
  ...moyenPaiementField,
});

publicRouter.post(
  "/souscriptions/securhome_dommages/initiate",
  asyncHandler(async (req, res) => {
    const data = securhomeDommagesSchema.parse(req.body);
    if (!data.signature) return res.status(400).json({ error: MESSAGE_SIGNATURE_OBLIGATOIRE, code: "signature_requise" });
    const erreurChamps = verifierChampsDommages("securhome_dommages", data);
    if (erreurChamps) return res.status(400).json({ error: erreurChamps });

    if (data.statutOccupation === "proprietaire" && data.valeurBatiment == null) {
      return res.status(400).json({ error: "Valeur du bâtiment manquante." });
    }
    if (data.statutOccupation === "locataire" && data.loyerMensuel == null) {
      return res.status(400).json({ error: "Loyer mensuel manquant." });
    }

    const resolu = await resoudreQrCodeGenerique("securhome_dommages", data.qrToken);
    if (!resolu) return res.status(404).json({ error: "QR invalide pour ce produit" });
    const { produit: prod, qr } = resolu;

    if (await produitDesactivePourPartenaire(qr.partenaireId, prod.id)) {
      return res.status(403).json({ error: MESSAGE_PRODUIT_DESACTIVE });
    }
    if (await souscriptionDejaExistante(prod.id, data.nom, data.telephone)) {
      return res.status(409).json({ error: MESSAGE_DOUBLON });
    }

    const input: SecurhomeInput = {
      statutOccupation: data.statutOccupation,
      valeurBatiment: data.valeurBatiment,
      loyerMensuel: data.loyerMensuel,
      contenu: data.contenu,
      gardien: data.gardien,
      extincteur: data.extincteur,
      camera: data.camera,
      volContenu: data.volContenu,
      ddeCapital: data.ddeCapital,
      deCapital: data.deCapital,
      bdgCapital: data.bdgCapital,
    };
    let resultat;
    try {
      // Barème annuel ; un contrat mensuel paie la prime annuelle ÷ 10.
      resultat = appliquerPeriodicite(calculerSecurhome(input), data.cycle);
    } catch (e) {
      return res.status(400).json({ error: e instanceof Error ? e.message : "Entrées invalides." });
    }

    // Un client qui a déjà un espace doit s'y connecter pour souscrire un autre produit (services/accesClient.ts).
    const refusEspaceClient = await refusSiEspaceClientExistant(req.headers.authorization, data);
    if (refusEspaceClient) return res.status(403).json(refusEspaceClient);
    const client = await resoudreOuCreerClient(data.telephone, data.nom, data.prenom);
    const s = await prisma.souscription.create({
      data: {
        produitId: prod.id,
        partenaireId: qr.partenaireId,
        agentDistributionId: qr.agentDistributionId,
        clientId: client.id,
        nom: data.nom,
        prenom: data.prenom,
        telephone: data.telephone,
        montantPrime: resultat.primeTTC,
        capitalGaranti: resultat.capitauxTotaux,
        waveStatut: "en_attente",
        nombreEcheances: 1,
        documents: { create: documentsChampsDommages("securhome_dommages", data) },
        donneesSpecifiques: {
          signature: data.signature ?? null,
          nom: data.nom,
          prenom: data.prenom,
          ville: data.ville,
          communeQuartier: data.communeQuartier,
          refFacture: data.refFacture,
          ...donneesChampsDommages("securhome_dommages", data),
          nombrePieces: data.nombrePieces ?? null,
          statutOccupation: data.statutOccupation,
          valeurBatiment: data.valeurBatiment ?? null,
          loyerMensuel: data.loyerMensuel ?? null,
          contenu: data.contenu,
          gardien: data.gardien,
          extincteur: data.extincteur,
          camera: data.camera,
          volContenu: data.volContenu,
          ddeCapital: data.ddeCapital ?? null,
          deCapital: data.deCapital ?? null,
          bdgCapital: data.bdgCapital ?? null,
          cycle: data.cycle,
        },
        resultat: JSON.parse(JSON.stringify(resultat)),
        paiements: {
          create: { numeroEcheance: 1, montant: resultat.primeTTC, dateEcheance: new Date() },
        },
      },
    });

    const echeance = await prisma.paiement.findUniqueOrThrow({
      where: { souscriptionId_numeroEcheance: { souscriptionId: s.id, numeroEcheance: 1 } },
    });

    const appUrl = process.env.APP_PUBLIC_URL || "http://localhost:5173";
    const successUrl = `${appUrl}/s/securhome_dommages/${data.qrToken}?paid=${echeance.id}`;
    const errorUrl = `${appUrl}/s/securhome_dommages/${data.qrToken}?paiement=echec`;

    // Partenaire à paiement désactivé (Super Administrateur) : confirmation immédiate, sans Wave ni Djogana.
    const paiementDesactive = await partenaireSansPaiement(s.partenaireId);
    let checkoutUrl: string | null = null;
    let transactionId: string | null = null;

    if (!paiementDesactive && data.moyenPaiement !== "wave") {
      // Paiement Djogana : pas de redirection, confirmé par OTP ensuite —
      // voir POST /public/paiement-djogana/confirmer (type "echeance").
    } else if (paiementDesactive || !process.env.WAVE_API_KEY) {
      transactionId = paiementDesactive ? marqueSansPaiement(echeance.id) : `STUB-${echeance.id.slice(0, 8)}`;
      await prisma.paiement.update({ where: { id: echeance.id }, data: { waveTransactionId: transactionId } });
      await confirmerEcheance({ ...echeance, waveTransactionId: transactionId });
      checkoutUrl = successUrl;
    } else {
      const wave = await initiateWavePayment(echeance.montant, echeance.id, successUrl, errorUrl);
      transactionId = wave.transactionId;
      checkoutUrl = wave.checkoutUrl;
      await prisma.paiement.update({ where: { id: echeance.id }, data: { waveTransactionId: transactionId } });
    }

    await notifyPartenaire(
      qr.partenaireId,
      "souscription",
      `Nouvelle souscription ${prod.libelle}`,
      `Nouveau client ${prod.libelle} (${resultat.primeTTC} FCFA) via votre QR code.`,
      "/partenaire/souscriptions"
    );

    res.status(201).json({
      souscriptionId: s.id,
      echeanceId: echeance.id,
      montant: resultat.primeTTC,
      resultat,
      checkoutUrl,
      successUrl,
      transactionId,
      moyenPaiement: data.moyenPaiement,
    });
  })
);

/**
 * SecurMoto (Assurances Dommages) — moteur de calcul propre, voir
 * services/securMoto.ts. Enregistrée AVANT la route générique
 * `/souscriptions/:produit/initiate` ci-dessous, même piège d'ordre de
 * routage Express que SecurHome+. Souscription individuelle (effectif=1,
 * pas de réduction de groupe — voir services/securMoto.ts).
 */
const securMotoSchema = z.object({
  qrToken: z.string(),
  nom: z.string().min(1).max(120),
  prenom: z.string().min(1).max(120),
  telephone: z.string().min(6),
  signature: dataUrlImage.optional(),
  valeurMoto: z.number().finite().min(1).max(700_000),
  ageMoto: z.enum(["NEUVE", "1 AN", "2 ANS"]),
  // Plaque d'immatriculation et photo de la carte grise — exigées par services/champsDommages.ts.
  plaqueImmatriculation: champsDommagesSchema.plaqueImmatriculation,
  photoCarteGrise: champsDommagesSchema.photoCarteGrise,
  cycle: cycleDommagesSchema,
  ...moyenPaiementField,
});

publicRouter.post(
  "/souscriptions/securmoto/initiate",
  asyncHandler(async (req, res) => {
    const data = securMotoSchema.parse(req.body);
    if (!data.signature) return res.status(400).json({ error: MESSAGE_SIGNATURE_OBLIGATOIRE, code: "signature_requise" });
    const erreurChamps = verifierChampsDommages("securmoto", data);
    if (erreurChamps) return res.status(400).json({ error: erreurChamps });

    const resolu = await resoudreQrCodeGenerique("securmoto", data.qrToken);
    if (!resolu) return res.status(404).json({ error: "QR invalide pour ce produit" });
    const { produit: prod, qr } = resolu;

    if (await produitDesactivePourPartenaire(qr.partenaireId, prod.id)) {
      return res.status(403).json({ error: MESSAGE_PRODUIT_DESACTIVE });
    }
    if (await souscriptionDejaExistante(prod.id, data.nom, data.telephone)) {
      return res.status(409).json({ error: MESSAGE_DOUBLON });
    }

    const input: SecurMotoInput = {
      valeurMoto: data.valeurMoto,
      ageMoto: data.ageMoto as AgeMoto,
    };
    let resultat;
    try {
      // Barème annuel ; un contrat mensuel paie la prime annuelle ÷ 10.
      resultat = appliquerPeriodicite(calculerSecurMoto(input), data.cycle);
    } catch (e) {
      return res.status(400).json({ error: e instanceof Error ? e.message : "Entrées invalides." });
    }

    // Un client qui a déjà un espace doit s'y connecter pour souscrire un autre produit (services/accesClient.ts).
    const refusEspaceClient = await refusSiEspaceClientExistant(req.headers.authorization, data);
    if (refusEspaceClient) return res.status(403).json(refusEspaceClient);
    const client = await resoudreOuCreerClient(data.telephone, data.nom, data.prenom);
    const s = await prisma.souscription.create({
      data: {
        produitId: prod.id,
        partenaireId: qr.partenaireId,
        agentDistributionId: qr.agentDistributionId,
        clientId: client.id,
        nom: data.nom,
        prenom: data.prenom,
        telephone: data.telephone,
        montantPrime: resultat.primeTTC,
        capitalGaranti: resultat.capitalGaranti,
        waveStatut: "en_attente",
        nombreEcheances: 1,
        documents: { create: documentsChampsDommages("securmoto", data) },
        donneesSpecifiques: {
          signature: data.signature ?? null,
          nom: data.nom,
          prenom: data.prenom,
          valeurMoto: data.valeurMoto,
          ageMoto: data.ageMoto,
          ...donneesChampsDommages("securmoto", data),
          cycle: data.cycle,
        },
        resultat: JSON.parse(JSON.stringify(resultat)),
        paiements: {
          create: { numeroEcheance: 1, montant: resultat.primeTTC, dateEcheance: new Date() },
        },
      },
    });

    const echeance = await prisma.paiement.findUniqueOrThrow({
      where: { souscriptionId_numeroEcheance: { souscriptionId: s.id, numeroEcheance: 1 } },
    });

    const appUrl = process.env.APP_PUBLIC_URL || "http://localhost:5173";
    const successUrl = `${appUrl}/s/securmoto/${data.qrToken}?paid=${echeance.id}`;
    const errorUrl = `${appUrl}/s/securmoto/${data.qrToken}?paiement=echec`;

    // Partenaire à paiement désactivé (Super Administrateur) : confirmation immédiate, sans Wave ni Djogana.
    const paiementDesactive = await partenaireSansPaiement(s.partenaireId);
    let checkoutUrl: string | null = null;
    let transactionId: string | null = null;

    if (!paiementDesactive && data.moyenPaiement !== "wave") {
      // Paiement Djogana : pas de redirection, confirmé par OTP ensuite —
      // voir POST /public/paiement-djogana/confirmer (type "echeance").
    } else if (paiementDesactive || !process.env.WAVE_API_KEY) {
      transactionId = paiementDesactive ? marqueSansPaiement(echeance.id) : `STUB-${echeance.id.slice(0, 8)}`;
      await prisma.paiement.update({ where: { id: echeance.id }, data: { waveTransactionId: transactionId } });
      await confirmerEcheance({ ...echeance, waveTransactionId: transactionId });
      checkoutUrl = successUrl;
    } else {
      const wave = await initiateWavePayment(echeance.montant, echeance.id, successUrl, errorUrl);
      transactionId = wave.transactionId;
      checkoutUrl = wave.checkoutUrl;
      await prisma.paiement.update({ where: { id: echeance.id }, data: { waveTransactionId: transactionId } });
    }

    await notifyPartenaire(
      qr.partenaireId,
      "souscription",
      `Nouvelle souscription ${prod.libelle}`,
      `Nouveau client ${prod.libelle} (${resultat.primeTTC} FCFA) via votre QR code.`,
      "/partenaire/souscriptions"
    );

    res.status(201).json({
      souscriptionId: s.id,
      echeanceId: echeance.id,
      montant: resultat.primeTTC,
      resultat,
      checkoutUrl,
      successUrl,
      transactionId,
      moyenPaiement: data.moyenPaiement,
    });
  })
);

publicRouter.post(
  "/souscriptions/:produit/initiate",
  asyncHandler(async (req, res) => {
    const code = req.params.produit;
    if (!isProduitRelax(code)) return res.status(404).json({ error: "Produit inconnu" });
    const data = relaxSchema.parse(req.body);
    if (!data.signature) return res.status(400).json({ error: MESSAGE_SIGNATURE_OBLIGATOIRE, code: "signature_requise" });
    const erreurBeneficiaire = verifierBeneficiaire(data, true);
    if (erreurBeneficiaire) return res.status(400).json({ error: erreurBeneficiaire });

    const resolu = await resoudreQrCodeGenerique(code, data.qrToken);
    if (!resolu) return res.status(404).json({ error: "QR invalide pour ce produit" });
    const { produit: prod, qr } = resolu;

    if (await produitDesactivePourPartenaire(qr.partenaireId, prod.id)) {
      return res.status(403).json({ error: MESSAGE_PRODUIT_DESACTIVE });
    }
    if (await souscriptionDejaExistante(prod.id, data.nom, data.telephone)) {
      return res.status(409).json({ error: MESSAGE_DOUBLON });
    }

    // Le tarif est déterminé par la formule choisie (libelleVariante = cycle),
    // jamais par un id envoyé par le client. Un seul paiement est dû
    // maintenant (comme tous les autres produits à formule) — le contrat dure
    // le cycle choisi multiplié par le nombre de périodes souscrites d'avance
    // (voir services/paiementWave.ts::confirmerEcheance) et se renouvelle
    // ensuite pour la même durée, au même montant, depuis l'espace client
    // (POST /client/renouveler).
    const tarif = await prisma.tarifProduit.findFirst({
      where: { produitId: prod.id, libelleVariante: data.cycle },
    });
    if (!tarif) return res.status(400).json({ error: "Tarif indisponible pour ce produit" });

    // Le total est recalculé ici à partir du tarif en base : le client n'envoie
    // que le nombre de périodes, jamais un montant.
    const nombrePeriodes = data.nombrePeriodes ?? 1;
    const montantTotal = tarif.prime * nombrePeriodes;

    // Un client qui a déjà un espace doit s'y connecter pour souscrire un autre produit (services/accesClient.ts).
    const refusEspaceClient = await refusSiEspaceClientExistant(req.headers.authorization, data);
    if (refusEspaceClient) return res.status(403).json(refusEspaceClient);
    const client = await resoudreOuCreerClient(data.telephone, data.nom, data.prenom);
    const s = await prisma.souscription.create({
      data: {
        produitId: prod.id,
        partenaireId: qr.partenaireId,
        agentDistributionId: qr.agentDistributionId,
        clientId: client.id,
        nom: data.nom,
        prenom: data.prenom,
        telephone: data.telephone,
        dateNaissance: data.dateNaissance ?? null,
        sexe: data.sexe ?? null,
        civilite: data.civilite ?? null,
        ville: data.ville ?? null,
        commune: data.commune ?? null,
        adresse: data.adresse ?? null,
        numeroPieceIdentite: data.numeroPieceIdentite ?? null,
        montantPrime: montantTotal,
        capitalGaranti: tarif.capitalGaranti,
        waveStatut: "en_attente",
        cycleFacturation: data.cycle,
        nombreEcheances: 1,
        nombrePeriodes,
        donneesSpecifiques: {
          ...(data.signature ? { signature: data.signature } : {}),
          ...beneficiaireAStocker(data, true),
        },
        paiements: {
          create: { numeroEcheance: 1, montant: montantTotal, dateEcheance: new Date() },
        },
      },
    });

    const premiereEcheance = await prisma.paiement.findUniqueOrThrow({
      where: { souscriptionId_numeroEcheance: { souscriptionId: s.id, numeroEcheance: 1 } },
    });

    const appUrl = process.env.APP_PUBLIC_URL || "http://localhost:5173";
    const successUrl = `${appUrl}/s/${code}/${data.qrToken}?paid=${premiereEcheance.id}`;
    const errorUrl = `${appUrl}/s/${code}/${data.qrToken}?paiement=echec`;

    // Partenaire à paiement désactivé (Super Administrateur) : confirmation immédiate, sans Wave ni Djogana.
    const paiementDesactive = await partenaireSansPaiement(s.partenaireId);
    let checkoutUrl: string | null = null;
    let transactionId: string | null = null;

    if (!paiementDesactive && data.moyenPaiement !== "wave") {
      // Paiement Djogana : pas de redirection, confirmé par OTP ensuite —
      // voir POST /public/paiement-djogana/confirmer (type "echeance").
    } else if (paiementDesactive || !process.env.WAVE_API_KEY) {
      transactionId = paiementDesactive ? marqueSansPaiement(premiereEcheance.id) : `STUB-${premiereEcheance.id.slice(0, 8)}`;
      await prisma.paiement.update({ where: { id: premiereEcheance.id }, data: { waveTransactionId: transactionId } });
      await confirmerEcheance({ ...premiereEcheance, waveTransactionId: transactionId });
      checkoutUrl = successUrl;
    } else {
      const wave = await initiateWavePayment(premiereEcheance.montant, premiereEcheance.id, successUrl, errorUrl);
      transactionId = wave.transactionId;
      checkoutUrl = wave.checkoutUrl;
      await prisma.paiement.update({ where: { id: premiereEcheance.id }, data: { waveTransactionId: transactionId } });
    }

    await notifyPartenaire(
      qr.partenaireId,
      "souscription",
      `Nouvelle souscription ${prod.libelle}`,
      `Nouveau client ${prod.libelle} (${tarif.prime} FCFA, formule ${data.cycle}) via votre QR code.`,
      "/partenaire/souscriptions"
    );

    res.status(201).json({
      souscriptionId: s.id,
      echeanceId: premiereEcheance.id,
      montantEcheance: premiereEcheance.montant,
      nombreEcheances: 1,
      capitalGaranti: tarif.capitalGaranti,
      checkoutUrl,
      successUrl,
      transactionId,
      moyenPaiement: data.moyenPaiement,
    });
  })
);

/**
 * Produits à formule unique payée en une fois (ex. RelaxAccidents Frais
 * Médicaux) — même modèle générique que ci-dessus, mais sans échéancier :
 * une seule "échéance" (numeroEcheance=1) due immédiatement, la formule
 * choisie (`formule` = TarifProduit.libelleVariante) fixe le montant.
 */
const formuleSchema = z.object({
  qrToken: z.string(),
  nom: z.string().min(1),
  // Obligatoire pour tous les produits SAUF la Santé, dont le formulaire n'a
  // qu'un champ « Nom complet » (enregistré dans `nom`) — vérifié plus bas.
  prenom: z.string().max(120).default(""),
  telephone: z.string().min(6),
  dateNaissance: optionalDate,
  // Affiché sur la carte de prise en charge (refonte Novelia).
  sexe: z.enum(["masculin", "feminin"]).optional(),
  formule: z.string().min(1),
  signature: dataUrlImage.optional(),
  // SecurHome uniquement — références CIE/SODECI, lieu d'habitation précis, photo de la facture
  // (exigés par services/champsDommages.ts). Plaque/carte grise : jamais envoyées ici (SecurMoto
  // a sa propre route), ignorées.
  ...champsDommagesSchema,
  // SecurHome uniquement — périodicité de la prime (annuelle par défaut), voir
  // services/periodiciteDommages.ts. Ignorée pour tous les autres produits.
  cycle: cycleDommagesSchema,
  // RelaxVoyage uniquement — voir isProduitFormule ci-dessus.
  typePiece: z.enum(["CNI", "Permis"]).optional(),
  compagnie: z.string().min(1).max(120).optional(),
  lieuDepart: z.string().min(1).max(120).optional(),
  lieuArrivee: z.string().min(1).max(120).optional(),
  // N° de ticket RelaxVoyage facultatif depuis le 2026-12-12 : une saisie vide vaut « pas de ticket ».
  numeroTicket: z.string().trim().max(60).optional().transform((v) => v || undefined),
  dateDepart: optionalDate,
  numeroPersonneContact: z.string().min(6).max(40).optional(),
  // RelaxAccidents Frais Médicaux uniquement — case « je ne suis pas livreur » du produit
  // grand public (les livreurs ont leur propre produit).
  declarePasLivreur: z.boolean().optional(),
  // Ancienne option Décès, supprimée le 2026-10-30 (le Décès est inclus dans la formule) :
  // acceptée au parsing pour répondre par une erreur claire aux clients restés sur l'ancienne version.
  optionDeces: z.string().optional(),
  // Bénéficiaire de la garantie Décès — exigé pour RelaxVoyage, RelaxAccidents générale
  // et RelaxAccidents Frais Médicaux (voir services/beneficiaireDeces.ts).
  ...champsBeneficiaire,
  // RelaxAccidents générale uniquement — voir MOYENS_DEPLACEMENT_RELAXACCIDENTS_GENERALE.
  moyenDeplacement: z.enum(["voiture", "moto_tricycle", "autres"]).optional(),
  // SecurHome uniquement — locataire ou propriétaire de la maison assurée.
  statutOccupation: z.enum(["proprietaire", "locataire"]).optional(),
  // Assurances Santé uniquement — personnes couvertes en plus du souscripteur
  // (conjoint, enfants), contrôlées par validerPersonnesAssureesSante.
  personnesAssurees: z.array(personneAssureeSanteSchema).max(4).optional(),
  // Assurances Santé uniquement — fiche de l'assuré principal (profession,
  // résidence, poids, taille, tension, groupe sanguin…) et email facultatif.
  ficheSante: ficheSanteSchema.optional(),
  // Assurances Santé uniquement — questionnaire médical de chaque personne
  // assurée (obligatoire : voir verifierQuestionnaireSante).
  questionnaireSante: questionnaireSanteSchema.optional(),
  email: z.preprocess((v) => (v === "" || v == null ? undefined : v), z.string().trim().email().max(160).optional()),
  ...champsNovelia,
  ...moyenPaiementField,
});

const RELAXVOYAGE_CHAMPS_REQUIS = [
  "compagnie",
  "lieuDepart",
  "lieuArrivee",
  "dateDepart",
  "numeroPersonneContact",
] as const;

publicRouter.post(
  "/souscriptions/:produit/initiate-formule",
  asyncHandler(async (req, res) => {
    const code = req.params.produit;
    if (!isProduitFormule(code)) return res.status(404).json({ error: "Produit inconnu" });
    if (estSanteIndividuelleRetiree(code)) {
      return res.status(410).json({ error: MESSAGE_SANTE_INDIVIDUELLE_RETIREE, code: "sante_individuelle_retiree" });
    }
    const data = formuleSchema.parse(req.body);
    if (!data.signature) return res.status(400).json({ error: MESSAGE_SIGNATURE_OBLIGATOIRE, code: "signature_requise" });

    if (code === "relaxvoyage" && RELAXVOYAGE_CHAMPS_REQUIS.some((champ) => !data[champ])) {
      return res.status(400).json({ error: "Champs de voyage manquants (compagnie, trajet, date de départ, contact)." });
    }
    // L'option Décès n'existe plus (2026-10-30) : le Décès est inclus dans la formule
    // des RelaxAccidents Frais Médicaux. Un client resté sur l'ancienne version reçoit
    // une erreur claire plutôt qu'un prix différent de celui qu'il a vu.
    if (data.optionDeces) return res.status(400).json({ error: MESSAGE_OPTION_DECES_SUPPRIMEE });
    if (code === "relaxaccidents" && !data.moyenDeplacement) {
      return res.status(400).json({ error: "Moyen de déplacement manquant." });
    }
    const exigeBeneficiaire = aGarantieDeces(code);
    const erreurBeneficiaire = verifierBeneficiaire(data, exigeBeneficiaire);
    if (erreurBeneficiaire) return res.status(400).json({ error: erreurBeneficiaire });
    if (code === "securhome" && !data.statutOccupation) {
      return res.status(400).json({ error: "Statut d'occupation manquant (locataire ou propriétaire)." });
    }
    if (code === "securhome") {
      const erreurChamps = verifierChampsDommages(code, data);
      if (erreurChamps) return res.status(400).json({ error: erreurChamps });
    }
    // Assurances Santé : la date de naissance du souscripteur est obligatoire,
    // et les personnes déclarées doivent correspondre au produit (Solo : aucune,
    // Duo : le conjoint, Famille : conjoint et jusqu'à 3 enfants).
    if (!estProduitSante(code) && !data.prenom.trim()) {
      return res.status(400).json({ error: "Données invalides", details: [{ path: ["prenom"], message: "Required" }] });
    }
    let questionnaireSanteVerifie: ReponsesSante[] = [];
    if (estProduitSante(code)) {
      if (!data.dateNaissance || data.dateNaissance > new Date()) {
        return res.status(400).json({ error: "Date de naissance du souscripteur manquante ou invalide." });
      }
      const age = ageRevolu(data.dateNaissance);
      if (age < AGE_MIN_ASSURE_PRINCIPAL || age > AGE_MAX_ASSURE_PRINCIPAL) {
        return res.status(400).json({
          error: `L'assuré principal doit avoir entre ${AGE_MIN_ASSURE_PRINCIPAL} et ${AGE_MAX_ASSURE_PRINCIPAL} ans.`,
        });
      }
      if (!data.sexe || !data.ficheSante) {
        return res.status(400).json({ error: "Fiche de l'assuré principal incomplète (sexe, profession, résidence, poids, taille, tension, groupe sanguin…)." });
      }
      const erreurPersonnes = validerPersonnesAssureesSante(code, data.personnesAssurees ?? []);
      if (erreurPersonnes) return res.status(400).json({ error: erreurPersonnes });
      const erreurFiches = validerFichesPersonnesSante(data.personnesAssurees ?? []);
      if (erreurFiches) return res.status(400).json({ error: erreurFiches });
      // Questionnaire médical : une réponse à chaque question pour chaque
      // personne assurée, sinon la demande n'est pas enregistrée. Les clients
      // d'avant le 2026-10-15 (onglet resté ouvert, APK < 1.7) ne l'envoient pas.
      if (!data.questionnaireSante) {
        return res.status(400).json({
          error: "Le questionnaire médical est obligatoire : rechargez ou mettez à jour l'application, puis répondez au questionnaire pour chaque personne assurée.",
        });
      }
      const verification = verifierQuestionnaireSante(data.sexe, data.personnesAssurees ?? [], data.questionnaireSante);
      if ("erreur" in verification) return res.status(400).json({ error: verification.erreur });
      questionnaireSanteVerifie = verification.reponses;
    }

    const resolu = await resoudreQrCodeGenerique(code, data.qrToken);
    if (!resolu) return res.status(404).json({ error: "QR invalide pour ce produit" });
    const { produit: prod, qr } = resolu;

    if (await produitDesactivePourPartenaire(qr.partenaireId, prod.id)) {
      return res.status(403).json({ error: MESSAGE_PRODUIT_DESACTIVE });
    }
    if (await souscriptionDejaExistante(prod.id, data.nom, data.telephone)) {
      return res.status(409).json({ error: MESSAGE_DOUBLON });
    }
    // Un seul produit RelaxAccidents par client (RelaxVoyage excepté) — services/cumulRelaxAccidents.ts.
    const refusCumul = await refusSiCumulRelaxAccidents(code, data.telephone);
    if (refusCumul) return res.status(409).json(refusCumul);

    const tarif = await prisma.tarifProduit.findFirst({
      where: { produitId: prod.id, libelleVariante: data.formule },
    });
    if (!tarif) return res.status(400).json({ error: "Formule indisponible pour ce produit" });

    // RelaxAccidents générale : la formule (ex. "3_declare_annuel") encode la
    // classe de risque, le statut CNPS et la périodicité — dérivés ici depuis
    // la formule TROUVÉE en base (jamais depuis un champ envoyé par le
    // client), pour affichage sur le contrat (voir garantiesRelaxAccidentsGenerale)
    // et pour la durée de couverture (voir paiementWave.ts::dureeFormuleMois).
    let relaxAccidentsGenerale: { classe: number; cnpsDeclare: boolean; cycle: "annuel" | "mensuel" } | null = null;
    if (code === "relaxaccidents") {
      relaxAccidentsGenerale = parseFormuleRelaxAccidentsGenerale(tarif.libelleVariante ?? "");
      if (!relaxAccidentsGenerale) return res.status(400).json({ error: "Formule indisponible pour ce produit" });
    }

    // Assurances Santé : le taux de prise en charge vient de la formule
    // TROUVÉE en base (jamais d'un champ envoyé par le client) et est figé sur
    // la souscription — le contrat reste celui qui a été vendu même si le
    // barème change ensuite.
    let sante: { tauxPriseEnCharge: number; personnesAssurees: PersonneAssureeSante[] } | null = null;
    if (estProduitSante(code)) {
      const tauxPriseEnCharge = tauxPriseEnChargeDuTarif(tarif.donneesSpecifiques);
      if (tauxPriseEnCharge == null) return res.status(400).json({ error: "Formule indisponible pour ce produit" });
      sante = { tauxPriseEnCharge, personnesAssurees: data.personnesAssurees ?? [] };
      // Une demande déjà déposée (en attente de validation, ou validée mais
      // pas encore payée) ne doit pas être doublée : le client attend son SMS.
      const demandeEnCours = await prisma.souscription.findFirst({
        where: {
          produitId: prod.id,
          nom: { equals: data.nom.trim(), mode: "insensitive" },
          telephone: data.telephone.trim(),
          waveStatut: { not: "confirme" },
          validationStatut: { in: [VALIDATION_SANTE.EN_ATTENTE, VALIDATION_SANTE.VALIDEE] },
        },
        select: { id: true },
      });
      if (demandeEnCours) {
        return res.status(409).json({
          error: "Une demande est déjà en cours pour ce nom et ce numéro. Vous recevrez votre lien de paiement par SMS après validation par SIM Assurances.",
        });
      }
    }

    // Le total payé recalculé ici, jamais confié au client : prime de la
    // formule + supplément moto/tricycle pour RelaxAccidents générale.
    // RelaxAccidents Frais Médicaux : le capital Décès est inclus dans la formule (lu sur la
    // ligne de barème) et figé sur la souscription, sans aucun supplément.
    const capitalDeces = estProduitRaf(code) ? capitalDecesDuTarif(tarif) : null;
    // Durée choisie (6 ou 12 mois, grand public) : portée par la ligne de barème, figée sur la souscription.
    const dureeMois = estProduitRaf(code) ? dureeMoisDuTarif(tarif) : null;
    const surchargeDeplacement = relaxAccidentsGenerale
      ? surchargeMoyenDeplacementRelaxAccidentsGenerale(data.moyenDeplacement, relaxAccidentsGenerale.cycle)
      : 0;
    // SecurHome (tarif fixe annuel) : la prime mensuelle est la prime annuelle
    // ÷ 10, détaillée (HT/accessoires/taxes) pour la facture et la commission.
    const securhomeMensuel =
      code === "securhome" && data.cycle === "mensuel" ? detailMensuelTarifFixe(tarif) : null;
    if (code === "securhome" && data.cycle === "mensuel" && !securhomeMensuel) {
      return res.status(400).json({ error: "Prime mensuelle indisponible pour cette formule." });
    }
    const montantTotal = securhomeMensuel
      ? securhomeMensuel.primeTTC
      : tarif.prime + surchargeDeplacement;

    // Un client qui a déjà un espace doit s'y connecter pour souscrire un autre produit (services/accesClient.ts).
    const refusEspaceClient = await refusSiEspaceClientExistant(req.headers.authorization, data);
    if (refusEspaceClient) return res.status(403).json(refusEspaceClient);
    const client = await resoudreOuCreerClient(data.telephone, data.nom, data.prenom);
    const s = await prisma.souscription.create({
      data: {
        produitId: prod.id,
        partenaireId: qr.partenaireId,
        agentDistributionId: qr.agentDistributionId,
        clientId: client.id,
        nom: data.nom,
        // Santé : « Nom complet » est dans `nom`, pas de prénom séparé.
        prenom: data.prenom.trim() || null,
        telephone: data.telephone,
        email: sante ? data.email ?? null : undefined,
        dateNaissance: data.dateNaissance ?? null,
        sexe: data.sexe ?? null,
        civilite: data.civilite ?? null,
        ville: data.ville ?? null,
        commune: data.commune ?? null,
        adresse: data.adresse ?? null,
        numeroPieceIdentite: data.numeroPieceIdentite ?? null,
        montantPrime: montantTotal,
        capitalGaranti: tarif.capitalGaranti,
        waveStatut: "en_attente",
        // Assurances Santé : demande soumise à la validation d'un admin, sans
        // paiement immédiat (voir routes/assurancesSante.ts).
        validationStatut: sante ? VALIDATION_SANTE.EN_ATTENTE : null,
        nombreEcheances: 1,
        ...(code === "securhome" ? { documents: { create: documentsChampsDommages(code, data) } } : {}),
        donneesSpecifiques: avecBeneficiaire(
          code === "relaxvoyage"
            ? {
                signature: data.signature ?? null,
                typePiece: data.typePiece ?? null,
                compagnie: data.compagnie,
                lieuDepart: data.lieuDepart,
                lieuArrivee: data.lieuArrivee,
                numeroTicket: data.numeroTicket,
                dateDepart: data.dateDepart,
                numeroPersonneContact: data.numeroPersonneContact,
              }
            : relaxAccidentsGenerale
            ? {
                signature: data.signature ?? null,
                classe: relaxAccidentsGenerale.classe,
                cnpsDeclare: relaxAccidentsGenerale.cnpsDeclare,
                cycle: relaxAccidentsGenerale.cycle,
                moyenDeplacement: data.moyenDeplacement,
              }
            : code === "securhome"
            ? {
                signature: data.signature ?? null,
                nombrePieces: Number(data.formule),
                statutOccupation: data.statutOccupation,
                ...donneesChampsDommages(code, data),
                cycle: data.cycle,
              }
            : sante
            ? {
                signature: data.signature ?? null,
                formule: tarif.libelleVariante,
                tauxPriseEnCharge: sante.tauxPriseEnCharge,
                personnesAssurees: sante.personnesAssurees,
                // Fiche de l'assuré principal — données de santé, lues
                // uniquement par l'admin qui valide la demande.
                ficheSante: data.ficheSante,
                // Questionnaire médical de chaque personne assurée (même ordre
                // que `personnesAssurees`, assuré principal en tête), tel que
                // répondu — relu seulement par l'admin (fiche + PDF).
                questionnaireSante: {
                  personnes: questionnaireSanteVerifie.map((reponses) => ({ reponses })),
                  declareExactEtSincere: true,
                  signeLe: new Date().toISOString(),
                },
                // QR d'origine, pour rebâtir le lien de retour de paiement à
                // la validation (le client n'est plus devant le formulaire).
                qrToken: data.qrToken,
              }
            : data.signature || capitalDeces || dureeMois
            ? {
                signature: data.signature ?? null,
                ...(capitalDeces ? { garantieDeces: { capital: capitalDeces } } : {}),
                ...(dureeMois ? { dureeMois } : {}),
              }
            : undefined,
          beneficiaireAStocker(data, exigeBeneficiaire)
        ),
        // Détail de la prime mensuelle SecurHome (facture, commission) — le
        // barème annuel ne contient aucune ligne à ce montant.
        resultat: securhomeMensuel ? { ...securhomeMensuel, periodicite: "mensuel", primeTTCAnnuelle: tarif.prime } : undefined,
        paiements: {
          create: { numeroEcheance: 1, montant: montantTotal, dateEcheance: new Date() },
        },
      },
    });

    // Assurances Santé : la demande est déposée, rien n'est payé ici. Le lien
    // de paiement Wave partira par SMS quand un admin l'aura validée — et
    // l'identifiant du paiement n'est pas renvoyé au navigateur d'ici là.
    if (sante) {
      await notifyPartenaire(
        qr.partenaireId,
        "souscription",
        `Nouvelle demande ${prod.libelle}`,
        `Nouvelle demande ${prod.libelle} (${montantTotal} FCFA) via votre QR code, en attente de validation par SIM Assurances.`,
        "/partenaire/souscriptions"
      );
      return res.status(201).json({ souscriptionId: s.id, montant: montantTotal, enAttenteValidation: true });
    }

    const echeance = await prisma.paiement.findUniqueOrThrow({
      where: { souscriptionId_numeroEcheance: { souscriptionId: s.id, numeroEcheance: 1 } },
    });

    const appUrl = process.env.APP_PUBLIC_URL || "http://localhost:5173";
    const successUrl = `${appUrl}/s/${code}/${data.qrToken}?paid=${echeance.id}`;
    const errorUrl = `${appUrl}/s/${code}/${data.qrToken}?paiement=echec`;

    // Partenaire à paiement désactivé (Super Administrateur) : confirmation immédiate, sans Wave ni Djogana.
    const paiementDesactive = await partenaireSansPaiement(s.partenaireId);
    let checkoutUrl: string | null = null;
    let transactionId: string | null = null;

    if (!paiementDesactive && data.moyenPaiement !== "wave") {
      // Paiement Djogana : pas de redirection, confirmé par OTP ensuite —
      // voir POST /public/paiement-djogana/confirmer (type "echeance").
    } else if (paiementDesactive || !process.env.WAVE_API_KEY) {
      transactionId = paiementDesactive ? marqueSansPaiement(echeance.id) : `STUB-${echeance.id.slice(0, 8)}`;
      await prisma.paiement.update({ where: { id: echeance.id }, data: { waveTransactionId: transactionId } });
      await confirmerEcheance({ ...echeance, waveTransactionId: transactionId });
      checkoutUrl = successUrl;
    } else {
      const wave = await initiateWavePayment(echeance.montant, echeance.id, successUrl, errorUrl);
      transactionId = wave.transactionId;
      checkoutUrl = wave.checkoutUrl;
      await prisma.paiement.update({ where: { id: echeance.id }, data: { waveTransactionId: transactionId } });
    }

    await notifyPartenaire(
      qr.partenaireId,
      "souscription",
      `Nouvelle souscription ${prod.libelle}`,
      `Nouveau client ${prod.libelle} (${montantTotal} FCFA) via votre QR code.`,
      "/partenaire/souscriptions"
    );

    res.status(201).json({
      souscriptionId: s.id,
      echeanceId: echeance.id,
      montant: montantTotal,
      capitalGaranti: tarif.capitalGaranti,
      checkoutUrl,
      successUrl,
      transactionId,
      moyenPaiement: data.moyenPaiement,
    });
  })
);

/** RelaxMoto/RelaxAuto : vérification manuelle du paiement d'une échéance (filet de sécurité) */
/**
 * Devis (Cotation) : lecture publique par un client muni du lien partagé par
 * son partenaire/agent — voir POST /me/cotations et /agent-distribution/
 * cotations pour la création. `statut` reflète l'expiration (7 jours après
 * le partage) même si la ligne en base n'a pas encore été mise à jour par un
 * appel d'écriture (voir POST .../souscrire ci-dessous, qui la met à jour).
 */
publicRouter.get(
  "/cotations/:token",
  asyncHandler(async (req, res) => {
    const cotation = await prisma.cotation.findUnique({
      where: { token: req.params.token },
      include: { partenaire: { select: { nomCommerce: true } } },
    });
    if (!cotation || cotation.statut === "brouillon") {
      return res.status(404).json({ error: "Devis introuvable." });
    }
    // Assurances Santé : le devis ne se paie pas ici — la demande passe par le parcours
    // normal (fiche, questionnaire médical, validation admin, puis paiement). On renvoie le
    // lien du QR d'origine (celui de l'agent s'il a créé le devis, sinon celui du partenaire).
    let lienSouscription: string | null = null;
    if (estCotationSansPaiementDirect(cotation.produitCode)) {
      const qrs = await prisma.qrCode.findMany({
        where: {
          partenaireId: cotation.partenaireId,
          OR: [{ produitId: null, sousBranche: null }, { produitId: null, sousBranche: "ASSURANCES_SANTE" }],
        },
        select: { token: true, agentDistributionId: true },
      });
      const qr = qrs.find((q) => q.agentDistributionId === cotation.agentDistributionId) ?? qrs.find((q) => q.agentDistributionId === null) ?? qrs[0];
      if (qr) lienSouscription = `${process.env.APP_PUBLIC_URL || "http://localhost:5173"}/s/${cotation.produitCode}/${qr.token}`;
    }
    const expireLazy =
      cotation.statut === "envoye" && cotation.dateExpiration != null && cotation.dateExpiration < new Date();
    res.json({
      token: cotation.token,
      produitCode: cotation.produitCode,
      libelleProduit: LIBELLES_PRODUIT_COTATION[cotation.produitCode as ProduitCotation] ?? cotation.produitCode,
      libelleFormule: cotation.libelleFormule,
      primeTTC: cotation.primeTTC,
      capitalGaranti: cotation.capitalGaranti,
      // Garanties couvertes par ce devis, relues à l'affichage (voir garantiesCotation).
      garanties: garantiesCotation(cotation.produitCode, cotation.entrees, cotation.resultat, cotation.capitalGaranti),
      resultat: cotation.resultat,
      clientNom: cotation.clientNom,
      partenaire: cotation.partenaire.nomCommerce,
      statut: expireLazy ? "expire" : cotation.statut,
      souscriptionId: cotation.souscriptionId,
      dateExpiration: cotation.dateExpiration,
      paiementDirect: !estCotationSansPaiementDirect(cotation.produitCode),
      lienSouscription,
      // La page publique demande nom + téléphone du bénéficiaire quand le devis comporte une garantie Décès.
      beneficiaireRequis: beneficiaireRequisPourDevis(cotation.produitCode, cotation.resultat),
    });
  })
);

// Champs saisis par le CLIENT au moment de payer un devis — jamais les
// paramètres de tarification (figés dans Cotation.entrees par le
// partenaire/agent, jamais confiés au client) : identité + éventuelles
// infos Novelia (RelaxAccidents générale) + infos commerce assuré
// (SecurPro/SecurHome+) + signature.
const cotationSouscrireSchema = z.object({
  nom: z.string().min(1).max(120),
  prenom: z.string().min(1).max(120),
  telephone: z.string().min(6),
  dateNaissance: optionalDate,
  sexe: z.enum(["masculin", "feminin"]).optional(),
  civilite: z.enum(["M.", "MLLE", "MME"]).optional(),
  ville: z.string().max(120).optional(),
  commune: z.string().max(120).optional(),
  adresse: z.string().max(200).optional(),
  numeroPieceIdentite: z.string().max(60).optional(),
  // SecurPro / SecurHome+ uniquement — informations sur le commerce/logement assuré.
  nomCommercial: z.string().max(200).optional(),
  communeQuartier: z.string().max(120).optional(),
  refFacture: z.string().max(120).optional(),
  // SecurHome / SecurHome+ / SecurMoto — champs complémentaires (services/champsDommages.ts).
  refSodeci: champsDommagesSchema.refSodeci,
  lieuHabitation: champsDommagesSchema.lieuHabitation,
  photoFacture: champsDommagesSchema.photoFacture,
  plaqueImmatriculation: champsDommagesSchema.plaqueImmatriculation,
  photoCarteGrise: champsDommagesSchema.photoCarteGrise,
  // RelaxVoyage uniquement — trajet déclaré par le client (jamais par l'auteur du devis).
  typePiece: z.enum(["CNI", "Permis", "Passeport"]).optional(),
  compagnie: z.string().min(1).max(120).optional(),
  lieuDepart: z.string().min(1).max(120).optional(),
  lieuArrivee: z.string().min(1).max(120).optional(),
  // N° de ticket RelaxVoyage facultatif depuis le 2026-12-12 : une saisie vide vaut « pas de ticket ».
  numeroTicket: z.string().trim().max(60).optional().transform((v) => v || undefined),
  dateDepart: optionalDate,
  numeroPersonneContact: z.string().min(6).max(40).optional(),
  // Bénéficiaire de la garantie Décès (voir services/beneficiaireDeces.ts).
  ...champsBeneficiaire,
  signature: dataUrlImage.optional(),
  ...moyenPaiementField,
});

/**
 * Conversion d'un devis en souscription payable — pendant Wave/Djogana
 * exactement comme /souscriptions/:produit/initiate(-formule), mais la prime
 * et les paramètres de tarification viennent de la Cotation déjà calculée
 * (jamais recalculés depuis le corps de la requête : le prix vu par le
 * client au moment d'accepter le devis est celui qu'il paie), et
 * l'attribution partenaire/agent vient de la Cotation plutôt que d'un QR.
 */
publicRouter.post(
  "/cotations/:token/souscrire",
  asyncHandler(async (req, res) => {
    const data = cotationSouscrireSchema.parse(req.body);
    if (!data.signature) return res.status(400).json({ error: MESSAGE_SIGNATURE_OBLIGATOIRE, code: "signature_requise" });
    const cotation = await prisma.cotation.findUnique({ where: { token: req.params.token } });
    if (!cotation || cotation.statut === "brouillon") return res.status(404).json({ error: "Devis introuvable." });
    if (cotation.statut === "converti") {
      return res.status(409).json({ error: "Ce devis a déjà été converti en souscription." });
    }
    if (cotation.dateExpiration && cotation.dateExpiration < new Date()) {
      await prisma.cotation.update({ where: { id: cotation.id }, data: { statut: "expire" } });
      return res.status(410).json({ error: "Ce devis a expiré. Demandez-en un nouveau à votre partenaire." });
    }
    if (!estProduitCotation(cotation.produitCode)) return res.status(400).json({ error: "Produit inconnu." });
    const code = cotation.produitCode as ProduitCotation;
    // Assurances Santé : une demande doit être VALIDÉE par un admin avant tout paiement —
    // jamais de paiement direct depuis un devis (voir lienSouscription ci-dessus).
    if (estCotationSansPaiementDirect(code)) {
      return res.status(400).json({
        error: "Ce devis Santé ne se paie pas directement : déposez votre demande de souscription avec le lien fourni, elle sera validée avant le paiement.",
      });
    }
    if (code === "relaxvoyage") {
      if (!data.compagnie || !data.lieuDepart || !data.lieuArrivee || !data.dateDepart || !data.numeroPersonneContact) {
        return res.status(400).json({ error: "Champs de voyage manquants (compagnie, trajet, date de départ, contact)." });
      }
      const aujourdhui = new Date();
      aujourdhui.setUTCHours(0, 0, 0, 0);
      if (data.dateDepart < aujourdhui) return res.status(400).json({ error: "La date de départ ne peut pas être passée." });
    }

    const prod = await prisma.produit.findUnique({ where: { code } });
    if (!prod) return res.status(404).json({ error: "Produit inconnu." });
    if (await produitDesactivePourPartenaire(cotation.partenaireId, prod.id)) {
      return res.status(403).json({ error: MESSAGE_PRODUIT_DESACTIVE });
    }
    if (await souscriptionDejaExistante(prod.id, data.nom, data.telephone)) {
      return res.status(409).json({ error: MESSAGE_DOUBLON });
    }
    // Un seul produit RelaxAccidents par client (RelaxVoyage excepté) — services/cumulRelaxAccidents.ts.
    const refusCumul = await refusSiCumulRelaxAccidents(code, data.telephone);
    if (refusCumul) return res.status(409).json(refusCumul);

    const entrees = cotation.entrees as Record<string, unknown>;
    const exigeBeneficiaire = beneficiaireRequisPourDevis(code, cotation.resultat);
    const erreurBeneficiaire = verifierBeneficiaire(data, exigeBeneficiaire);
    if (erreurBeneficiaire) return res.status(400).json({ error: erreurBeneficiaire });
    const erreurChamps = verifierChampsDommages(code, data);
    if (erreurChamps) return res.status(400).json({ error: erreurChamps });
    // Forme des données par produit : services/donneesSouscription.ts (partagée avec l'API partenaire).
    const donneesSpecifiques = construireDonneesSpecifiques(code, entrees, cotation.resultat, data);

    // Un client qui a déjà un espace doit s'y connecter pour souscrire un autre produit (services/accesClient.ts).
    const refusEspaceClient = await refusSiEspaceClientExistant(req.headers.authorization, data);
    if (refusEspaceClient) return res.status(403).json(refusEspaceClient);
    const client = await resoudreOuCreerClient(data.telephone, data.nom, data.prenom);
    const s = await prisma.souscription.create({
      data: {
        produitId: prod.id,
        partenaireId: cotation.partenaireId,
        agentDistributionId: cotation.agentDistributionId,
        clientId: client.id,
        nom: data.nom,
        prenom: data.prenom,
        telephone: data.telephone,
        dateNaissance: data.dateNaissance ?? null,
        sexe: data.sexe ?? null,
        civilite: data.civilite ?? null,
        ville: data.ville ?? null,
        commune: data.commune ?? null,
        adresse: data.adresse ?? null,
        numeroPieceIdentite: data.numeroPieceIdentite ?? null,
        montantPrime: cotation.primeTTC,
        capitalGaranti: cotation.capitalGaranti,
        waveStatut: "en_attente",
        nombreEcheances: 1,
        documents: { create: documentsChampsDommages(code, data) },
        // RelaxMoto/RelaxAuto : abonnement à cycle — le montant du devis inclut déjà le nombre de
        // périodes ; cycle et périodes pilotent la durée de couverture et les renouvellements.
        ...(code === "relaxmoto" || code === "relaxauto"
          ? {
              cycleFacturation: (entrees.cycle === "mensuel" ? "mensuel" : "annuel") as "mensuel" | "annuel",
              nombrePeriodes: Number(entrees.nombrePeriodes ?? 1),
            }
          : {}),
        donneesSpecifiques: JSON.parse(JSON.stringify({ ...donneesSpecifiques, ...beneficiaireAStocker(data, exigeBeneficiaire) })),
        // Produits à tarif lu en base : aucun détail de devis à conserver (la prime se retrouve par
        // la formule). SecurHome annuel : détail lu dans le barème (resultat absent). Mensuel :
        // le devis porte le détail de la prime mensuelle, conservé tel quel.
        resultat: resultatAStocker(code, entrees, cotation.resultat),
        paiements: {
          create: { numeroEcheance: 1, montant: cotation.primeTTC, dateEcheance: new Date() },
        },
      },
    });

    const echeance = await prisma.paiement.findUniqueOrThrow({
      where: { souscriptionId_numeroEcheance: { souscriptionId: s.id, numeroEcheance: 1 } },
    });

    await prisma.cotation.update({
      where: { id: cotation.id },
      data: { statut: "converti", souscriptionId: s.id },
    });

    const appUrl = process.env.APP_PUBLIC_URL || "http://localhost:5173";
    const successUrl = `${appUrl}/devis/${cotation.token}/retour?produit=${code}&paid=${echeance.id}`;
    const errorUrl = `${appUrl}/devis/${cotation.token}/retour?produit=${code}&paiement=echec`;

    // Partenaire à paiement désactivé (Super Administrateur) : confirmation immédiate, sans Wave ni Djogana.
    const paiementDesactive = await partenaireSansPaiement(s.partenaireId);
    let checkoutUrl: string | null = null;
    let transactionId: string | null = null;

    if (!paiementDesactive && data.moyenPaiement !== "wave") {
      // Paiement Djogana : pas de redirection, confirmé par OTP ensuite —
      // voir POST /public/paiement-djogana/confirmer (type "echeance").
    } else if (paiementDesactive || !process.env.WAVE_API_KEY) {
      transactionId = paiementDesactive ? marqueSansPaiement(echeance.id) : `STUB-${echeance.id.slice(0, 8)}`;
      await prisma.paiement.update({ where: { id: echeance.id }, data: { waveTransactionId: transactionId } });
      await confirmerEcheance({ ...echeance, waveTransactionId: transactionId });
      checkoutUrl = successUrl;
    } else {
      const wave = await initiateWavePayment(echeance.montant, echeance.id, successUrl, errorUrl);
      transactionId = wave.transactionId;
      checkoutUrl = wave.checkoutUrl;
      await prisma.paiement.update({ where: { id: echeance.id }, data: { waveTransactionId: transactionId } });
    }

    await notifyPartenaire(
      cotation.partenaireId,
      "souscription",
      `Nouvelle souscription ${prod.libelle}`,
      `Nouveau client ${prod.libelle} (${cotation.primeTTC} FCFA) via un devis partagé.`,
      "/partenaire/souscriptions"
    );

    res.status(201).json({
      souscriptionId: s.id,
      echeanceId: echeance.id,
      montant: cotation.primeTTC,
      capitalGaranti: cotation.capitalGaranti,
      produitCode: code,
      checkoutUrl,
      successUrl,
      transactionId,
      moyenPaiement: data.moyenPaiement,
    });
  })
);

publicRouter.get(
  "/souscriptions/:produit/echeances/:echeanceId/verify",
  asyncHandler(async (req, res) => {
    if (!isProduitGenerique(req.params.produit)) return res.status(404).json({ error: "Produit inconnu" });
    // Paiement Orange Money éventuel (filet si la notification n'est pas arrivée) — avant la relecture.
    await synchroniserOrangeMoneyPour("echeance", req.params.echeanceId);
    const p = await prisma.paiement.findUnique({ where: { id: req.params.echeanceId } });
    if (!p) return res.status(404).json({ error: "Échéance introuvable" });
    const statut = await verifierPaiementEcheance(p);
    res.json({ statut });
  })
);

/**
 * Dépôt d'un document d'identité (CNI/Permis/Passeport) ou d'un selfie lié à
 * la souscription — RelaxMoto/RelaxAuto/RelaxAccidents Frais Médicaux
 * (CNI/Permis) et RelaxAccidents générale (CNI/Passeport). `url` est
 * l'emplacement du fichier déjà hébergé côté client (aucun service de
 * stockage de fichiers n'est encore intégré côté backend).
 */
const documentSchema = z.object({
  type: z.enum(["CNI", "Permis", "Passeport", "Selfie"]),
  url: dataUrlImage,
});

publicRouter.post(
  "/souscriptions/:produit/:id/documents",
  asyncHandler(async (req, res) => {
    if (!isProduitGenerique(req.params.produit)) return res.status(404).json({ error: "Produit inconnu" });
    const data = documentSchema.parse(req.body);
    const s = await prisma.souscription.findUnique({ where: { id: req.params.id } });
    if (!s) return res.status(404).json({ error: "Souscription introuvable" });

    const doc = await prisma.document.create({
      data: { souscriptionId: s.id, type: data.type, url: data.url },
    });
    res.status(201).json(doc);
  })
);

/**
 * RelaxMoto/RelaxAuto : infos publiques (flux de relance). Comme pour
 * l'ancien Accident, réservé à un paiement NON abouti : une souscription
 * confirmée n'est plus servie sans compte (audit sécurité 2026-10-05).
 */
publicRouter.get(
  "/souscriptions/:produit/:id/info",
  asyncHandler(async (req, res) => {
    if (!isProduitGenerique(req.params.produit)) return res.status(404).json({ error: "Produit inconnu" });
    const s = await prisma.souscription.findUnique({
      where: { id: req.params.id },
      include: { partenaire: { select: { nomCommerce: true } } },
    });
    if (!s || s.waveStatut === "confirme") return res.status(404).json({ error: "Souscription introuvable" });
    res.json({
      id: s.id,
      nom: s.nom,
      prenom: s.prenom,
      telephone: s.telephone,
      dateNaissance: s.dateNaissance,
      montant: s.montantPrime,
      capitalGaranti: s.capitalGaranti,
      waveStatut: s.waveStatut,
      partenaire: s.partenaire.nomCommerce,
    });
  })
);

/**
 * RelaxMoto/RelaxAuto (et désormais RelaxAccidents Frais Médicaux/RelaxVoyage/
 * RelaxAccidents générale) : contrat après paiement confirmé. `:id` est
 * l'identifiant d'ÉCHÉANCE (paiement), pas de souscription — c'est la valeur
 * du paramètre `paid` transmis par Wave/le stub dans successUrl, la même
 * utilisée par la route /echeances/:echeanceId/verify juste au-dessus.
 */
publicRouter.get(
  "/souscriptions/:produit/:id/contrat",
  asyncHandler(async (req, res) => {
    if (!isProduitGenerique(req.params.produit)) return res.status(404).json({ error: "Produit inconnu" });
    const echeance = await prisma.paiement.findUnique({
      where: { id: req.params.id },
      include: { souscription: { include: { partenaire: { select: { nomCommerce: true } } } } },
    });
    const s = echeance?.souscription;
    if (!echeance || !s || s.waveStatut !== "confirme") {
      return res.status(404).json({ error: "Contrat non disponible" });
    }
    // Lien de retour de paiement : valable 48 h après le paiement de CETTE
    // échéance (voir services/retourPaiement.ts) ; au-delà, espace client.
    if (!retourPaiementRecent(echeance.datePaiement ?? echeance.updatedAt)) {
      return res.status(410).json({ error: MESSAGE_LIEN_RETOUR_EXPIRE, code: "lien_expire" });
    }
    const donneesSpecifiques = s.donneesSpecifiques as {
      signature?: string;
      typePiece?: string | null;
      compagnie?: string;
      lieuDepart?: string;
      lieuArrivee?: string;
      numeroTicket?: string;
      dateDepart?: string;
      numeroPersonneContact?: string;
      classe?: number;
      cnpsDeclare?: boolean;
      cycle?: "annuel" | "mensuel";
      nom?: string;
      prenom?: string;
      nomCommercial?: string | null;
      ville?: string;
      communeQuartier?: string;
      refFacture?: string;
      statutOccupation?: "proprietaire" | "locataire";
      valeurBatiment?: number | null;
      loyerMensuel?: number | null;
      contenu?: number;
      dansMarche?: boolean;
      gardien?: boolean;
      extincteur?: boolean;
      camera?: boolean;
      volContenu?: boolean;
      majorationVolContenu?: boolean | null;
      volCaisseCapital?: number | null;
      majorationVolCaisse?: boolean | null;
      ddeCapital?: number | null;
      deCapital?: number | null;
      bdgCapital?: number | null;
      nombrePieces?: number | null;
      moyenDeplacement?: string | null;
      // Garantie Décès incluse dans la formule des produits RelaxAccidents Frais Médicaux (depuis le 2026-10-30).
      garantieDeces?: { capital: number } | null;
      // Ancienne option Décès facultative (souscriptions d'avant le 2026-10-30).
      optionDeces?: { capital: number; prime: number; dureeMois: number } | null;
      // SecurMoto (Assurances Dommages).
      valeurMoto?: number | null;
      ageMoto?: "NEUVE" | "1 AN" | "2 ANS" | null;
    } | null;
    let fraisSante: number | null = null;
    let bagages: string | null = null;
    if (req.params.produit === "relaxvoyage") {
      const tarif = await prisma.tarifProduit.findFirst({
        where: { produitId: s.produitId, prime: s.montantPrime },
      });
      const infos = tarif?.donneesSpecifiques as { fraisSante?: number; bagages?: string } | null;
      fraisSante = infos?.fraisSante ?? null;
      bagages = infos?.bagages ?? null;
    }
    // RelaxAccidents générale — détail de la prime (Prime nette/Accessoires/
    // Taxes), affiché uniquement sur le contrat PDF (voir contractHtml.ts).
    // Le tarif est recherché par FORMULE (classe/statut/cycle), pas par
    // prime : le montant payé inclut le supplément moto/tricycle éventuel,
    // qui ne correspond donc plus au prix d'aucune ligne TarifProduit — sa
    // propre décomposition (voir surchargeMoyenDeplacementDetailRelaxAccidentsGenerale)
    // est ajoutée composante par composante, comme dans contratGenerique.ts.
    let primeHT: number | null = null;
    let fg: number | null = null;
    let taxes: number | null = null;
    if (req.params.produit === "relaxaccidents" && donneesSpecifiques?.classe && donneesSpecifiques?.cnpsDeclare != null && donneesSpecifiques?.cycle) {
      const tarif = await prisma.tarifProduit.findFirst({
        where: {
          produitId: s.produitId,
          libelleVariante: formuleRelaxAccidentsGenerale(
            donneesSpecifiques.classe as 1 | 2 | 3 | 4,
            donneesSpecifiques.cnpsDeclare,
            donneesSpecifiques.cycle
          ),
        },
      });
      const supplement = surchargeMoyenDeplacementDetailRelaxAccidentsGenerale(
        donneesSpecifiques.moyenDeplacement,
        donneesSpecifiques.cycle
      );
      primeHT = tarif?.primeHT != null ? tarif.primeHT + supplement.primeNette : null;
      taxes = tarif?.taxes != null ? tarif.taxes + supplement.taxes : null;
      fg = tarif != null ? (tarif.fg ?? 0) + supplement.accessoires : null;
    }
    res.json({
      souscriptionId: s.id,
      numeroPolice: s.numeroPolice,
      montant: s.montantPrime,
      capitalGaranti: s.capitalGaranti,
      dateDebut: s.dateDebut,
      dateFin: s.dateFin,
      dateNaissance: s.dateNaissance,
      nom: s.nom,
      prenom: s.prenom,
      telephone: s.telephone,
      partenaire: s.partenaire.nomCommerce,
      signature: donneesSpecifiques?.signature ?? null,
      compagnie: donneesSpecifiques?.compagnie ?? null,
      lieuDepart: donneesSpecifiques?.lieuDepart ?? null,
      lieuArrivee: donneesSpecifiques?.lieuArrivee ?? null,
      numeroTicket: donneesSpecifiques?.numeroTicket ?? null,
      dateDepart: donneesSpecifiques?.dateDepart ?? null,
      numeroPersonneContact: donneesSpecifiques?.numeroPersonneContact ?? null,
      fraisSante,
      bagages,
      classe: donneesSpecifiques?.classe ?? null,
      cnpsDeclare: donneesSpecifiques?.cnpsDeclare ?? null,
      cycle: donneesSpecifiques?.cycle ?? null,
      moyenDeplacement: donneesSpecifiques?.moyenDeplacement ?? null,
      primeHT,
      fg,
      taxes,
      // SecurHome+/SecurPro (Assurances Dommages)
      nomCommercial: donneesSpecifiques?.nomCommercial ?? null,
      ville: donneesSpecifiques?.ville ?? null,
      communeQuartier: donneesSpecifiques?.communeQuartier ?? null,
      refFacture: donneesSpecifiques?.refFacture ?? null,
      statutOccupation: donneesSpecifiques?.statutOccupation ?? null,
      valeurBatiment: donneesSpecifiques?.valeurBatiment ?? null,
      loyerMensuel: donneesSpecifiques?.loyerMensuel ?? null,
      contenu: donneesSpecifiques?.contenu ?? null,
      dansMarche: donneesSpecifiques?.dansMarche ?? null,
      gardien: donneesSpecifiques?.gardien ?? null,
      extincteur: donneesSpecifiques?.extincteur ?? null,
      camera: donneesSpecifiques?.camera ?? null,
      volContenu: donneesSpecifiques?.volContenu ?? null,
      nombrePieces: donneesSpecifiques?.nombrePieces ?? null,
      // RelaxAccidents Frais Médicaux (grand public + Livreurs/Taxis) — affichée
      // sur le contrat PDF (voir renderContratAccident).
      optionDeces: donneesSpecifiques?.optionDeces ?? null,
      capitalDeces: donneesSpecifiques?.garantieDeces?.capital ?? null,
      // SecurMoto (Assurances Dommages).
      valeurMoto: donneesSpecifiques?.valeurMoto ?? null,
      ageMoto: donneesSpecifiques?.ageMoto ?? null,
      // Assurances Santé (Solo, Duo, Famille) — l'écran de succès n'affiche que
      // le NOMBRE de personnes assurées : leurs noms et dates de naissance
      // (dont des enfants) ne sont pas renvoyés par cette route sans compte.
      tauxPriseEnCharge: tauxPriseEnChargeDuTarif(s.donneesSpecifiques),
      nombrePersonnesAssurees: 1 + lirePersonnesAssureesSante(s.donneesSpecifiques).length,
      resultat: s.resultat ?? null,
    });
  })
);
