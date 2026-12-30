import type { Produit } from "@prisma/client";
import { CODES_PRODUITS_OCABS } from "./ocabs.js";
import type { CanalApiPartenaire, Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import {
  CODES_PRODUITS_API_ORANGE,
  dureeContratOrangeAffichee,
  dureeIncendieOrangeDeFormule,
  estProduitOrange,
  garantiesVoyageOrangePourPrime,
  PRODUITS_API_ORANGE,
  affichageProduitOrange,
  decompositionDuTarif,
} from "./partnerOrangeProducts.js";

// =====================================================================
// Catalogue « côté partenaire » pour l'API serveur-à-serveur.
//
// Remplace la résolution par QR code (routes/public.ts::resoudreQrCodeGenerique)
// par une résolution par (partenaire, code produit).
//
// Visibilité indépendante du QR : les clés standard exposent quatre produits Relax, les clés
// `orange_money` trois produits dédiés (`PRODUITS_EXPOSES_API_ORANGE`). Les autres produits restent
// exclus de ces catalogues et répondent 403 `produit_non_autorise`.
// Restreindre un partenaire reste possible produit par produit (`Produit.actif`, `produitsDesactives` :
// ils apparaissent alors avec `actifPourPartenaire: false`).
//
// NB : la logique de `produitDesactivePourPartenaire` / `souscriptionDejaExistante`
// de routes/public.ts est ré-implémentée ici (5 lignes) plutôt qu'importée —
// un service ne doit pas dépendre d'un module de routes.
// =====================================================================

/**
 * Les seuls produits ouverts à l'API partenaire. Pour en rouvrir un (ex. un produit « calculé » dont le
 * code de souscription est conservé dans routes/partnerApi.ts), il suffit de l'ajouter ici.
 */
export const PRODUITS_EXPOSES_API = new Set([
  "relaxmoto",
  "relaxauto",
  "relaxaccidents_fraismedicaux",
  "relaxaccidents_fraismedicaux_livreurs",
]);

export const PRODUITS_EXPOSES_API_ORANGE = new Set(CODES_PRODUITS_API_ORANGE);

export function codesApiParCanal(canal: CanalApiPartenaire): Set<string> {
  if (canal === "ocabs") return CODES_PRODUITS_OCABS;
  return canal === "orange_money" ? PRODUITS_EXPOSES_API_ORANGE : PRODUITS_EXPOSES_API;
}

/**
 * Ventes qu'une clé peut RELIRE (statut, contrat, factures, renouvellement). Une clé standard voit toutes
 * ses ventes non Orange — y compris celles de produits qui ne sont plus vendus par l'API (RelaxVoyage,
 * Santé… vendus avant la restriction à 4 produits) — et une clé Orange les seules ventes Orange.
 */
export function filtreProduitsDuCanal(canal: CanalApiPartenaire): Prisma.ProduitWhereInput {
  const codes = [...CODES_PRODUITS_API_ORANGE] as string[];
  const codesOcabs = [...CODES_PRODUITS_OCABS];
  if (canal === "ocabs") return { code: { in: codesOcabs } };
  // Une clé standard ne relit jamais les ventes Orange ni les adhésions O'CABS du même partenaire.
  return canal === "orange_money" ? { code: { in: codes } } : { code: { notIn: [...codes, ...codesOcabs] } };
}

/**
 * Produits dont la prime sort du moteur de devis (services/cotations.ts) : le partenaire envoie leurs
 * paramètres de tarification dans `entrees` (+ champs métier : trajet RelaxVoyage, fiche et
 * questionnaire Santé…), la prime est recalculée côté serveur, jamais transmise. Parcours CONSERVÉ mais
 * INACCESSIBLE tant que ces produits ne figurent pas dans `PRODUITS_EXPOSES_API`.
 */
export const PRODUITS_API_CALCULES = new Set([
  "relaxvoyage",
  "relaxaccidents",
  "securhome",
  "securhome_dommages",
  "securpro_dommages",
  "securmoto",
  "sante_solo",
  "sante_duo",
  "sante_famille",
]);

/**
 * Produits que `POST /v1/souscriptions` sait créer (les produits standard et Orange + les produits calculés historiques).
 * Garde-fou : un produit exposé (`PRODUITS_EXPOSES_API`) mais non branché ici répond 501
 * `produit_non_supporte_api`.
 */
export const PRODUITS_SOUSCRIPTION_API = new Set([
  "relaxmoto",
  "relaxauto",
  "relaxaccidents_fraismedicaux",
  "relaxaccidents_fraismedicaux_livreurs",
  ...CODES_PRODUITS_API_ORANGE,
  ...PRODUITS_API_CALCULES,
]);

const TAUX_COMMISSION_API_REPLI = 0.1;

export type FormuleCatalogue = {
  /** Identifie la variante tarifaire (ex. "mensuel"/"annuel" pour Relax, null sinon). */
  libelleVariante: string | null;
  prime: number;
  primeHT: number | null;
  capitalGaranti: number;
  /** = libelleVariante pour les produits à cycle (RelaxMoto/RelaxAuto). */
  cycleFacturation: string | null;
  /** Garanties additionnelles propres à la formule (TarifProduit.donneesSpecifiques). */
  garanties: unknown;
  /** Produits Orange : durée du contrat à afficher au client. */
  dureeContrat?: string;
  /** Produits Orange Incendie et Voyage : prime nette, accessoires et taxes (null sinon). */
  decompositionPrime?: { primeNette: number; accessoires: number; taxes: number } | null;
};

export type ProduitCatalogue = {
  code: string;
  libelle: string;
  accroche?: string;
  mentionGaranties?: string;
  confirmationConstruction?: string;
  dureeParProfession?: Record<string, string>;
  delaiCarenceHeures?: number;
  branche: string;
  sousBranche: string | null;
  typePaiement: string;
  /** `Produit.actif` global ET non désactivé pour ce partenaire. */
  actifPourPartenaire: boolean;
  /** Pièce d'identité + selfie exigés à la souscription (produits Accidents). */
  kycRequis: boolean;
  /** Taux commission « canal API » applicable (Produit.tauxCommissionApi ou repli global). */
  tauxCommissionApi: number;
  /** true = pas de TarifProduit → prime calculée dynamiquement (SecurHome+, SecurPro Dommages). */
  devisCalcule: boolean;
  /** true = `POST /v1/souscriptions` sait créer ce produit (toujours vrai pour les produits exposés). */
  souscriptionApi: boolean;
  formules: FormuleCatalogue[];
  moyenPaiement: "orange_money" | null;
  formulaire: string | null;
};

export type ResolutionProduit =
  | { ok: true; produit: Produit }
  | { ok: false; raison: "inconnu" | "non_autorise" | "desactive" };

/**
 * Ensemble des ids visibles par le canal de la clé, avant filtre actif/désactivé. Ne dépend pas des QR
 * codes du partenaire (une clé API est un canal à part entière, pas un QR) ; `_partenaireId` est gardé
 * pour que la restriction par partenaire puisse revenir ici sans changer les appelants.
 */
async function produitIdsEligibles(_partenaireId: string, canal: CanalApiPartenaire): Promise<Set<string>> {
  const produits = await prisma.produit.findMany({
    where: { code: { in: [...codesApiParCanal(canal)] } },
    select: { id: true },
  });
  return new Set(produits.map((p) => p.id));
}

/** true si `produitId` est explicitement désactivé pour ce partenaire. */
async function estDesactivePourPartenaire(partenaireId: string, produitId: string): Promise<boolean> {
  const p = await prisma.partenaire.findUnique({
    where: { id: partenaireId },
    select: { produitsDesactives: { where: { id: produitId }, select: { id: true } } },
  });
  return !!p && p.produitsDesactives.length > 0;
}

/**
 * Résout un `code` produit pour un partenaire donné. `raison` :
 *   - `inconnu`      : code inexistant ou `Produit.actif` faux
 *   - `non_autorise` : le partenaire ne distribue pas ce produit
 *   - `desactive`    : produit désactivé spécifiquement pour ce partenaire
 */
export async function resoudreProduitPourPartenaire(
  partenaireId: string,
  code: string,
  canal: CanalApiPartenaire = "standard"
): Promise<ResolutionProduit> {
  const produit = await prisma.produit.findUnique({ where: { code } });
  if (!produit || !produit.actif) return { ok: false, raison: "inconnu" };

  const eligibles = await produitIdsEligibles(partenaireId, canal);
  if (!eligibles.has(produit.id)) return { ok: false, raison: "non_autorise" };

  if (await estDesactivePourPartenaire(partenaireId, produit.id)) {
    return { ok: false, raison: "desactive" };
  }
  return { ok: true, produit };
}

/** Catalogue complet visible par le partenaire (produits actifs ET désactivés, avec le drapeau). */
export async function catalogueDuPartenaire(
  partenaireId: string,
  canal: CanalApiPartenaire = "standard"
): Promise<ProduitCatalogue[]> {
  const eligibles = await produitIdsEligibles(partenaireId, canal);
  if (eligibles.size === 0) return [];

  const [produits, partenaire, parametre] = await Promise.all([
    prisma.produit.findMany({
      where: { id: { in: [...eligibles] } },
      orderBy: [{ sousBranche: "asc" }, { ordre: "asc" }],
      include: { tarifs: { orderBy: { prime: "asc" } } },
    }),
    prisma.partenaire.findUnique({
      where: { id: partenaireId },
      select: { produitsDesactives: { select: { id: true } } },
    }),
    prisma.parametre.findUnique({ where: { id: 1 } }),
  ]);

  const desactives = new Set((partenaire?.produitsDesactives ?? []).map((d) => d.id));
  const tauxDefaut = parametre?.tauxCommissionApiDefaut ?? TAUX_COMMISSION_API_REPLI;

  return produits.map((p) => ({
    code: p.code,
    libelle: p.libelle,
    // Produits Orange : textes à afficher au client (voir affichageProduitOrange).
    ...affichageProduitOrange(p.code),
    branche: p.branche,
    sousBranche: p.sousBranche,
    typePaiement: canal === "orange_money" ? "ORANGE_MONEY" : p.typePaiement,
    actifPourPartenaire: p.actif && !desactives.has(p.id),
    kycRequis: p.sousBranche === "ASSURANCES_ACCIDENTS" || p.code === "orange_accidents_frais_medicaux",
    tauxCommissionApi: estProduitOrange(p.code) ? 0 : p.tauxCommissionApi ?? tauxDefaut,
    devisCalcule: p.tarifs.length === 0,
    souscriptionApi: PRODUITS_SOUSCRIPTION_API.has(p.code),
    moyenPaiement: canal === "orange_money" ? "orange_money" : null,
    formulaire:
      canal === "orange_money"
        ? p.code === PRODUITS_API_ORANGE.ACCIDENTS
          ? "accidents"
          : p.code === PRODUITS_API_ORANGE.INCENDIE
            ? "incendie_habitation"
            : "voyage"
        : null,
    formules: p.tarifs.map((t) => ({
      libelleVariante: t.libelleVariante,
      prime: t.prime,
      primeHT: t.primeHT,
      capitalGaranti: t.capitalGaranti,
      cycleFacturation: t.libelleVariante,
      // Produits Orange : texte à afficher au client avec les garanties.
      ...(estProduitOrange(p.code)
        ? {
            dureeContrat: dureeContratOrangeAffichee(p.code, undefined, dureeIncendieOrangeDeFormule(t.libelleVariante))!,
            decompositionPrime: decompositionDuTarif(t),
          }
        : {}),
      garanties:
        p.code === PRODUITS_API_ORANGE.VOYAGE
          ? garantiesVoyageOrangePourPrime(t.prime, t.donneesSpecifiques)
          : t.donneesSpecifiques ?? null,
    })),
  }));
}

/**
 * Part commission « canal API » (arrondie) pour une prime HT donnée —
 * figée sur la souscription à sa création (Souscription.montantCommissionApi).
 * Priorité : Produit.tauxCommissionApi, sinon Parametre.tauxCommissionApiDefaut.
 */
export async function calculerCommissionApi(
  produit: { code?: string; tauxCommissionApi: number | null },
  primeHT: number
): Promise<number> {
  if (produit.code && estProduitOrange(produit.code)) return 0;
  const parametre = await prisma.parametre.findUnique({ where: { id: 1 } });
  const taux = produit.tauxCommissionApi ?? parametre?.tauxCommissionApiDefaut ?? TAUX_COMMISSION_API_REPLI;
  return Math.round(primeHT * taux);
}

/**
 * true si une souscription générique CONFIRMÉE existe déjà pour ce couple
 * (nom, téléphone) sur ce produit — même règle anti-doublon que le parcours
 * public (routes/public.ts::souscriptionDejaExistante). Comparaison
 * insensible à la casse / aux espaces.
 */
export async function souscriptionGeneriqueDejaConfirmee(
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
    select: { id: true },
  });
  return !!existante;
}
