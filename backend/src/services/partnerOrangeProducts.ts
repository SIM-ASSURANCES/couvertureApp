export const PRODUITS_API_ORANGE = {
  ACCIDENTS: "orange_accidents_frais_medicaux",
  INCENDIE: "orange_incendie_habitation",
  VOYAGE: "orange_voyage",
} as const;

export const CODES_PRODUITS_API_ORANGE = Object.values(PRODUITS_API_ORANGE);

/** Produit de la clé API Orange Money : payé uniquement par Orange Money, AUCUNE commission (2026-11-29). */
export function estProduitOrange(code: string): boolean {
  return (CODES_PRODUITS_API_ORANGE as string[]).includes(code);
}

/** Seul l'Accidents Orange a une carte de prise en charge ; Incendie et Voyage n'en ont pas. */
export function produitSansCarte(code: string): boolean {
  return code === PRODUITS_API_ORANGE.INCENDIE || code === PRODUITS_API_ORANGE.VOYAGE;
}

/** Documents d'une souscription confirmée tels qu'annoncés au partenaire (liens relatifs à l'hôte). */
export function liensDocuments(souscriptionId: string, codeProduit: string) {
  const base = `/api/partner/v1/souscriptions/${souscriptionId}`;
  return {
    ...(produitSansCarte(codeProduit) ? {} : { carteUrl: `${base}/carte.png` }),
    contratUrl: `${base}/contrat.pdf`,
    factureUrl: `${base}/facture.pdf`,
    facturesUrl: `${base}/factures`,
  };
}

export const GARANTIES_VOYAGE_ORANGE = {
  fraisMedicaux: [50_000, 100_000, 150_000, 250_000],
  decesAccidentelIpt: [100_000, 250_000, 500_000, 1_000_000],
  bagagesParKg: 2_500,
  // 50 kg jusqu'au 2026-12-01 ; le plafond total en FCFA n'est plus affiché ni transmis.
  bagagesPoidsMaxKg: 20,
} as const;

/** Libellé de la garantie Bagages (aperçu et contrat). */
export function libelleBagagesOrange(parKg: number, poidsMaxKg: number): string {
  return `${parKg.toLocaleString("fr-FR")} FCFA/kg · MAX ${poidsMaxKg} kg`;
}

const CHAMPS_GARANTIE_BAGAGES = [
  "bagages",
  "bagagesParKg",
  "bagagesPoidsMaxKg",
  "bagagesCapitalMax",
] as const;

function estObjetDonnees(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function garantiesVoyageOrangePourPrime(prime: number, donnees: unknown): unknown {
  if (!estObjetDonnees(donnees)) return donnees;

  const garanties: Record<string, unknown> = { ...donnees };
  // Bagages : formule à 1 000 F seulement, et jamais de plafond total en FCFA.
  for (const champ of prime === 1_000 ? ["bagagesCapitalMax"] : CHAMPS_GARANTIE_BAGAGES) {
    delete garanties[champ];
  }
  return garanties;
}

export const DUREE_INCENDIE_ORANGE_MOIS = 2;

type DecompositionPrime = { primeHT: number; fg: number; taxes: number };

/**
 * Décomposition des primes par produit et par formule (fournie le 2026-12-03 : Incendie par
 * l'utilisateur, Voyage d'après la cotation RelaxVoyage). Aucune commission pour autant.
 */
export const DECOMPOSITION_PRIMES_ORANGE: Record<string, Record<number, DecompositionPrime>> = {
  [PRODUITS_API_ORANGE.INCENDIE]: {
    500: { primeHT: 319, fg: 125, taxes: 56 },
    1_000: { primeHT: 639, fg: 250, taxes: 111 },
  },
  [PRODUITS_API_ORANGE.VOYAGE]: {
    250: { primeHT: 80, fg: 153, taxes: 17 },
    400: { primeHT: 203, fg: 170, taxes: 27 },
    600: { primeHT: 359, fg: 200, taxes: 41 },
    1_000: { primeHT: 632, fg: 300, taxes: 68 },
  },
};

/** Incendie : condition affichée sous la garantie (aperçu, API et contrat). */
export const MENTION_AMPERAGE_INCENDIE = "Produit destiné aux foyers ayant au maximum 10 ampères.";

/** Textes à montrer au client pour un produit Orange (2026-12-03). */
export function textesProduitOrange(code: string): { accroche?: string; mentionGaranties?: string } {
  if (code === PRODUITS_API_ORANGE.VOYAGE) {
    return { accroche: "Voyagez en toute sécurité : protégez-vous, ainsi que vos bagages, durant le trajet." };
  }
  if (code === PRODUITS_API_ORANGE.ACCIDENTS) {
    return { accroche: "Faites-vous soigner sans stress en cas d'accident et assurez vos arrières." };
  }
  if (code === PRODUITS_API_ORANGE.INCENDIE) {
    return { accroche: "Protégez votre maison et vos biens contre l'incendie.", mentionGaranties: MENTION_AMPERAGE_INCENDIE };
  }
  return {};
}

/** Case à cocher qui remplace le type de construction (2026-12-03), reprise telle quelle au contrat. */
export const CONFIRMATION_CONSTRUCTION_INCENDIE =
  "Je confirme que la maison n'est pas construite en bois et n'a pas de toiture en paille ou en plastique.";

/**
 * Durée du contrat telle qu'affichée au client ; `null` hors produits Orange.
 * Voyage : l'affichage et le système diffèrent volontairement (2026-12-01) — le client lit « durée du
 * trajet du voyage », le contrat s'arrête 24 h après le départ (paiementWave.ts). Ne pas les aligner.
 */
export function dureeContratOrangeAffichee(code: string, profession?: unknown): string | null {
  if (code === PRODUITS_API_ORANGE.ACCIDENTS) {
    // Sans profession (catalogue, avant la saisie) : les deux durées.
    return profession === undefined
      ? "2 mois (1 mois pour les livreurs et moto-taxis)"
      : `${dureeAccidentsOrangeMois(profession)} mois`;
  }
  if (code === PRODUITS_API_ORANGE.INCENDIE) return `${DUREE_INCENDIE_ORANGE_MOIS} mois`;
  if (code === PRODUITS_API_ORANGE.VOYAGE) return "Durée du trajet du voyage";
  return null;
}

export function dureeAccidentsOrangeMois(profession: unknown): number {
  return profession === "livreur" || profession === "moto_taxi" ? 1 : 2;
}
