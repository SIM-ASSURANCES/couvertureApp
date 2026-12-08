// Montants des garanties d'une police du modèle générique, une colonne par
// garantie dans l'export Excel (2026-12-08). Mêmes sources que les contrats PDF :
// une garantie que le produit ne porte pas (ou dont le montant est inconnu) est
// simplement absente du résultat — l'export l'écrit « NA ».

import { GARANTIES_RELAX_MOTO_AUTO } from "./contractHtml.js";
import type { DonneesContratGenerique } from "./contratGenerique.js";
import { garantiesRelaxAccidentsGenerale, INDEMNITE_JOURNALIERE_RELAXACCIDENTS_GENERALE, type Classe } from "./relaxAccidentsGenerale.js";
import { PRODUITS_API_ORANGE } from "./partnerOrangeProducts.js";
import { premierRisqueVolContenu } from "./tarificationImf.js";

export const COLONNES_GARANTIES = [
  "FMP",
  "Décès",
  "Décès accidentel",
  "Décès non accidentel",
  "Invalidité permanente",
  "Indemnité journalière",
  "Bagages",
  "Incendie",
  "Vol contenu",
  "Vol caisse",
  "Dégât des eaux",
  "Dommages électriques",
  "Bris de glace",
  "Dommages moto",
  "Taux de prise en charge",
] as const;
export type ColonneGarantie = (typeof COLONNES_GARANTIES)[number];
export type MontantsGaranties = Partial<Record<ColonneGarantie, number | string>>;

/** Garanties SecurPro / SecurHome+ : les lignes réellement facturées du devis. */
function garantiesDesLignes(g: DonneesContratGenerique, donnees: Record<string, unknown>): MontantsGaranties {
  const lignes = (g.resultat as { lignes?: { garantie: string; capital?: number }[] } | null)?.lignes ?? [];
  // Polices anciennes sans détail : une seule garantie, l'incendie.
  if (lignes.length === 0) return { "Incendie": g.capitalGaranti };

  const capital = (libelle: string) => lignes.find((l) => l.garantie === libelle)?.capital;
  const vol = lignes.filter((l) => l.garantie.startsWith("Vol"));
  const volCaisse = typeof donnees.volCaisseCapital === "number" ? donnees.volCaisseCapital : undefined;
  return {
    "Incendie": capital("Incendie"),
    // SecurHome+ porte le capital sur sa ligne ; SecurPro facture le vol sans
    // l'écrire : on reprend les capitaux sur lesquels sa prime a été calculée.
    "Vol contenu":
      capital("Vol contenu") ?? (vol.length && g.volContenu && g.contenu ? premierRisqueVolContenu(g.contenu) : undefined),
    "Vol caisse": vol.length ? volCaisse : undefined,
    "Dégât des eaux": capital("Dégât des eaux"),
    "Dommages électriques": capital("Dommages électriques"),
    "Bris de glace": capital("Bris de glace"),
  };
}

export function garantiesDeLaPolice(g: DonneesContratGenerique, donneesSpecifiques: unknown): MontantsGaranties {
  const capital = g.capitalGaranti;
  const bagages = g.bagages && g.bagages !== "Pas de garantie" ? g.bagages : undefined;

  switch (g.produit) {
    case "relaxmoto":
    case "relaxauto": {
      const m = GARANTIES_RELAX_MOTO_AUTO[g.produit];
      return {
        "FMP": m.fraisMedicaux,
        "Décès": m.deces,
        "Invalidité permanente": m.invaliditePermanenteTotale,
        "Indemnité journalière": m.indemniteJournaliere,
      };
    }
    case "relaxaccidents_fraismedicaux":
    case "relaxaccidents_fraismedicaux_livreurs":
      // Le capital garanti de la formule EST son plafond de frais médicaux.
      return { "FMP": capital, "Décès": g.capitalDeces ?? g.optionDeces?.capital };
    case "relaxaccidents": {
      // Sans la classe, aucun montant n'est sûr (le capital enregistré est un capital Décès).
      if (![1, 2, 3, 4].includes(g.classe ?? 0)) return {};
      const m = garantiesRelaxAccidentsGenerale(g.classe as Classe);
      return {
        "FMP": m.fraisMedicaux,
        "Décès accidentel": m.decesAccidentel,
        "Décès non accidentel": m.decesNonAccidentel,
        "Invalidité permanente": m.invaliditePermanenteTotale,
        // Réservée aux travailleurs non déclarés CNPS.
        "Indemnité journalière": g.cnpsDeclare === false ? INDEMNITE_JOURNALIERE_RELAXACCIDENTS_GENERALE.montant : undefined,
      };
    }
    case "relaxvoyage":
      return { "FMP": g.fraisSante ?? undefined, "Décès": capital, "Invalidité permanente": capital, "Bagages": bagages };
    case PRODUITS_API_ORANGE.VOYAGE:
      return { "FMP": g.fraisSante ?? undefined, "Décès accidentel": capital, "Invalidité permanente": capital, "Bagages": bagages };
    case PRODUITS_API_ORANGE.ACCIDENTS:
      return { "FMP": capital, "Décès accidentel": g.capitalDeces ?? undefined };
    case "securhome":
    case PRODUITS_API_ORANGE.INCENDIE:
      return { "Incendie": capital };
    case "securhome_dommages":
    case "securpro_dommages":
      return garantiesDesLignes(g, (donneesSpecifiques ?? {}) as Record<string, unknown>);
    case "securmoto":
      return { "Dommages moto": capital };
    default:
      // Assurances Santé : la garantie est un taux de prise en charge, pas un capital.
      return g.tauxPriseEnCharge != null ? { "Taux de prise en charge": `${g.tauxPriseEnCharge} %` } : {};
  }
}
