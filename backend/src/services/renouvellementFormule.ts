// Choix de la formule au renouvellement, depuis l'espace client (refonte du 2026-11-10).
//
// Un produit qui propose plusieurs formules laisse le client choisir celle de sa prochaine période :
//   - RelaxAccidents Frais Médicaux (grand public et Livreurs/MotoTaxis) : 1 000 F ou 500 F ;
//   - RelaxMoto / RelaxAuto : mensuelle ou annuelle ;
//   - Forfait Incendie Orange : prolongation de 2 mois, 6 mois ou 1 an, à capital inchangé (2026-12-04).
// Les autres produits se renouvellent à l'identique, comme avant.
//
// La formule choisie est portée par le paiement de renouvellement (`Paiement.formuleRenouvellement`)
// et n'est appliquée à la souscription qu'À LA CONFIRMATION du paiement (paiementWave.ts) : un
// renouvellement abandonné ne change rien au contrat en cours.

import type { Prisma, Souscription } from "@prisma/client";
import { prisma } from "../db.js";
import { capitalDecesDuTarif, DUREES_RAF, dureeContratRafMois, dureeMoisDuTarif, estProduitRaf } from "./garantieDecesFraisMedicaux.js";
import { dureeIncendieOrangeDeFormule, libelleDureeMois, PRODUITS_API_ORANGE } from "./partnerOrangeProducts.js";

type SouscriptionAvecProduit = Souscription & { produit: { code: string } };

export interface OptionRenouvellement {
  /** Clé envoyée au serveur (= `TarifProduit.libelleVariante`). */
  formule: string;
  libelle: string;
  /** Montant à payer pour renouveler avec cette formule. */
  montant: number;
  details: string[];
}

const fcfa = (n: number) => `${n.toLocaleString("fr-FR")} FCFA`;

function estRelaxMotoAuto(code: string): boolean {
  return code === "relaxmoto" || code === "relaxauto";
}

/** Ce produit propose-t-il le choix de la formule au renouvellement ? */
export function produitAChoixDeFormule(code: string): boolean {
  return estProduitRaf(code) || estRelaxMotoAuto(code) || code === PRODUITS_API_ORANGE.INCENDIE;
}

/** Formules proposées au renouvellement, et celle du contrat en cours (`null` si elle n'est plus au barème). */
export async function optionsRenouvellement(
  s: SouscriptionAvecProduit
): Promise<{ options: OptionRenouvellement[]; formuleActuelle: string | null }> {
  if (!produitAChoixDeFormule(s.produit.code)) return { options: [], formuleActuelle: null };

  const tarifs = await prisma.tarifProduit.findMany({ where: { produitId: s.produitId }, orderBy: { prime: "desc" } });

  if (s.produit.code === PRODUITS_API_ORANGE.INCENDIE) {
    // Durées de l'option souscrite seulement : changer de capital en cours de couverture suppose un nouveau contrat.
    const options = tarifs
      .filter((t) => t.libelleVariante && t.capitalGaranti === s.capitalGaranti)
      .sort((a, b) => a.prime - b.prime)
      .map((t) => {
        const duree = libelleDureeMois(dureeIncendieOrangeDeFormule(t.libelleVariante));
        return {
          formule: t.libelleVariante!,
          libelle: duree,
          montant: t.prime,
          details: [`Capital garanti : ${fcfa(t.capitalGaranti)}`, `Prolonge votre couverture de ${duree}`],
        };
      });
    return { options, formuleActuelle: tarifs.find((t) => t.prime === s.montantPrime)?.libelleVariante ?? null };
  }

  if (estProduitRaf(s.produit.code)) {
    // Durées proposées au renouvellement : la formule de base, 6 mois, 1 an et la durée en cours —
    // pas les 12 crans du curseur Livreurs/MotoTaxis.
    const dureeBase = DUREES_RAF[s.produit.code]?.[0]?.mois;
    const dureesProposees = new Set([dureeBase, 6, 12, dureeContratRafMois(s.produit.code, s.donneesSpecifiques)]);
    const options = tarifs
      .filter((t) => t.libelleVariante && dureesProposees.has(dureeMoisDuTarif(t) ?? dureeBase))
      .map((t) => {
        const deces = capitalDecesDuTarif(t);
        const duree = dureeMoisDuTarif(t);
        return {
          formule: t.libelleVariante!,
          libelle: duree ? `${fcfa(t.prime)} · ${duree} mois` : fcfa(t.prime),
          montant: t.prime,
          details: [
            `Frais médicaux : ${fcfa(t.capitalGaranti)}`,
            ...(deces ? [`Décès : ${fcfa(deces)}`] : []),
            ...(duree ? [`Prolonge votre couverture de ${duree} mois`] : []),
          ],
        };
      });
    // Contrat d'avant le 2026-10-30 : sa prime pouvait inclure l'ancienne option Décès — formule = prix de base le plus proche en dessous.
    // Même prime ET même durée : chez Livreurs/MotoTaxis, 5 000 F est à la fois 500 F × 12 mois et 1 000 F × 5 mois.
    const dureeActuelle = dureeContratRafMois(s.produit.code, s.donneesSpecifiques);
    const actuelle =
      tarifs.find((t) => t.prime === s.montantPrime && (dureeMoisDuTarif(t) ?? dureeBase) === dureeActuelle) ??
      tarifs.find((t) => t.prime < s.montantPrime && !dureeMoisDuTarif(t)) ??
      null;
    return { options, formuleActuelle: actuelle?.libelleVariante ?? null };
  }

  const options = tarifs
    .filter((t) => t.libelleVariante === "mensuel" || t.libelleVariante === "annuel")
    .sort((a, b) => a.prime - b.prime)
    .map((t) => {
      const cycle = t.libelleVariante as "mensuel" | "annuel";
      // Même cycle que le contrat : on reconduit le nombre de périodes ; un changement de cycle repart sur une période.
      const periodes = cycle === s.cycleFacturation ? s.nombrePeriodes : 1;
      const unite = cycle === "mensuel" ? "mois" : periodes > 1 ? "ans" : "an";
      return {
        formule: cycle,
        libelle: cycle === "mensuel" ? "Mensuelle" : "Annuelle",
        montant: t.prime * periodes,
        details: [`${fcfa(t.prime)} par ${cycle === "mensuel" ? "mois" : "an"}`, `Couverture de ${periodes} ${unite}`],
      };
    });
  return { options, formuleActuelle: s.cycleFacturation };
}

