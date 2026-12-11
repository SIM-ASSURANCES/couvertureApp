import { randomBytes } from "crypto";
import type { Carte, Document, Souscription } from "@prisma/client";
import { prisma } from "../db.js";
import { lienClientRelax, messageCarteDisponible, sendSMS } from "./notify.js";
import { estProduitOrange } from "./partnerOrangeProducts.js";
import { multiplicateurDureeRaf } from "./garantieDecesFraisMedicaux.js";

// =====================================================================
// Intégration NOVELIA (carte de prise en charge) — deux appels :
//   1. POST /eden/v1/interco/getToken  (email/mdp -> JWT, mis en cache)
//   2. POST /eden/v1/eden/souscription (déclare la souscription, reçoit en
//      retour le numéro de police, le numéro de carte et le lien de
//      téléchargement de la carte digitale)
// Mode stub (comportement historique conservé) tant que NOVELIA_EMAIL/
// NOVELIA_PASSWORD ne sont pas définis : la carte reste purement locale.
// En cas d'échec réseau/API, la carte locale sert de repli et une nouvelle
// tentative est reprogrammée (voir rejouerCartesNoveliaEnAttente, rejoué par
// cron dans index.ts) — même principe que services/partnerWebhook.ts.
// =====================================================================

const NOVELIA_BASE_URL = process.env.NOVELIA_BASE_URL || "https://sante.novelia-assurances.ci:9094";
const NOVELIA_SLUG = process.env.NOVELIA_SLUG || "novelia";
const NOVELIA_EMAIL = process.env.NOVELIA_EMAIL;
const NOVELIA_PASSWORD = process.env.NOVELIA_PASSWORD;
const TIMEOUT_REQUETE_MS = 15_000;

export function noveliaConfigure(): boolean {
  return !!(NOVELIA_EMAIL && NOVELIA_PASSWORD);
}

/**
 * Correspondance code produit SIM -> valeur `offre` attendue par NOVELIA. Un
 * produit absent de cette table n'est pas couvert par NOVELIA (carte purement
 * locale, jamais synchronisée) — ajouter une ligne ici suffit pour étendre à
 * un nouveau produit.
 *
 * "LT" = Livreurs/MotoTaxis, "SGP" = grand public. La formule RelaxAccidents
 * générale (classe+CNPS) n'a pas de valeur dédiée côté NOVELIA à ce jour :
 * rattachée à SGP par hypothèse (à confirmer avec NOVELIA).
 */
const OFFRE_PAR_PRODUIT: Record<string, string> = {
  relaxmoto: "RELAXMOTO",
  relaxauto: "RELAXAUTO",
  relaxvoyage: "RELAXVOYAGE",
  relaxaccidents_fraismedicaux_livreurs: "RELAXACCIDENTLT",
  relaxaccidents_fraismedicaux: "RELAXACCIDENTSGP",
  relaxaccidents: "RELAXACCIDENTSGP",
  // Accidents Orange : mêmes montants que RAF FM à 1 000 F → mêmes codes (choisis par profession dans offreNovelia).
  orange_accidents_frais_medicaux: "RELAXACCIDENTSGP",
};

/**
 * Code `offre` par FORMULE (2026-10-19, liste fournie par NOVELIA) : le code
 * envoyé à chaque souscription désigne le FMP imprimé sur la carte de prise en
 * charge, qui dépend de la formule choisie et pas seulement du produit.
 *
 *   RelaxMoto            mensuel 2 500  → RELAXMOTO      annuel 25 000 → RELAXMOTO25000
 *   RelaxAuto            mensuel 2 500  → RELAXAUTO      annuel 25 000 → RELAXAUTO25000
 *   RelaxAccidents FM    1 000 → RELAXACCIDENTSGP        500 → RELAXACCIDENTSGP500
 *   RAF Livreurs/MotoTaxis 1 000 → RELAXACCIDENTLT       500 → RELAXACCIDENTLT500
 *
 * Clé de formule : le cycle (`mensuel`/`annuel`) pour RelaxMoto/RelaxAuto, la
 * prime de la formule en FCFA (`"1000"`/`"500"`, hors option Décès) pour les
 * RelaxAccidents Frais Médicaux. RelaxVoyage n'est pas concerné (code unique) ;
 * RelaxAccidents générale non plus (elle garde son code par défaut ci-dessus).
 */
