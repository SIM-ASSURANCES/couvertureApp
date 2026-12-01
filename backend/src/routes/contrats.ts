import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../util.js";
import { htmlToPdf } from "../services/pdf.js";
import { prisma } from "../db.js";
import { mapperSouscriptionGenerique } from "../services/contratGenerique.js";
import { numeroPoliceIncendieSynthetique } from "../services/notify.js";
import { dureeContratOrangeAffichee } from "../services/partnerOrangeProducts.js";
import {
  chargerContratDommagesVerifie,
  chargerContratImfVerifie,
  type TypeDommages,
  type TypeImf,
} from "../services/contratsVerifies.js";
import {
  renderContratIncendie,
  renderContratAccident,
  renderContratRelaxVoyage,
  renderContratRelaxMotoAuto,
  renderContratRelaxAccidentsGenerale,
  renderContratSecurpro,
  renderContratSecurhome,
  renderContratSecurMoto,
  renderContratSecurhomeIncendie,
  renderContratAssuranceSante,
  renderContratSecurecolte,
  renderContratSecurstock,
  renderContratCoupsdurs,
  renderContratDeces,
} from "../services/contractHtml.js";
import { COMPOSITION_SANTE, PRODUITS_SANTE, estProduitSante, lireFicheSante, personneAssureeSanteSchema } from "../services/assurancesSante.js";

export const contratsRouter = Router();

// OBLIGATOIRE pour TOUS les types (audit sécurité 2026-10-05). Introduit
// facultatif le 2026-09-11, ce champ ne protégeait en réalité que les
// appelants honnêtes : l'endpoint est public, et il suffisait d'omettre
// `souscriptionId` pour que le serveur fasse confiance à `data` et produise un
// PDF "officiel" (logo, signature de la compagnie, n° de police) avec des
// montants et une identité inventés — soit une fausse attestation d'assurance.
// Désormais TOUTES les données affichées sont relues en base (voir
// chargerDonneesVerifieesServeur) et remplacent ENTIÈREMENT celles de
// l'appelant ; `data` n'est plus qu'une forme à valider, jamais une source.
const souscriptionIdSchema = z.string().min(8).max(60);

// Champs texte libres : bornés pour éviter qu'un payload abusif ne fasse
// gonfler le temps de rendu Chromium (endpoint accessible sans authentification,
// utilisé juste après une souscription publique).
const texte = (max = 200) => z.string().max(max);
const texteOpt = (max = 200) => texte(max).nullish();
const montant = z.number().finite().min(0).max(1_000_000_000);
// Regex stricte (et non startsWith, qui ne borne que le début de la chaîne) :
// tout le reste de la valeur doit être du base64 valide, aucun caractère
// permettant de sortir de l'attribut src="" (guillemet, chevron) ne peut s'y glisser.
const dataUrlSignature = z
  .string()
  .max(500_000)
  .regex(/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+=*$/, "Signature invalide")
  .nullish();

const ligneGarantieSchema = z.object({
  garantie: texte(200),
  capital: montant.optional(),
  prime: montant,
});

const incendieSchema = z.object({
  type: z.literal("incendie"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    partenaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    refFacture: texteOpt(120),
    ville: texteOpt(120),
    commune: texteOpt(120),
    quartier: texteOpt(120),
    numeroMaison: texteOpt(60),
    montant,
    capitalGaranti: montant,
    signature: dataUrlSignature,
  }),
});

const accidentSchema = z.object({
  type: z.literal("accident"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    partenaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    dateNaissance: texteOpt(40),
    montant,
    capitalGaranti: montant,
    signature: dataUrlSignature,
  }),
});

// RelaxAccidents Frais Médicaux — mêmes champs qu'Accident (dont il reprend
// les données lors de la refonte Assurances Accidents/Dommages), le contrat
// affiche déjà "RELAXACCIDENTS" : on réutilise renderContratAccident tel quel.
const relaxaccidentsFraisMedicauxSchema = z.object({
  type: z.literal("relaxaccidents_fraismedicaux"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    partenaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    dateNaissance: texteOpt(40),
    profession: texteOpt(80),
    ville: texteOpt(120),
    commune: texteOpt(120),
    beneficiaire: z.object({ nom: texte(120), telephone: texte(40) }).nullish(),
    montant,
    capitalGaranti: montant,
    signature: dataUrlSignature,
    // Capital Décès inclus dans la formule (depuis le 2026-10-30, voir routes/public.ts).
    capitalDeces: montant.nullish(),
    // Ancienne option Décès facultative (souscriptions d'avant le 2026-10-30), durée propre.
    optionDeces: z
      .object({ capital: montant, prime: montant, dureeMois: z.number().int().positive().max(24) })
      .nullish(),
  }),
});

