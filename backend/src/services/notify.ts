import { randomUUID, randomBytes } from "crypto";
import { logAction } from "../journal.js";
import { PRODUITS_API_ORANGE, PRODUITS_ORANGE_AVEC_CARENCE } from "./partnerOrangeProducts.js";

const BASE = process.env.APP_PUBLIC_URL || "http://localhost:5173";

export function newNumeroPolice(codeProduit?: string) {
  // L'incendie Orange porte un préfixe « INC » ; les autres gardent le préfixe historique « ACC ».
  const prefixe = codeProduit === PRODUITS_API_ORANGE.INCENDIE ? "INC" : "ACC";
  const year = new Date().getFullYear();
  // Suffixe aléatoire cryptographique (10 caractères hex) : ~1 000 milliards de
  // valeurs possibles → collisions improbables et numéro non prédictible.
  const suffix = randomBytes(5).toString("hex").toUpperCase();
  return `POL-${prefixe}-${year}-${suffix}`;
}

export function newFormulaireToken() {
  return randomUUID();
}

const DELAI_GRACE_RENOUVELLEMENT_MS = 2 * 24 * 60 * 60 * 1000;

// Délai d'attente (carence) entre le paiement et la prise d'effet du contrat :
// produits Assurances Accidents (RelaxMoto, RelaxAuto, RelaxAccidents Frais
// Médicaux/générale, Accident historique) et, depuis le 2026-12-03, les
// produits Orange Accidents et Incendie Habitation. Les deux Voyage (la
// couverture suit le trajet) et les produits Dommages de la vente directe
// (Incendie, SecurHome+, SecurPro) n'ont pas ce délai.
// 72 h jusqu'au 2026-10-15, puis 24 h (décision de l'utilisateur : « la
// souscription prend effet 24 heures après la souscription »).
const DELAI_ATTENTE_PRISE_EFFET_MS = 24 * 60 * 60 * 1000;
const PRODUITS_AVEC_DELAI_ATTENTE = new Set<string>([
  "relaxmoto",
  "relaxauto",
  "relaxaccidents_fraismedicaux",
  "relaxaccidents_fraismedicaux_livreurs",
  "relaxaccidents",
  "accident",
  ...PRODUITS_ORANGE_AVEC_CARENCE,
]);

/**
 * Date de prise d'effet d'un contrat à sa PREMIÈRE activation
 * (jamais au renouvellement, qui prolonge une couverture déjà en cours sans
 * nouvelle attente) — décalée de 24h après la confirmation du paiement pour
 * les produits concernés (voir PRODUITS_AVEC_DELAI_ATTENTE),
 * immédiate sinon. Centralise la règle pour rester cohérente entre le
 * modèle générique (paiementWave.ts) et Accident historique (accident.ts).
 *
 * RelaxVoyage : aucun délai d'attente, la couverture suit la DATE DE DÉPART
 * du voyage (`donneesSpecifiques.dateDepart`) — elle prend effet à cette date
 * (début de journée), ou aussitôt si le départ est aujourd'hui ou déjà passé.
 * Sans elle, un voyage acheté plusieurs jours avant le départ aurait sa
 * couverture de 24h épuisée avant même de partir.
 */
export function dateDebutPremiereActivation(produitCode: string, donneesSpecifiques?: unknown): Date {
  if (produitCode === "relaxvoyage" || produitCode === PRODUITS_API_ORANGE.VOYAGE) {
    const depart = (donneesSpecifiques as { dateDepart?: unknown } | null)?.dateDepart;
    const dateDepart = typeof depart === "string" ? new Date(depart) : null;
    if (dateDepart && !Number.isNaN(dateDepart.getTime()) && dateDepart.getTime() > Date.now()) return dateDepart;
    return new Date();
  }
  if (!PRODUITS_AVEC_DELAI_ATTENTE.has(produitCode)) return new Date();
  return new Date(Date.now() + DELAI_ATTENTE_PRISE_EFFET_MS);
}

