import bcrypt from "bcryptjs";
import { prisma } from "../db.js";
import { getWaveSession, newNumeroPolice, numeroPoliceRenouvellement, genererMotDePasseClient, lienClientRelax, messageClientRelax, messageClientSante, messageRelaxVoyageActive, messageSouscriptionOrange, sendSMS, dateDebutPremiereActivation } from "./notify.js";
import { genererCarte, renouvelerCarte } from "./novelia.js";
import { emettreFacture } from "./facture.js";
import { DUREE_CONTRAT_SANTE_MOIS, estProduitSante, paiementBloqueParValidation } from "./assurancesSante.js";
import { cycleDeSouscription, estProduitDommagesAvecPeriodicite } from "./periodiciteDommages.js";
import { appliquerFormuleRenouvellement } from "./renouvellementFormule.js";
import { dureeAccidentsOrangeMois, dureeIncendieOrangeMois, estProduitOrange, PRODUITS_API_ORANGE } from "./partnerOrangeProducts.js";
import { dureeContratRafMois } from "./garantieDecesFraisMedicaux.js";
import type { Paiement } from "@prisma/client";

/**
 * Délai au-delà duquel une souscription dont le paiement n'a pas abouti (en attente ou échoué)
 * est supprimée de la page « Paiement en attente » : 72 h (24 h jusqu'au 2026-10-30). Source
 * unique, partagée par le modèle générique (routes/assurancesBranche.ts) et l'ancien Accident
 * (routes/souscriptions.ts). Les demandes Santé n'y sont jamais soumises.
 */
export const DELAI_EXPIRATION_ATTENTE_MS = 72 * 60 * 60 * 1000;

/**
 * Avance `date` de `nombrePeriodes` cycles RelaxMoto/RelaxAuto ("mensuel" =
 * 1 mois, "annuel" = 1 an). Le nombre de périodes correspond aux cycles payés
 * d'avance à la souscription (voir Souscription.nombrePeriodes).
 */
function avancerDateCycle(date: Date, cycle: "mensuel" | "annuel", nombrePeriodes = 1): Date {
  const n = Math.max(1, nombrePeriodes);
  const d = new Date(date);
  if (cycle === "mensuel") d.setMonth(d.getMonth() + n);
  else d.setFullYear(d.getFullYear() + n);
  return d;
}

/**
 * Durée de couverture (en mois) d'un produit à formule unique (pas
 * d'abonnement, `cycleFacturation` reste null) — 3 mois par défaut. Pour
 * RelaxAccidents générale, le souscripteur choisit une périodicité
 * annuelle/mensuelle à la souscription (stockée dans
 * `donneesSpecifiques.cycle`, voir routes/public.ts), qui fixe la durée du
 * contrat ET celle de chaque renouvellement (le cycle initial ne change
 * jamais, comme pour un abonnement RelaxMoto/Auto). RelaxAccidents Frais
 * Médicaux (grand public) : 2 mois (2026-10-01 ; passé à 1 mois puis rétabli à
 * 2 mois le 2026-10-30, demandes explicites). Sa version
 * Livreurs/MotoTaxis reste à 1 mois (depuis le 2026-09-17). Ne retouche jamais
 * les contrats déjà confirmés : la durée ne s'applique qu'aux nouvelles
 * souscriptions et à leurs renouvellements futurs, comme pour tous les
 * ajustements de durée de ce fichier.
 */
function dureeFormuleMois(produitCode: string, donneesSpecifiques: unknown): number {
  if (produitCode === "relaxaccidents") {
    const cycle = (donneesSpecifiques as { cycle?: string } | null)?.cycle;
    if (cycle === "mensuel") return 1;
    if (cycle === "annuel") return 12;
  }
  // Durée choisie à la souscription ou au renouvellement (2026-12-10 : 2, 6 ou 12 mois grand public,
  // 1 à 12 mois Livreurs/MotoTaxis), figée sur la souscription ; sinon 2 mois / 1 mois comme avant.
  if (produitCode === "relaxaccidents_fraismedicaux" || produitCode === "relaxaccidents_fraismedicaux_livreurs") {
    return dureeContratRafMois(produitCode, donneesSpecifiques);
  }
  if (produitCode === PRODUITS_API_ORANGE.ACCIDENTS) {
    return dureeAccidentsOrangeMois((donneesSpecifiques as { profession?: unknown } | null)?.profession);
  }
  if (produitCode === PRODUITS_API_ORANGE.INCENDIE) return dureeIncendieOrangeMois(donneesSpecifiques);
  // Produits Assurances Dommages à devis ou tarif fixe (SecurPro, SecurHome,
  // SecurHome+, SecurMoto) : contrats annuels, renouvellements compris — sauf
  // si le souscripteur a choisi la prime MENSUELLE (décision 2026-10-16, voir
  // services/periodiciteDommages.ts) : la couverture dure alors 1 mois, comme
  // chaque renouvellement.
  if (estProduitDommagesAvecPeriodicite(produitCode)) {
    return cycleDeSouscription(donneesSpecifiques) === "mensuel" ? 1 : 12;
  }
  // Assurances Santé (Solo, Duo, Famille) : contrat annuel.
  if (estProduitSante(produitCode)) return DUREE_CONTRAT_SANTE_MOIS;
  return 3;
}