// RelaxMoto / RelaxAuto — abonnements reconductibles, d'où le cycle en plus
// des champs communs aux produits Accidents (voir renderContratRelaxMotoAuto).
const relaxMotoAutoSchema = z.object({
  type: z.literal("relaxmoto_relaxauto"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    partenaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    dateNaissance: texteOpt(40),
    montant,
    capitalGaranti: montant,
    produitLibelle: texte(120),
    cycleFacturation: z.enum(["mensuel", "annuel"]).nullish(),
    signature: dataUrlSignature,
  }),
});

const relaxvoyageSchema = z.object({
  type: z.literal("relaxvoyage"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    partenaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    dateNaissance: texteOpt(40),
    compagnie: texteOpt(120),
    lieuDepart: texteOpt(120),
    lieuArrivee: texteOpt(120),
    numeroTicket: texteOpt(60),
    dateDepart: texteOpt(40),
    numeroPersonneContact: texteOpt(40),
    montant,
    capitalGaranti: montant,
    fraisSante: montant.nullish(),
    bagages: texteOpt(120),
    beneficiaire: z.object({ nom: texte(120), telephone: texte(40) }).nullish(),
    signature: dataUrlSignature,
  }),
});

const relaxaccidentsGeneraleSchema = z.object({
  type: z.literal("relaxaccidents_generale"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    partenaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    dateNaissance: texteOpt(40),
    montant,
    primeHT: montant.nullish(),
    accessoires: montant.nullish(),
    taxes: montant.nullish(),
    classe: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    cnpsDeclare: z.boolean(),
    cycle: z.enum(["annuel", "mensuel"]).nullish(),
    signature: dataUrlSignature,
  }),
});

const securproSchema = z.object({
  type: z.literal("securpro"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    intermediaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    dateSouscription: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    typePiece: texteOpt(40),
    numeroPiece: texteOpt(60),
    ville: texteOpt(120),
    communeQuartier: texteOpt(120),
    classeLabel: texte(300),
    statutOccupation: z.enum(["proprietaire", "locataire"]),
    valeurBatimentOuLoyer: montant,
    contenu: montant,
    dansMarche: z.boolean(),
    lignes: z.array(ligneGarantieSchema).max(30),
    primeNetteHT: montant,
    accessoires: montant,
    taxes: montant,
    primeTTC: montant,
    signature: dataUrlSignature,
  }),
});

// SecurPro (Assurances Dommages) réutilise exactement le même contrat que le
// SecurPro IMF (même moteur de calcul, voir routes/public.ts), avec deux
// champs en plus propres à la distribution QR partenaire.
const securproDommagesSchema = z.object({
  type: z.literal("securpro_dommages"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    intermediaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    dateSouscription: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    nomCommercial: texteOpt(200),
    referenceCIE: texteOpt(120),
    telephone: texte(40),
    typePiece: texteOpt(40),
    numeroPiece: texteOpt(60),
    ville: texteOpt(120),
    communeQuartier: texteOpt(120),
    classeLabel: texte(300),
    statutOccupation: z.enum(["proprietaire", "locataire"]),
    valeurBatimentOuLoyer: montant,
    contenu: montant,
    dansMarche: z.boolean(),
    lignes: z.array(ligneGarantieSchema).max(30),
    primeNetteHT: montant,
    accessoires: montant,
    taxes: montant,
    primeTTC: montant,
    signature: dataUrlSignature,
  }),
});

const securhomeDommagesSchema = z.object({
  type: z.literal("securhome_dommages"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    partenaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    ville: texteOpt(120),
    communeQuartier: texteOpt(120),
    referenceCIE: texteOpt(120),
    nombrePieces: z.number().int().min(0).nullish(),
    statutOccupation: z.enum(["proprietaire", "locataire"]),
    valeurBatimentOuLoyer: montant,
    contenu: montant,
    lignes: z.array(ligneGarantieSchema).max(30),
    primeNetteHT: montant,
    accessoires: montant,
    taxes: montant,
    primeTTC: montant,
    signature: dataUrlSignature,
  }),
});

