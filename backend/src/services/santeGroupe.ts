// Assurance Santé de groupe (2026-12-11) : demande d'une entité — entreprise, association ou
// groupement. Champs demandés par l'utilisateur, dans son ordre : type d'entité, nom, domaine
// d'activité, formule souhaitée (70 % / 80 %), déjà assurée ? (si oui : statistiques de la couverture
// antérieure), e-mail et contact, effectif souhaité (familles et solos), questionnaire santé
// (téléchargeable vierge, et dépôt facultatif des questionnaires remplis).
//
// Pas de prime calculée ni de paiement : la demande est étudiée par SIM Assurances, qui recontacte
// l'entité. Page publique : frontend/src/pages/public/SanteEntreprise.tsx ; admin : Demandes Santé.

import { z } from "zod";

export const TYPES_ENTITE = ["entreprise", "association", "groupement"] as const;
export type TypeEntite = (typeof TYPES_ENTITE)[number];

export const LIBELLES_TYPE_ENTITE: Record<TypeEntite, string> = {
  entreprise: "Entreprise",
  association: "Association",
  groupement: "Groupement",
};

export const CATEGORIES_FICHIER_GROUPE = ["statistiques", "questionnaire"] as const;
export type CategorieFichierGroupe = (typeof CATEGORIES_FICHIER_GROUPE)[number];

/** Statistiques (souvent Excel ou PDF) et questionnaires remplis (PDF, photos, Word). */
const TYPES_MIME = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;

// ~3 Mo par fichier une fois décodé, 6 fichiers au plus : reste sous la limite de 15 Mo du corps JSON.
const MAX_CARACTERES_FICHIER = 4_000_000;
export const MAX_FICHIERS_GROUPE = 6;

const fichierSchema = z
  .object({
    categorie: z.enum(CATEGORIES_FICHIER_GROUPE),
    nom: z.string().trim().min(1).max(160),
    url: z.string().max(MAX_CARACTERES_FICHIER, "Fichier trop volumineux (3 Mo au plus)."),
  })
  .transform((f, ctx) => {
    const m = /^data:([a-z0-9.+/-]+);base64,[A-Za-z0-9+/]+=*$/.exec(f.url);
    if (!m || !(TYPES_MIME as readonly string[]).includes(m[1])) {
      ctx.addIssue({ code: "custom", message: `Format non accepté pour « ${f.nom} » (PDF, image, Excel ou Word).` });
      return z.NEVER;
    }
    return { ...f, type: m[1] };
  });

export const demandeSanteGroupeSchema = z
  .object({
    qrToken: z.string().trim().max(120).optional(),
    typeEntite: z.enum(TYPES_ENTITE),
    nomEntite: z.string().trim().min(2, "Nom de l'entité requis.").max(160),
    domaineActivite: z.string().trim().min(2, "Domaine d'activité requis.").max(160),
    tauxPriseEnCharge: z
      .number({ invalid_type_error: "Choisissez la formule souhaitée (70 % ou 80 %)." })
      .refine((t): t is 70 | 80 => t === 70 || t === 80, "Formule souhaitée : 70 % ou 80 %."),
    dejaAssuree: z.boolean(),
    assureurPrecedent: z.string().trim().max(160).optional(),
    statistiquesAnterieures: z.string().trim().max(3000).optional(),
    email: z.string().trim().email("Adresse e-mail invalide.").max(160),
    telephone: z.string().trim().min(8, "Numéro de téléphone invalide.").max(30),
    nombreFamilles: z.number().int().min(0).max(100_000),
    nombreSolos: z.number().int().min(0).max(100_000),
    fichiers: z.array(fichierSchema).max(MAX_FICHIERS_GROUPE, `${MAX_FICHIERS_GROUPE} fichiers au plus.`).default([]),
  })
  .superRefine((d, ctx) => {
    if (d.nombreFamilles + d.nombreSolos < 1) {
      ctx.addIssue({ code: "custom", path: ["nombreFamilles"], message: "Indiquez l'effectif souhaité (au moins une famille ou un solo)." });
    }
    // « Si oui, demander les statistiques de la couverture antérieure » : texte ou fichier.
    if (d.dejaAssuree && !d.statistiquesAnterieures && !d.fichiers.some((f) => f.categorie === "statistiques")) {
      ctx.addIssue({
        code: "custom",
        path: ["statistiquesAnterieures"],
        message: "L'entité était déjà assurée : joignez ou décrivez les statistiques de la couverture antérieure.",
      });
    }
  });

export type DemandeSanteGroupeSaisie = z.infer<typeof demandeSanteGroupeSchema>;

export type FichierGroupe = { categorie: CategorieFichierGroupe; nom: string; type: string; url: string };

/** Fichiers stockés (JSON), relus sans confiance : entrées mal formées ignorées. */
export function lireFichiersGroupe(valeur: unknown): FichierGroupe[] {
  if (!Array.isArray(valeur)) return [];
  return valeur.filter(
    (f): f is FichierGroupe =>
      !!f && typeof f === "object" && typeof f.nom === "string" && typeof f.url === "string" && typeof f.type === "string"
  );
}

export function messageDemandeSanteGroupeRecue(nomEntite: string): string {
  return `SIM Assurances : votre demande d'assurance santé de groupe pour ${nomEntite.slice(0, 60)} a bien été reçue. Un conseiller vous contactera rapidement.`;
}