const OFFRE_PAR_FORMULE: Record<string, Record<string, string>> = {
  relaxmoto: { mensuel: "RELAXMOTO", annuel: "RELAXMOTO25000" },
  relaxauto: { mensuel: "RELAXAUTO", annuel: "RELAXAUTO25000" },
  relaxaccidents_fraismedicaux: { "1000": "RELAXACCIDENTSGP", "500": "RELAXACCIDENTSGP500" },
  relaxaccidents_fraismedicaux_livreurs: { "1000": "RELAXACCIDENTLT", "500": "RELAXACCIDENTLT500" },
};

/** Clé de formule d'une souscription (voir OFFRE_PAR_FORMULE), ou `null` si le produit n'en a pas. */
function cleFormuleNovelia(
  produitCode: string,
  s: Pick<Souscription, "cycleFacturation" | "montantPrime" | "donneesSpecifiques">
): string | null {
  if (!OFFRE_PAR_FORMULE[produitCode]) return null;
  if (produitCode === "relaxmoto" || produitCode === "relaxauto") return s.cycleFacturation;
  // RelaxAccidents FM : le montant payé inclut l'option Décès éventuelle, qui
  // n'appartient pas à la formule (voir OPTIONS_DECES_FRAIS_MEDICAUX).
  const option = (s.donneesSpecifiques as { optionDeces?: { prime?: unknown } } | null)?.optionDeces?.prime;
  const primeOption = typeof option === "number" ? option : 0;
  // Formule de 6 ou 12 mois (2026-12-10) : mêmes garanties, donc même code d'offre que sa
  // formule de base (3 000 F sur 6 mois → « 1000 »).
  const duree = (s.donneesSpecifiques as { dureeMois?: unknown } | null)?.dureeMois;
  return String((s.montantPrime - primeOption) / multiplicateurDureeRaf(produitCode, duree));
}

/**
 * Code `offre` à envoyer à NOVELIA pour cette souscription : celui de sa
 * formule, sinon (formule inconnue — tarif modifié par un admin, par exemple)
 * le code par défaut du produit, avec un avertissement dans les journaux car la
 * carte portera alors peut-être un FMP qui n'est pas le bon. `undefined` si le
 * produit n'est pas couvert par NOVELIA.
 */
export function offreNovelia(
  produitCode: string,
  s: Pick<Souscription, "cycleFacturation" | "montantPrime" | "donneesSpecifiques">
): string | undefined {
  const parDefaut = OFFRE_PAR_PRODUIT[produitCode];
  if (!parDefaut) return undefined;
  if (produitCode === "orange_accidents_frais_medicaux") {
    const profession = (s.donneesSpecifiques as { profession?: unknown } | null)?.profession;
    // Livreurs et moto-taxis : code « Livreurs/MotoTaxis » ; les autres : code grand public.
    return profession === "livreur" || profession === "moto_taxi"
      ? OFFRE_PAR_FORMULE.relaxaccidents_fraismedicaux_livreurs["1000"]
      : OFFRE_PAR_FORMULE.relaxaccidents_fraismedicaux["1000"];
  }
  const cle = cleFormuleNovelia(produitCode, s);
  if (cle == null) return parDefaut;
  const offre = OFFRE_PAR_FORMULE[produitCode]?.[cle];
  if (!offre) {
    console.warn(`[novelia] formule « ${cle} » inconnue pour ${produitCode} : code par défaut ${parDefaut} utilisé.`);
    return parDefaut;
  }
  return offre;
}

/**
 * Relances après une panne (réseau, NOVELIA indisponible) : délais en minutes avant les premières
 * tentatives, puis toutes les 6 h jusqu'à 3 jours (2026-12-03). Au-delà : abandon, l'admin reprend la
 * main avec le bouton « Synchroniser ».
 */