// SecurMoto (2026-09-17) — assurance dommages moto, prime calculée à partir
// de la valeur déclarée (voir services/securMoto.ts), même principe que
// securhomeDommagesSchema ci-dessus mais un seul bien (pas de lignes de garantie).
const securMotoSchema = z.object({
  type: z.literal("securmoto"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    partenaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    valeurMoto: montant,
    ageMoto: z.enum(["NEUVE", "1 AN", "2 ANS"]),
    capitalGaranti: montant,
    primeNetteHT: montant,
    accessoires: montant,
    taxes: montant,
    primeTTC: montant,
    signature: dataUrlSignature,
  }),
});

// SecurHome (2026-09-03) — distinct de securhomeDommagesSchema ci-dessus :
// tarif fixe selon le nombre de pièces, pas de devis calculé.
const securhomeIncendieSchema = z.object({
  type: z.literal("securhome_incendie"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    partenaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    nombrePieces: z.number().int().positive().max(100),
    statutOccupation: z.enum(["proprietaire", "locataire"]).nullable().optional(),
    typeConstruction: texteOpt(40),
    referenceCIE: texteOpt(120),
    referenceSODECI: texteOpt(120),
    lieuHabitation: texteOpt(200),
    montant,
    capitalGaranti: montant,
    signature: dataUrlSignature,
  }),
});

// Assurances Santé (Solo, Duo, Famille). Né après la relecture serveur
// systématique : tout ce qu'affiche le PDF vient de la base (voir
// chargerDonneesVerifieesServeur), l'appelant n'envoie donc que le numéro de
// police — les autres champs n'existent ici que pour typer `data`.
const assuranceSanteSchema = z.object({
  type: z.literal("assurance_sante"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    partenaire: texte(200).default(""),
    dateDebut: texte(40).default(""),
    dateFin: texte(40).default(""),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40).default(""),
    dateNaissance: texteOpt(40),
    profession: texteOpt(120),
    lieuResidence: texteOpt(200),
    produitLibelle: texte(60).default(""),
    description: texte(120).default(""),
    tauxPriseEnCharge: z.number().min(0).max(100).default(0),
    montant: montant.default(0),
    personnesAssurees: z.array(personneAssureeSanteSchema).max(4).default([]),
    signature: dataUrlSignature,
  }),
});

const securstockSchema = z.object({
  type: z.literal("securstock"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    intermediaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    dateSouscription: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    typePiece: texteOpt(40),
    numeroPiece: texteOpt(60),
    ville: texteOpt(120),
    communeQuartier: texteOpt(120),
    classeLabel: texte(300),
    localisationLabel: texte(200),
    montantStock: montant,
    capitalRetenu: montant,
    lignes: z.array(ligneGarantieSchema).max(30),
    primeNetteHT: montant,
    accessoires: montant,
    taxes: montant,
    primeTTC: montant,
    signature: dataUrlSignature,
  }),
});

const securecolteSchema = z.object({
  type: z.literal("securecolte"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    intermediaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    dateSouscription: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    typePiece: texteOpt(40),
    numeroPiece: texteOpt(60),
    ville: texteOpt(120),
    communeQuartier: texteOpt(120),
    montantPack: montant,
    valeurPackage: montant.nullish(),
    superficieHa: z.number().finite().min(0).max(1_000_000).nullish(),
    capitaux: z.array(z.object({ label: texte(120), montant })).max(10).optional(),
    signature: dataUrlSignature,
  }),
});

const santeCoupsdursSchema = z.object({
  taille: z.number().finite().min(0).max(300).optional(),
  poids: z.number().finite().min(0).max(500).optional(),
  fumeur: z.boolean().optional(),
  cigarettesParJour: z.number().finite().min(0).max(200).optional(),
  sportif: z.boolean().optional(),
  sportifNiveau: z.enum(["amateur", "professionnel"]).optional(),
  infirmite: z.boolean().optional(),
  infirmiteTaux: texte(60).optional(),
  infirmiteNature: texte(200).optional(),
  maladieRecente: z.boolean().optional(),
  maladieRecentePrecisions: texte(500).optional(),
  touxFievre: z.boolean().optional(),
  diarrheeFrequente: z.boolean().optional(),
  transfusion: z.boolean().optional(),
  enceinte: z.boolean().optional(),
  affections: z.array(texte(60)).max(30).optional(),
  affectionsPrecisions: texte(500).optional(),
});