/**
 * Numéro de police à appliquer lors d'une confirmation (première activation
 * OU renouvellement) : reconduit l'ancien numéro si le renouvellement est
 * confirmé au plus 2 jours après l'ancienne échéance (grâce), sinon (ou à la
 * première activation, où `ancienNumeroPolice`/`ancienneDateFin` sont null)
 * génère un numéro neuf. Centralise la règle pour rester cohérente entre le
 * modèle générique (paiementWave.ts) et Accident historique (accident.ts).
 */
/**
 * Un renouvellement confirmé au plus 2 jours après l'ancienne échéance
 * prolonge le contrat existant (numéro de police conservé, matricule de la
 * carte toujours actif jusqu'à la nouvelle échéance) ; au-delà, le contrat est
 * considéré comme rompu et repart sur une police neuve. Définition unique de
 * la règle, partagée par numeroPoliceRenouvellement ci-dessous et par la
 * synchronisation NOVELIA (services/novelia.ts::renouvelerCarte).
 */
export function dansDelaiGraceRenouvellement(ancienneDateFin: Date | null): boolean {
  if (!ancienneDateFin) return true;
  return Date.now() - ancienneDateFin.getTime() <= DELAI_GRACE_RENOUVELLEMENT_MS;
}

export function numeroPoliceRenouvellement(
  ancienNumeroPolice: string | null,
  ancienneDateFin: Date | null
): string {
  if (dansDelaiGraceRenouvellement(ancienneDateFin) && ancienNumeroPolice) return ancienNumeroPolice;
  return newNumeroPolice(ancienNumeroPolice?.startsWith("POL-INC-") ? PRODUITS_API_ORANGE.INCENDIE : undefined);
}

/**
 * Numéro de police synthétique Incendie (ce modèle n'a pas de champ
 * `numeroPolice` stocké — la prime étant payée à l'achat, sans paiement Wave
 * à confirmer). Recalculé à la volée partout où il est affiché/envoyé —
 * gardé identique aux 3 endroits qui en ont besoin (aperçu public, carte
 * PNG, SMS d'activation de l'espace client).
 */
export function numeroPoliceIncendieSynthetique(id: string, dateDebut: Date): string {
  return `POL-INC-${dateDebut.getFullYear()}-${id.slice(0, 8).toUpperCase()}`;
}

/**
 * Mot de passe client (RelaxMoto/RelaxAuto) — généré à l'activation du
 * contrat, envoyé en clair par SMS une seule fois puis jamais reconstitué
 * (seul le hash est stocké). Alphabet sans caractères ambigus (0/O, 1/I/l)
 * pour rester lisible dans un SMS.
 */
export function genererMotDePasseClient(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const octets = randomBytes(8);
  let mdp = "";
  for (let i = 0; i < 8; i++) mdp += alphabet[octets[i] % alphabet.length];
  return mdp;
}

export function lienClientRelax() {
  return `${BASE}/client/connexion`;
}

/** Carte de prise en charge enfin émise après un retard ou un échec NOVELIA (court : un seul SMS). */
export function messageCarteDisponible(lien: string) {
  return `SIM Assurances : votre carte de prise en charge est disponible dans votre espace client : ${lien}`;
}

export function lienFormulaire(produit: string, token: string) {
  return `${BASE}/s/${produit}/complement/${token}`;
}

/**
 * Envoi de SMS via l'API Sayele Send.
 * Format officiel (doc api.sayelesend.com) :
 *   POST https://api.sayelesend.com/api/v1/sms/send
 *   Authorization: Bearer sk_live_...
 *   Content-Type: application/json
 *   { "to": "+225...", "message": "...", "channel": "sms" }
 *
 * Variables d'environnement :
 *  - SMS_API_KEY  : clé API Sayele (ex. sk_live_...) — OBLIGATOIRE
 *  - SMS_API_URL  : URL d'envoi (optionnel, défaut = endpoint officiel)
 *  - SMS_SENDER   : Sender ID affiché (optionnel, ajoute senderId si défini)
 *
 * Sans SMS_API_KEY, le message est journalisé en console (mode stub).
 */