const BACKOFF_MINUTES = [2, 10, 30, 120, 360];
const INTERVALLE_LONG_MINUTES = 360;
const DELAI_ABANDON_MS = 72 * 60 * 60 * 1000;

/** Débuts des messages enregistrés dans `Carte.syncDerniereErreur` : la cause d'un échec se relit ainsi. */
const ECHEC_MANQUANTS = "Champs manquants pour NOVELIA";
const ECHEC_REJET = "NOVELIA a rejeté la demande";
const ECHEC_ILLISIBLE = "Réponse NOVELIA inattendue";

/**
 * - `donnees_manquantes` : rien n'a été envoyé ; corriger la fiche puis synchroniser.
 * - `rejet` : NOVELIA a refusé ; un renvoi demande une confirmation.
 * - `reponse_illisible` : NOVELIA a probablement DÉJÀ créé la police ; ne jamais renvoyer.
 * - `panne` : réseau ou service indisponible ; renvoi sans risque particulier.
 */
export type CauseNovelia = "donnees_manquantes" | "rejet" | "reponse_illisible" | "panne";

export function causeEchecNovelia(erreur: string | null | undefined): CauseNovelia | null {
  if (!erreur) return null;
  if (erreur.startsWith(ECHEC_MANQUANTS)) return "donnees_manquantes";
  if (erreur.startsWith(ECHEC_REJET)) return "rejet";
  if (erreur.startsWith(ECHEC_ILLISIBLE)) return "reponse_illisible";
  return "panne";
}

/**
 * Produits dont la carte de prise en charge est émise par NOVELIA. RelaxVoyage n'a pas de carte (aucun
 * selfie collecté) même s'il figure dans la table des offres.
 */
export function produitAvecCarteNovelia(code: string): boolean {
  return code !== "relaxvoyage" && !!OFFRE_PAR_PRODUIT[code];
}

function newNumeroCarte(): string {
  const year = new Date().getFullYear();
  const suffix = randomBytes(4).toString("hex").toUpperCase();
  return `CARTE-${year}-${suffix}`;
}

// ---- Authentification (token en cache mémoire, décodé du JWT) ----

let tokenCache: { token: string; exp: number } | null = null;

function decoderExpirationJwt(token: string): number | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const json = Buffer.from(payload, "base64url").toString("utf8");
    const decoded = JSON.parse(json) as { exp?: number };
    return typeof decoded.exp === "number" ? decoded.exp * 1000 : null;
  } catch {
    return null;
  }
}

async function obtenirToken(): Promise<string> {
  if (tokenCache && tokenCache.exp - Date.now() > 60_000) return tokenCache.token;

  const resp = await fetch(`${NOVELIA_BASE_URL}/eden/v1/interco/getToken`, {
    method: "POST",
    headers: { "Content-Type": "application/json", slug: NOVELIA_SLUG },
    body: JSON.stringify({ email: NOVELIA_EMAIL, mdp: NOVELIA_PASSWORD }),
    signal: AbortSignal.timeout(TIMEOUT_REQUETE_MS),
  });
  const texte = await resp.text().catch(() => "");
  if (!resp.ok) {
    throw new Error(`Authentification NOVELIA échouée (${resp.status}) : ${texte.slice(0, 300)}`);
  }

  // Forme de la réponse non documentée (aucun exemple fourni) : on tente un
  // objet JSON avec le token sous une clé usuelle, puis en dernier recours le
  // corps brut lui-même si c'est directement le JWT.
  let token: string | null = null;
  try {
    const data = JSON.parse(texte) as Record<string, unknown>;
    const candidat = data.token ?? data.access_token ?? data.jwt ?? data.data;
    if (typeof candidat === "string") token = candidat;
    else if (candidat && typeof candidat === "object" && typeof (candidat as { token?: unknown }).token === "string") {
      token = (candidat as { token: string }).token;
    }
  } catch {
    if (texte.split(".").length === 3) token = texte.trim();
  }
  if (!token) throw new Error(`Authentification NOVELIA : token introuvable dans la réponse (${texte.slice(0, 300)}).`);

  tokenCache = { token, exp: decoderExpirationJwt(token) ?? Date.now() + 10 * 60_000 };
  return token;
}