const coupsdursSchema = z.object({
  type: z.literal("coupsdurs"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    intermediaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    dateSouscription: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    typePiece: texteOpt(40),
    numeroPiece: texteOpt(60),
    ville: texteOpt(120),
    communeQuartier: texteOpt(120),
    lignes: z
      .array(
        z.object({
          cle: texte(60),
          garantieLabel: texte(200),
          capital: montant,
          prime: montant,
        })
      )
      .max(10),
    primeTTC: montant,
    sante: santeCoupsdursSchema.nullish(),
    beneficiaires: z
      .array(
        z.object({
          nom: texte(120),
          contact: texte(60),
          lien: texte(60),
          pourcentage: z.number().finite().min(0).max(100),
        })
      )
      .max(20)
      .nullish(),
    signature: dataUrlSignature,
  }),
});

const decesSchema = z.object({
  type: z.literal("deces"),
  souscriptionId: souscriptionIdSchema,
  data: z.object({
    numeroPolice: texte(60),
    intermediaire: texte(200),
    dateDebut: texte(40),
    dateFin: texte(40),
    dateSouscription: texte(40),
    nom: texteOpt(120),
    prenom: texteOpt(120),
    telephone: texte(40),
    typePiece: texteOpt(40),
    numeroPiece: texteOpt(60),
    ville: texteOpt(120),
    communeQuartier: texteOpt(120),
    capitalGaranti: montant,
    primeTTC: montant,
    beneficiaires: z
      .array(
        z.object({
          nom: texte(120),
          contact: texte(60),
          lien: texte(60),
          pourcentage: z.number().finite().min(0).max(100),
        })
      )
      .max(20)
      .nullish(),
    signature: dataUrlSignature,
  }),
});

const bodySchema = z.discriminatedUnion("type", [
  incendieSchema,
  accidentSchema,
  relaxaccidentsFraisMedicauxSchema,
  relaxMotoAutoSchema,
  relaxvoyageSchema,
  relaxaccidentsGeneraleSchema,
  securproSchema,
  securproDommagesSchema,
  securhomeDommagesSchema,
  securMotoSchema,
  securhomeIncendieSchema,
  assuranceSanteSchema,
  securstockSchema,
  securecolteSchema,
  coupsdursSchema,
  decesSchema,
]);

type TypeAvecVerification =
  | "incendie"
  | "accident"
  | "relaxaccidents_fraismedicaux"
  | "relaxmoto_relaxauto"
  | "relaxvoyage"
  | "relaxaccidents_generale"
  | "securhome_incendie"
  | "assurance_sante";

// Codes Produit (modèle générique) acceptés pour chaque type de contrat
// vérifiable — rejette un id qui existe mais correspond à un AUTRE produit
// que celui annoncé (ex. id RelaxVoyage envoyé avec type "relaxmoto_relaxauto").
const CODES_PRODUIT_PAR_TYPE: Partial<Record<TypeAvecVerification, string[]>> = {
  relaxaccidents_fraismedicaux: [
    "relaxaccidents_fraismedicaux",
    "relaxaccidents_fraismedicaux_livreurs",
    "orange_accidents_frais_medicaux",
  ],
  relaxmoto_relaxauto: ["relaxmoto", "relaxauto"],
  relaxvoyage: ["relaxvoyage", "orange_voyage"],
  relaxaccidents_generale: ["relaxaccidents"],
  securhome_incendie: ["securhome", "orange_incendie_habitation"],
  assurance_sante: [...PRODUITS_SANTE],
};

/**
 * Relit en base la vérité serveur pour un type de contrat dont le modèle est
 * simple à relire intégralement (direct ou générique, voir commentaire sur
 * souscriptionIdSchema plus haut) — retourne `null` si la souscription
 * n'existe pas, n'est pas confirmée, ou ne correspond pas au produit annoncé
 * par `type`. Le résultat REMPLACE entièrement les champs correspondants de
 * `data` (voir appelant) : rien de ce qu'envoie le client n'est conservé
 * pour ces champs quand un `souscriptionId` est fourni.
 */