export async function sendSMS(to: string, message: string) {
  const apiUrl =
    process.env.SMS_API_URL || "https://api.sayelesend.com/api/v1/sms/send";
  const apiKey = process.env.SMS_API_KEY;
  const senderId = process.env.SMS_SENDER;

  if (!apiKey) {
    console.log(`[SMS STUB -> ${to}] ${message}`);
    return { ok: true };
  }

  // Format international avec « + » (ex. +2250705920996). Un numéro ivoirien local à 10 chiffres
  // (« 0705920996 », tel que l'API partenaire et la clé Orange le reçoivent) devenait « +0705920996 »,
  // refusé par le fournisseur : on lui ajoute l'indicatif 225 (2026-12-09).
  const chiffres = to.replace(/\D/g, "");
  const recipient = `+${chiffres.length === 10 ? `225${chiffres}` : chiffres}`;

  const payload: Record<string, string> = {
    to: recipient,
    message,
    channel: "sms",
  };
  if (senderId) payload.senderId = senderId;

  type Tentative = { ok: boolean; status?: number; texte: string; transitoire: boolean };
  const tenter = async (): Promise<Tentative> => {
    try {
      // Timeout explicite (audit perf 2026-09-11) : sans lui, une dégradation du fournisseur SMS
      // bloquait indéfiniment la requête appelante (relance, réinitialisation de mot de passe...).
      // Porté à 20 s le 2026-10-29 : l'API met déjà ~4 s à répondre à vide, 8 s coupait les envois
      // dès que le fournisseur ralentissait — le SMS était alors perdu sans autre trace.
      const resp = await fetch(apiUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20_000),
      });
      const texte = (await resp.text().catch(() => "")).trim();
      return { ok: resp.ok, status: resp.status, texte, transitoire: resp.status >= 500 || resp.status === 429 };
    } catch (e) {
      // Réseau coupé, délai dépassé : panne passagère.
      return { ok: false, texte: e instanceof Error ? e.message : String(e), transitoire: true };
    }
  };

  let r = await tenter();
  // Un seul nouvel essai, et seulement pour une panne passagère (réseau, délai, 5xx, 429) — jamais pour
  // un refus définitif du fournisseur (clé invalide, crédit épuisé, numéro refusé) qu'il ne corrigerait pas.
  if (!r.ok && r.transitoire) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    r = await tenter();
  }

  if (r.ok) {
    console.log(`[SMS OK -> ${recipient}] ${r.texte.slice(0, 200)}`);
    return { ok: true };
  }

  console.error(`[SMS ECHEC ${r.status ?? "réseau"} -> ${recipient}] ${r.texte.slice(0, 300)}`);
  // Trace visible dans le Journal d'activité (page admin) : sans elle, un SMS refusé par le fournisseur
  // (crédit épuisé, clé révoquée, expéditeur non validé…) n'apparaissait que dans les journaux du serveur.
  // Le texte du message n'est JAMAIS enregistré (il peut contenir un mot de passe provisoire).
  await logAction({
    typeAction: "relance",
    objetType: "sms_echec",
    objetId: `${recipient} · ${r.status ? `HTTP ${r.status}` : "réseau"} · ${r.texte.slice(0, 150)}`,
    valeurApres: { telephone: recipient, codeHttp: r.status ?? null, reponse: r.texte.slice(0, 300) },
  });
  return { ok: false };
}

// Messages courts (≤ 160 caractères) pour tenir dans un seul SMS.
// Le lien occupant ~90-100 caractères, le texte est réduit à l'essentiel.

export function messageIncendie(_prenom: string | null, lien: string) {
  return `SIM Assurances : finalisez votre souscription incendie : ${lien}`;
}

/** Relance admin du renouvellement Incendie — pas de paiement Wave, juste une nouvelle réf.facture à fournir. */
export function messageRelanceRenouvellementIncendie(lien: string) {
  return `SIM Assurances : votre assurance incendie arrive à échéance. Renouvelez en indiquant votre nouvelle réf.facture : ${lien}`;
}