// ---- Construction du corps de la requête souscription ----

type DonneesSouscriptionNovelia = {
  offre: string;
  dateEffet: string;
  dateExpiration: string;
  police: string;
  civilite: string;
  nom: string;
  prenoms: string;
  ville: string;
  commune: string;
  adresse: string;
  sexe: string;
  mobile: string;
  email: string;
  dateNaissance: string;
  piece: string;
  noPiece: string;
  photo: string;
};

const PIECE_NOVELIA: Record<string, string> = { CNI: "CNI", Passeport: "PASSEPORT", Permis: "PERMIS", Autres: "AUTRES" };

function formatDateNovelia(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function dernierDocument(documents: Document[], types: string[]): Document | null {
  return documents.filter((d) => types.includes(d.type)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;
}

type SouscriptionAvecDocuments = Souscription & { documents: Document[] };

/**
 * Vérifie que toutes les données requises par NOVELIA sont disponibles et
 * construit le corps de la requête. Des champs manquants ne sont pas une
 * erreur réseau : pas de nouvelle tentative programmée tant qu'ils ne sont
 * pas complétés (voir synchroniserNovelia).
 */
function construireDonneesCarte(
  s: SouscriptionAvecDocuments,
  offre: string,
  produitCode: string
): { ok: true; donnees: DonneesSouscriptionNovelia } | { ok: false; manquants: string[] } {
  const pieceDoc = dernierDocument(s.documents, ["CNI", "Permis", "Passeport", "Autres"]);
  const selfieDoc = dernierDocument(s.documents, ["Selfie"]);
  // Ventes de l'API partenaire : la pièce reçue est rangée dans `pieceIdentiteUrl`, sans document typé.
  // NOVELIA ne reçoit que le type de pièce : « Autres » quand il n'est pas connu.
  const typePiece: string | null = pieceDoc?.type ?? (s.pieceIdentiteUrl ? "Autres" : null);

  // Valeurs par défaut (2026-12-11, demande de l'utilisateur, tous produits — auparavant les seuls
  // Accidents Orange) : un champ d'identité vide ne doit plus faire échouer la carte. Elles n'existent que
  // dans cet envoi : en base les champs restent vides, pour que les fiches, factures et exports ne les
  // présentent pas comme de vraies valeurs.
  //   - civilité : « M. » (« MME » si le sexe est féminin, pour ne pas imprimer « M. » sur une carte de femme) ;
  //   - sexe : déduit de la civilité (MME/MLLE → F), sinon masculin ;
  //   - prénom, ville, commune, adresse, numéro de pièce : « NA ».
  // Restent bloquants, faute de valeur crédible : nom, téléphone, date de naissance, pièce et selfie.
  const NA = "NA";
  const sexe = s.sexe ?? (s.civilite === "MME" || s.civilite === "MLLE" ? "feminin" : "masculin");
  const civilite = s.civilite || (sexe === "feminin" ? "MME" : "M.");
  const prenom = s.prenom || NA;
  const ville = s.ville || NA;
  const commune = s.commune || NA;
  const adresse = s.adresse || NA;
  const noPiece = s.numeroPieceIdentite || NA;

  const manquants: string[] = [];
  if (!s.nom) manquants.push("nom");
  if (!s.telephone) manquants.push("mobile");
  if (!s.dateNaissance) manquants.push("dateNaissance");
  if (!noPiece) manquants.push("numeroPieceIdentite");
  if (!s.dateDebut) manquants.push("dateDebut");
  if (!s.dateFin) manquants.push("dateFin");
  if (!s.numeroPolice) manquants.push("numeroPolice");
  if (!typePiece) manquants.push("pièce d'identité (CNI/Permis/Passeport)");
  if (!selfieDoc) manquants.push("photo (selfie)");
  if (manquants.length > 0) return { ok: false, manquants };

  return {
    ok: true,
    donnees: {
      offre,
      dateEffet: formatDateNovelia(s.dateDebut!),
      dateExpiration: formatDateNovelia(s.dateFin!),
      police: s.numeroPolice!,
      civilite,
      nom: s.nom!,
      prenoms: prenom,
      ville,
      commune,
      adresse,
      sexe: sexe === "masculin" ? "M" : "F",
      mobile: s.telephone,
      email: s.email || "",
      dateNaissance: formatDateNovelia(s.dateNaissance!),
      piece: PIECE_NOVELIA[typePiece!] ?? typePiece!.toUpperCase(),
      noPiece,
      photo: selfieDoc!.url,
    },
  };
}

// ---- Appel de l'API souscription ----

type ResultatSouscriptionNovelia =
  | { ok: true; numeroPolice: string; numeroCarte: string; lien: string; bordereau: string | null }
  | {
      ok: false;
      erreur: string;
      // false = NOVELIA a déjà traité la demande (succès ou rejet métier
      // explicite) : renvoyer la MÊME requête créerait une police en double
      // côté NOVELIA. Seul un échec de transport (réseau/HTTP/token) est
      // rejouable sans risque — voir l'incident du 2026-09-21 où une clé de
      // réponse mal devinée ("lien" au lieu de "carteDigitale") a fait
      // rejouer un succès 4-5 fois de suite, créant autant de polices en
      // double chez NOVELIA pour les mêmes souscripteurs.
      rejouable: boolean;
      partiel?: { numeroPolice?: string; numeroCarte?: string; lien?: string; bordereau?: string };
    };

function extraireChaine(obj: Record<string, unknown>, cles: string[]): string | null {
  for (const cle of cles) {
    const v = obj[cle];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

/**
 * Le format exact de la réponse NOVELIA n'est documenté par aucun exemple
 * (collection Postman fournie sans réponse enregistrée) : on tente plusieurs
 * noms de clé usuels pour chaque valeur attendue. Si l'extraction échoue, le
 * corps brut est conservé (tronqué) dans l'erreur retournée pour ajuster
 * facilement ce mapping une fois la vraie forme connue (voir
 * Carte.syncDerniereErreur).
 */
async function appellerSouscriptionNovelia(donnees: DonneesSouscriptionNovelia): Promise<ResultatSouscriptionNovelia> {
  let token: string;
  try {
    token = await obtenirToken();
  } catch (e) {
    return { ok: false, erreur: (e as Error).message, rejouable: true };
  }

  let resp: Response;
  try {
    resp = await fetch(`${NOVELIA_BASE_URL}/eden/v1/eden/souscription`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        slug: NOVELIA_SLUG,
        token,
      },
      body: JSON.stringify(donnees),
      signal: AbortSignal.timeout(TIMEOUT_REQUETE_MS),
    });
  } catch (e) {
    return { ok: false, erreur: `Requête NOVELIA impossible : ${(e as Error).message}`, rejouable: true };
  }

  const texte = await resp.text().catch(() => "");
  let corps: Record<string, unknown> = {};
  try {
    corps = texte ? (JSON.parse(texte) as Record<string, unknown>) : {};
  } catch {
    // Réponse non-JSON : `corps` reste vide, traité comme un échec ci-dessous.
  }

  if (!resp.ok) {
    const message = extraireChaine(corps, ["message", "error", "erreur"]) ?? texte.slice(0, 300);
    return { ok: false, erreur: `Erreur NOVELIA (${resp.status}) : ${message}`, rejouable: true };
  }

  // `hasError` : rejet métier explicite malgré un HTTP 200 (format constaté en
  // prod le 2026-09-21 : { hasError, statutCode, statutMessage, data }). Un
  // rejet de ce type ne doit jamais être rejoué tel quel (même requête =
  // même rejet, ou pire, traitement en double si NOVELIA a côté elle déjà
  // partiellement enregistré la demande).
  if (corps.hasError === true) {
    const message = extraireChaine(corps, ["statutMessage", "message", "error", "erreur"]) ?? texte.slice(0, 500);
    return { ok: false, erreur: `${ECHEC_REJET} : ${message}`, rejouable: false };
  }

  // La charge utile peut être imbriquée sous "data"/"resultat".
  const racineImbriquee = corps.data ?? corps.resultat;
  const racine = (racineImbriquee && typeof racineImbriquee === "object" ? racineImbriquee : corps) as Record<string, unknown>;

  const numeroPolice = extraireChaine(racine, ["numeroPolice", "police", "noPolice", "policeNumero"]);
  const numeroCarte = extraireChaine(racine, ["numeroCarte", "carte", "noCarte", "carteNumero"]);
  const lien = extraireChaine(racine, ["carteDigitale", "lienTelechargement", "lien", "lienCarte", "downloadUrl", "urlCarte", "url"]);
  const bordereau = extraireChaine(racine, ["code", "bordereau"]) ?? (lien ? bordereauDepuisLien(lien) : null);

  if (!numeroPolice || !numeroCarte || !lien) {
    // NOVELIA a répondu sans indiquer d'erreur (`hasError` absent/false) :
    // elle a donc déjà traité la demande côté elle. Rejouer la même requête
    // créerait une police en double — on n'y touche plus, mais on conserve
    // tout ce qu'on a pu extraire pour ne rien perdre (voir syncDerniereErreur
    // pour ajuster le mapping de clé manquant).
    return {
      ok: false,
      erreur: `${ECHEC_ILLISIBLE} (champs introuvables) : ${texte.slice(0, 1500)}`,
      rejouable: false,
      partiel: {
        numeroPolice: numeroPolice ?? undefined,
        numeroCarte: numeroCarte ?? undefined,
        lien: lien ?? undefined,
        bordereau: bordereau ?? undefined,
      },
    };
  }
  return { ok: true, numeroPolice, numeroCarte, lien, bordereau };
}

/** Extrait le paramètre `bordereau` d'un lien de carte NOVELIA déjà stocké. */
export function bordereauDepuisLien(lien: string): string | null {
  try {
    return new URL(lien).searchParams.get("bordereau");
  } catch {
    return null;
  }
}

/**
 * Reconstruit un lien de téléchargement de carte valide à l'instant T.
 *
 * Le lien renvoyé par l'API souscription embarque le jeton d'authentification
 * NOVELIA, qui expire au bout d'environ 45 minutes : passé ce délai, il répond
 * HTTP 200 avec un corps VIDE (vérifié le 2026-09-21), soit un téléchargement
 * blanc côté client. On ne sert donc jamais le lien figé, on le reconstruit
 * avec un jeton frais à chaque demande.
 */
export async function lienCarteNovelia(bordereau: string): Promise<string | null> {
  if (!noveliaConfigure()) return null;
  try {
    const token = await obtenirToken();
    return `${NOVELIA_BASE_URL}/eden/v1/impression/carteSanteBordereau?slug=${encodeURIComponent(
      NOVELIA_SLUG
    )}&token=${encodeURIComponent(token)}&bordereau=${encodeURIComponent(bordereau)}`;
  } catch (e) {
    console.error("[novelia] lienCarteNovelia", e);
    return null;
  }
}

// ---- Cycle de synchronisation (création, renouvellement, retry) ----

/**
 * Cartes dont l'envoi est en cours. Chaque envoi accepté crée une police chez NOVELIA : la relance
 * automatique, l'activation et le bouton de l'admin ne doivent jamais envoyer la même carte en même
 * temps. En mémoire : le backend tourne en un seul exemplaire.
 */
const synchronisationsEnCours = new Set<string>();

export function synchronisationEnCours(carteId: string): boolean {
  return synchronisationsEnCours.has(carteId);
}

/**
 * Tente une synchronisation NOVELIA pour une carte « en attente ». Relit la carte sous verrou : une carte
 * déjà émise (ou abandonnée) entre-temps n'est pas renvoyée. `rattrapage` : reprise manuelle, le client
 * est prévenu par SMS en cas de succès.
 */
export async function synchroniserNovelia(carteId: string, { rattrapage = false } = {}): Promise<void> {
  if (synchronisationsEnCours.has(carteId)) return;
  synchronisationsEnCours.add(carteId);
  try {
    const carte = await prisma.carte.findUnique({ where: { id: carteId } });
    if (carte && carte.syncNovelia === "en_attente") await envoyerANovelia(carte, rattrapage);
  } finally {
    synchronisationsEnCours.delete(carteId);
  }
}

/**
 * Prévient le client qu'une carte retardée est enfin disponible (un SMS par carte rattrapée). Rien pour
 * la clé Orange : le message renvoie à l'espace client, que ces clients n'ont pas ; Orange lit la carte
 * par l'API.
 */
export async function annoncerCarteDisponible(s: { telephone: string; produit: { code: string } }): Promise<void> {
  if (estProduitOrange(s.produit.code)) return;
  await sendSMS(s.telephone, messageCarteDisponible(lienClientRelax())).catch((e) => console.error("[novelia] SMS carte disponible", e));
}

async function envoyerANovelia(carte: Carte, rattrapage: boolean): Promise<void> {
  const s = await prisma.souscription.findUnique({
    where: { id: carte.souscriptionId },
    include: { documents: true, produit: { select: { code: true } } },
  });
  if (!s) return;
  // Code propre à la formule de cette souscription (FMP de la carte) — voir offreNovelia.
  const offre = offreNovelia(s.produit.code, s);
  if (!offre) return;

  const construction = construireDonneesCarte(s, offre, s.produit.code);
  if (!construction.ok) {
    await prisma.carte.update({
      where: { id: carte.id },
      data: {
        syncNovelia: "echec",
        syncDerniereErreur: `${ECHEC_MANQUANTS} : ${construction.manquants.join(", ")}`,
        syncProchaineTentativeAt: null,
      },
    });
    return;
  }

  const resultat = await appellerSouscriptionNovelia(construction.donnees);

  if (resultat.ok) {
    await prisma.carte.update({
      where: { id: carte.id },
      data: {
        noveliaRef: resultat.numeroCarte,
        numeroPoliceNovelia: resultat.numeroPolice,
        noveliaBordereau: resultat.bordereau,
        lienTelechargement: resultat.lien,
        syncNovelia: "ok",
        syncDerniereErreur: null,
        syncProchaineTentativeAt: null,
      },
    });
    // SMS seulement si le client a attendu : un envoi réussi du premier coup est déjà couvert par le SMS d'activation.
    if (rattrapage || carte.syncTentatives > 0 || carte.syncDerniereErreur) await annoncerCarteDisponible(s);
    return;
  }

  const tentatives = carte.syncTentatives + 1;
  const cycleDepuis = carte.syncCycleDepuis ?? carte.dateGeneration;
  const abandon = !resultat.rejouable || Date.now() - cycleDepuis.getTime() > DELAI_ABANDON_MS;
  const delaiMin = BACKOFF_MINUTES[tentatives - 1] ?? INTERVALLE_LONG_MINUTES;

  await prisma.carte.update({
    where: { id: carte.id },
    data: {
      syncNovelia: abandon ? "echec" : "en_attente",
      syncTentatives: tentatives,
      syncDerniereErreur: resultat.erreur,
      syncProchaineTentativeAt: abandon ? null : new Date(Date.now() + delaiMin * 60_000),
      // Conservé même en échec définitif : évite de perdre un numéro de
      // police/carte déjà attribué par NOVELIA faute d'avoir pu lire le lien.
      ...(resultat.partiel?.numeroPolice ? { numeroPoliceNovelia: resultat.partiel.numeroPolice } : {}),
      ...(resultat.partiel?.numeroCarte ? { noveliaRef: resultat.partiel.numeroCarte } : {}),
      ...(resultat.partiel?.bordereau ? { noveliaBordereau: resultat.partiel.bordereau } : {}),
      ...(resultat.partiel?.lien ? { lienTelechargement: resultat.partiel.lien } : {}),
    },
  });
}

/**
 * Génère la carte de prise en charge d'une souscription (produits Accidents)
 * dès l'activation de l'abonnement (1ère échéance payée). Idempotent. Crée
 * toujours la ligne locale (numéro stub) immédiatement, puis tente la
 * synchronisation NOVELIA si des identifiants sont configurés — voir
 * synchroniserNovelia pour le repli en cas d'échec.
 */
export async function genererCarte(souscriptionId: string): Promise<void> {
  const existante = await prisma.carte.findUnique({ where: { souscriptionId } });
  if (existante) return;

  const s = await prisma.souscription.findUnique({
    where: { id: souscriptionId },
    include: { produit: { select: { code: true } } },
  });
  if (!s || !OFFRE_PAR_PRODUIT[s.produit.code]) return; // produit non couvert par NOVELIA

  const carte = await creerLigneCarte(souscriptionId);

  if (!noveliaConfigure()) return;
  await synchroniserNovelia(carte.id).catch((e) => console.error("[novelia] genererCarte", e));
}

/** Ligne de suivi d'une carte, en attente d'envoi à NOVELIA. */
export function creerLigneCarte(souscriptionId: string): Promise<Carte> {
  return prisma.carte.create({
    data: { souscriptionId, numero: newNumeroCarte(), statut: "generee", syncCycleDepuis: new Date() },
  });
}

/**
 * Renouvelle une carte existante (nouvelle période de couverture) : relance
 * une synchronisation NOVELIA complète avec les nouvelles dateDebut/dateFin.
 */
export async function renouvelerCarte(
  souscriptionId: string,
  { creerNouvellePolice }: { creerNouvellePolice: boolean }
): Promise<void> {
  const existante = await prisma.carte.findUnique({ where: { souscriptionId } });
  if (!existante) return;

  // Renouvellement dans le délai de grâce : le contrat est prolongé, police et
  // matricule inchangés. On ne renvoie donc RIEN à NOVELIA — leur endpoint de
  // souscription crée une police neuve à chaque appel (vérifié le 2026-09-21
  // sur les doublons 260000426/427/429), il ne prolonge pas l'existante. La
  // prolongation à transmettre est marquée pour ne pas être perdue.
  if (!creerNouvellePolice) {
    await prisma.carte.update({
      where: { souscriptionId },
      data: {
        dateRenouvellement: new Date(),
        prolongationRequiseDepuis: existante.prolongationRequiseDepuis ?? new Date(),
      },
    });
    return;
  }

  // Hors délai : le contrat repart sur une police neuve, et le matricule
  // désactivé est réactivé pour la nouvelle durée — c'est exactement ce que
  // produit une souscription NOVELIA complète.
  const carte = await prisma.carte.update({
    where: { souscriptionId },
    data: {
      dateRenouvellement: new Date(),
      syncTentatives: 0,
      syncCycleDepuis: new Date(),
      syncNovelia: "en_attente",
      syncDerniereErreur: null,
      syncProchaineTentativeAt: null,
      prolongationRequiseDepuis: null,
    },
  });

  if (!noveliaConfigure()) return;
  await synchroniserNovelia(carte.id).catch((e) => console.error("[novelia] renouvelerCarte", e));
}

/**
 * Rejoue les synchronisations NOVELIA en attente dont l'heure de nouvelle
 * tentative est passée. Appelé par un cron (index.ts) — même principe que
 * services/partnerWebhook.ts::rejouerWebhooksEnAttente.
 */
export async function rejouerCartesNoveliaEnAttente(): Promise<void> {
  if (!noveliaConfigure()) return;

  const enAttente = await prisma.carte.findMany({
    where: {
      syncNovelia: "en_attente",
      OR: [{ syncProchaineTentativeAt: null }, { syncProchaineTentativeAt: { lte: new Date() } }],
    },
    orderBy: { updatedAt: "asc" },
    take: 50,
  });
  for (const carte of enAttente) {
    await synchroniserNovelia(carte.id).catch((e) => console.error("[novelia] rejeu", e));
  }
}