/**
 * Confirme le paiement d'une échéance. Deux cas selon le produit (distingués
 * par `cycleFacturation`, renseigné uniquement pour un abonnement) :
 * - Abonnement (RelaxMoto/RelaxAuto) : 1ère échéance → police, couverture pour
 *   la durée du cycle choisi (1 mois si "mensuel" à 2 500 FCFA, 1 an si
 *   "annuel" à 25 000 FCFA), espace client (identifiant/mot de passe envoyés
 *   par SMS) ; renouvellement (déclenché par le CLIENT, espace client) →
 *   prolonge dateFin de la même durée, au même tarif — le cycle initial ne
 *   change jamais.
 * - Formule à paiement unique (RelaxAccidents Frais Médicaux/générale,
 *   RelaxVoyage, SecurHome+, SecurPro Dommages) : pas d'abonnement ni d'espace
 *   client, couverture 3 mois (comme l'ancien produit Accident) ; renouvellement
 *   (déclenché par l'ADMIN, relance SMS) → prolonge dateFin de 3 mois sur la
 *   MÊME souscription (police conservée) — voir POST
 *   /assurances-branche/souscriptions/:id/relance-renouvellement.
 * Idempotent dans tous les cas.
 *
 * Point d'entrée UNIQUE de toute confirmation (Wave, Peya pay, API partenaire,
 * renouvellements) : la facture du paiement est émise ici, juste après — voir
 * confirmerEcheance plus bas.
 */
