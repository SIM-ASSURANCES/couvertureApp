// Suivi et reprise des cartes de prise en charge NOVELIA (2026-12-03) : état affiché à l'admin,
// synchronisation forcée, saisie de références et récupération du fichier de la carte. L'appel à
// NOVELIA lui-même reste dans novelia.ts.
import type { Carte } from "@prisma/client";
import { prisma } from "../db.js";
import {
  annoncerCarteDisponible,
  bordereauDepuisLien,
  causeEchecNovelia,
  creerLigneCarte,
  lienCarteNovelia,
  noveliaConfigure,
  produitAvecCarteNovelia,
  synchronisationEnCours,
  synchroniserNovelia,
  type CauseNovelia,
} from "./novelia.js";
import { estProduitOrange } from "./partnerOrangeProducts.js";

const DELAI_TELECHARGEMENT_MS = 20_000;

export type EtatCarteNovelia = {
  etat: "emise" | "en_attente" | "echec" | "non_envoyee" | "non_configure";
  cause: CauseNovelia | null;
  message: string | null;
  tentatives: number;
  prochaineTentative: Date | null;
  numeroPolice: string | null;
  numeroCarte: string | null;
  bordereau: string | null;
  /** Le bouton « Synchroniser » est permis. */
  peutSynchroniser: boolean;
  /** NOVELIA a rejeté la demande : renvoi réservé au Super Admin, après confirmation. */
  confirmationRequise: boolean;
  /** `false` pour la clé Orange : aucun SMS de carte n'est envoyé à ces clients. */
  clientPrevenuParSms: boolean;
};

export class ErreurCarteNovelia extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "ErreurCarteNovelia";
  }
}

function bordereauDeLaCarte(carte: Carte | null): string | null {
  return carte?.noveliaBordereau ?? (carte?.lienTelechargement ? bordereauDepuisLien(carte.lienTelechargement) : null);
}