/**
 * Applique la formule choisie à la souscription (à la confirmation du paiement de renouvellement).
 * Renvoie `changee` : la formule diffère de celle du contrat en cours — le renouvellement repart alors
 * sur une police neuve (garanties différentes, code d'offre NOVELIA différent).
 */
export async function appliquerFormuleRenouvellement(
  s: SouscriptionAvecProduit,
  formule: string
): Promise<{ changee: boolean }> {
  const tarif = await prisma.tarifProduit.findFirst({ where: { produitId: s.produitId, libelleVariante: formule } });
  if (!tarif) throw new Error(`Formule de renouvellement « ${formule} » introuvable pour ${s.produit.code}.`);

  if (s.produit.code === PRODUITS_API_ORANGE.INCENDIE) {
    // Seule la durée change : la police suit la règle habituelle du délai de grâce.
    await prisma.souscription.update({
      where: { id: s.id },
      data: {
        capitalGaranti: tarif.capitalGaranti,
        montantPrime: tarif.prime,
        donneesSpecifiques: {
          ...((s.donneesSpecifiques ?? {}) as Record<string, string | number | boolean>),
          dureeMois: dureeIncendieOrangeDeFormule(formule),
        },
      },
    });
    return { changee: tarif.capitalGaranti !== s.capitalGaranti };
  }

  if (estProduitRaf(s.produit.code)) {
    const changee = tarif.capitalGaranti !== s.capitalGaranti || tarif.prime !== s.montantPrime;
    // L'ancienne option Décès (contrats d'avant le 2026-10-30) ne se reconduit pas : le Décès est inclus dans la formule.
    const { optionDeces: _ancienneOption, ...reste } = (s.donneesSpecifiques ?? {}) as Record<string, unknown>;
    const capitalDeces = capitalDecesDuTarif(tarif);
    // Durée de la formule choisie (6 ou 12 mois) ; sans durée propre, celle du produit (dureeMois retiré).
    const { dureeMois: _ancienneDuree, ...sansDuree } = reste;
    const dureeMois = dureeMoisDuTarif(tarif);
    await prisma.souscription.update({
      where: { id: s.id },
      data: {
        capitalGaranti: tarif.capitalGaranti,
        montantPrime: tarif.prime,
        donneesSpecifiques: {
          ...sansDuree,
          ...(capitalDeces ? { garantieDeces: { capital: capitalDeces } } : {}),
          ...(dureeMois ? { dureeMois } : {}),
        } as Prisma.InputJsonObject,
      },
    });
    return { changee };
  }

  // RelaxMoto / RelaxAuto : la formule est le cycle de facturation.
  const changee = s.cycleFacturation !== formule;
  const nombrePeriodes = changee ? 1 : s.nombrePeriodes;
  await prisma.souscription.update({
    where: { id: s.id },
    data: {
      cycleFacturation: formule as "mensuel" | "annuel",
      nombrePeriodes,
      montantPrime: tarif.prime * nombrePeriodes,
      capitalGaranti: tarif.capitalGaranti,
    },
  });
  return { changee };
}