async function activerOuProlonger(p: Paiement): Promise<void | false> {
  if (p.statut === "paye") return;

  // Assurances Santé : la demande doit avoir été validée par un admin avant
  // tout paiement. Verrou placé ici, point d'entrée unique de toutes les
  // confirmations, pour qu'aucun canal (Wave, Peya pay, mode test) ne puisse
  // activer un contrat sur une demande en attente ou refusée.
  const soumise = await prisma.souscription.findUnique({
    where: { id: p.souscriptionId },
    select: { validationStatut: true },
  });
  if (paiementBloqueParValidation(soumise?.validationStatut)) {
    throw new Error(`Paiement ${p.id} refusé : demande non validée (${soumise?.validationStatut}).`);
  }

  // Réservation atomique : la notification Orange et une consultation du statut peuvent confirmer le
  // même paiement en même temps ; une seule doit prolonger le contrat.
  const reservation = await prisma.paiement.updateMany({
    where: { id: p.id, statut: { not: "paye" } },
    data: { statut: "paye", datePaiement: new Date() },
  });
  if (reservation.count === 0) return false;

  if (p.estRenouvellement) {
    const inclureProduit = { produit: { select: { code: true } } };
    let s = await prisma.souscription.findUnique({ where: { id: p.souscriptionId }, include: inclureProduit });
    if (!s) return;
    // Formule choisie par le client pour ce renouvellement (espace client) : appliquée AVANT de calculer
    // la nouvelle échéance (le cycle d'un RelaxMoto/Auto peut changer). Une formule différente de celle
    // du contrat en cours repart sur une police neuve (garanties et code d'offre NOVELIA différents).
    let formuleChangee = false;
    if (p.formuleRenouvellement) {
      formuleChangee = (await appliquerFormuleRenouvellement(s, p.formuleRenouvellement)).changee;
      s = (await prisma.souscription.findUnique({ where: { id: p.souscriptionId }, include: inclureProduit })) ?? s;
    }
    const base = s.dateFin && s.dateFin > new Date() ? s.dateFin : new Date();
    const dateFin =
      s.cycleFacturation === "mensuel" || s.cycleFacturation === "annuel"
        ? // Un renouvellement reconduit la même durée que la souscription
          // initiale : un contrat pris pour 3 mois se renouvelle par 3 mois.
          avancerDateCycle(base, s.cycleFacturation, s.nombrePeriodes)
        : (() => {
            const d = new Date(base);
            d.setMonth(d.getMonth() + dureeFormuleMois(s.produit.code, s.donneesSpecifiques));
            return d;
          })();
    // Police conservée si le renouvellement tombe dans le délai de grâce
    // (2 jours après l'échéance) ; police neuve au-delà. La carte NOVELIA suit
    // exactement la même règle — voir novelia.ts::renouvelerCarte.
    const numeroPolice = formuleChangee ? newNumeroPolice(s.produit.code) : numeroPoliceRenouvellement(s.numeroPolice, s.dateFin);
    const creerNouvellePolice = numeroPolice !== s.numeroPolice;
    // Période couverte par CE paiement, figée pour la facture : dateFin de la
    // souscription sera encore écrasée au renouvellement suivant.
    await prisma.paiement.update({
      where: { id: p.id },
      data: { periodeDebut: base, periodeFin: dateFin },
    });
    await prisma.souscription.update({
      where: { id: s.id },
      data: {
        dateFin,
        numeroPolice,
        statutAbonnement: s.cycleFacturation ? "actif" : s.statutAbonnement,
        renouvellementEnCoursDepuis: null,
        renouveleAt: new Date(),
        nombrePaiements: { increment: 1 },
      },
    });
    await renouvelerCarte(s.id, { creerNouvellePolice });
    return;
  }

  if (p.numeroEcheance === 1) {
    const s = await prisma.souscription.findUnique({
      where: { id: p.souscriptionId },
      include: { produit: { select: { code: true, libelle: true } } },
    });
    if (!s || s.statutAbonnement || s.waveStatut === "confirme") return; // déjà activé (idempotence)

    // Pour un abonnement, la prime enregistrée est le total payé (tarif du
    // cycle × nombrePeriodes) : on retrouve le tarif par son cycle, pas par le
    // montant, qui ne correspond plus à aucune ligne dès deux périodes.
    const tarif =
      s.cycleFacturation === "mensuel" || s.cycleFacturation === "annuel"
        ? await prisma.tarifProduit.findFirst({
            where: { produitId: s.produitId, libelleVariante: s.cycleFacturation },
          })
        : await prisma.tarifProduit.findFirst({
            where: { produitId: s.produitId, prime: s.montantPrime },
          });
    // Délai d'attente de 24h avant prise d'effet pour les produits Accidents
    // (voir dateDebutPremiereActivation) — les produits Dommages (SecurHome+,
    // SecurPro) restent à effet immédiat, et RelaxVoyage prend effet à sa date
    // de départ (sans délai d'attente).
    const dateDebut = dateDebutPremiereActivation(s.produit.code, s.donneesSpecifiques);

    if (s.cycleFacturation !== "mensuel" && s.cycleFacturation !== "annuel") {
      const dateFin = new Date(dateDebut);
      // RelaxVoyage ne couvre que le trajet déclaré (24h), jamais 3 mois — et
      // n'est donc jamais renouvelable (voir POST /client/renouveler et
      // /assurances-branche/souscriptions/:id/relance-renouvellement, qui
      // rejettent ce produit).
      const estRelaxVoyage =
        s.produit.code === "relaxvoyage" || s.produit.code === PRODUITS_API_ORANGE.VOYAGE;
      if (estRelaxVoyage) {
        dateFin.setHours(dateFin.getHours() + 24);
      } else {
        dateFin.setMonth(dateFin.getMonth() + dureeFormuleMois(s.produit.code, s.donneesSpecifiques));
      }
      const numeroPolice = newNumeroPolice(s.produit.code);

      // Accès espace client — ouvert à tous les produits formule unique SAUF
      // RelaxVoyage : couverture 24h non renouvelable, un compte n'aurait
      // aucune utilité (décision 2026-09-18) ; et SAUF les produits de la clé
      // Orange, dont les clients restent chez Orange (décision 2026-12-07).
      const venteOrange = estProduitOrange(s.produit.code);
      const motDePasse = estRelaxVoyage || venteOrange ? null : genererMotDePasseClient();

      await prisma.souscription.update({
        where: { id: s.id },
        data: {
          waveStatut: "confirme",
          numeroPolice,
          dateDebut,
          dateFin,
          statut: "complet",
          commissionCalculee: tarif?.commission ?? null,
          ...(motDePasse ? { clientPasswordHash: await bcrypt.hash(motDePasse, 10) } : {}),
        },
      });
      // SMS d'abord, carte ensuite : la synchronisation NOVELIA (genererCarte) est lente et peut
      // échouer ; placée avant le SMS, elle retardait — voire empêchait — l'envoi des accès au client
      // qui venait de payer. La carte ne doit jamais pouvoir bloquer le SMS.
      if (motDePasse) {
        // Santé : le SMS annonce aussi la carte physique, remise sous 7 jours.
        const message = estProduitSante(s.produit.code) ? messageClientSante : messageClientRelax;
        await sendSMS(s.telephone, message(numeroPolice, motDePasse, lienClientRelax()));
      } else if (estRelaxVoyage) {
        const libelle = venteOrange ? "assurance Voyage" : "RelaxVoyage";
        await sendSMS(s.telephone, messageRelaxVoyageActive(s.prenom ?? "", numeroPolice, libelle));
      } else {
        await sendSMS(s.telephone, messageSouscriptionOrange(s.prenom ?? "", s.produit.libelle, numeroPolice));
      }
      await genererCarte(s.id).catch((err) => console.error("[carte] génération échouée pour", s.id, err));
      return;
    }

    // Couverture sur toute la durée payée d'avance (ex. 3 × mensuel = 3 mois).
    const dateFin = avancerDateCycle(dateDebut, s.cycleFacturation, s.nombrePeriodes);

    // Crée l'accès de l'espace client (identifiant = téléphone) à l'activation.
    const motDePasse = genererMotDePasseClient();
    const numeroPolice = newNumeroPolice(s.produit.code);

    await prisma.souscription.update({
      where: { id: s.id },
      data: {
        waveStatut: "confirme",
        statutAbonnement: "actif",
        numeroPolice,
        dateDebut,
        dateFin,
        statut: "complet",
        whatsappEnvoyeAt: new Date(),
        commissionCalculee: tarif?.commission ?? null,
        clientPasswordHash: await bcrypt.hash(motDePasse, 10),
      },
    });

    // SMS d'abord, carte ensuite (voir le commentaire du cas « formule unique » plus haut).
    await sendSMS(s.telephone, messageClientRelax(numeroPolice, motDePasse, lienClientRelax()));
    await genererCarte(s.id).catch((err) => console.error("[carte] génération échouée pour", s.id, err));
  }
}

