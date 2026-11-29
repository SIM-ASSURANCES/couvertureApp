import type { Prisma } from "@prisma/client";
import { PRODUITS_API_ORANGE } from "./partnerOrangeProducts.js";

/**
 * Assurances de la branche « Assurances Accidents, Dommages et Santé » —
 * valeurs possibles de `Produit.sousBranche` pour le modèle générique.
 * Source unique des vues qui portent sur TOUTE la branche (liste unifiée des
 * souscriptions, catalogue filtrable, contrats, chiffre d'affaires) : ajouter
 * une Assurance ici l'y fait apparaître partout.
 *
 * Ne remplace pas les tests explicites `=== "ASSURANCES_DOMMAGES"` des écrans
 * à deux colonnes (performance et bonus mensuel des partenaires, commissions
 * par branche), qui répartissent encore tout entre Dommages et Accidents.
 */
export const SOUS_BRANCHES_ASSURANCES = ["ASSURANCES_ACCIDENTS", "ASSURANCES_DOMMAGES", "ASSURANCES_SANTE"] as const;
export type SousBrancheAssurance = (typeof SOUS_BRANCHES_ASSURANCES)[number];

/**
 * Produits de la clé API Orange Money : leur `Produit.sousBranche` reste VIDE pour qu'aucun parcours
 * public (QR, chooser, devis) ne les propose. Les vues de GESTION (listes, contrats, exports,
 * statistiques) les rattachent ici à une Assurance. Ne jamais utiliser ces fonctions dans un parcours
 * de souscription.
 */
export const RATTACHEMENT_PRODUITS_ORANGE: Record<string, SousBrancheAssurance> = {
  [PRODUITS_API_ORANGE.ACCIDENTS]: "ASSURANCES_ACCIDENTS",
  [PRODUITS_API_ORANGE.VOYAGE]: "ASSURANCES_ACCIDENTS",
  [PRODUITS_API_ORANGE.INCENDIE]: "ASSURANCES_DOMMAGES",
};

/** Filtre Prisma « produits d'une Assurance » (ou de toute la branche), produits Orange compris. */
export function produitsDeGestion(sousBranche?: SousBrancheAssurance): Prisma.ProduitWhereInput {
  const codesOrange = Object.entries(RATTACHEMENT_PRODUITS_ORANGE)
    .filter(([, rattachement]) => !sousBranche || rattachement === sousBranche)
    .map(([code]) => code);
  return {
    OR: [{ sousBranche: sousBranche ?? { in: [...SOUS_BRANCHES_ASSURANCES] } }, { code: { in: codesOrange } }],
  };
}

/** Assurance sous laquelle ranger un produit dans les vues de gestion. */
export function sousBrancheDeGestion(produit: { code: string; sousBranche: string | null }): string | null {
  return produit.sousBranche ?? RATTACHEMENT_PRODUITS_ORANGE[produit.code] ?? null;
}

export function estSousBrancheAssurance(v: unknown): v is SousBrancheAssurance {
  return typeof v === "string" && (SOUS_BRANCHES_ASSURANCES as readonly string[]).includes(v);
}
