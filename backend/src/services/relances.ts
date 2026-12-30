import { prisma } from "../db.js";
import { CODES_PRODUITS_OCABS } from "./ocabs.js";
import { sendSMS, messageRappelEcheance, messageRappelEcheanceOrange, lienClientRelax } from "./notify.js";
import { estProduitOrange, PRODUITS_API_ORANGE } from "./partnerOrangeProducts.js";

/**
 * Bornes [minuit, minuit+1j) du jour tombant `joursDepuisAujourdhui` jours à
 * partir d'aujourd'hui (0 = aujourd'hui, 5 = dans 5 jours) — comparaison par
 * jour calendaire, jamais par horodatage exact.
 */
function plageJour(joursDepuisAujourdhui: number): { gte: Date; lt: Date } {
  const debut = new Date();
  debut.setHours(0, 0, 0, 0);
  debut.setDate(debut.getDate() + joursDepuisAujourdhui);
  const fin = new Date(debut);
  fin.setDate(fin.getDate() + 1);
  return { gte: debut, lt: fin };
}

/**
 * Relances SMS automatiques d'échéance : J-5 et jour J, pour les 3 modèles
 * de souscription. Aucun indicateur "déjà envoyé" nécessaire — un client déjà
 * renouvelé a une `dateFin` déjà avancée, qui ne retombe donc plus dans la
 * plage du jour ciblé à la prochaine exécution (le mécanisme s'auto-corrige,
 * y compris entre le rappel J-5 et le rappel J-0). Appelée quotidiennement
 * par le planificateur (voir index.ts, deux horaires distincts — J-5 à 8h,
 * jour J dès la première heure) ou à la demande via
 * POST /admin/relances/executer (les deux jours, comportement historique).
 */
export async function envoyerRelancesEcheance(
  joursCibles: readonly number[] = [5, 0]
): Promise<{ envoyes: number }> {
  let envoyes = 0;
  const lien = lienClientRelax();

  for (const joursRestants of joursCibles) {
    const plage = plageJour(joursRestants);

    const [generiques, accidents, incendies] = await Promise.all([
      prisma.souscription.findMany({
        // Le Voyage de la clé Orange ne se renouvelle pas, les adhésions O'CABS sont payées chaque jour par
        // prélèvement O'CABS (leur échéance avance toute seule) : aucun rappel.
        where: {
          waveStatut: "confirme",
          dateFin: plage,
          produit: { code: { notIn: [PRODUITS_API_ORANGE.VOYAGE, ...CODES_PRODUITS_OCABS] } },
        },
        select: { telephone: true, prenom: true, produit: { select: { code: true, libelle: true } } },
      }),
      prisma.souscriptionAccident.findMany({
        where: { waveStatut: "confirme", dateFin: plage },
        select: { telephone: true, prenom: true },
      }),
      prisma.souscriptionIncendie.findMany({
        where: { statut: "complet", dateFin: plage },
        select: { telephone: true, prenom: true },
      }),
    ]);

    // Type explicite : sans lui, la fusion des trois listes fait perdre `produit` à TypeScript.
    const destinataires: { telephone: string; prenom: string | null; produit?: { code: string; libelle: string } }[] = [
      ...generiques,
      ...accidents,
      ...incendies,
    ];
    for (const s of destinataires) {
      // Les clients de la clé Orange n'ont pas d'espace client : leur rappel ne les y renvoie pas.
      const message =
        s.produit && estProduitOrange(s.produit.code)
          ? messageRappelEcheanceOrange(s.prenom ?? "", s.produit.libelle, joursRestants)
          : messageRappelEcheance(s.prenom ?? "", joursRestants, lien);
      await sendSMS(s.telephone, message);
      envoyes++;
    }
  }

  return { envoyes };
}