/**
 * Confirme le paiement d'une échéance (voir activerOuProlonger) puis émet sa
 * facture. L'émission ne peut JAMAIS faire échouer la confirmation : le client
 * a payé, la police est active. En cas d'incident, la facture est numérotée
 * plus tard, à la première consultation (routes/factures.ts) ou au prochain
 * démarrage (seed.ts).
 */
export async function confirmerEcheance(p: Paiement): Promise<void> {
  // `false` : une autre confirmation du même paiement est en cours, c'est elle qui émettra la facture.
  if ((await activerOuProlonger(p)) === false) return;
  await emettreFacture(p.id).catch((err) => console.error("[facture] émission différée pour", p.id, err));
}

/**
 * Interroge l'API Wave pour l'état réel du paiement d'une échéance et confirme
 * si réussi. Filet de sécurité indépendant du webhook.
 */
export async function verifierPaiementEcheance(
  p: Paiement
): Promise<"paye" | "echoue" | "en_attente"> {
  if (p.statut === "paye") return "paye";

  if (p.waveTransactionId) {
    const session = await getWaveSession(p.waveTransactionId);
    if (session) {
      const paye =
        session.payment_status === "succeeded" ||
        session.checkout_status === "complete";
      const montantOk =
        session.amount == null || Number(session.amount) === p.montant;
      if (paye && montantOk) {
        await confirmerEcheance(p);
        return "paye";
      }
      if (session.checkout_status === "expired") {
        return "echoue";
      }
    }
  }

  return (p.statut as "en_attente" | "echoue") ?? "en_attente";
}