export function messageAccidentEchec(
  _prenom: string,
  _montant: number,
  lienRetry: string
) {
  return `SIM Assurances : paiement échoué. Réessayez : ${lienRetry}`;
}

export function messageAccident(
  prenom: string,
  _montant: number,
  numeroPolice: string,
  _lien: string
) {
  return `SIM Assurances : ${prenom}, assurance accident activée. N° police : ${numeroPolice}`;
}

/** Relance admin d'un paiement Wave en attente, avec le montant exact de la prime. */
export function messageRelancePaiement(montant: number, lienPaiement: string) {
  return `SIM Assurances : payez ${montant} FCFA : ${lienPaiement}`;
}

/** Relance admin du renouvellement d'un contrat Accident proche de son échéance. */
export function messageRelanceRenouvellement(prenom: string, montant: number, lienPaiement: string) {
  return `SIM Assurances : ${prenom}, votre assurance accident arrive à échéance. Renouvelez (${montant} FCFA) : ${lienPaiement}`;
}

/**
 * Activation RelaxMoto/RelaxAuto : contrat confirmé + accès à l'espace client
 * (identifiant = numéro de téléphone) envoyés en un seul SMS.
 */
export function messageClientRelax(
  numeroPolice: string,
  motDePasse: string,
  lien: string
) {
  return `SIM Assurances : contrat activé, N° ${numeroPolice}. Accès espace client : mot de passe ${motDePasse} sur ${lien}`;
}

/**
 * Assurances Santé — demande validée par un admin : lien de paiement Wave et
 * montant exact à régler (le client ne paie jamais avant cette validation).
 */
export function messageDemandeSanteValidee(prenom: string, produit: string, montant: number, lienPaiement: string) {
  return `SIM Assurances : ${prenom}, votre demande ${produit} est validée. Payez ${montant} FCFA par Wave : ${lienPaiement}`;
}

/**
 * Assurances Santé — demande validée (2026-10-15) : le lien ouvre la page où le
 * souscripteur dépose ses pièces (CNI recto-verso + photo pour les adultes,
 * extrait de naissance + photo pour les enfants). Le bouton de paiement n'y
 * apparaît qu'une fois toutes les pièces déposées ; le montant exact est
 * rappelé ici.
 */
export function messageDemandeSantePieces(prenom: string, produit: string, montant: number, lien: string) {
  // Court à dessein : chaque tranche de 160 caractères est un SMS facturé.
  return (
    `SIM Assurances : ${prenom}, demande ${produit} validée. ` +
    `Envoyez vos documents (adultes : CNI recto-verso + photo ; enfants : extrait de naissance + photo) ` +
    `puis payez ${montant} FCFA : ${lien}`
  );
}

/** Assurances Santé — demande refusée par un admin. */
export function messageDemandeSanteRefusee(prenom: string, produit: string) {
  return `SIM Assurances : ${prenom}, votre demande ${produit} n'a pas pu être acceptée. Contactez SIM Assurances pour plus d'informations.`;
}

/**
 * Assurances Santé — contrat activé après paiement : accès à l'espace client
 * (contrat et facture à télécharger) et annonce de la carte physique de prise
 * en charge, remise par SIM Assurances sous 7 jours.
 */
export function messageClientSante(numeroPolice: string, motDePasse: string, lien: string) {
  return `SIM Assurances : contrat Santé activé, N° ${numeroPolice}. Contrat et facture dans votre espace client : mot de passe ${motDePasse} sur ${lien}. Votre carte de prise en charge vous sera remise sous 7 jours.`;
}

/**
 * Activation RelaxVoyage : contrat confirmé, sans accès espace client
 * (couverture 24h non renouvelable — un compte n'aurait aucune utilité).
 */
export function messageRelaxVoyageActive(prenom: string, numeroPolice: string, produit = "RelaxVoyage") {
  return `SIM Assurances : ${prenom}, votre ${produit} est activé. N° police : ${numeroPolice}. Bon voyage !`;
}