/** État NOVELIA d'une souscription ; `null` si le produit n'a pas de carte NOVELIA ou n'est pas payé. */
export function etatCarteNovelia(
  s: { waveStatut: string | null; dateFin: Date | null; produit: { code: string } },
  carte: Carte | null
): EtatCarteNovelia | null {
  if (!produitAvecCarteNovelia(s.produit.code) || s.waveStatut !== "confirme") return null;
  const etat: EtatCarteNovelia["etat"] = !noveliaConfigure()
    ? "non_configure"
    : !carte
      ? "non_envoyee"
      : carte.syncNovelia === "ok"
        ? "emise"
        : carte.syncNovelia;
  const cause = etat === "echec" || etat === "en_attente" ? causeEchecNovelia(carte?.syncDerniereErreur) : null;
  const echu = !!s.dateFin && s.dateFin.getTime() < Date.now();
  return {
    etat,
    cause,
    message: etat === "emise" ? null : (carte?.syncDerniereErreur?.replace(/token=[^&"\s\\]+/g, "token=***") ?? null),
    tentatives: carte?.syncTentatives ?? 0,
    prochaineTentative: etat === "en_attente" ? (carte?.syncProchaineTentativeAt ?? null) : null,
    numeroPolice: carte?.numeroPoliceNovelia ?? null,
    numeroCarte: carte?.noveliaRef ?? null,
    bordereau: bordereauDeLaCarte(carte),
    peutSynchroniser: (etat === "echec" || etat === "en_attente" || etat === "non_envoyee") && cause !== "reponse_illisible" && !echu,
    confirmationRequise: cause === "rejet",
    clientPrevenuParSms: !estProduitOrange(s.produit.code),
  };
}

async function souscriptionAvecCarte(souscriptionId: string) {
  const s = await prisma.souscription.findUnique({
    where: { id: souscriptionId },
    include: { produit: { select: { code: true } }, carte: true },
  });
  if (!s) throw new ErreurCarteNovelia(404, "souscription_inconnue", "Souscription introuvable.");
  if (!produitAvecCarteNovelia(s.produit.code)) {
    throw new ErreurCarteNovelia(400, "sans_carte_novelia", "Ce produit n'a pas de carte de prise en charge NOVELIA.");
  }
  if (s.waveStatut !== "confirme") throw new ErreurCarteNovelia(409, "non_payee", "Cette souscription n'est pas encore payée.");
  if (!noveliaConfigure()) {
    throw new ErreurCarteNovelia(503, "novelia_non_configure", "NOVELIA n'est pas configuré (NOVELIA_EMAIL / NOVELIA_PASSWORD).");
  }
  return s;
}

export async function etatDeLaSouscription(souscriptionId: string): Promise<EtatCarteNovelia | null> {
  const s = await prisma.souscription.findUnique({
    where: { id: souscriptionId },
    include: { produit: { select: { code: true } }, carte: true },
  });
  return s ? etatCarteNovelia(s, s.carte) : null;
}

/**
 * Envoie maintenant la souscription à NOVELIA. Refusé quand un envoi créerait sans doute une police en
 * double (réponse illisible) ; après un rejet, réservé au Super Admin avec confirmation explicite.
 */
export async function forcerSynchronisation(
  souscriptionId: string,
  { superAdmin, confirmerRejet }: { superAdmin: boolean; confirmerRejet: boolean }
): Promise<EtatCarteNovelia> {
  const s = await souscriptionAvecCarte(souscriptionId);
  if (s.carte?.syncNovelia === "ok") throw new ErreurCarteNovelia(409, "deja_emise", "La carte NOVELIA est déjà émise.");
  if (s.dateFin && s.dateFin.getTime() < Date.now()) {
    throw new ErreurCarteNovelia(409, "contrat_echu", "Ce contrat est échu : aucune carte ne doit être demandée.");
  }
  const cause = causeEchecNovelia(s.carte?.syncDerniereErreur);
  if (cause === "reponse_illisible") {
    throw new ErreurCarteNovelia(
      409,
      "reponse_illisible",
      "NOVELIA a probablement déjà créé la police : un nouvel envoi créerait un doublon. Saisissez les références obtenues auprès de NOVELIA."
    );
  }
  if (cause === "rejet") {
    if (!superAdmin) throw new ErreurCarteNovelia(403, "super_admin_requis", "Après un rejet de NOVELIA, seul le Super Admin peut renvoyer la demande.");
    if (!confirmerRejet) throw new ErreurCarteNovelia(409, "confirmation_requise", "Confirmez le renvoi après ce rejet de NOVELIA.");
  }
  if (s.carte && synchronisationEnCours(s.carte.id)) {
    throw new ErreurCarteNovelia(409, "envoi_en_cours", "Un envoi à NOVELIA est déjà en cours pour cette carte. Réessayez dans un instant.");
  }

  const carte = s.carte ?? (await creerLigneCarte(s.id));
  // Nouveau cycle de relances ; le dernier message d'erreur reste jusqu'au résultat de cet envoi.
  await prisma.carte.update({
    where: { id: carte.id },
    data: { syncNovelia: "en_attente", syncTentatives: 0, syncCycleDepuis: new Date(), syncProchaineTentativeAt: null },
  });
  await synchroniserNovelia(carte.id, { rattrapage: true });
  return (await etatDeLaSouscription(s.id))!;
}

/**
 * Rattache une carte déjà créée chez NOVELIA (réponse illisible, ou émise à la main). La référence n'est
 * enregistrée que si NOVELIA renvoie réellement un fichier pour elle.
 */
export async function enregistrerReferences(
  souscriptionId: string,
  saisie: { lienOuBordereau: string; numeroPolice: string; numeroCarte?: string | null }
): Promise<EtatCarteNovelia> {
  const s = await souscriptionAvecCarte(souscriptionId);
  const brut = saisie.lienOuBordereau.trim();
  const bordereau = brut.startsWith("http") ? bordereauDepuisLien(brut) : brut;
  if (!bordereau || !/^[0-9A-Za-z._-]{3,60}$/.test(bordereau)) {
    throw new ErreurCarteNovelia(400, "bordereau_invalide", "Référence de bordereau invalide : collez le lien de la carte ou le code (ex. 260000429-1-1-0).");
  }
  const autre = await prisma.carte.findFirst({ where: { noveliaBordereau: bordereau, NOT: { souscriptionId: s.id } } });
  if (autre) throw new ErreurCarteNovelia(409, "bordereau_deja_utilise", "Ce bordereau est déjà rattaché à un autre client.");
  if (!(await telechargerFichierCarte(bordereau))) {
    throw new ErreurCarteNovelia(400, "carte_introuvable", "NOVELIA ne renvoie aucune carte pour cette référence (ou NOVELIA est indisponible).");
  }
  const carte = s.carte ?? (await creerLigneCarte(s.id));
  await prisma.carte.update({
    where: { id: carte.id },
    data: {
      noveliaBordereau: bordereau,
      numeroPoliceNovelia: saisie.numeroPolice.trim(),
      noveliaRef: saisie.numeroCarte?.trim() || carte.noveliaRef,
      lienTelechargement: null,
      syncNovelia: "ok",
      syncDerniereErreur: null,
      syncProchaineTentativeAt: null,
    },
  });
  await annoncerCarteDisponible(s);
  return (await etatDeLaSouscription(s.id))!;
}

export type FichierCarte = { contenu: Buffer; type: string; extension: string };

/**
 * Récupère le fichier de la carte chez NOVELIA, côté serveur : le lien porte le jeton du compte NOVELIA
 * de SIM et ne doit jamais atteindre le navigateur. `null` si NOVELIA ne renvoie rien d'exploitable
 * (un jeton expiré répond 200 avec un corps vide).
 */
export async function telechargerFichierCarte(bordereau: string): Promise<FichierCarte | null> {
  const lien = await lienCarteNovelia(bordereau);
  if (!lien) return null;
  try {
    const reponse = await fetch(lien, { signal: AbortSignal.timeout(DELAI_TELECHARGEMENT_MS) });
    const contenu = Buffer.from(await reponse.arrayBuffer());
    const annonce = reponse.headers.get("content-type") ?? "";
    if (!reponse.ok || contenu.length === 0 || annonce.includes("json")) {
      console.error(`[novelia] carte ${bordereau} indisponible : HTTP ${reponse.status}, ${contenu.length} octets, ${annonce}`);
      return null;
    }
    if (contenu.subarray(0, 4).toString("latin1") === "%PDF") return { contenu, type: "application/pdf", extension: "pdf" };
    if (contenu.subarray(1, 4).toString("latin1") === "PNG") return { contenu, type: "image/png", extension: "png" };
    if (contenu[0] === 0xff && contenu[1] === 0xd8) return { contenu, type: "image/jpeg", extension: "jpg" };
    return { contenu, type: annonce || "application/octet-stream", extension: annonce.includes("html") ? "html" : "bin" };
  } catch (e) {
    console.error("[novelia] téléchargement de la carte", bordereau, e);
    return null;
  }
}

/** Carte émise d'une souscription : son bordereau, sinon `null`. */
export async function bordereauEmis(souscriptionId: string): Promise<string | null> {
  const carte = await prisma.carte.findUnique({ where: { souscriptionId } });
  return carte?.syncNovelia === "ok" ? bordereauDeLaCarte(carte) : null;
}