async function chargerDonneesVerifieesServeur(
  type: TypeAvecVerification,
  souscriptionId: string
): Promise<Record<string, unknown> | null> {
  if (type === "incendie") {
    const s = await prisma.souscriptionIncendie.findUnique({
      where: { id: souscriptionId },
      include: { partenaire: { select: { nomCommerce: true } } },
    });
    if (!s || s.statut !== "complet") return null;
    const debut = s.dateDebut ?? s.createdAt;
    const fin =
      s.dateFin ??
      (() => {
        const d = new Date(debut);
        d.setMonth(d.getMonth() + 3);
        return d;
      })();
    return {
      numeroPolice: numeroPoliceIncendieSynthetique(s.id, debut),
      partenaire: s.partenaire.nomCommerce,
      dateDebut: debut.toISOString(),
      dateFin: fin.toISOString(),
      nom: s.nom,
      prenom: s.prenom,
      telephone: s.telephone,
      refFacture: s.refFacture,
      ville: s.ville,
      commune: s.commune,
      quartier: s.quartier,
      numeroMaison: s.numeroMaison,
      montant: s.montantPrime,
      capitalGaranti: s.capitalGaranti,
      signature: s.signature,
    };
  }

  if (type === "accident") {
    const s = await prisma.souscriptionAccident.findUnique({
      where: { id: souscriptionId },
      include: { partenaire: { select: { nomCommerce: true } } },
    });
    if (!s || s.waveStatut !== "confirme") return null;
    return {
      numeroPolice: s.numeroPolice ?? "",
      partenaire: s.partenaire.nomCommerce,
      dateDebut: (s.dateDebut ?? s.createdAt).toISOString(),
      dateFin: (s.dateFin ?? s.createdAt).toISOString(),
      nom: s.nom,
      prenom: s.prenom,
      telephone: s.telephone,
      dateNaissance: s.dateNaissance ? s.dateNaissance.toISOString() : null,
      montant: s.montantPrime,
      capitalGaranti: s.capitalGaranti,
      signature: s.signature,
      optionDeces: null,
    };
  }

  // Modèle générique (Souscription) — RelaxAccidents FM/générale, RelaxMoto/Auto, RelaxVoyage, SecurHome (incendie).
  const s = await prisma.souscription.findUnique({
    where: { id: souscriptionId },
    include: {
      partenaire: { select: { nomCommerce: true, nomResponsable: true, localisation: true } },
      produit: { select: { code: true, libelle: true } },
    },
  });
  if (!s || s.waveStatut !== "confirme") return null;
  if (!CODES_PRODUIT_PAR_TYPE[type]?.includes(s.produit.code)) return null;
  const d = await mapperSouscriptionGenerique(s);
  const dateDebut = d.dateDebut ? d.dateDebut.toISOString() : "";
  const dateFin = d.dateFin ? d.dateFin.toISOString() : "";
  const dateNaissance = d.dateNaissance ? d.dateNaissance.toISOString() : null;

  if (type === "relaxaccidents_fraismedicaux") {
    return {
      numeroPolice: d.numeroPolice ?? "",
      partenaire: d.partenaire,
      dateDebut,
      dateFin,
      nom: d.nom,
      prenom: d.prenom,
      telephone: d.telephone,
      dateNaissance,
      montant: d.montant,
      capitalGaranti: d.capitalGaranti,
      signature: d.signature,
      capitalDeces: d.capitalDeces,
      optionDeces: d.optionDeces,
      beneficiaire: d.beneficiaire,
      // Présentation propre au produit Orange (titre, profession, moyen de paiement).
      orange: s.produit.code === "orange_accidents_frais_medicaux",
      dureeContrat: dureeContratOrangeAffichee(
        s.produit.code,
        (s.donneesSpecifiques as { profession?: unknown } | null)?.profession
      ),
      profession: d.profession,
      ville: d.ville,
      commune: d.communeQuartier,
    };
  }
  if (type === "relaxmoto_relaxauto") {
    return {
      numeroPolice: d.numeroPolice ?? "",
      partenaire: d.partenaire,
      dateDebut,
      dateFin,
      nom: d.nom,
      prenom: d.prenom,
      telephone: d.telephone,
      dateNaissance,
      montant: d.montant,
      capitalGaranti: d.capitalGaranti,
      produitLibelle: d.produitLibelle,
      cycleFacturation: s.cycleFacturation,
      signature: d.signature,
      beneficiaire: d.beneficiaire,
    };
  }
  if (type === "relaxvoyage") {
    return {
      orange: s.produit.code === "orange_voyage", // titre « ASSURANCE VOYAGE »
      dureeContrat: dureeContratOrangeAffichee(s.produit.code),
      numeroPolice: d.numeroPolice ?? "",
      partenaire: d.partenaire,
      dateDebut,
      dateFin,
      nom: d.nom,
      prenom: d.prenom,
      telephone: d.telephone,
      dateNaissance,
      compagnie: d.compagnie,
      lieuDepart: d.lieuDepart,
      lieuArrivee: d.lieuArrivee,
      numeroTicket: d.numeroTicket,
      dateDepart: d.dateDepart,
      numeroPersonneContact: d.numeroPersonneContact,
      montant: d.montant,
      capitalGaranti: d.capitalGaranti,
      fraisSante: d.fraisSante,
      bagages: d.bagages,
      signature: d.signature,
      beneficiaire: d.beneficiaire,
    };
  }
  if (type === "relaxaccidents_generale") {
    return {
      numeroPolice: d.numeroPolice ?? "",
      partenaire: d.partenaire,
      dateDebut,
      dateFin,
      nom: d.nom,
      prenom: d.prenom,
      telephone: d.telephone,
      dateNaissance,
      montant: d.montant,
      primeHT: d.primeHT,
      accessoires: d.fg,
      taxes: d.taxes,
      classe: d.classe,
      cnpsDeclare: d.cnpsDeclare,
      cycle: d.cycle,
      signature: d.signature,
      beneficiaire: d.beneficiaire,
    };
  }
  if (type === "assurance_sante") {
    // CODES_PRODUIT_PAR_TYPE a déjà écarté tout autre produit ; un contrat
    // Santé sans taux de prise en charge serait un contrat sans garantie.
    if (!estProduitSante(s.produit.code) || d.tauxPriseEnCharge == null) return null;
    // De la fiche de l'assuré principal, seules la profession et la résidence
    // vont au contrat — jamais ses données de santé (poids, tension…).
    const fiche = lireFicheSante(s.donneesSpecifiques);
    return {
      numeroPolice: d.numeroPolice ?? "",
      partenaire: d.partenaire,
      dateDebut,
      dateFin,
      nom: d.nom,
      prenom: d.prenom,
      telephone: d.telephone,
      dateNaissance,
      profession: fiche?.profession ?? null,
      lieuResidence: fiche?.lieuResidence ?? null,
      // Nom court : le gabarit écrit déjà « ASSURANCE SANTÉ » devant.
      produitLibelle: COMPOSITION_SANTE[s.produit.code].libelle,
      description: COMPOSITION_SANTE[s.produit.code].description,
      tauxPriseEnCharge: d.tauxPriseEnCharge,
      montant: d.montant,
      personnesAssurees: d.personnesAssurees,
      signature: d.signature,
    };
  }
  // securhome_incendie
  return {
    numeroPolice: d.numeroPolice ?? "",
    partenaire: d.partenaire,
    dateDebut,
    dateFin,
    nom: d.nom,
    prenom: d.prenom,
    telephone: d.telephone,
    nombrePieces: d.nombrePieces,
    statutOccupation: d.statutOccupation,
    orange: s.produit.code === "orange_incendie_habitation",
    dureeContrat: dureeContratOrangeAffichee(s.produit.code),
    typeConstruction: d.typeConstruction,
    // Orange : une seule référence « CIE/SODECI » (les ventes d'avant la fusion en avaient deux, réunies ici).
    ...(s.produit.code === "orange_incendie_habitation"
      ? { referenceCIE: [d.refFacture, d.refSodeci].filter(Boolean).join(" / ") || null, referenceSODECI: null }
      : { referenceCIE: d.refFacture, referenceSODECI: d.refSodeci }),
    // Contient déjà ville, commune et quartier pour le produit Orange.
    lieuHabitation: d.lieuHabitation,
    montant: d.montant,
    capitalGaranti: d.capitalGaranti,
    // Périodicité choisie à la souscription (depuis le 2026-10-16) ; absente des
    // contrats plus anciens.
    ...((s.donneesSpecifiques as { cycle?: unknown } | null)?.cycle === "mensuel" ||
    (s.donneesSpecifiques as { cycle?: unknown } | null)?.cycle === "annuel"
      ? { periodicite: (s.donneesSpecifiques as { cycle: "annuel" | "mensuel" }).cycle }
      : {}),
    signature: d.signature,
  };
}