/**
 * Produits de la clé Orange (2026-12-07) : le client n'a pas d'espace client SIM, le SMS d'activation
 * confirme seulement la souscription, sans mot de passe ni lien.
 */
export function messageSouscriptionOrange(prenom: string, produit: string, numeroPolice: string) {
  return `SIM Assurances : ${prenom}, votre souscription ${produit} est confirmée. N° police : ${numeroPolice}.`;
}

/** Rappel d'échéance d'un produit Orange : le renouvellement se fait par Orange Money, avec le numéro. */
export function messageRappelEcheanceOrange(prenom: string, produit: string, joursRestants: number) {
  const quand = joursRestants <= 0 ? "aujourd'hui" : `dans ${joursRestants} jours`;
  return `SIM Assurances : ${prenom}, votre ${produit} arrive à échéance ${quand}. Renouvelez par Orange Money avec votre numéro de téléphone.`;
}

/**
 * Réinitialisation du mot de passe client par un admin (à la demande du
 * client, ou pour tout autre motif) — texte dédié, distinct de
 * `messageClientRelax` dont le "contrat activé" serait trompeur ici.
 */
export function messageReinitialisationMotDePasse(numeroPolice: string, motDePasse: string, lien: string) {
  return `SIM Assurances : nouveau mot de passe pour votre contrat N° ${numeroPolice} : ${motDePasse}. Connexion : ${lien}`;
}

/**
 * Rappel automatique d'échéance (relances programmées J-5 et jour J — voir
 * services/relances.ts), quel que soit le produit — pointe toujours vers
 * l'espace client (jamais un lien de paiement direct), le renouvellement se
 * faisant depuis là.
 */
export function messageRappelEcheance(prenom: string, joursRestants: number, lien: string) {
  return joursRestants <= 0
    ? `SIM Assurances : ${prenom}, votre contrat arrive à échéance aujourd'hui. Renouvelez depuis votre espace : ${lien}`
    : `SIM Assurances : ${prenom}, votre contrat arrive à échéance dans ${joursRestants} jours. Renouvelez depuis votre espace : ${lien}`;
}

/**
 * Initiation d'un paiement Wave CI.
 * Nécessite WAVE_API_KEY ; l'appelant gère le mode stub si la clé est absente.
 */
export async function initiateWavePayment(
  amount: number,
  reference: string,
  successUrl: string,
  errorUrl: string
): Promise<{ transactionId: string; checkoutUrl: string; reference: string }> {
  const resp = await fetch("https://api.wave.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.WAVE_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: String(amount),
      currency: "XOF",
      client_reference: reference,
      success_url: successUrl,
      error_url: errorUrl,
    }),
  });

  if (!resp.ok) {
    const detail = await resp.text().catch(() => "");
    throw new Error(`Wave API ${resp.status}: ${detail}`);
  }

  const data = (await resp.json()) as {
    id: string;
    wave_launch_url: string;
    client_reference: string;
  };

  return {
    transactionId: data.id,
    checkoutUrl: data.wave_launch_url,
    reference,
  };
}

/**
 * Récupère l'état d'une session de paiement Wave.
 * Utilisé au retour du client pour confirmer le paiement sans dépendre du webhook.
 * Renvoie null si la clé API est absente ou en cas d'erreur réseau.
 */
export async function getWaveSession(sessionId: string): Promise<{
  payment_status?: string;
  checkout_status?: string;
  amount?: string;
  client_reference?: string;
} | null> {
  if (!process.env.WAVE_API_KEY) return null;
  try {
    const resp = await fetch(
      `https://api.wave.com/v1/checkout/sessions/${sessionId}`,
      { headers: { Authorization: `Bearer ${process.env.WAVE_API_KEY}` } }
    );
    if (!resp.ok) {
      const detail = await resp.text().catch(() => "");
      console.error(`[Wave session ${resp.status}] ${detail}`);
      return null;
    }
    return (await resp.json()) as {
      payment_status?: string;
      checkout_status?: string;
      amount?: string;
      client_reference?: string;
    };
  } catch (e) {
    console.error("[Wave session] erreur réseau", e);
    return null;
  }
}
