// Renouvellement sur la clé API Orange (2026-12-07) : le client s'identifie avec son seul numéro de
// téléphone, voit ses contrats, en choisit un (et une durée s'il y en a plusieurs) et paie par
// Orange Money. Mêmes formules et mêmes montants que l'espace client (renouvellementFormule.ts).
//
// Le numéro identifie sans authentifier : c'est l'application Orange qui garantit qu'il est bien
// celui de l'utilisateur. La réponse ne contient donc ni nom, ni pièce, ni document.

import type { Souscription } from "@prisma/client";
import { prisma } from "../db.js";
import { normaliserTelephone } from "./clients.js";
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