type TypeContrat = z.infer<typeof bodySchema>["type"];

/**
 * Point d'entrée UNIQUE de la relecture serveur, pour les 15 types : il ne
 * doit exister aucun type dont les données puissent venir de l'appelant.
 * Ajouter un type de contrat sans l'ajouter ici est une erreur de compilation
 * (le `default` ne reçoit que les types déjà traités par
 * chargerDonneesVerifieesServeur).
 */
async function chargerDonneesVerifiees(type: TypeContrat, souscriptionId: string): Promise<object | null> {
  switch (type) {
    case "securpro_dommages":
    case "securhome_dommages":
    case "securmoto":
      return chargerContratDommagesVerifie(type satisfies TypeDommages, souscriptionId);
    case "securpro":
    case "securstock":
    case "securecolte":
    case "coupsdurs":
    case "deces":
      return chargerContratImfVerifie(type satisfies TypeImf, souscriptionId);
    default:
      return chargerDonneesVerifieesServeur(type, souscriptionId);
  }
}

/** Contrats des institutions de microfinance : pas de partenaire/agent de distribution, donc pas d'identifiant. */
const TYPES_SANS_IDENTIFIANT_INTERMEDIAIRE: readonly string[] = ["securpro", "securstock", "securecolte", "coupsdurs", "deces"];

