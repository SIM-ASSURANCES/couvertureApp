// Garantie Décès incluse dans RelaxAccidents Frais Médicaux (grand public et
// Livreurs/MotoTaxis) — décision du 2026-10-30. Elle REMPLACE l'ancienne option Décès
// facultative (500 F → 200 000, 300 F → 100 000) : plus aucun supplément, le Décès fait
// partie de la formule. Durée du contrat : voir paiementWave.ts::dureeFormuleMois
// (grand public 2 mois, Livreurs/MotoTaxis 1 mois).
//
//   Formule 1 000 FCFA : frais médicaux 200 000 · Décès 100 000
//   Formule   500 FCFA : frais médicaux  75 000 · Décès  50 000
// (Décès : 50 000 / 25 000 le 2026-10-30, relevé à 100 000 / 50 000 sur demande le 2026-11-09 —
// voir seed.ts::releverCapitalDecesRaf pour les bases déjà migrées.)
//
// Source de vérité en base : `TarifProduit.capitalGaranti` porte le plafond de frais
// médicaux (comme avant) et `TarifProduit.donneesSpecifiques.capitalDeces` le capital Décès.
// Les constantes ci-dessous servent à poser ces valeurs une fois (seed.ts), jamais à les
// relire à la souscription : un admin garde la main sur les montants.

/** Produits RelaxAccidents Frais Médicaux : grand public et Livreurs/MotoTaxis. */
const PRODUITS_RAF = ["relaxaccidents_fraismedicaux", "relaxaccidents_fraismedicaux_livreurs"] as const;

export function estProduitRaf(produitCode: string): boolean {
  return (PRODUITS_RAF as readonly string[]).includes(produitCode);
}

/** Garanties par formule (clé = libellé de la formule = sa prime en FCFA). */
export const GARANTIES_RAF_PAR_FORMULE: Record<string, { fraisMedicaux: number; deces: number }> = {
  "1000": { fraisMedicaux: 200_000, deces: 100_000 },
  "500": { fraisMedicaux: 75_000, deces: 50_000 },
};

/**
 * Anciens capitaux Décès (2026-10-30 → 2026-11-09) : sert uniquement à la migration qui relève
 * les lignes de barème déjà posées à ces valeurs (jamais celles qu'un admin a modifiées depuis).
 */
export const ANCIEN_DECES_RAF_PAR_FORMULE: Record<string, number> = {
  "1000": 50_000,
  "500": 25_000,
};

/** Capital Décès de la formule, tel que posé sur la ligne de barème ; `null` si elle n'en porte pas. */
export function capitalDecesDuTarif(tarif: { donneesSpecifiques: unknown }): number | null {
  const c = (tarif.donneesSpecifiques as { capitalDeces?: unknown } | null)?.capitalDeces;
  return typeof c === "number" && c > 0 ? c : null;
}

// Durée au choix pour RelaxAccidents Frais Médicaux (2026-12-10). Chaque durée est une ligne de
// barème à part (formule de base « 1000 », puis « 1000_6m », « 1000_12m »…) qui porte `dureeMois`,
// pour que facture, commission et statistiques retrouvent la prime comme pour toute formule. Les
// garanties (frais médicaux, Décès) ne changent pas avec la durée.
//   - Grand public : 2, 6 ou 12 mois → prime de base ×1, ×3, ×5 (1 000 / 3 000 / 5 000).
//   - Livreurs/MotoTaxis : curseur de 1 à 12 mois → prime mensuelle × nombre de mois, sauf 12 mois
//     = ×10 (deux mois offerts : 500 F → 5 000 F l'année).
// La première durée (multiplicateur 1) est la formule de base, sans suffixe.
export const DUREES_RAF: Record<string, readonly { mois: number; multiplicateur: number }[]> = {
  relaxaccidents_fraismedicaux: [
    { mois: 2, multiplicateur: 1 },
    { mois: 6, multiplicateur: 3 },
    { mois: 12, multiplicateur: 5 },
  ],
  relaxaccidents_fraismedicaux_livreurs: Array.from({ length: 12 }, (_, i) => ({
    mois: i + 1,
    multiplicateur: i + 1 === 12 ? 10 : i + 1,
  })),
};

/** Durée du contrat (mois) : celle figée sur la souscription si elle est proposée, sinon celle de la formule de base. */
export function dureeContratRafMois(produitCode: string, donneesSpecifiques: unknown): number {
  const durees = DUREES_RAF[produitCode] ?? [];
  const d = (donneesSpecifiques as { dureeMois?: unknown } | null)?.dureeMois;
  return durees.find((x) => x.mois === d)?.mois ?? durees[0]?.mois ?? 2;
}

/** Durée (mois) portée par la ligne de barème, `null` pour une formule sans durée propre (2 mois). */
export function dureeMoisDuTarif(tarif: { donneesSpecifiques: unknown }): number | null {
  const d = (tarif.donneesSpecifiques as { dureeMois?: unknown } | null)?.dureeMois;
  return typeof d === "number" && d > 0 ? d : null;
}

/** Multiplicateur de prix d'une durée choisie (1 si inconnue) — sert à retrouver la formule de base. */
export function multiplicateurDureeRaf(produitCode: string, dureeMois: unknown): number {
  return DUREES_RAF[produitCode]?.find((d) => d.mois === dureeMois)?.multiplicateur ?? 1;
}

/**
 * Décomposition de la prime RelaxAccidents Frais Médicaux Livreurs/MotoTaxis (tableau fourni par
 * l'utilisateur le 2026-12-10, le même que le Forfait Incendie Orange) : prime nette + accessoires
 * + taxes = prime TTC de la formule de base, multipliés par la durée (×10 pour 12 mois). Exemple :
 * 500 F × 12 mois = 3 190 + 1 250 + 560 = 5 000 F.
 */
export const DECOMPOSITION_RAF_LIVREURS: Record<string, { prime: number; primeHT: number; fg: number; taxes: number }> = {
  "500": { prime: 500, primeHT: 319, fg: 125, taxes: 56 },
  "1000": { prime: 1000, primeHT: 639, fg: 250, taxes: 111 },
};

/** Marqueur posé sur une ligne de barème Livreurs une fois la décomposition appliquée (voir seed.ts). */
export const MARQUEUR_DECOMPOSITION_RAF_LIVREURS = "2026-12-10";

/** Message renvoyé quand un client d'avant le 2026-10-30 (onglet resté ouvert, APK ≤ 1.12) envoie encore l'option. */
export const MESSAGE_OPTION_DECES_SUPPRIMEE =
  "L'option Décès n'existe plus : la garantie Décès est incluse dans la formule. Rechargez la page ou mettez à jour l'application.";
