// Renouvellement sur la clé API Orange (2026-12-07) : le client s'identifie avec son seul numéro de
// téléphone, voit ses contrats, en choisit un (et une durée s'il y en a plusieurs) et paie par
// Orange Money. Mêmes formules et mêmes montants que l'espace client (renouvellementFormule.ts).
//
// Le numéro identifie sans authentifier : c'est l'application Orange qui garantit qu'il est bien
// celui de l'utilisateur. La réponse ne contient donc ni nom, ni pièce, ni document.

import type { Souscription } from "@prisma/client";
import { prisma } from "../db.js";
import { normaliserTelephone } from "./clients.js";
import { ErreurOrangeMoney, ouvrirPaiementOrangeMoney } from "./paiementOrangeMoney.js";
import { optionsRenouvellement } from "./renouvellementFormule.js";
import {
  CODES_PRODUITS_API_ORANGE,
  PRODUITS_API_ORANGE,
  dureeAccidentsOrangeMois,
  dureeIncendieOrangeMois,
  libelleDureeMois,
} from "./partnerOrangeProducts.js";

type SouscriptionOrange = Souscription & { produit: { code: string; libelle: string } };

export interface FormuleRenouvellementOrange {
  formule: string;
  duree: string;
  montant: number;
  details: string[];
  formuleActuelle: boolean;
}

export interface OffreRenouvellementOrange {
  renouvelable: boolean;
  motif: string | null;
  /** Montant d'une reconduction à l'identique (sans « formule »). */
  montant: number | null;
  /** Durée ajoutée par une reconduction à l'identique. */
  dureeAjoutee: string | null;
  /** Vide quand le contrat n'a qu'une formule : rien à faire choisir au client. */
  formules: FormuleRenouvellementOrange[];
}

const nonRenouvelable = (motif: string): OffreRenouvellementOrange => ({
  renouvelable: false,
  motif,
  montant: null,
  dureeAjoutee: null,
  formules: [],
});

export async function offreRenouvellementOrange(s: SouscriptionOrange): Promise<OffreRenouvellementOrange> {
  if (s.waveStatut !== "confirme" || !s.numeroPolice) return nonRenouvelable("Cette souscription n'est pas encore confirmée.");
  if (s.produit.code === PRODUITS_API_ORANGE.VOYAGE) {
    return nonRenouvelable("L'assurance Voyage ne se renouvelle pas : souscrivez un nouveau contrat pour votre prochain trajet.");
  }
  const incendie = s.produit.code === PRODUITS_API_ORANGE.INCENDIE;
  const profession = (s.donneesSpecifiques as { profession?: unknown } | null)?.profession;
  const { options, formuleActuelle } = await optionsRenouvellement(s);
  return {
    renouvelable: true,
    motif: null,
    montant: s.montantPrime,
    dureeAjoutee: libelleDureeMois(incendie ? dureeIncendieOrangeMois(s.donneesSpecifiques) : dureeAccidentsOrangeMois(profession)),
    formules:
      options.length > 1
        ? options.map((o) => ({
            formule: o.formule,
            duree: o.libelle,
            montant: o.montant,
            details: o.details,
            formuleActuelle: o.formule === formuleActuelle,
          }))
        : [],
  };
}

/** Contrats confirmés vendus par ce partenaire sur la clé Orange pour ce numéro, échéance la plus proche d'abord. */
export async function contratsOrangeDuTelephone(partenaireId: string, telephone: string) {
  const client = await prisma.client.findUnique({ where: { telephone: normaliserTelephone(telephone) }, select: { id: true } });
  if (!client) return [];
  const souscriptions = await prisma.souscription.findMany({
    where: {
      clientId: client.id,
      partenaireId,
      canalVente: "api",
      waveStatut: "confirme",
      numeroPolice: { not: null },
      produit: { code: { in: [...CODES_PRODUITS_API_ORANGE] } },
    },
    include: { produit: { select: { code: true, libelle: true } } },
    orderBy: { dateFin: "asc" },
    take: 100,
  });
  const maintenant = new Date();
  return Promise.all(
    souscriptions.map(async (s) => {
      const offre = await offreRenouvellementOrange(s);
      return {
        souscriptionId: s.id,
        numeroPolice: s.numeroPolice,
        produit: s.produit.code,
        libelleProduit: s.produit.libelle,
        capitalGaranti: s.capitalGaranti,
        dateDebut: s.dateDebut,
        dateFin: s.dateFin,
        statut: s.dateFin && s.dateFin > maintenant ? "en_cours" : "expire",
        ...offre,
        renouvellementUrl: offre.renouvelable ? `/api/partner/v1/souscriptions/${s.id}/renouvellement-orange-money` : null,
      };
    })
  );
}

export type LancementRenouvellementOrange =
  | { ok: true; renouvellementId: string; formule: string | null; duree: string | null; montant: number; paymentUrl: string }
  | { ok: false; statut: number; code: string; message: string };

/**
 * Crée l'échéance de renouvellement et ouvre la page de paiement Orange Money (API Orange et aperçu
 * de l'administration). `formule` absente = reconduction à l'identique.
 */
export async function lancerRenouvellementOrange(
  s: SouscriptionOrange,
  formule: string | undefined,
  retourUrl: string
): Promise<LancementRenouvellementOrange> {
  const offre = await offreRenouvellementOrange(s);
  if (!offre.renouvelable) return { ok: false, statut: 409, code: "non_renouvelable", message: offre.motif! };

  const choix = formule ? offre.formules.find((f) => f.formule === formule) : undefined;
  if (formule && !choix) {
    return {
      ok: false,
      statut: 400,
      code: "formule_inconnue",
      message: offre.formules.length
        ? `Formules de ce contrat : ${offre.formules.map((f) => `« ${f.formule} »`).join(", ")}.`
        : "Ce contrat n'a qu'une formule : n'envoyez pas le champ « formule ».",
    };
  }
  const montant = choix?.montant ?? offre.montant!;

  // Une nouvelle échéance à chaque demande, sans supprimer les précédentes : le client peut encore
  // payer une page Orange déjà ouverte, et ce paiement doit alors trouver son échéance.
  const dernier = await prisma.paiement.findFirst({ where: { souscriptionId: s.id }, orderBy: { numeroEcheance: "desc" } });
  const p = await prisma.paiement.create({
    data: {
      souscriptionId: s.id,
      numeroEcheance: (dernier?.numeroEcheance ?? 0) + 1,
      montant,
      dateEcheance: new Date(),
      estRenouvellement: true,
      formuleRenouvellement: formule ?? null,
      modePaiementApi: "orange_money",
      commissionApi: 0,
      montantAReverser: 0,
    },
  });

  try {
    const paymentUrl = await ouvrirPaiementOrangeMoney({ cible: "echeance", cibleId: p.id, montant, retourUrl });
    return { ok: true, renouvellementId: p.id, formule: formule ?? null, duree: choix?.duree ?? offre.dureeAjoutee, montant, paymentUrl };
  } catch (error) {
    if (!(error instanceof ErreurOrangeMoney)) throw error;
    // Aucune page de paiement n'a été ouverte : l'échéance ne sera jamais payée.
    await prisma.paiement.delete({ where: { id: p.id } });
    return { ok: false, statut: 502, code: "orange_money_erreur", message: error.message };
  }
}