/**
 * Identifiant de l'intermédiaire qui a vendu le contrat (ex. 1.0001, ou
 * 1.0001.01 si c'est un sous-agent qui l'a vendu — plus précis que celui de son
 * partenaire). `null` si le vendeur n'a pas (encore) d'identifiant. Relu en
 * base à partir de `souscriptionId`, comme tout le reste du contrat.
 */
async function identifiantIntermediaire(type: TypeContrat, souscriptionId: string): Promise<string | null> {
  if (TYPES_SANS_IDENTIFIANT_INTERMEDIAIRE.includes(type)) return null;
  const select = { partenaire: { select: { identifiant: true } }, agentDistribution: { select: { identifiant: true } } } as const;
  const s =
    type === "incendie"
      ? await prisma.souscriptionIncendie.findUnique({ where: { id: souscriptionId }, select })
      : type === "accident"
      ? await prisma.souscriptionAccident.findUnique({ where: { id: souscriptionId }, select })
      : await prisma.souscription.findUnique({ where: { id: souscriptionId }, select });
  return s?.agentDistribution?.identifiant ?? s?.partenaire.identifiant ?? null;
}

/**
 * Type de contrat d'un produit du modèle générique (`Souscription`) — `null` pour un produit sans
 * contrat générique. Même correspondance que CODES_PRODUIT_PAR_TYPE et que le frontend.
 */
export function typeContratDuProduit(code: string): TypeContrat | null {
  if (code === "relaxmoto" || code === "relaxauto") return "relaxmoto_relaxauto";
  if (code === "relaxaccidents_fraismedicaux" || code === "relaxaccidents_fraismedicaux_livreurs") return "relaxaccidents_fraismedicaux";
  if (code === "orange_accidents_frais_medicaux") return "relaxaccidents_fraismedicaux";
  if (code === "relaxvoyage" || code === "orange_voyage") return "relaxvoyage";
  if (code === "relaxaccidents") return "relaxaccidents_generale";
  if (code === "securhome" || code === "orange_incendie_habitation") return "securhome_incendie";
  if (code === "securhome_dommages" || code === "securpro_dommages" || code === "securmoto") return code;
  if (estProduitSante(code)) return "assurance_sante";
  return null;
}

/**
 * Contrat PDF d'une souscription, construit UNIQUEMENT à partir de la base (`type` + `souscriptionId`) :
 * utilisé par `POST /contrats/pdf` (admin, client, retour de paiement) et par l'API partenaire
 * (`GET /api/partner/v1/souscriptions/:id/contrat.pdf`). `null` si la souscription n'existe pas, n'est
 * pas confirmée ou ne correspond pas au type annoncé.
 */
