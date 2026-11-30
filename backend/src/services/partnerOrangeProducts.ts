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
  bagagesPoidsMaxKg: 50,
} as const;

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
  if (prime === 1_000 || !estObjetDonnees(donnees)) return donnees;

  const garanties: Record<string, unknown> = { ...donnees };
  for (const champ of CHAMPS_GARANTIE_BAGAGES) {
    delete garanties[champ];
  }
  return garanties;
}

export function dureeAccidentsOrangeMois(profession: unknown): number {
  return profession === "livreur" || profession === "moto_taxi" ? 1 : 2;
}
