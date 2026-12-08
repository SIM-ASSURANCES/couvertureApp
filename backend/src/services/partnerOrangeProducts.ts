export const PRODUITS_API_ORANGE = {
  ACCIDENTS: "orange_accidents_frais_medicaux",
  INCENDIE: "orange_incendie_habitation",
  VOYAGE: "orange_voyage",
} as const;

export const CODES_PRODUITS_API_ORANGE = Object.values(PRODUITS_API_ORANGE);

/** Délai de carence de 24 h après le paiement (2026-12-03) ; le Voyage suit la date de départ. */
export const PRODUITS_ORANGE_AVEC_CARENCE: string[] = [PRODUITS_API_ORANGE.ACCIDENTS, PRODUITS_API_ORANGE.INCENDIE];

export function delaiCarenceOrangeHeures(code: string): number {
  return PRODUITS_ORANGE_AVEC_CARENCE.includes(code) ? 24 : 0;
}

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

/**
 * Durées au choix du Forfait Incendie (2026-12-04) : portées par le suffixe de la formule
 * (« 500_6mois », « 1000_12mois ») ; les formules « 500 » et « 1000 » restent à 2 mois.
 */
export function dureeIncendieOrangeDeFormule(formule: string | null): number {
  const suffixe = /_(6|12)mois$/.exec(formule ?? "");
  return suffixe ? Number(suffixe[1]) : DUREE_INCENDIE_ORANGE_MOIS;
}

/** Durée choisie par le client, figée sur la souscription ; ventes d'avant le choix : 2 mois. */
export function dureeIncendieOrangeMois(donneesSpecifiques: unknown): number {
  const mois = (donneesSpecifiques as { dureeMois?: unknown } | null)?.dureeMois;
  return mois === 6 || mois === 12 ? mois : DUREE_INCENDIE_ORANGE_MOIS;
}

export function libelleDureeMois(mois: number): string {
  return mois === 12 ? "1 an" : `${mois} mois`;
}

type DecompositionPrime = { primeHT: number; fg: number; taxes: number };

/**
 * Décomposition des primes par produit et par formule (fournie le 2026-12-03 : Incendie par
 * l'utilisateur, Voyage d'après la cotation RelaxVoyage). Aucune commission pour autant.
 */
export const DECOMPOSITION_PRIMES_ORANGE: Record<string, Record<number, DecompositionPrime>> = {
  [PRODUITS_API_ORANGE.INCENDIE]: {
    // 2 mois ; puis 6 mois et 1 an (tableau fourni le 2026-12-04).
    500: { primeHT: 319, fg: 125, taxes: 56 },
    1_000: { primeHT: 639, fg: 250, taxes: 111 },
    1_500: { primeHT: 958, fg: 375, taxes: 167 },
    3_000: { primeHT: 1_917, fg: 750, taxes: 333 },
    2_500: { primeHT: 1_597, fg: 625, taxes: 278 },
    5_000: { primeHT: 3_194, fg: 1_250, taxes: 556 },
  },
  [PRODUITS_API_ORANGE.VOYAGE]: {
    250: { primeHT: 80, fg: 153, taxes: 17 },
    400: { primeHT: 203, fg: 170, taxes: 27 },
    600: { primeHT: 359, fg: 200, taxes: 41 },
    1_000: { primeHT: 632, fg: 300, taxes: 68 },
  },
};

/** Incendie : condition affichée sous la garantie (aperçu, API et contrat). */
export const MENTION_AMPERAGE_INCENDIE =
  "Ce produit est destiné aux maisons exclusivement servant d'habitation, ainsi qu'à leurs contenus et effets personnels bénéficiant un abonnement CIE de 10 Ampères maximum.";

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

/**
 * Tout ce qu'un écran de souscription doit afficher pour un produit Orange, en plus des garanties.
 * Source unique de l'aperçu admin ET de l'API (catalogue, devis) : un texte ajouté ici arrive aux deux.
 */
export function affichageProduitOrange(code: string): {
  accroche?: string;
  mentionGaranties?: string;
  /** Incendie : texte de la case à cocher (formulaire.confirmeConstructionAssurable). */
  confirmationConstruction?: string;
  /** Accidents : durée à afficher sous le champ Profession. */
  dureeParProfession?: Record<string, string>;
  /** Heures entre le paiement et la prise d'effet (0 : Voyage, à la date de départ). */
  delaiCarenceHeures: number;
} {
  return {
    ...textesProduitOrange(code),
    delaiCarenceHeures: delaiCarenceOrangeHeures(code),
    ...(code === PRODUITS_API_ORANGE.INCENDIE ? { confirmationConstruction: CONFIRMATION_CONSTRUCTION_INCENDIE } : {}),
    ...(code === PRODUITS_API_ORANGE.ACCIDENTS
      ? {
          dureeParProfession: Object.fromEntries(
            ["livreur", "moto_taxi", "autre"].map((p) => [p, `${dureeAccidentsOrangeMois(p)} mois`])
          ),
        }
      : {}),
  };
}

/** Décomposition d'un tarif, ou `null` si elle est incomplète ou ne retombe pas sur la prime TTC. */
export function decompositionDuTarif(tarif: {
  prime: number;
  primeHT: number | null;
  fg: number | null;
  taxes: number | null;
}): { primeNette: number; accessoires: number; taxes: number } | null {
  const { prime, primeHT, fg, taxes } = tarif;
  if (primeHT == null || fg == null || taxes == null || primeHT + fg + taxes !== prime) return null;
  return { primeNette: primeHT, accessoires: fg, taxes };
}

/** Case à cocher qui remplace le type de construction (2026-12-03), reprise telle quelle au contrat. */
export const CONFIRMATION_CONSTRUCTION_INCENDIE =
  "Je confirme que la maison n'est pas construite en bois et n'a pas de toiture en paille ou en plastique.";

/**
 * Durée du contrat telle qu'affichée au client ; `null` hors produits Orange.
 * Voyage : l'affichage et le système diffèrent volontairement (2026-12-01) — le client lit « Durée du
 * trajet », le contrat s'arrête 24 h après le départ (paiementWave.ts). Ne pas les aligner.
 */
export function dureeContratOrangeAffichee(code: string, profession?: unknown, dureeIncendieMois?: number): string | null {
  if (code === PRODUITS_API_ORANGE.ACCIDENTS) {
    // Sans profession (catalogue, avant la saisie) : les deux durées.
    return profession === undefined
      ? "2 mois (1 mois pour les livreurs et moto-taxis)"
      : `${dureeAccidentsOrangeMois(profession)} mois`;
  }
  if (code === PRODUITS_API_ORANGE.INCENDIE) return libelleDureeMois(dureeIncendieMois ?? DUREE_INCENDIE_ORANGE_MOIS);
  if (code === PRODUITS_API_ORANGE.VOYAGE) return "Durée du trajet";
  return null;
}

export function dureeAccidentsOrangeMois(profession: unknown): number {
  return profession === "livreur" || profession === "moto_taxi" ? 1 : 2;
}