export async function genererPdfContrat(
  type: TypeContrat,
  souscriptionId: string
): Promise<{ pdf: Buffer; nomFichier: string } | null> {
  // Audit sécurité 2026-10-05 : relecture en base SYSTÉMATIQUE, pour tous les types — le PDF ne peut
  // afficher que ce qui existe réellement en base.
  const verite = await chargerDonneesVerifiees(type, souscriptionId);
  if (!verite) return null;
  // Les données relues remplacent intégralement le contenu : la forme typée par le schéma ne sert
  // qu'à aiguiller le gabarit (même principe que la route historique qui écrasait `body.data`).
  const body = { type, souscriptionId, data: { ...verite } } as z.infer<typeof bodySchema>;

  // L'identifiant de l'intermédiaire figure sur la ligne « Intermédiaire » du
  // contrat (ex. « Cabinet Koffi (N° 1.0001) »). Ajouté ici, une seule fois,
  // plutôt que dans les 13 gabarits : ils impriment tous `partenaire` ou
  // `intermediaire` tels quels.
  const idIntermediaire = await identifiantIntermediaire(body.type, body.souscriptionId);
  if (idIntermediaire) {
    const cible = body.data as Record<string, unknown>;
    for (const cle of ["partenaire", "intermediaire"]) {
      if (typeof cible[cle] === "string" && cible[cle]) cible[cle] = `${cible[cle]} (N° ${idIntermediaire})`;
    }
  }

  let html: string;
  switch (body.type) {
    case "incendie":
      html = await renderContratIncendie(body.data);
      break;
    case "accident":
      html = await renderContratAccident(body.data);
      break;
    case "relaxaccidents_fraismedicaux":
      html = await renderContratAccident(body.data);
      break;
    case "relaxmoto_relaxauto":
      html = await renderContratRelaxMotoAuto(body.data);
      break;
    case "relaxvoyage":
      html = await renderContratRelaxVoyage(body.data);
      break;
    case "relaxaccidents_generale":
      html = await renderContratRelaxAccidentsGenerale(body.data);
      break;
    case "securpro":
      html = await renderContratSecurpro(body.data);
      break;
    case "securpro_dommages":
      // Produit Assurances Dommages : pas de logo RCMEC (réservé aux contrats IMF).
      html = await renderContratSecurpro(body.data, false);
      break;
    case "securhome_dommages":
      html = await renderContratSecurhome(body.data);
      break;
    case "securmoto":
      html = await renderContratSecurMoto(body.data);
      break;
    case "securhome_incendie":
      html = await renderContratSecurhomeIncendie(body.data);
      break;
    case "assurance_sante":
      html = await renderContratAssuranceSante(body.data);
      break;
    case "securstock":
      html = await renderContratSecurstock(body.data);
      break;
    case "securecolte":
      html = await renderContratSecurecolte(body.data);
      break;
    case "coupsdurs":
      html = await renderContratCoupsdurs(body.data);
      break;
    case "deces":
      html = await renderContratDeces(body.data);
      break;
  }

  const pdf = await htmlToPdf(html);
  const numeroPolice = String(body.data.numeroPolice ?? "").replace(/[^a-zA-Z0-9-_]+/g, "-") || "contrat";
  return { pdf, nomFichier: `contrat-${numeroPolice}.pdf` };
}

/** Génération PDF des contrats — rendu serveur (texte réel, pas une image). */
contratsRouter.post(
  "/pdf",
  asyncHandler(async (req, res) => {
    // Clients d'avant le 2026-10-05 (onglet resté ouvert, PWA en cache, APK
    // non reconstruit) n'envoyaient pas `souscriptionId` pour les produits à
    // devis calculé : message explicite plutôt qu'un "Données invalides" opaque.
    if (typeof (req.body as { souscriptionId?: unknown } | undefined)?.souscriptionId !== "string") {
      return res.status(400).json({
        error: "Mise à jour requise : rechargez ou mettez à jour l'application, puis réessayez de télécharger le contrat.",
      });
    }
    // Le corps est encore validé (type connu, forme attendue) ; son contenu `data` est ensuite ignoré.
    const body = bodySchema.parse(req.body);
    const resultat = await genererPdfContrat(body.type, body.souscriptionId);
    if (!resultat) {
      return res.status(404).json({ error: "Souscription introuvable, non confirmée, ou pas encore synchronisée." });
    }
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${resultat.nomFichier}"`);
    res.send(resultat.pdf);
  })
);
