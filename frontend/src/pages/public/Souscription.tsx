import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams, useNavigate } from "react-router-dom";

import { API_BASE } from "../../api";
import {
  genererContratAccident,
  genererContratRelaxAccidentsFraisMedicaux,
  genererContratRelaxVoyage,
  genererContratRelaxAccidentsGenerale,
  genererContratSecurproDommages,
  genererContratSecurhome,
  genererContratSecurMoto,
  genererContratSecurhomeIncendie,
  genererContratAssuranceSante,
} from "../../contract";
import {
  AGE_MAX_ASSURE_PRINCIPAL,
  AGE_MIN_ASSURE_PRINCIPAL,
  COMPOSITION_SANTE,
  DELAI_CARTE_PHYSIQUE_JOURS,
  DUREE_CONTRAT_SANTE_MOIS,
  GARANTIES_SANTE,
  GROUPES_SANGUINS,
  SAISIE_FICHE_SANTE_VIDE,
  SAISIE_PERSONNE_SANTE_VIDE,
  SITUATIONS_MATRIMONIALES,
  ageAssurePrincipalValide,
  emailFacultatifValide,
  estProduitSante,
  ficheSanteDepuisSaisie,
  libelleGroupeSanguin,
  libelleSituationMatrimoniale,
  libellesPersonnesSante,
  personnesAssureesSante,
  premiereQuestionManquante,
  tensionArterielleValide,
  type PersonneAssureeSante,
  type ProduitSante,
  type ReponsesSante,
  type RubriqueSante,
  type SaisieFicheSante,
  type SaisiePersonneSante,
} from "../../assurancesSante";
import QuestionnaireSante from "../../components/QuestionnaireSante";
import { telechargerCarte } from "../../carte";
import { telechargerFacture } from "../../facture";
import SignaturePad, { type SignaturePadHandle } from "../../components/SignaturePad";
import PhotoCapture from "../../components/PhotoCapture";
import { entetesJsonClient, getClientToken, getClientUser, getClientProfilIdentite, type ClientProfilIdentite } from "../../clientAuth";
import { BandeauEspaceClient, LienEspaceClient } from "../../components/LienEspaceClient";
import {
  ACTIVITES_RELAXACCIDENTS_GENERALE,
  MOYENS_DEPLACEMENT_RELAXACCIDENTS_GENERALE,
  garantiesRelaxAccidentsGenerale,
  formuleRelaxAccidentsGenerale,
  surchargeMoyenDeplacementRelaxAccidentsGenerale,
  INDEMNITE_JOURNALIERE_RELAXACCIDENTS_GENERALE,
  type Classe,
  type MoyenDeplacementRelaxAccidentsGenerale,
} from "../../relaxAccidentsGenerale";
import { calculerSecurpro, type BaremeClasseSecurpro, type ResultatTarifImf } from "../../offline/tarification";
import { calculerSecurhome, type ResultatSecurhome } from "../../securhomeDommages";
import { calculerSecurMoto, type ResultatSecurMoto, type AgeMoto } from "../../securMoto";
import { DateNaissanceInput } from "../../components/ui";
import { GARANTIES_RELAX_MOTO_AUTO } from "../../garantiesRelaxMotoAuto";
import {
  estProduitDommagesAvecPeriodicite,
  primeMensuelle,
  primeSelonPeriodicite,
  libellePeriodicite,
  type CycleDommages,
} from "../../periodiciteDommages";
const BASE = API_BASE;

/**
 * Choix OBLIGATOIRE de la périodicité de la prime — produits Assurances
 * Dommages (SecurHome, SecurHome+, SecurPro, SecurMoto), décision du
 * 2026-10-16. Les barèmes donnent la prime annuelle ; la prime mensuelle est la
 * prime annuelle ÷ 10. Aucune option n'est présélectionnée : le bouton de
 * souscription reste inactif tant que le client n'a pas choisi.
 */
function ChoixPeriodiciteDommages({
  primeAnnuelle,
  cycle,
  setCycle,
}: {
  primeAnnuelle: number | null;
  cycle: "" | CycleDommages;
  setCycle: (v: CycleDommages) => void;
}) {
  const options: { valeur: CycleDommages; montant: number | null; unite: string; precision: string }[] = [
    {
      valeur: "annuel",
      montant: primeAnnuelle,
      unite: "/ an",
      precision: "Une seule échéance, couverture de 12 mois.",
    },
    {
      valeur: "mensuel",
      montant: primeAnnuelle == null ? null : primeMensuelle(primeAnnuelle),
      unite: "/ mois",
      precision: "Couverture d'un mois, à renouveler chaque mois.",
    },
  ];
  return (
    <FieldRow label="Périodicité de la prime * (à choisir)">
      <div role="radiogroup" aria-label="Périodicité de la prime" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {options.map((o) => {
          const choisi = cycle === o.valeur;
          return (
            <button
              key={o.valeur}
              type="button"
              role="radio"
              aria-checked={choisi}
              onClick={() => setCycle(o.valeur)}
              style={{
                textAlign: "left",
                padding: "12px 14px",
                borderRadius: 12,
                cursor: "pointer",
                border: `2px solid ${choisi ? "var(--sim-primary)" : "var(--border-strong)"}`,
                background: choisi ? "var(--sim-primary-50)" : "#fff",
                display: "flex",
                flexDirection: "column",
                gap: 2,
              }}
            >
              <span style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
                <strong style={{ fontSize: 14 }}>{libellePeriodicite(o.valeur)}</strong>
                <span style={{ fontSize: 17, fontWeight: 800, color: "#004b9c" }}>
                  {o.montant == null ? "—" : fcfa(o.montant)}
                  <span style={{ fontSize: 12, fontWeight: 600, color: "#5b6b80" }}> {o.unite}</span>
                </span>
              </span>
              <span style={{ fontSize: 12, color: "#5b6b80" }}>{o.precision}</span>
            </button>
          );
        })}
      </div>
      {primeAnnuelle == null && (
        <div style={{ fontSize: 12, color: "#5b6b80", marginTop: 6 }}>
          Renseignez les champs ci-dessus pour voir les montants.
        </div>
      )}
      {!cycle && (
        <div style={{ fontSize: 12, color: "#b45309", marginTop: 6 }}>Choisissez annuelle ou mensuelle pour continuer.</div>
      )}
    </FieldRow>
  );
}

/** « Prime TTC mensuelle/annuelle » pour l'écran de succès (le choix vient du devis serveur, sinon de l'état local). */
function libellePrimeTtcResultat(resultat: unknown, cycle: "" | CycleDommages): string {
  const serveur = (resultat as { periodicite?: string } | null | undefined)?.periodicite;
  const c = serveur === "mensuel" ? "mensuel" : cycle;
  return c === "mensuel" ? "Prime TTC mensuelle" : c === "annuel" ? "Prime TTC annuelle" : "Prime TTC";
}

/**
 * Mention commerciale des Assurances Santé (demande du 2026-10-16) : l'offre est
 * réservée aux structures partenaires. Affichée sur le choix du produit et sur
 * le choix de la formule.
 */
const MENTION_OFFRE_SANTE =
  "Offre valable exclusivement pour les associations, les syndicats, les mutuelles et les coopératives dans le cadre d’un partenariat avec SIM ASSURANCES.";

function MentionOffreSante() {
  return (
    <div
      role="note"
      style={{
        background: "var(--sim-primary-50, #e6f1fb)",
        border: "1px solid #bfd9f2",
        borderRadius: 12,
        padding: "12px 14px",
        margin: "0 0 18px",
        fontSize: 13,
        lineHeight: 1.45,
        fontWeight: 600,
        color: "#0f1b2d",
      }}
    >
      {MENTION_OFFRE_SANTE}
    </div>
  );
}

function isRelax(p?: string): p is "relaxmoto" | "relaxauto" {
  return p === "relaxmoto" || p === "relaxauto";
}

// RelaxAccidents Frais Médicaux (nouveau produit, refonte Assurances
// Accidents/Dommages) reprend exactement le même formulaire qu'Accident
// (dont il remplace les souscriptions) — mêmes champs, mêmes deux formules.
function isAccidentLike(
  p?: string
): p is "accident" | "relaxaccidents_fraismedicaux" | "relaxaccidents_fraismedicaux_livreurs" {
  return p === "accident" || isRelaxAccidentsFraisMedicaux(p);
}

// RelaxAccidents Frais Médicaux : pièce d'identité + selfie AVANT le paiement
// (comme RelaxMoto/RelaxAuto) et carte de prise en charge automatique après
// paiement — diverge donc de isAccidentLike (qui reste sur signature +
// photos après paiement pour l'ancien Accident). Deux produits distincts
// partageant tarifs/formulaire/option Décès : la version « grand public »
// (exclut les livreurs) et la version « Livreurs/Taxis » (les couvre).
function isRelaxAccidentsFraisMedicaux(
  p?: string
): p is "relaxaccidents_fraismedicaux" | "relaxaccidents_fraismedicaux_livreurs" {
  return p === "relaxaccidents_fraismedicaux" || p === "relaxaccidents_fraismedicaux_livreurs";
}

// Version « Livreurs/Taxis » uniquement : pas de case « je ne suis pas
// livreur », l'option Décès est proposée d'emblée.
function isRafLivreurs(p?: string): p is "relaxaccidents_fraismedicaux_livreurs" {
  return p === "relaxaccidents_fraismedicaux_livreurs";
}

// Accroche marketing affichée en tête du formulaire, entre le bouton retour
// et le choix de formule — une par produit (Accidents et Dommages).
const TAGLINES_PRODUITS: Record<string, string> = {
  relaxmoto: "Livreurs, faites-vous soigner sans stress en cas d'accident et assurez vos arrières.",
  relaxauto:
    "Chauffeurs de VTC, cargo, Gbaka, taxis, camions, faites-vous soigner sans stress en cas d'accident et assurez vos arrières.",
  relaxaccidents: "Faites-vous soigner sans stress en cas d'accident et assurez vos arrières.",
  relaxaccidents_fraismedicaux: "Travailleurs de tous secteurs, faites-vous soigner sans stress en cas d'accident.",
  relaxaccidents_fraismedicaux_livreurs:
    "Livreurs, conducteurs de Mototaxi, faites-vous soigner sans stress en cas d'accident.",
  relaxvoyage: "Voyageurs, ne voyagez plus sans votre couverture accident.",
  securhome_dommages: "Propriétaire, locataire, agence immobilière, protégez votre bien contre l'incendie.",
  securpro_dommages:
    "Entrepreneur, commerçant, protégez votre local contre l'incendie, les vols et bien d'autres dommages.",
  securmoto: "Propriétaire de moto, protégez-la contre les dommages accidentels.",
};

// Périodicité (durée) du CONTRAT RelaxAccidents Frais Médicaux — 2 mois pour le
// grand public, 1 mois pour la version Livreurs/MotoTaxis.
// Miroir de dureeFormuleMois() côté serveur (backend/src/services/paiementWave.ts),
// qui fait foi pour la date de fin réelle : à garder synchronisés.
// Plus d'option Décès : le capital Décès est inclus dans chaque formule (100 000 pour
// 1 000 F, 50 000 pour 500 F), lu sur la ligne de barème (`donneesSpecifiques.capitalDeces`).
function dureeContratRafMois(produitCode?: string): number {
  return produitCode === "relaxaccidents_fraismedicaux_livreurs" ? 1 : 2;
}

// Durée au choix (grand public, 2026-12-10) : 2, 6 ou 12 mois. Chaque durée est une ligne de
// barème à part (« 1000 » = 2 mois, « 1000_6m », « 1000_12m »), qui porte `dureeMois` ; le
// serveur (paiementWave.ts::dureeFormuleMois) fait foi pour la date de fin.
const DUREES_RAF = [
  { mois: 2, libelle: "2 mois" },
  { mois: 6, libelle: "6 mois" },
  { mois: 12, libelle: "12 mois (1 an)" },
];

/** Formule de base (« 1000 ») d'une formule RelaxAccidents Frais Médicaux, quelle que soit sa durée. */
function formuleBaseRaf(libelleVariante: string | null | undefined): string {
  return (libelleVariante ?? "").split("_")[0];
}

/** Durée (mois) d'une ligne de barème RelaxAccidents Frais Médicaux. */
function dureeFormuleRaf(t: TarifFormule | undefined, produitCode?: string): number {
  return t?.donneesSpecifiques?.dureeMois ?? dureeContratRafMois(produitCode);
}

function isRelaxVoyage(p?: string): p is "relaxvoyage" {
  return p === "relaxvoyage";
}

// RelaxMoto/RelaxAuto : nombre maximum de cycles souscriptibles d'avance.
// Doit rester aligné sur MAX_PERIODES_RELAX côté serveur (backend/src/routes/
// public.ts), qui borne la valeur reçue.
const MAX_PERIODES_RELAX = 12;

/** "mois" / "an(s)" selon le cycle et le nombre de périodes choisies. */
function libellePeriode(cycle: "mensuel" | "annuel", n: number): string {
  if (cycle === "mensuel") return "mois";
  return n > 1 ? "ans" : "an";
}

// Sous-branche d'un code produit — utilisé pour sauter directement le niveau
// "choisir votre Assurance" (QR unique) quand l'URL vise déjà un produit
// précis (lien "Souscrire" depuis l'espace client, voir Dashboard.tsx).
const PRODUITS_ACCIDENTS = [
  "relaxmoto",
  "relaxauto",
  "relaxaccidents_fraismedicaux",
  "relaxaccidents_fraismedicaux_livreurs",
  "relaxvoyage",
  "relaxaccidents",
];
const PRODUITS_DOMMAGES = ["securhome_dommages", "securpro_dommages", "securhome", "securmoto"];
function sousBrancheDuProduit(code: string): ChooserBrancheOption["sousBranche"] | null {
  if (PRODUITS_ACCIDENTS.includes(code)) return "ASSURANCES_ACCIDENTS";
  if (PRODUITS_DOMMAGES.includes(code)) return "ASSURANCES_DOMMAGES";
  if (estProduitSante(code)) return "ASSURANCES_SANTE";
  return null;
}

// RelaxAccidents générale (police collective, devis calculé dynamiquement) —
// distincte de RelaxAccidents Frais Médicaux (formule fixe au catalogue).
function isRelaxAccidentsGenerale(p?: string): p is "relaxaccidents" {
  return p === "relaxaccidents";
}

// SecurPro (Assurances Dommages) — réutilise le moteur de calcul déjà utilisé
// côté IMF (frontend/src/offline/tarification.ts), seul le canal de
// distribution (QR partenaire) change.
function isSecurproDommages(p?: string): p is "securpro_dommages" {
  return p === "securpro_dommages";
}

// SecurHome+ (Assurances Dommages) — moteur de calcul propre, voir
// frontend/src/securhomeDommages.ts (miroir de backend/src/services/securhomeDommages.ts).
function isSecurhomeDommages(p?: string): p is "securhome_dommages" {
  return p === "securhome_dommages";
}

// SecurMoto (2026-09-17, Assurances Dommages) — moteur de calcul propre, voir
// frontend/src/securMoto.ts (miroir de backend/src/services/securMoto.ts).
function isSecurMoto(p?: string): p is "securmoto" {
  return p === "securmoto";
}

// SecurHome (2026-09-03, Assurances Dommages) — distinct de SecurHome+ :
// ne couvre que l'incendie, tarif fixe selon le nombre de pièces (pas de
// devis calculé), voir relaxAccidentsGenerale.ts pour le principe équivalent.
function isSecurhomeIncendie(p?: string): p is "securhome" {
  return p === "securhome";
}

/**
 * Produits du modèle générique (Souscription + lignes Paiement) : le paramètre
 * `paid` de l'URL de retour y est un identifiant de PAIEMENT. Seul l'ancien
 * Accident garde ses routes dédiées (là `paid` est l'id de la souscription) —
 * il n'a pas de ligne Paiement, donc pas de facture.
 */
function produitSurModeleGenerique(p?: string): boolean {
  return (
    isRelax(p) ||
    p === "relaxaccidents_fraismedicaux" ||
    p === "relaxaccidents_fraismedicaux_livreurs" ||
    p === "relaxvoyage" ||
    p === "relaxaccidents" ||
    p === "securpro_dommages" ||
    p === "securhome_dommages" ||
    p === "securhome" ||
    p === "securmoto" ||
    estProduitSante(p)
  );
}

// Reprend la nomenclature du document TARIF SECURHOME+_SECURPRO.docx
// (identique à SECURPRO_CLASSE_LABELS déjà utilisé côté backend/contractHtml.ts).
const SECURPRO_CLASSE_LABELS: Record<1 | 2 | 3 | 4, string> = {
  1: "Classe 1 — Bureau",
  2: "Classe 2 — Supérette / boutique de quartier, épicerie, salon de coiffure-beauté / couture, commerce de produits alimentaires",
  3: "Classe 3 — Pressing, pharmacie / dépôt, commerce d'électronique, petite fabrique alimentaire, buvette / restaurant, artisan métal, pâtisserie / boulangerie",
  4: "Classe 4 — Tissus / habillement, meubles, mèches & accessoires de coiffure, quincaillerie, jouets / plastique, librairie / papeterie, tapisserie / bois, cordonnier, réparation d'électroménager",
};

// Listes de capitaux "1er risque" (garanties optionnelles SecurHome+/SecurPro)
// — identiques à backend/src/services/capitauxDommages.ts.
const DDE_CAPITAUX = [1_000_000, 2_000_000] as const;
const DE_CAPITAUX = [100_000, 250_000, 500_000, 1_000_000, 1_500_000, 2_000_000] as const;
const BDG_CAPITAUX = [250_000, 500_000, 1_000_000, 1_500_000, 2_000_000] as const;
const VOL_CAISSE_CAPITAUX = [25_000, 50_000, 100_000, 250_000, 500_000] as const;

interface QrInfo {
  produit:
    | "incendie"
    | "accident"
    | "relaxmoto"
    | "relaxauto"
    | "relaxaccidents_fraismedicaux"
    | "relaxaccidents_fraismedicaux_livreurs"
    | "relaxvoyage"
    | "relaxaccidents"
    | "securpro_dommages"
    | "securhome_dommages"
    | "securhome"
    | "securmoto"
    // Assurances Santé : Solo, Duo, Famille (voir assurancesSante.ts).
    | ProduitSante;
  partenaire: { id: string; nomCommerce: string };
  montantPrime?: number | null;
  capitalGaranti?: number | null;
}

// QR "sélecteur" (refonte Assurances Accidents/Dommages) : un seul QR par
// partenaire/Assurance — le prospect choisit son produit après le scan.
interface ChooserProduit {
  code: string;
  libelle: string;
  disponible: boolean;
  montantPrime: number | null;
  capitalGaranti: number | null;
  // Renseigné uniquement pour Incendie (pont vers le modèle historique) —
  // le clic redirige alors vers /s/incendie/:token plutôt que de continuer
  // avec le token du sélecteur.
  token?: string;
}

interface ChooserInfo {
  sousBranche: string;
  partenaire: { id: string; nomCommerce: string };
  produits: ChooserProduit[];
}

// QR unique par partenaire (refonte 2026-08-07) : premier niveau, avant même
// le choix du produit — le prospect choisit son Assurance (Accidents ou
// Dommages). Une fois ce choix fait, GET /public/qr/:token?sousBranche=...
// renvoie le ChooserInfo habituel (liste de produits) sans rien changer côté
// composant en aval.
interface ChooserBrancheOption {
  // La liste vient du serveur (ASSURANCES_QR_UNIQUE, backend/src/routes/public.ts).
  sousBranche: "ASSURANCES_ACCIDENTS" | "ASSURANCES_DOMMAGES" | "ASSURANCES_SANTE";
  libelle: string;
}
interface ChooserBrancheInfo {
  partenaire: { id: string; nomCommerce: string };
  options: ChooserBrancheOption[];
}

// Titre de l'en-tête une fois l'Assurance choisie. Une table plutôt qu'un
// « Accidents, sinon Dommages » : avec une 3e Assurance, le « sinon » aurait
// intitulé la page Santé « Assurances Dommages ».
const LIBELLES_ASSURANCES: Record<string, string> = {
  ASSURANCES_ACCIDENTS: "Assurances Accidents",
  ASSURANCES_DOMMAGES: "Assurances Dommages",
  ASSURANCES_SANTE: "Assurances Santé",
};

interface TarifAccident {
  id: number;
  prime: number;
  capitalGaranti: number;
  commission: number;
}

interface TarifRelax {
  id: number;
  libelleVariante: "annuel" | "mensuel";
  prime: number;
  capitalGaranti: number;
}

interface TarifFormule {
  id: number;
  libelleVariante: string | null;
  prime: number;
  capitalGaranti: number;
  // RelaxAccidents générale uniquement — détail de la prime (Prime HT,
  // Accessoires, Taxes), affiché pendant la souscription.
  primeHT?: number | null;
  fg?: number | null;
  taxes?: number | null;
  // RelaxVoyage — { fraisSante?: number; bagages?: string } ; Assurances Santé
  // — { tauxPriseEnCharge: number } (70 ou 80 %).
  // RelaxAccidents Frais Médicaux — { capitalDeces: number } (Décès inclus dans la formule).
  // RelaxAccidents Frais Médicaux grand public : `dureeMois` (6 ou 12) sur les formules de plus de 2 mois.
  donneesSpecifiques?: {
    fraisSante?: number;
    bagages?: string;
    tauxPriseEnCharge?: number;
    capitalDeces?: number;
    dureeMois?: number;
  } | null;
}

type Step =
  | "loading"
  | "choose-branche"
  | "choose-produit"
  | "infos"
  | "confirm"
  | "retry"
  | "djogana-otp"
  // Assurances Santé : demande déposée, en attente de validation par un admin
  // (aucun paiement à ce stade — le lien Wave arrivera par SMS).
  | "sante-demande"
  // Assurances Santé : questionnaire médical de chaque personne assurée, page
  // qui suit les informations personnelles (2026-10-15).
  | "sante-questionnaire"
  | "success"
  | "error";

const PHONE_PREFIX = "+225";
function phoneLocalPart(v: string) {
  return v.startsWith(PHONE_PREFIX) ? v.slice(PHONE_PREFIX.length) : v;
}
// Un numéro doit contenir exactement 10 chiffres — ni moins, ni plus.
function phoneInvalid(v: string) {
  return phoneLocalPart(v).length !== 10;
}

function fcfa(n: number) {
  return n.toLocaleString("fr-FR") + " FCFA";
}

function PhoneInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        border: "1px solid #dde3ec",
        borderRadius: 10,
        overflow: "hidden",
      }}
    >
      <span
        style={{
          padding: "0 12px",
          height: 44,
          display: "flex",
          alignItems: "center",
          background: "#f5f8fc",
          color: "#5b6b80",
          fontWeight: 700,
          fontSize: 14,
          borderRight: "1px solid #dde3ec",
        }}
      >
        {PHONE_PREFIX}
      </span>
      <input
        value={phoneLocalPart(value)}
        onChange={(e) =>
          onChange(PHONE_PREFIX + e.target.value.replace(/\D/g, "").slice(0, 10))
        }
        placeholder="07 00 00 00 00"
        type="tel"
        style={{ ...inputStyle, border: "none", borderRadius: 0, flex: 1 }}
      />
    </div>
  );
}

function SexeField({
  value,
  onChange,
}: {
  value: "masculin" | "feminin" | "";
  onChange: (v: "masculin" | "feminin") => void;
}) {
  return (
    <FieldRow label="Sexe *">
      <div style={{ display: "flex", gap: 16 }}>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
          <input type="radio" checked={value === "masculin"} onChange={() => onChange("masculin")} />
          Masculin
        </label>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
          <input type="radio" checked={value === "feminin"} onChange={() => onChange("feminin")} />
          Féminin
        </label>
      </div>
    </FieldRow>
  );
}

/**
 * Champs requis par l'intégration NOVELIA (services/novelia.ts, backend) pour
 * la carte de prise en charge — civilité, ville, commune, adresse et numéro
 * de pièce d'identité. Partagé par RelaxMoto/Auto, RelaxVoyage, RelaxAccidents
 * Frais Médicaux[_livreurs] et RelaxAccidents générale.
 */
function NoveliaIdentiteFields({
  civilite,
  setCivilite,
  ville,
  setVille,
  commune,
  setCommune,
  adresse,
  setAdresse,
  numeroPieceIdentite,
  setNumeroPieceIdentite,
}: {
  civilite: "M." | "MLLE" | "MME" | "";
  setCivilite: (v: "M." | "MLLE" | "MME") => void;
  ville: string;
  setVille: (v: string) => void;
  commune: string;
  setCommune: (v: string) => void;
  adresse: string;
  setAdresse: (v: string) => void;
  numeroPieceIdentite: string;
  setNumeroPieceIdentite: (v: string) => void;
}) {
  return (
    <>
      <FieldRow label="Civilité *">
        <select value={civilite} onChange={(e) => setCivilite(e.target.value as "M." | "MLLE" | "MME")} style={inputStyle}>
          <option value="">Sélectionnez...</option>
          <option value="M.">M.</option>
          <option value="MLLE">Mlle</option>
          <option value="MME">Mme</option>
        </select>
      </FieldRow>
      <FieldRow label="Ville *">
        <input value={ville} onChange={(e) => setVille(e.target.value)} placeholder="Ex. Abidjan" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Commune *">
        <input value={commune} onChange={(e) => setCommune(e.target.value)} placeholder="Ex. Cocody" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Adresse *">
        <input value={adresse} onChange={(e) => setAdresse(e.target.value)} placeholder="Ex. Rue des Jardins, Lot 45" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Numéro de la pièce d'identité *">
        <input
          value={numeroPieceIdentite}
          onChange={(e) => setNumeroPieceIdentite(e.target.value)}
          placeholder="Numéro figurant sur la pièce"
          style={inputStyle}
        />
      </FieldRow>
    </>
  );
}

/** Bénéficiaire de la garantie Décès — nom et téléphone, exigés pour tout produit qui comporte cette garantie. */
function BeneficiaireDecesFields({
  nom,
  setNom,
  telephone,
  setTelephone,
}: {
  nom: string;
  setNom: (v: string) => void;
  telephone: string;
  setTelephone: (v: string) => void;
}) {
  return (
    <>
      <div style={{ fontWeight: 700, fontSize: 14, color: "#5b6b80", margin: "16px 0 10px" }}>Bénéficiaire en cas de décès</div>
      <FieldRow label="Nom du bénéficiaire *">
        <input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Nom et prénom du bénéficiaire" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Téléphone du bénéficiaire *">
        <PhoneInput value={telephone} onChange={setTelephone} />
      </FieldRow>
    </>
  );
}

function TarifCard({
  prime,
  capitalGaranti,
  selected,
  onSelect,
  masquerCapitalGaranti,
  periodicite,
  decesGaranti,
}: {
  prime: number;
  capitalGaranti: number;
  selected: boolean;
  onSelect: () => void;
  // Périodicité du contrat affichée sous le prix (ex. « 1 mois ») — renseignée
  // pour RelaxAccidents Frais Médicaux, absente pour les autres produits.
  periodicite?: string;
  // RelaxAccidents Frais Médicaux : capital Décès inclus dans la formule. Quand il est
  // fourni, le capital garanti est présenté comme le plafond des frais médicaux.
  decesGaranti?: number | null;
  // RelaxVoyage : le détail des garanties (Décès/IPT/Frais de Santé/Bagages)
  // est déjà affiché juste en dessous du sélecteur — cette ligne y ferait
  // doublon.
  masquerCapitalGaranti?: boolean;
}) {
  return (
    <button
      onClick={onSelect}
      style={{
        width: "100%",
        padding: "20px 22px",
        border: `2px solid ${selected ? "var(--sim-primary)" : "var(--border-strong)"}`,
        borderRadius: 14,
        background: selected ? "var(--sim-primary-50)" : "#fff",
        cursor: "pointer",
        textAlign: "left",
        transition: "all 0.15s",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
      }}
    >
      <div>
        <div style={{ fontSize: 22, fontWeight: 800, color: "var(--sim-primary)" }}>
          {fcfa(prime)}
        </div>
        {!masquerCapitalGaranti && (
          <div style={{ marginTop: 6, color: "var(--text-2)", fontSize: 13 }}>
            {decesGaranti ? "Frais médicaux" : "Capital garanti"} :{" "}
            <strong style={{ color: "var(--text)" }}>{fcfa(capitalGaranti)}</strong>
          </div>
        )}
        {decesGaranti ? (
          <div style={{ marginTop: 4, color: "var(--text-2)", fontSize: 13 }}>
            Décès :{" "}
            <strong style={{ color: "var(--text)" }}>{fcfa(decesGaranti)}</strong>
          </div>
        ) : null}
        {periodicite && (
          <div style={{ marginTop: 4, color: "var(--text-2)", fontSize: 13 }}>
            Périodicité du contrat :{" "}
            <strong style={{ color: "var(--text)" }}>{periodicite}</strong>
          </div>
        )}
      </div>
      <div
        style={{
          width: 22,
          height: 22,
          borderRadius: "50%",
          border: `2px solid ${selected ? "var(--sim-primary)" : "var(--border-strong)"}`,
          background: selected ? "var(--sim-primary)" : "transparent",
          flexShrink: 0,
          display: "grid",
          placeItems: "center",
        }}
      >
        {selected && (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M2 6l3 3 5-5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </div>
    </button>
  );
}

// RelaxAccidents générale : police individuelle à tarif fixe (refonte
// 2026-08-31, voir ../../relaxAccidentsGenerale) — l'activité choisie fixe la
// classe de risque, le statut CNPS fixe les garanties (avec ou sans
// Indemnité Journalière) ; les deux ensemble déterminent la formule
// (TarifProduit.libelleVariante) et donc le prix, lu dans `tarifsFormule`
// (jamais recalculé côté client — voir GET /public/tarifs/relaxaccidents).
function RelaxAccidentsGeneraleForm({
  nom,
  setNom,
  prenom,
  setPrenom,
  telephone,
  setTelephone,
  dateNaissance,
  setDateNaissance,
  sexe,
  setSexe,
  classe,
  setClasse,
  moyenDeplacement,
  setMoyenDeplacement,
  cnpsDeclare,
  setCnpsDeclare,
  cycle,
  setCycle,
  typePiece,
  setTypePiece,
  piecePhoto,
  setPiecePhoto,
  selfiePhoto,
  setSelfiePhoto,
  civilite,
  setCivilite,
  ville,
  setVille,
  commune,
  setCommune,
  adresse,
  setAdresse,
  numeroPieceIdentite,
  setNumeroPieceIdentite,
  tarifsFormule,
  blocBeneficiaire,
  sigRef,
}: {
  nom: string;
  setNom: (v: string) => void;
  prenom: string;
  setPrenom: (v: string) => void;
  telephone: string;
  setTelephone: (v: string) => void;
  dateNaissance: string;
  setDateNaissance: (v: string) => void;
  sexe: "masculin" | "feminin" | "";
  setSexe: (v: "masculin" | "feminin" | "") => void;
  classe: Classe | "";
  setClasse: (v: Classe | "") => void;
  moyenDeplacement: MoyenDeplacementRelaxAccidentsGenerale | "";
  setMoyenDeplacement: (v: MoyenDeplacementRelaxAccidentsGenerale) => void;
  cnpsDeclare: boolean | null;
  setCnpsDeclare: (v: boolean) => void;
  cycle: "annuel" | "mensuel";
  setCycle: (v: "annuel" | "mensuel") => void;
  typePiece: "CNI" | "Passeport";
  setTypePiece: (v: "CNI" | "Passeport") => void;
  piecePhoto: string | null;
  setPiecePhoto: (v: string | null) => void;
  selfiePhoto: string | null;
  setSelfiePhoto: (v: string | null) => void;
  civilite: "M." | "MLLE" | "MME" | "";
  setCivilite: (v: "M." | "MLLE" | "MME") => void;
  ville: string;
  setVille: (v: string) => void;
  commune: string;
  setCommune: (v: string) => void;
  adresse: string;
  setAdresse: (v: string) => void;
  numeroPieceIdentite: string;
  setNumeroPieceIdentite: (v: string) => void;
  tarifsFormule: TarifFormule[];
  /** Saisie du bénéficiaire de la garantie Décès, fournie par le parent (états partagés avec les autres produits). */
  blocBeneficiaire: React.ReactNode;
  sigRef: React.RefObject<SignaturePadHandle | null>;
}) {
  const garanties = classe ? garantiesRelaxAccidentsGenerale(classe) : null;
  const ij = INDEMNITE_JOURNALIERE_RELAXACCIDENTS_GENERALE;
  const formule = classe && cnpsDeclare !== null ? formuleRelaxAccidentsGenerale(classe, cnpsDeclare, cycle) : null;
  const tarif = formule ? tarifsFormule.find((t) => t.libelleVariante === formule) ?? null : null;

  return (
    <>
      <FieldRow label="Prénom *">
        <input value={prenom} onChange={(e) => setPrenom(e.target.value)} placeholder="Votre prénom" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Nom *">
        <input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Votre nom" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Téléphone * (pour recevoir votre confirmation)">
        <PhoneInput value={telephone} onChange={setTelephone} />
      </FieldRow>
      <FieldRow label="Date de naissance *">
        <DateNaissanceInput value={dateNaissance} onChange={setDateNaissance} />
      </FieldRow>
      <SexeField value={sexe} onChange={setSexe} />
      <NoveliaIdentiteFields
        civilite={civilite}
        setCivilite={setCivilite}
        ville={ville}
        setVille={setVille}
        commune={commune}
        setCommune={setCommune}
        adresse={adresse}
        setAdresse={setAdresse}
        numeroPieceIdentite={numeroPieceIdentite}
        setNumeroPieceIdentite={setNumeroPieceIdentite}
      />
      <FieldRow label="Secteur d'activité *">
        <select
          value={classe}
          onChange={(e) => setClasse(e.target.value ? (Number(e.target.value) as Classe) : "")}
          style={inputStyle}
        >
          <option value="">Sélectionnez votre activité...</option>
          {ACTIVITES_RELAXACCIDENTS_GENERALE.map((a) => (
            <option key={a.classe} value={a.classe}>
              {a.libelle}
            </option>
          ))}
        </select>
      </FieldRow>
      <FieldRow label="Quel moyen de déplacement vous utilisez ? *">
        <div style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
          {MOYENS_DEPLACEMENT_RELAXACCIDENTS_GENERALE.map((m) => (
            <label key={m.valeur} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
              <input type="radio" checked={moyenDeplacement === m.valeur} onChange={() => setMoyenDeplacement(m.valeur)} />
              {m.libelle}
            </label>
          ))}
        </div>
      </FieldRow>
      <FieldRow label="Périodicité de la prime *">
        <div style={{ display: "flex", gap: 20 }}>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="radio" checked={cycle === "annuel"} onChange={() => setCycle("annuel")} />
            Annuelle
          </label>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="radio" checked={cycle === "mensuel"} onChange={() => setCycle("mensuel")} />
            Mensuelle
          </label>
        </div>
      </FieldRow>
      <FieldRow label="Êtes-vous Travailleur déclaré CNPS ou autre ? *">
        <div style={{ display: "flex", gap: 20 }}>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="radio" checked={cnpsDeclare === true} onChange={() => setCnpsDeclare(true)} />
            Oui
          </label>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="radio" checked={cnpsDeclare === false} onChange={() => setCnpsDeclare(false)} />
            Non
          </label>
        </div>
      </FieldRow>

      {garanties && cnpsDeclare !== null && (
        <div
          style={{
            background: "var(--sim-primary-50, #e6f1fb)",
            borderRadius: 12,
            padding: "14px 16px",
            margin: "18px 0",
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 8, color: "#004b9c" }}>Garanties incluses</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr auto", rowGap: 6, columnGap: 14 }}>
            {!cnpsDeclare && (
              <>
                <span style={{ fontSize: 11.5, color: "#5b6b80", alignSelf: "start" }}>Indemnité journalière</span>
                <strong style={{ fontSize: 11.5, textAlign: "right", color: "#0f1b2d" }}>
                  {fcfa(ij.montant)} / jour, {ij.dureeMaxJours} jours max
                  <br />({ij.carenceJours} jours de délai de franchise)
                </strong>
              </>
            )}
            <span style={{ fontSize: 11.5, color: "#5b6b80" }}>Frais médicaux et pharmaceutiques</span>
            <strong style={{ fontSize: 11.5, textAlign: "right", color: "#0f1b2d" }}>{fcfa(garanties.fraisMedicaux)}</strong>
            <span style={{ fontSize: 11.5, color: "#5b6b80" }}>Invalidité Permanente Partielle/Totale</span>
            <strong style={{ fontSize: 11.5, textAlign: "right", color: "#0f1b2d" }}>{fcfa(garanties.invaliditePermanenteTotale)}</strong>
            <span style={{ fontSize: 11.5, color: "#5b6b80" }}>Décès non accidentel</span>
            <strong style={{ fontSize: 11.5, textAlign: "right", color: "#0f1b2d" }}>{fcfa(garanties.decesNonAccidentel)}</strong>
            <span style={{ fontSize: 11.5, color: "#5b6b80" }}>Décès Accidentel</span>
            <strong style={{ fontSize: 11.5, textAlign: "right", color: "#0f1b2d" }}>{fcfa(garanties.decesAccidentel)}</strong>
          </div>
        </div>
      )}

      <div
        style={{
          background: "#f4f7fb",
          borderRadius: 12,
          padding: "14px 16px",
          margin: "0 0 18px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <span style={{ fontSize: 13, color: "#5b6b80" }}>Prime TTC</span>
        {tarif ? (
          <strong style={{ fontSize: 18, color: "#004b9c" }}>
            {fcfa(tarif.prime + surchargeMoyenDeplacementRelaxAccidentsGenerale(moyenDeplacement, cycle))}
          </strong>
        ) : (
          <span style={{ fontSize: 12.5, color: "#5b6b80" }}>Sélectionnez votre activité et votre statut CNPS</span>
        )}
      </div>

      <FieldRow label="Pièce d'identité *">
        <div style={{ display: "flex", gap: 16, marginBottom: 10 }}>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="radio" checked={typePiece === "CNI"} onChange={() => setTypePiece("CNI")} />
            CNI
          </label>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="radio" checked={typePiece === "Passeport"} onChange={() => setTypePiece("Passeport")} />
            Passeport
          </label>
        </div>
      </FieldRow>
      <PhotoCapture
        label={`Photo de votre ${typePiece === "CNI" ? "CNI" : "passeport"}`}
        value={piecePhoto}
        onChange={setPiecePhoto}
        capture="environment"
        required
      />
      <PhotoCapture
        label="Selfie (photo de votre visage)"
        value={selfiePhoto}
        onChange={setSelfiePhoto}
        capture="user"
        required
      />

      {blocBeneficiaire}

      <SignaturePad ref={sigRef} label="Signature (obligatoire)" />
    </>
  );
}

// SecurPro (Assurances Dommages) — réutilise calculerSecurpro déjà utilisé
// côté IMF (frontend/src/offline/tarification.ts) pour l'aperçu en direct ;
// le serveur recalcule systématiquement à la soumission avec le même moteur.
function SecurproDommagesForm({
  nom,
  setNom,
  prenom,
  setPrenom,
  nomCommercial,
  setNomCommercial,
  ville,
  setVille,
  commune,
  setCommune,
  refFacture,
  setRefFacture,
  telephone,
  setTelephone,
  classe,
  setClasse,
  statutOccupation,
  setStatutOccupation,
  valeurBatiment,
  setValeurBatiment,
  loyerMensuel,
  setLoyerMensuel,
  contenu,
  setContenu,
  dansMarche,
  setDansMarche,
  gardien,
  setGardien,
  extincteur,
  setExtincteur,
  volContenu,
  setVolContenu,
  majorationVolContenu,
  setMajorationVolContenu,
  volCaisseCapital,
  setVolCaisseCapital,
  majorationVolCaisse,
  setMajorationVolCaisse,
  ddeCapital,
  setDdeCapital,
  deCapital,
  setDeCapital,
  bdgCapital,
  setBdgCapital,
  bareme,
  sigRef,
  choixPeriodicite,
}: {
  nom: string;
  setNom: (v: string) => void;
  prenom: string;
  setPrenom: (v: string) => void;
  nomCommercial: string;
  setNomCommercial: (v: string) => void;
  ville: string;
  setVille: (v: string) => void;
  commune: string;
  setCommune: (v: string) => void;
  refFacture: string;
  setRefFacture: (v: string) => void;
  telephone: string;
  setTelephone: (v: string) => void;
  classe: 1 | 2 | 3 | 4 | "";
  setClasse: (v: 1 | 2 | 3 | 4 | "") => void;
  statutOccupation: "proprietaire" | "locataire";
  setStatutOccupation: (v: "proprietaire" | "locataire") => void;
  valeurBatiment: string;
  setValeurBatiment: (v: string) => void;
  loyerMensuel: string;
  setLoyerMensuel: (v: string) => void;
  contenu: string;
  setContenu: (v: string) => void;
  dansMarche: boolean;
  setDansMarche: (v: boolean) => void;
  gardien: boolean;
  setGardien: (v: boolean) => void;
  extincteur: boolean;
  setExtincteur: (v: boolean) => void;
  volContenu: boolean;
  setVolContenu: (v: boolean) => void;
  majorationVolContenu: boolean;
  setMajorationVolContenu: (v: boolean) => void;
  volCaisseCapital: string;
  setVolCaisseCapital: (v: string) => void;
  majorationVolCaisse: boolean;
  setMajorationVolCaisse: (v: boolean) => void;
  ddeCapital: string;
  setDdeCapital: (v: string) => void;
  deCapital: string;
  setDeCapital: (v: string) => void;
  bdgCapital: string;
  setBdgCapital: (v: string) => void;
  bareme: BaremeClasseSecurpro[] | null;
  sigRef: React.RefObject<SignaturePadHandle | null>;
  /** Choix de périodicité de la prime (annuelle/mensuelle), rendu juste avant la signature. */
  choixPeriodicite?: React.ReactNode;
}) {
  const baremeClasse = classe ? bareme?.find((b) => b.classe === classe) : undefined;
  let resultat: ResultatTarifImf | null = null;
  if (classe && baremeClasse) {
    resultat = calculerSecurpro(
      {
        classe,
        statutOccupation,
        valeurBatiment: statutOccupation === "proprietaire" ? Number(valeurBatiment || 0) : undefined,
        loyerMensuel: statutOccupation === "locataire" ? Number(loyerMensuel || 0) : undefined,
        contenu: Number(contenu || 0),
        dansMarche,
        gardien,
        extincteur,
        volContenu,
        majorationVolContenu: volContenu ? majorationVolContenu : undefined,
        volCaisseCapital: volCaisseCapital ? Number(volCaisseCapital) : undefined,
        majorationVolCaisse: volCaisseCapital ? majorationVolCaisse : undefined,
        ddeCapital: ddeCapital ? Number(ddeCapital) : undefined,
        deCapital: deCapital ? Number(deCapital) : undefined,
        bdgCapital: bdgCapital ? Number(bdgCapital) : undefined,
      },
      baremeClasse,
      { plafonner: true }
    );
  }

  return (
    <>
      <FieldRow label="Prénom *">
        <input value={prenom} onChange={(e) => setPrenom(e.target.value)} placeholder="Votre prénom" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Nom *">
        <input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Votre nom" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Nom commercial (facultatif)">
        <input
          value={nomCommercial}
          onChange={(e) => setNomCommercial(e.target.value)}
          placeholder="Ex. Ets Banessere"
          style={inputStyle}
        />
      </FieldRow>
      <FieldRow label="Ville *">
        <input value={ville} onChange={(e) => setVille(e.target.value)} placeholder="Ex. Abidjan" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Commune *">
        <input value={commune} onChange={(e) => setCommune(e.target.value)} placeholder="Ex. Cocody" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Référence CIE *">
        <input
          value={refFacture}
          onChange={(e) => setRefFacture(e.target.value)}
          placeholder="N° de votre facture CIE"
          style={inputStyle}
        />
      </FieldRow>
      <FieldRow label="Activité *">
        <select
          value={classe}
          onChange={(e) => setClasse(e.target.value ? (Number(e.target.value) as 1 | 2 | 3 | 4) : "")}
          style={inputStyle}
        >
          <option value="">Sélectionnez...</option>
          {([1, 2, 3, 4] as const).map((c) => (
            <option key={c} value={c}>
              {SECURPRO_CLASSE_LABELS[c]}
            </option>
          ))}
        </select>
      </FieldRow>
      <FieldRow label="Statut *">
        <div style={{ display: "flex", gap: 16 }}>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="radio" checked={statutOccupation === "proprietaire"} onChange={() => setStatutOccupation("proprietaire")} />
            Propriétaire
          </label>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="radio" checked={statutOccupation === "locataire"} onChange={() => setStatutOccupation("locataire")} />
            Locataire
          </label>
        </div>
      </FieldRow>
      {statutOccupation === "proprietaire" ? (
        <FieldRow label="Valeur du bâtiment (FCFA) *">
          <input
            value={valeurBatiment}
            onChange={(e) => setValeurBatiment(e.target.value.replace(/\D/g, ""))}
            type="text"
            inputMode="numeric"
            style={inputStyle}
          />
        </FieldRow>
      ) : (
        <FieldRow label="Loyer mensuel (FCFA) *">
          <input
            value={loyerMensuel}
            onChange={(e) => setLoyerMensuel(e.target.value.replace(/\D/g, ""))}
            type="text"
            inputMode="numeric"
            style={inputStyle}
          />
        </FieldRow>
      )}
      <FieldRow label="Contenu (matériel, mobilier et stock) (FCFA) *">
        <input
          value={contenu}
          onChange={(e) => setContenu(e.target.value.replace(/\D/g, ""))}
          type="text"
          inputMode="numeric"
          style={inputStyle}
        />
      </FieldRow>
      <FieldRow label="Local dans un marché ou ses abords ?">
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
          <input type="checkbox" checked={dansMarche} onChange={(e) => setDansMarche(e.target.checked)} />
          Oui
        </label>
      </FieldRow>
      <FieldRow label="Prévention">
        <div style={{ display: "flex", gap: 16 }}>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={gardien} onChange={(e) => setGardien(e.target.checked)} />
            Gardien
          </label>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={extincteur} onChange={(e) => setExtincteur(e.target.checked)} />
            Extincteurs
          </label>
        </div>
      </FieldRow>

      <div style={{ fontWeight: 800, fontSize: 15, margin: "18px 0 10px" }}>Garanties optionnelles</div>
      <FieldRow label="Vol contenu">
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer", marginBottom: 8 }}>
          <input type="checkbox" checked={volContenu} onChange={(e) => setVolContenu(e.target.checked)} />
          Souscrire (capital 1er risque calculé automatiquement depuis le contenu)
        </label>
        {volContenu && (
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5, color: "#5b6b80", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={majorationVolContenu}
              onChange={(e) => setMajorationVolContenu(e.target.checked)}
            />
            Majoration ×1,2 (commerce de mèches & accessoires de coiffure ou d'électronique)
          </label>
        )}
      </FieldRow>
      <FieldRow label="Vol caisse">
        <select value={volCaisseCapital} onChange={(e) => setVolCaisseCapital(e.target.value)} style={{ ...inputStyle, marginBottom: 8 }}>
          <option value="">Aucune</option>
          {VOL_CAISSE_CAPITAUX.map((m) => (
            <option key={m} value={m}>
              {fcfa(m)}
            </option>
          ))}
        </select>
        {volCaisseCapital && (
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5, color: "#5b6b80", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={majorationVolCaisse}
              onChange={(e) => setMajorationVolCaisse(e.target.checked)}
            />
            Majoration ×1,25 (supérette/boutique, quincaillerie, électronique, tissus/habillement/pagnes)
          </label>
        )}
      </FieldRow>
      <FieldRow label="Dégât des eaux (DDE)">
        <select value={ddeCapital} onChange={(e) => setDdeCapital(e.target.value)} style={inputStyle}>
          <option value="">Aucune</option>
          {DDE_CAPITAUX.map((m) => (
            <option key={m} value={m}>
              {fcfa(m)}
            </option>
          ))}
        </select>
      </FieldRow>
      <FieldRow label="Dommages électriques (DE)">
        <select value={deCapital} onChange={(e) => setDeCapital(e.target.value)} style={inputStyle}>
          <option value="">Aucune</option>
          {DE_CAPITAUX.map((m) => (
            <option key={m} value={m}>
              {fcfa(m)}
            </option>
          ))}
        </select>
      </FieldRow>
      <FieldRow label="Bris de glace (BDG)">
        <select value={bdgCapital} onChange={(e) => setBdgCapital(e.target.value)} style={inputStyle}>
          <option value="">Aucune</option>
          {BDG_CAPITAUX.map((m) => (
            <option key={m} value={m}>
              {fcfa(m)}
            </option>
          ))}
        </select>
      </FieldRow>
      <FieldRow label="Téléphone * (pour recevoir votre confirmation)">
        <PhoneInput value={telephone} onChange={setTelephone} />
      </FieldRow>

      <div
        style={{
          background: "var(--sim-primary-50, #e6f1fb)",
          borderRadius: 12,
          padding: "14px 16px",
          margin: "18px 0",
        }}
      >
        <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 10, color: "#004b9c" }}>Aperçu du devis</div>
        {!classe ? (
          <div style={{ fontSize: 12.5, color: "#5b6b80" }}>Sélectionnez une activité pour voir le montant de votre prime.</div>
        ) : resultat?.depassementPlafond ? (
          <div style={{ fontSize: 12.5, color: "#dc2626" }}>
            Le capital que vous avez saisi ({fcfa(Math.round(resultat.capitalSaisi ?? resultat.capitauxTotaux))}) dépasse le
            capital maximal de votre classe de risque ({fcfa(resultat.limiteClasse ?? resultat.limiteApplicable)}) : SIM
            Assurances ne peut pas vous assurer pour ce capital.
          </div>
        ) : resultat ? (
          <>
            {resultat.capitalPlafonne && (
              <div
                style={{
                  fontSize: 12.5,
                  color: "#92400e",
                  background: "#fef3c7",
                  border: "1px solid #fcd34d",
                  borderRadius: 8,
                  padding: "8px 10px",
                  marginBottom: 10,
                }}
              >
                Le capital que vous avez saisi ({fcfa(Math.round(resultat.capitalSaisi ?? 0))}) dépasse la limite que SIM
                Assurances peut garantir pour votre activité. SIM Assurances vous assure à hauteur de{" "}
                <strong>{fcfa(resultat.limiteApplicable)}</strong>. Si vous souhaitez être assuré pour le capital que vous
                avez saisi, contactez SIM Assurances.
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "#5b6b80", marginBottom: 4 }}>
              <span>Prime nette HT</span>
              <span>{fcfa(resultat.primeNetteHT)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "#5b6b80", marginBottom: 4 }}>
              <span>Accessoires</span>
              <span>{fcfa(resultat.accessoires)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "#5b6b80", marginBottom: 8 }}>
              <span>Taxes</span>
              <span>{fcfa(resultat.taxes)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 16, fontWeight: 800, color: "#004b9c" }}>
              <span>PRIME TTC ANNUELLE</span>
              <span>{fcfa(resultat.primeTTC)}</span>
            </div>
          </>
        ) : (
          <div style={{ fontSize: 12.5, color: "#5b6b80" }}>Chargement du barème…</div>
        )}
      </div>

      {choixPeriodicite}

      <SignaturePad ref={sigRef} label="Signature (obligatoire)" />
    </>
  );
}

// SecurHome+ (Assurances Dommages) — moteur de calcul propre (aucun barème
// admin, taux en dur comme RelaxAccidents générale), voir
// frontend/src/securhomeDommages.ts.
function SecurhomeDommagesForm({
  nom,
  setNom,
  prenom,
  setPrenom,
  ville,
  setVille,
  commune,
  setCommune,
  refFacture,
  setRefFacture,
  nombrePieces,
  setNombrePieces,
  telephone,
  setTelephone,
  statutOccupation,
  setStatutOccupation,
  valeurBatiment,
  setValeurBatiment,
  loyerMensuel,
  setLoyerMensuel,
  contenu,
  setContenu,
  gardien,
  setGardien,
  extincteur,
  setExtincteur,
  camera,
  setCamera,
  volContenu,
  setVolContenu,
  ddeCapital,
  setDdeCapital,
  deCapital,
  setDeCapital,
  bdgCapital,
  setBdgCapital,
  sigRef,
  choixPeriodicite,
}: {
  nom: string;
  setNom: (v: string) => void;
  prenom: string;
  setPrenom: (v: string) => void;
  ville: string;
  setVille: (v: string) => void;
  commune: string;
  setCommune: (v: string) => void;
  refFacture: string;
  setRefFacture: (v: string) => void;
  nombrePieces: string;
  setNombrePieces: (v: string) => void;
  telephone: string;
  setTelephone: (v: string) => void;
  statutOccupation: "proprietaire" | "locataire";
  setStatutOccupation: (v: "proprietaire" | "locataire") => void;
  valeurBatiment: string;
  setValeurBatiment: (v: string) => void;
  loyerMensuel: string;
  setLoyerMensuel: (v: string) => void;
  contenu: string;
  setContenu: (v: string) => void;
  gardien: boolean;
  setGardien: (v: boolean) => void;
  extincteur: boolean;
  setExtincteur: (v: boolean) => void;
  camera: boolean;
  setCamera: (v: boolean) => void;
  volContenu: boolean;
  setVolContenu: (v: boolean) => void;
  ddeCapital: string;
  setDdeCapital: (v: string) => void;
  deCapital: string;
  setDeCapital: (v: string) => void;
  bdgCapital: string;
  setBdgCapital: (v: string) => void;
  sigRef: React.RefObject<SignaturePadHandle | null>;
  /** Choix de périodicité de la prime (annuelle/mensuelle), rendu juste avant la signature. */
  choixPeriodicite?: React.ReactNode;
}) {
  let resultat: ResultatSecurhome | null = null;
  let erreur = "";
  try {
    resultat = calculerSecurhome({
      statutOccupation,
      valeurBatiment: statutOccupation === "proprietaire" ? Number(valeurBatiment || 0) : undefined,
      loyerMensuel: statutOccupation === "locataire" ? Number(loyerMensuel || 0) : undefined,
      contenu: Number(contenu || 0),
      gardien,
      extincteur,
      camera,
      volContenu,
      ddeCapital: ddeCapital ? Number(ddeCapital) : undefined,
      deCapital: deCapital ? Number(deCapital) : undefined,
      bdgCapital: bdgCapital ? Number(bdgCapital) : undefined,
    });
  } catch (e) {
    erreur = e instanceof Error ? e.message : "Entrées invalides.";
  }

  return (
    <>
      <FieldRow label="Prénom *">
        <input value={prenom} onChange={(e) => setPrenom(e.target.value)} placeholder="Votre prénom" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Nom *">
        <input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Votre nom" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Ville *">
        <input value={ville} onChange={(e) => setVille(e.target.value)} placeholder="Ex. Abidjan" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Commune *">
        <input value={commune} onChange={(e) => setCommune(e.target.value)} placeholder="Ex. Cocody" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Nombre de pièces">
        <input
          value={nombrePieces}
          onChange={(e) => setNombrePieces(e.target.value.replace(/\D/g, ""))}
          type="text"
          inputMode="numeric"
          placeholder="Ex. 4"
          style={inputStyle}
        />
      </FieldRow>
      <FieldRow label="Référence CIE *">
        <input
          value={refFacture}
          onChange={(e) => setRefFacture(e.target.value)}
          placeholder="N° de votre facture CIE"
          style={inputStyle}
        />
      </FieldRow>
      <FieldRow label="Statut *">
        <div style={{ display: "flex", gap: 16 }}>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="radio" checked={statutOccupation === "proprietaire"} onChange={() => setStatutOccupation("proprietaire")} />
            Propriétaire
          </label>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="radio" checked={statutOccupation === "locataire"} onChange={() => setStatutOccupation("locataire")} />
            Locataire
          </label>
        </div>
      </FieldRow>
      {statutOccupation === "proprietaire" ? (
        <FieldRow label="Valeur du bâtiment (FCFA) *">
          <input
            value={valeurBatiment}
            onChange={(e) => setValeurBatiment(e.target.value.replace(/\D/g, ""))}
            type="text"
            inputMode="numeric"
            style={inputStyle}
          />
        </FieldRow>
      ) : (
        <FieldRow label="Loyer mensuel (FCFA) *">
          <input
            value={loyerMensuel}
            onChange={(e) => setLoyerMensuel(e.target.value.replace(/\D/g, ""))}
            type="text"
            inputMode="numeric"
            style={inputStyle}
          />
        </FieldRow>
      )}
      <FieldRow label="Contenu (mobilier et effets personnels) (FCFA) *">
        <input
          value={contenu}
          onChange={(e) => setContenu(e.target.value.replace(/\D/g, ""))}
          type="text"
          inputMode="numeric"
          style={inputStyle}
        />
      </FieldRow>
      <FieldRow label="Prévention">
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={gardien} onChange={(e) => setGardien(e.target.checked)} />
            Gardien
          </label>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={extincteur} onChange={(e) => setExtincteur(e.target.checked)} />
            Extincteurs
          </label>
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={camera} onChange={(e) => setCamera(e.target.checked)} />
            Caméra
          </label>
        </div>
      </FieldRow>

      <div style={{ fontWeight: 800, fontSize: 15, margin: "18px 0 10px" }}>Garanties optionnelles</div>
      <FieldRow label="Vol contenu">
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
          <input type="checkbox" checked={volContenu} onChange={(e) => setVolContenu(e.target.checked)} />
          Souscrire (capital 1er risque calculé automatiquement depuis le contenu)
        </label>
      </FieldRow>
      <FieldRow label="Dégât des eaux (DDE)">
        <select value={ddeCapital} onChange={(e) => setDdeCapital(e.target.value)} style={inputStyle}>
          <option value="">Aucune</option>
          {DDE_CAPITAUX.map((m) => (
            <option key={m} value={m}>
              {fcfa(m)}
            </option>
          ))}
        </select>
      </FieldRow>
      <FieldRow label="Dommages électriques (DE)">
        <select value={deCapital} onChange={(e) => setDeCapital(e.target.value)} style={inputStyle}>
          <option value="">Aucune</option>
          {DE_CAPITAUX.map((m) => (
            <option key={m} value={m}>
              {fcfa(m)}
            </option>
          ))}
        </select>
      </FieldRow>
      <FieldRow label="Bris de glace (BDG)">
        <select value={bdgCapital} onChange={(e) => setBdgCapital(e.target.value)} style={inputStyle}>
          <option value="">Aucune</option>
          {BDG_CAPITAUX.map((m) => (
            <option key={m} value={m}>
              {fcfa(m)}
            </option>
          ))}
        </select>
      </FieldRow>
      <FieldRow label="Téléphone * (pour recevoir votre confirmation)">
        <PhoneInput value={telephone} onChange={setTelephone} />
      </FieldRow>

      <div
        style={{
          background: "var(--sim-primary-50, #e6f1fb)",
          borderRadius: 12,
          padding: "14px 16px",
          margin: "18px 0",
        }}
      >
        <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 10, color: "#004b9c" }}>Aperçu du devis</div>
        {resultat ? (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "#5b6b80", marginBottom: 4 }}>
              <span>Prime nette HT</span>
              <span>{fcfa(resultat.primeNetteHT)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "#5b6b80", marginBottom: 4 }}>
              <span>Accessoires</span>
              <span>{fcfa(resultat.accessoires)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "#5b6b80", marginBottom: 8 }}>
              <span>Taxes</span>
              <span>{fcfa(resultat.taxes)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 16, fontWeight: 800, color: "#004b9c" }}>
              <span>PRIME TTC ANNUELLE</span>
              <span>{fcfa(resultat.primeTTC)}</span>
            </div>
          </>
        ) : (
          <div style={{ fontSize: 12.5, color: "#5b6b80" }}>
            {erreur || "Renseignez les champs ci-dessus pour voir le montant de votre prime."}
          </div>
        )}
      </div>

      {choixPeriodicite}

      <SignaturePad ref={sigRef} label="Signature (obligatoire)" />
    </>
  );
}

// SecurMoto (2026-09-17) — Assurances Dommages, deux-roues : le prospect
// déclare la valeur à neuf et l'âge — capital garanti et prime TTC
// recalculés en direct (voir frontend/src/securMoto.ts).
/**
 * SecurHome / SecurHome+ (2026-11-19) — références CIE (si `setRefCie` : SecurHome+ a déjà son propre
 * champ CIE) et SODECI (facultative), lieu d'habitation précis, photo de la facture.
 */
function ChampsLogement({
  refCie,
  setRefCie,
  refSodeci,
  setRefSodeci,
  lieu,
  setLieu,
  photo,
  setPhoto,
}: {
  refCie?: string;
  setRefCie?: (v: string) => void;
  refSodeci: string;
  setRefSodeci: (v: string) => void;
  lieu: string;
  setLieu: (v: string) => void;
  photo: string | null;
  setPhoto: (v: string | null) => void;
}) {
  return (
    <>
      {setRefCie && (
        <FieldRow label="Référence CIE *">
          <input value={refCie ?? ""} onChange={(e) => setRefCie(e.target.value)} placeholder="N° de votre facture CIE" style={inputStyle} />
        </FieldRow>
      )}
      <FieldRow label="Référence SODECI">
        <input value={refSodeci} onChange={(e) => setRefSodeci(e.target.value)} placeholder="N° de votre facture SODECI (facultatif)" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Lieu d'habitation précis *">
        <textarea
          value={lieu}
          onChange={(e) => setLieu(e.target.value)}
          rows={2}
          placeholder="Quartier, rue, repère proche (ex. Cocody Angré 8e tranche, derrière la pharmacie)"
          style={{ ...inputStyle, height: "auto", padding: "10px 12px", resize: "vertical" }}
        />
      </FieldRow>
      <PhotoCapture label="Photo de la facture (CIE ou SODECI)" value={photo} onChange={setPhoto} capture="environment" required />
    </>
  );
}

/** SecurMoto (2026-11-19) — plaque d'immatriculation et photo de la carte grise de l'engin. */
function ChampsEngin({
  plaque,
  setPlaque,
  photo,
  setPhoto,
}: {
  plaque: string;
  setPlaque: (v: string) => void;
  photo: string | null;
  setPhoto: (v: string | null) => void;
}) {
  return (
    <>
      <FieldRow label="Plaque d'immatriculation *">
        <input
          value={plaque}
          onChange={(e) => setPlaque(e.target.value.toUpperCase())}
          placeholder="Ex. 1234 AB 01"
          maxLength={20}
          style={inputStyle}
        />
      </FieldRow>
      <PhotoCapture label="Photo de la carte grise de l'engin" value={photo} onChange={setPhoto} capture="environment" required />
    </>
  );
}

function SecurMotoForm({
  nom,
  setNom,
  prenom,
  setPrenom,
  telephone,
  setTelephone,
  valeurMoto,
  setValeurMoto,
  ageMoto,
  setAgeMoto,
  sigRef,
  choixPeriodicite,
}: {
  nom: string;
  setNom: (v: string) => void;
  prenom: string;
  setPrenom: (v: string) => void;
  telephone: string;
  setTelephone: (v: string) => void;
  valeurMoto: string;
  setValeurMoto: (v: string) => void;
  ageMoto: AgeMoto;
  setAgeMoto: (v: AgeMoto) => void;
  sigRef: React.RefObject<SignaturePadHandle | null>;
  /** Choix de périodicité de la prime (annuelle/mensuelle), rendu juste avant la signature. */
  choixPeriodicite?: React.ReactNode;
}) {
  let resultat: ResultatSecurMoto | null = null;
  let erreur = "";
  try {
    resultat = calculerSecurMoto({ valeurMoto: Number(valeurMoto || 0), ageMoto });
  } catch (e) {
    erreur = e instanceof Error ? e.message : "Entrées invalides.";
  }

  return (
    <>
      <FieldRow label="Prénom *">
        <input value={prenom} onChange={(e) => setPrenom(e.target.value)} placeholder="Votre prénom" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Nom *">
        <input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Votre nom" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Valeur de la moto à neuf (FCFA) * (limité à 700 000 FCFA)">
        <input
          value={valeurMoto}
          onChange={(e) => setValeurMoto(e.target.value.replace(/\D/g, ""))}
          type="text"
          inputMode="numeric"
          placeholder="Ex. 615 000"
          style={inputStyle}
        />
      </FieldRow>
      <FieldRow label="Âge de la moto * (par rapport à la date d'acquisition)">
        <select
          value={ageMoto}
          onChange={(e) => setAgeMoto(e.target.value as AgeMoto)}
          style={inputStyle}
        >
          <option value="NEUVE">Neuve</option>
          <option value="1 AN">1 an</option>
          <option value="2 ANS">2 ans</option>
        </select>
      </FieldRow>
      <FieldRow label="Téléphone * (pour recevoir votre confirmation)">
        <PhoneInput value={telephone} onChange={setTelephone} />
      </FieldRow>

      <div
        style={{
          background: "var(--sim-primary-50, #e6f1fb)",
          borderRadius: 12,
          padding: "14px 16px",
          margin: "18px 0",
        }}
      >
        <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 10, color: "#004b9c" }}>Aperçu du devis</div>
        {resultat ? (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "#5b6b80", marginBottom: 4 }}>
              <span>Capital garanti</span>
              <span>{fcfa(resultat.capitalGaranti)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "#5b6b80", marginBottom: 4 }}>
              <span>Prime nette HT</span>
              <span>{fcfa(resultat.primeNetteHT)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "#5b6b80", marginBottom: 4 }}>
              <span>Accessoires</span>
              <span>{fcfa(resultat.accessoires)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "#5b6b80", marginBottom: 8 }}>
              <span>Taxes</span>
              <span>{fcfa(resultat.taxes)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 16, fontWeight: 800, color: "#004b9c" }}>
              <span>PRIME TTC ANNUELLE</span>
              <span>{fcfa(resultat.primeTTC)}</span>
            </div>
          </>
        ) : (
          <div style={{ fontSize: 12.5, color: "#5b6b80" }}>
            {erreur || "Renseignez les champs ci-dessus pour voir le montant de votre prime."}
          </div>
        )}
      </div>

      {choixPeriodicite}

      <SignaturePad ref={sigRef} label="Signature (obligatoire)" />
    </>
  );
}

// SecurHome (2026-09-03) — Assurances Dommages, incendie uniquement, tarif
// fixe par nombre de pièces (pas de devis calculé, contrairement à
// SecurHome+) : le prospect choisit son nombre de pièces (capital garanti +
// prime TTC affichés en direct) puis précise s'il est locataire ou
// propriétaire de la maison à assurer.
function SecurhomeIncendieForm({
  nom,
  setNom,
  prenom,
  setPrenom,
  telephone,
  setTelephone,
  nombrePieces,
  setNombrePieces,
  statutOccupation,
  setStatutOccupation,
  tarifsFormule,
  sigRef,
  choixPeriodicite,
}: {
  nom: string;
  setNom: (v: string) => void;
  prenom: string;
  setPrenom: (v: string) => void;
  telephone: string;
  setTelephone: (v: string) => void;
  nombrePieces: "" | "1" | "2" | "3" | "4" | "5";
  setNombrePieces: (v: "1" | "2" | "3" | "4" | "5") => void;
  statutOccupation: "proprietaire" | "locataire" | "";
  setStatutOccupation: (v: "proprietaire" | "locataire") => void;
  tarifsFormule: TarifFormule[];
  sigRef: React.RefObject<SignaturePadHandle | null>;
  /** Choix de périodicité de la prime (annuelle/mensuelle), rendu juste avant la signature. */
  choixPeriodicite?: React.ReactNode;
}) {
  const tarif = nombrePieces ? tarifsFormule.find((t) => t.libelleVariante === nombrePieces) ?? null : null;

  return (
    <>
      <FieldRow label="Prénom *">
        <input value={prenom} onChange={(e) => setPrenom(e.target.value)} placeholder="Votre prénom" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Nom *">
        <input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Votre nom" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Téléphone * (pour recevoir votre confirmation)">
        <PhoneInput value={telephone} onChange={setTelephone} />
      </FieldRow>
      <FieldRow label="Nombre de pièces de la maison *">
        <select
          value={nombrePieces}
          onChange={(e) => setNombrePieces(e.target.value as "1" | "2" | "3" | "4" | "5")}
          style={inputStyle}
        >
          <option value="">Sélectionnez le nombre de pièces...</option>
          {(["1", "2", "3", "4", "5"] as const).map((n) => (
            <option key={n} value={n}>
              {n} pièce{n === "1" ? "" : "s"}
            </option>
          ))}
        </select>
      </FieldRow>

      {tarif && (
        <div
          style={{
            background: "var(--sim-primary-50, #e6f1fb)",
            borderRadius: 12,
            padding: "14px 16px",
            margin: "0 0 18px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#5b6b80" }}>
            <span>Capital garanti</span>
            <strong style={{ color: "#0f1b2d" }}>{fcfa(tarif.capitalGaranti)}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 13, color: "#5b6b80" }}>Prime TTC annuelle</span>
            <strong style={{ fontSize: 18, color: "#004b9c" }}>{fcfa(tarif.prime)}</strong>
          </div>
        </div>
      )}

      <FieldRow label="Êtes-vous locataire ou propriétaire de cette maison ? *">
        <div style={{ display: "flex", gap: 20 }}>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="radio" checked={statutOccupation === "proprietaire"} onChange={() => setStatutOccupation("proprietaire")} />
            Propriétaire
          </label>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
            <input type="radio" checked={statutOccupation === "locataire"} onChange={() => setStatutOccupation("locataire")} />
            Locataire
          </label>
        </div>
      </FieldRow>

      {choixPeriodicite}

      <SignaturePad ref={sigRef} label="Signature (obligatoire)" />
    </>
  );
}

// Assurances Santé (2026-10-08) — Solo, Duo, Famille. Une carte par formule :
// le taux de prise en charge (70 % ou 80 %) et la prime annuelle. Les garanties
// étant les mêmes pour toutes les formules, elles sont affichées une seule
// fois sous le sélecteur.
function FormuleSanteCard({
  tarif,
  selected,
  onSelect,
}: {
  tarif: TarifFormule;
  selected: boolean;
  onSelect: () => void;
}) {
  const taux = tarif.donneesSpecifiques?.tauxPriseEnCharge;
  return (
    <button
      type="button"
      onClick={onSelect}
      style={{
        width: "100%",
        padding: "18px 22px",
        border: `2px solid ${selected ? "var(--sim-primary)" : "var(--border-strong)"}`,
        borderRadius: 14,
        background: selected ? "var(--sim-primary-50)" : "#fff",
        cursor: "pointer",
        textAlign: "left",
        transition: "all 0.15s",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
      }}
    >
      <div>
        <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text)" }}>
          {taux != null ? `Prise en charge à ${taux} %` : "Formule"}
        </div>
        <div style={{ marginTop: 4, fontSize: 22, fontWeight: 800, color: "var(--sim-primary)" }}>
          {fcfa(tarif.prime)}
        </div>
        <div style={{ marginTop: 2, color: "var(--text-2)", fontSize: 13 }}>par an</div>
      </div>
      <div
        style={{
          width: 22,
          height: 22,
          borderRadius: "50%",
          border: `2px solid ${selected ? "var(--sim-primary)" : "var(--border-strong)"}`,
          background: selected ? "var(--sim-primary)" : "transparent",
          flexShrink: 0,
          display: "grid",
          placeItems: "center",
        }}
      >
        {selected && (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M2 6l3 3 5-5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </div>
    </button>
  );
}

/** Fiche d'une personne couverte en plus du souscripteur (conjoint ou enfant). */
function PersonneSanteFields({
  titre,
  conjoint,
  lieuSouscripteur,
  valeur,
  onChange,
  onRetirer,
}: {
  titre: string;
  /** Conjoint : profession obligatoire et téléphone demandé (bulletin d'adhésion) ; enfant : profession facultative. */
  conjoint?: boolean;
  /** Lieu de résidence du souscripteur, proposé en un clic. */
  lieuSouscripteur?: string;
  valeur: SaisiePersonneSante;
  onChange: (v: SaisiePersonneSante) => void;
  onRetirer?: () => void;
}) {
  const boutonSexe = (v: "masculin" | "feminin", libelle: string) => (
    <button
      type="button"
      onClick={() => onChange({ ...valeur, sexe: v })}
      style={{
        flex: 1,
        height: 44,
        borderRadius: 10,
        border: valeur.sexe === v ? "1.5px solid #004b9c" : "1.5px solid #dde3ec",
        background: valeur.sexe === v ? "#e6f1fb" : "#fff",
        color: valeur.sexe === v ? "#004b9c" : "#5b6b80",
        fontWeight: 700,
        fontSize: 14,
        cursor: "pointer",
      }}
    >
      {libelle}
    </button>
  );
  return (
    <div
      style={{
        border: "1px solid var(--border-strong, #dde3ec)",
        borderRadius: 12,
        padding: "14px 14px 2px",
        marginBottom: 14,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{titre}</div>
        {onRetirer && (
          <button
            type="button"
            onClick={onRetirer}
            style={{ background: "none", border: "none", padding: 0, color: "#dc2626", fontWeight: 600, fontSize: 13, cursor: "pointer" }}
          >
            Retirer
          </button>
        )}
      </div>
      <FieldRow label="Prénom *">
        <input value={valeur.prenom} onChange={(e) => onChange({ ...valeur, prenom: e.target.value })} placeholder="Prénom" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Nom *">
        <input value={valeur.nom} onChange={(e) => onChange({ ...valeur, nom: e.target.value })} placeholder="Nom" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Date de naissance *">
        <DateNaissanceInput value={valeur.dateNaissance} onChange={(v) => onChange({ ...valeur, dateNaissance: v })} />
      </FieldRow>
      <FieldRow label="Sexe *">
        <div style={{ display: "flex", gap: 8 }}>
          {boutonSexe("masculin", "♂ Masculin")}
          {boutonSexe("feminin", "♀ Féminin")}
        </div>
      </FieldRow>
      <FieldRow label="Lieu de résidence *">
        <input
          value={valeur.lieuResidence}
          onChange={(e) => onChange({ ...valeur, lieuResidence: e.target.value })}
          placeholder="Ex : Cocody Riviera 3, Abidjan"
          style={inputStyle}
        />
        {lieuSouscripteur && lieuSouscripteur.trim().length >= 2 && valeur.lieuResidence !== lieuSouscripteur && (
          <button
            type="button"
            onClick={() => onChange({ ...valeur, lieuResidence: lieuSouscripteur })}
            style={{ background: "none", border: "none", padding: 0, marginTop: 5, color: "#004b9c", fontWeight: 600, fontSize: 12.5, cursor: "pointer" }}
          >
            Même lieu de résidence que le souscripteur
          </button>
        )}
      </FieldRow>
      <FieldRow label={conjoint ? "Profession *" : "Profession (facultatif — ex : élève, étudiant)"}>
        <input
          value={valeur.profession}
          onChange={(e) => onChange({ ...valeur, profession: e.target.value })}
          placeholder={conjoint ? "Ex : Commerçante, Enseignant…" : "Ex : Élève"}
          style={inputStyle}
        />
      </FieldRow>
      <FieldRow label="N° CMU (optionnel)">
        <input value={valeur.numeroCmu} onChange={(e) => onChange({ ...valeur, numeroCmu: e.target.value })} placeholder="Ex : CMU123456789" style={inputStyle} />
      </FieldRow>
      {conjoint && (
        <FieldRow label="Téléphone mobile (optionnel)">
          <PhoneInput value={valeur.telephone || PHONE_PREFIX} onChange={(v) => onChange({ ...valeur, telephone: v === PHONE_PREFIX ? "" : v })} />
        </FieldRow>
      )}
    </div>
  );
}

// Formulaire commun aux trois produits Santé : identité du souscripteur (assuré
// principal), puis les personnes couvertes selon le produit — personne pour
// Solo, le conjoint pour Duo, le conjoint et jusqu'à 3 enfants pour Famille.
// Le serveur revérifie cette composition.
function AssuranceSanteForm({
  produit,
  nom,
  setNom,
  telephone,
  setTelephone,
  dateNaissance,
  setDateNaissance,
  sexe,
  setSexe,
  fiche,
  setFiche,
  conjoint,
  setConjoint,
  enfants,
  setEnfants,
}: {
  produit: ProduitSante;
  /** « Nom complet » de l'assuré principal, enregistré tel quel. */
  nom: string;
  setNom: (v: string) => void;
  telephone: string;
  setTelephone: (v: string) => void;
  dateNaissance: string;
  setDateNaissance: (v: string) => void;
  sexe: "masculin" | "feminin" | "";
  setSexe: (v: "masculin" | "feminin") => void;
  fiche: SaisieFicheSante;
  setFiche: (v: SaisieFicheSante) => void;
  conjoint: SaisiePersonneSante;
  setConjoint: (v: SaisiePersonneSante) => void;
  enfants: SaisiePersonneSante[];
  setEnfants: (v: SaisiePersonneSante[]) => void;
}) {
  const regle = COMPOSITION_SANTE[produit];
  const champ = (cle: keyof SaisieFicheSante) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFiche({ ...fiche, [cle]: e.target.value });
  const aide: React.CSSProperties = { fontSize: 12, color: "#5b6b80", marginTop: 5 };
  const alerte: React.CSSProperties = { ...aide, color: "#dc2626", fontWeight: 600 };
  const ageHorsBornes = !!dateNaissance && !ageAssurePrincipalValide(dateNaissance);
  const tensionSaisieInvalide = !!fiche.tensionArterielle.trim() && !tensionArterielleValide(fiche.tensionArterielle);
  const boutonSexe = (valeur: "masculin" | "feminin", libelle: string) => (
    <button
      type="button"
      onClick={() => setSexe(valeur)}
      style={{
        flex: 1,
        height: 44,
        borderRadius: 10,
        border: sexe === valeur ? "1.5px solid #004b9c" : "1.5px solid #dde3ec",
        background: sexe === valeur ? "#e6f1fb" : "#fff",
        color: sexe === valeur ? "#004b9c" : "#5b6b80",
        fontWeight: 700,
        fontSize: 14,
        cursor: "pointer",
      }}
    >
      {libelle}
    </button>
  );

  return (
    <>
      <FieldRow label="Nom complet *">
        <input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Ex : Kouassi Jean-Baptiste" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Profession *">
        <input value={fiche.profession} onChange={champ("profession")} placeholder="Ex : Enseignant, Commerçant…" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Lieu de résidence *">
        <input value={fiche.lieuResidence} onChange={champ("lieuResidence")} placeholder="Ex : Cocody Riviera 3, Abidjan" style={inputStyle} />
      </FieldRow>
      <FieldRow label="N° CMU (optionnel)">
        <input value={fiche.numeroCmu} onChange={champ("numeroCmu")} placeholder="Ex : CMU123456789" style={inputStyle} />
      </FieldRow>
      <FieldRow label="Téléphone mobile *">
        <PhoneInput value={telephone} onChange={setTelephone} />
      </FieldRow>
      <FieldRow label="Email (optionnel)">
        <input type="email" value={fiche.email} onChange={champ("email")} placeholder="Ex : kouassi@email.com" style={inputStyle} />
        {!emailFacultatifValide(fiche.email) && <div style={alerte}>Adresse email invalide.</div>}
      </FieldRow>
      <FieldRow label="Sexe *">
        <div style={{ display: "flex", gap: 8 }}>
          {boutonSexe("masculin", "♂ Homme")}
          {boutonSexe("feminin", "♀ Femme")}
        </div>
      </FieldRow>
      <FieldRow label="Situation matrimoniale *">
        <select value={fiche.situationMatrimoniale} onChange={champ("situationMatrimoniale")} style={inputStyle}>
          <option value="">Sélectionner…</option>
          {SITUATIONS_MATRIMONIALES.map((s) => (
            <option key={s.valeur} value={s.valeur}>
              {s.libelle}
            </option>
          ))}
        </select>
      </FieldRow>
      <div style={{ display: "flex", gap: 10 }}>
        <div style={{ flex: 1 }}>
          <FieldRow label="Poids (kg) *">
            <input inputMode="decimal" value={fiche.poidsKg} onChange={champ("poidsKg")} placeholder="Ex : 70" style={inputStyle} />
          </FieldRow>
        </div>
        <div style={{ flex: 1 }}>
          <FieldRow label="Taille (cm) *">
            <input inputMode="decimal" value={fiche.tailleCm} onChange={champ("tailleCm")} placeholder="Ex : 170" style={inputStyle} />
          </FieldRow>
        </div>
      </div>
      <FieldRow label="Date de naissance *">
        <DateNaissanceInput value={dateNaissance} onChange={setDateNaissance} />
        <div style={ageHorsBornes ? alerte : aide}>
          Conditions : entre {AGE_MIN_ASSURE_PRINCIPAL} et {AGE_MAX_ASSURE_PRINCIPAL} ans
        </div>
      </FieldRow>
      <FieldRow label="Tension artérielle *">
        <input inputMode="numeric" value={fiche.tensionArterielle} onChange={champ("tensionArterielle")} placeholder="...../....." style={inputStyle} />
        <div style={tensionSaisieInvalide ? alerte : aide}>Format : systolique/diastolique (ex : 120/80)</div>
      </FieldRow>
      <FieldRow label="Groupe sanguin *">
        <select value={fiche.groupeSanguin} onChange={champ("groupeSanguin")} style={inputStyle}>
          <option value="">Sélectionner…</option>
          {GROUPES_SANGUINS.map((g) => (
            <option key={g} value={g}>
              {libelleGroupeSanguin(g)}
            </option>
          ))}
        </select>
      </FieldRow>

      {regle.conjoint !== "aucun" && (
        <>
          <div style={{ fontWeight: 800, fontSize: 17, margin: "10px 0 6px" }}>Personnes couvertes</div>
          <div style={{ color: "#5b6b80", fontSize: 13, marginBottom: 14 }}>
            {produit === "sante_duo"
              ? "Vous et votre conjoint(e)."
              : "Vous, votre conjoint(e) et jusqu'à 3 enfants."}
          </div>

          <PersonneSanteFields titre="Conjoint(e)" conjoint lieuSouscripteur={fiche.lieuResidence} valeur={conjoint} onChange={setConjoint} />

          {enfants.map((enfant, i) => (
            <PersonneSanteFields
              key={i}
              titre={`Enfant ${i + 1}`}
              lieuSouscripteur={fiche.lieuResidence}
              valeur={enfant}
              onChange={(v) => setEnfants(enfants.map((e, j) => (j === i ? v : e)))}
              onRetirer={() => setEnfants(enfants.filter((_, j) => j !== i))}
            />
          ))}
          {enfants.length < regle.enfantsMax && (
            <button
              type="button"
              onClick={() => setEnfants([...enfants, SAISIE_PERSONNE_SANTE_VIDE])}
              style={{
                width: "100%",
                padding: "11px 0",
                marginBottom: 18,
                background: "#fff",
                color: "#004b9c",
                border: "1.5px dashed #004b9c",
                borderRadius: 12,
                fontWeight: 700,
                fontSize: 14,
                cursor: "pointer",
              }}
            >
              + Ajouter un enfant ({enfants.length}/{regle.enfantsMax})
            </button>
          )}
        </>
      )}
    </>
  );
}

export default function Souscription() {
  const { token, produit: produitParam } = useParams<{ token: string; produit?: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const paidId = searchParams.get("paid");
  const retryId = searchParams.get("retry");
  const paiementEchec = searchParams.get("paiement") === "echec";
  // Avant la résolution du QR (ou pour le retour Wave, où qrInfo n'est pas
  // encore chargé), le produit vient du segment d'URL — "accident" par
  // défaut pour compat avec l'ancienne route /souscription/:token.
  const produitEffectif = produitParam || "accident";

  const [step, setStep] = useState<Step>("loading");
  const [qrInfo, setQrInfo] = useState<QrInfo | null>(null);
  const [chooserBrancheInfo, setChooserBrancheInfo] = useState<ChooserBrancheInfo | null>(null);
  const [chooserInfo, setChooserInfo] = useState<ChooserInfo | null>(null);
  const [tarifsAcc, setTarifsAcc] = useState<TarifAccident[]>([]);
  const [selectedTarifId, setSelectedTarifId] = useState<number | null>(null);
  const [tarifsFormule, setTarifsFormule] = useState<TarifFormule[]>([]);
  const [selectedFormule, setSelectedFormule] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Champs accident
  const [nom, setNom] = useState("");
  const [prenom, setPrenom] = useState("");
  const [telephone, setTelephone] = useState(PHONE_PREFIX);
  const [dateNaissance, setDateNaissance] = useState("");
  // Affiché sur la carte de prise en charge (refonte Novelia) — partagé par
  // les branches accident-like, RelaxVoyage et RelaxMoto/RelaxAuto.
  const [sexe, setSexe] = useState<"masculin" | "feminin" | "">("");
  // Requis par l'intégration NOVELIA (services/novelia.ts) — partagés par
  // RelaxVoyage et RelaxAccidents Frais Médicaux[_livreurs].
  // « M. » par défaut (2026-12-11) : la civilité est exigée par NOVELIA pour la carte de prise en charge.
  const [civilite, setCivilite] = useState<"M." | "MLLE" | "MME" | "">("M.");
  const [ville, setVille] = useState("");
  const [commune, setCommune] = useState("");
  const [adresse, setAdresse] = useState("");
  const [numeroPieceIdentite, setNumeroPieceIdentite] = useState("");
  // RelaxVoyage uniquement : pièce d'identité SANS selfie (pas de carte de
  // prise en charge pour ce produit, voir composants/ActionsDocumentsClient.tsx).
  const [typePieceVoyage, setTypePieceVoyage] = useState<"CNI" | "Passeport">("CNI");
  const [piecePhotoVoyage, setPiecePhotoVoyage] = useState<string | null>(null);
  const sigRef = useRef<SignaturePadHandle>(null);
  // Capturée au moment de quitter l'étape "infos" (avant l'écran de
  // récapitulatif) : le pavé de signature est démonté dès que step passe à
  // "confirm" (rendu conditionnel), ce qui vide sigRef.current — sans cette
  // capture, handleSubmit lirait un ref nul et enverrait toujours "pas de
  // signature", quoi que le client ait dessiné.
  const [signatureCapturee, setSignatureCapturee] = useState<string | null>(null);
  const [retrySignature, setRetrySignature] = useState<string | null>(null);
  const retrySigRef = useRef<SignaturePadHandle>(null);

  // Champs incendie
  const [telephoneInc, setTelephoneInc] = useState(PHONE_PREFIX);
  const [prenomInc, setPrenomInc] = useState("");
  const [nomInc, setNomInc] = useState("");
  const [villeInc, setVilleInc] = useState("");
  const [communeInc, setCommuneInc] = useState("");
  const [refFactureInc, setRefFactureInc] = useState("");
  // Nouveau scénario (QR sélecteur, plus de QR dédié par formule) : le
  // montant de l'achat détermine la formule (seuil 250 000 FCFA) — saisi
  // avant le reste du formulaire. Vide/non numérique = étape pas encore
  // franchie. Non pertinent pour un ancien QR précis déjà imprimé (voir
  // POST /public/souscriptions/incendie, qui l'ignore dans ce cas).
  const [montantAchatInc, setMontantAchatInc] = useState("");
  const [montantAchatIncConfirme, setMontantAchatIncConfirme] = useState(false);

  // Champs RelaxVoyage (en plus de nom/prenom/telephone/dateNaissance,
  // partagés avec la branche isAccidentLike ci-dessus)
  const [compagnie, setCompagnie] = useState("");
  const [lieuDepart, setLieuDepart] = useState("");
  const [lieuArrivee, setLieuArrivee] = useState("");
  const [numeroTicket, setNumeroTicket] = useState("");
  const [dateDepart, setDateDepart] = useState("");
  const [numeroPersonneContact, setNumeroPersonneContact] = useState(PHONE_PREFIX);

  // Champs RelaxAccidents générale — tarif fixe (classe d'activité × statut
  // CNPS), voir relaxAccidentsGenerale.ts. `nom`/`prenom`/`telephone`/
  // `dateNaissance`/`sexe`/`sigRef` sont partagés avec les branches
  // isAccidentLike/isRelaxVoyage ci-dessus.
  const [classeRelaxAccidents, setClasseRelaxAccidents] = useState<Classe | "">("");
  const [cnpsDeclare, setCnpsDeclare] = useState<boolean | null>(null);
  // Moyen de déplacement — un supplément forfaitaire s'ajoute si Moto/Tricycle
  // est choisi (voir SURCHARGE_MOTO_TRICYCLE_RELAXACCIDENTS_GENERALE).
  const [moyenDeplacementRa, setMoyenDeplacementRa] = useState<MoyenDeplacementRelaxAccidentsGenerale | "">("");
  // Pièce d'identité (CNI ou Passeport — pas de Permis, contrairement à
  // RelaxMoto/Auto/Frais Médicaux) + selfie, capturées avant paiement.
  const [typePieceRa, setTypePieceRa] = useState<"CNI" | "Passeport">("CNI");
  const [piecePhotoRa, setPiecePhotoRa] = useState<string | null>(null);
  const [selfiePhotoRa, setSelfiePhotoRa] = useState<string | null>(null);
  // Requis par l'intégration NOVELIA (services/novelia.ts).
  const [civiliteRa, setCiviliteRa] = useState<"M." | "MLLE" | "MME" | "">("M.");
  const [villeRa, setVilleRa] = useState("");
  const [communeRa, setCommuneRa] = useState("");
  const [adresseRa, setAdresseRa] = useState("");
  const [numeroPieceRa, setNumeroPieceRa] = useState("");

  // Champs SecurPro (Assurances Dommages) — réutilise calculerSecurpro déjà
  // utilisé côté IMF (offline/tarification.ts). `nom`/`prenom`/`telephone`/
  // `sigRef` partagés avec les branches ci-dessus.
  const [nomCommercialSp, setNomCommercialSp] = useState("");
  const [villeSp, setVilleSp] = useState("");
  const [communeSp, setCommuneSp] = useState("");
  const [refFactureSp, setRefFactureSp] = useState("");
  const [classeSp, setClasseSp] = useState<1 | 2 | 3 | 4 | "">("");
  const [statutOccupationSp, setStatutOccupationSp] = useState<"proprietaire" | "locataire">("proprietaire");
  const [valeurBatimentSp, setValeurBatimentSp] = useState("");
  const [loyerMensuelSp, setLoyerMensuelSp] = useState("");
  const [contenuSp, setContenuSp] = useState("0");
  const [dansMarcheSp, setDansMarcheSp] = useState(false);
  const [gardienSp, setGardienSp] = useState(false);
  const [extincteurSp, setExtincteurSp] = useState(false);
  const [volContenuSp, setVolContenuSp] = useState(false);
  const [majorationVolContenuSp, setMajorationVolContenuSp] = useState(false);
  const [volCaisseCapitalSp, setVolCaisseCapitalSp] = useState("");
  const [majorationVolCaisseSp, setMajorationVolCaisseSp] = useState(false);
  const [ddeCapitalSp, setDdeCapitalSp] = useState("");
  const [deCapitalSp, setDeCapitalSp] = useState("");
  const [bdgCapitalSp, setBdgCapitalSp] = useState("");
  const [baremeSecurpro, setBaremeSecurpro] = useState<BaremeClasseSecurpro[] | null>(null);

  // Champs SecurHome+ (Assurances Dommages) — moteur en dur (pas de barème
  // admin), voir frontend/src/securhomeDommages.ts. `nom`/`prenom`/`telephone`/
  // `sigRef` partagés avec les branches ci-dessus.
  const [villeSh, setVilleSh] = useState("");
  const [communeSh, setCommuneSh] = useState("");
  const [refFactureSh, setRefFactureSh] = useState("");
  const [nombrePiecesSh, setNombrePiecesSh] = useState("");
  const [statutOccupationSh, setStatutOccupationSh] = useState<"proprietaire" | "locataire">("proprietaire");
  const [valeurBatimentSh, setValeurBatimentSh] = useState("");
  const [loyerMensuelSh, setLoyerMensuelSh] = useState("");
  const [contenuSh, setContenuSh] = useState("0");
  const [gardienSh, setGardienSh] = useState(false);
  const [extincteurSh, setExtincteurSh] = useState(false);
  const [cameraSh, setCameraSh] = useState(false);
  const [volContenuSh, setVolContenuSh] = useState(false);
  const [ddeCapitalSh, setDdeCapitalSh] = useState("");
  const [deCapitalSh, setDeCapitalSh] = useState("");
  const [bdgCapitalSh, setBdgCapitalSh] = useState("");

  // Champs SecurMoto (Assurances Dommages) — moteur en dur (pas de barème
  // admin), voir frontend/src/securMoto.ts. `nom`/`prenom`/`telephone`/
  // `sigRef` partagés avec les branches ci-dessus.
  const [valeurMotoSm, setValeurMotoSm] = useState("");
  const [ageMotoSm, setAgeMotoSm] = useState<AgeMoto>("NEUVE");
  // Champs complémentaires (2026-11-19), exigés aussi par le serveur (services/champsDommages.ts) :
  // SecurHome / SecurHome+ → références CIE (SecurHome+ : `refFactureSh`) et SODECI (facultative),
  // lieu d'habitation précis, photo de la facture ; SecurMoto → plaque et photo de la carte grise.
  const [refCieSecurhome, setRefCieSecurhome] = useState("");
  const [refSodeciLog, setRefSodeciLog] = useState("");
  const [lieuHabitationLog, setLieuHabitationLog] = useState("");
  const [photoFactureLog, setPhotoFactureLog] = useState<string | null>(null);
  const [plaqueSm, setPlaqueSm] = useState("");
  const [photoCarteGriseSm, setPhotoCarteGriseSm] = useState<string | null>(null);
  function champsDommagesIncomplets(produit: string | undefined): boolean {
    if (produit === "securhome" || produit === "securhome_dommages") {
      const cie = produit === "securhome" ? refCieSecurhome : refFactureSh;
      return !cie.trim() || lieuHabitationLog.trim().length < 5 || !photoFactureLog;
    }
    if (produit === "securmoto") return plaqueSm.replace(/[^A-Za-z0-9]/g, "").length < 4 || !photoCarteGriseSm;
    return false;
  }

  // Champs SecurHome (Assurances Dommages, incendie uniquement, tarif fixe
  // par nombre de pièces) — `nom`/`prenom`/`telephone`/`sigRef` partagés avec
  // les branches ci-dessus.
  const [nombrePiecesSecurhome, setNombrePiecesSecurhome] = useState<"" | "1" | "2" | "3" | "4" | "5">("");
  const [statutOccupationSecurhome, setStatutOccupationSecurhome] = useState<"proprietaire" | "locataire" | "">("");

  // Champs Assurances Santé (Solo, Duo, Famille) — personnes couvertes en plus
  // du souscripteur. `nom`/`prenom`/`telephone`/`dateNaissance`/`sigRef` et la
  // formule (`selectedFormule`) sont partagés avec les branches ci-dessus.
  // Fiche de l'assuré principal (profession, résidence, poids, taille,
  // tension, groupe sanguin…) — `nom` porte ici le « Nom complet ».
  const [ficheSante, setFicheSante] = useState<SaisieFicheSante>(SAISIE_FICHE_SANTE_VIDE);
  const [conjointSante, setConjointSante] = useState<SaisiePersonneSante>(SAISIE_PERSONNE_SANTE_VIDE);
  const [enfantsSante, setEnfantsSante] = useState<SaisiePersonneSante[]>([]);
  // Questionnaire médical (page qui suit les informations) : questions servies
  // par le serveur, réponses de chaque personne assurée (assuré principal
  // d'abord, puis conjoint, puis enfants) et mention « exact et sincère ».
  const [rubriquesSante, setRubriquesSante] = useState<RubriqueSante[] | null>(null);
  const [reponsesSante, setReponsesSante] = useState<ReponsesSante[]>([]);
  const [declareSante, setDeclareSante] = useState(false);

  // Champs RelaxMoto/RelaxAuto
  const [tarifsRelax, setTarifsRelax] = useState<TarifRelax[]>([]);
  const [cycle, setCycle] = useState<"annuel" | "mensuel">("annuel");
  // Périodicité de la prime des produits Assurances Dommages : aucun choix par
  // défaut, le client doit choisir (voir ChoixPeriodiciteDommages).
  const [cycleDommages, setCycleDommages] = useState<"" | CycleDommages>("");
  // Nombre de cycles payés d'avance (curseur) — 1 par défaut, comme avant.
  const [nombrePeriodes, setNombrePeriodes] = useState(1);
  const [nomRx, setNomRx] = useState("");
  const [prenomRx, setPrenomRx] = useState("");
  const [telephoneRx, setTelephoneRx] = useState(PHONE_PREFIX);
  // Un client qui a déjà un espace doit s'y connecter pour souscrire un autre produit : on le lui annonce
  // dès que le numéro est saisi (le serveur refuse de toute façon à la fin, voir services/accesClient.ts).
  const [messageEspaceClient, setMessageEspaceClient] = useState("");
  // Un client ne peut détenir qu'UN produit RelaxAccidents (RelaxVoyage excepté) : annoncé lui aussi dès la saisie.
  const [messageCumul, setMessageCumul] = useState("");
  // Déclaré avant l'effet ci-dessous, qui le lit dans ses dépendances (requis par l'intégration NOVELIA).
  const [numeroPieceRx, setNumeroPieceRx] = useState("");
  useEffect(() => {
    // Le client est reconnu par son numéro, mais aussi par sa pièce d'identité ou ses nom + prénoms +
    // date de naissance (un autre numéro ne suffit plus à contourner la règle) — un jeu de champs par
    // famille de formulaire. Seuls les jeux qui portent au moins un critère complet sont envoyés.
    const identites = [
      { telephone, nom, prenom, dateNaissance, numeroPieceIdentite: numeroPieceIdentite || numeroPieceRa },
      { telephone: telephoneRx, nom: nomRx, prenom: prenomRx, dateNaissance, numeroPieceIdentite: numeroPieceRx },
      { telephone: telephoneInc, nom: nomInc, prenom: prenomInc, dateNaissance: "", numeroPieceIdentite: "" },
    ]
      .map((i) => ({ ...i, telephone: phoneInvalid(i.telephone) ? "" : i.telephone }))
      .filter(
        (i) =>
          i.telephone !== "" ||
          i.numeroPieceIdentite.trim().length >= 5 ||
          (i.nom.trim() !== "" && i.prenom.trim() !== "" && /^\d{4}-\d{2}-\d{2}$/.test(i.dateNaissance))
      );
    if (identites.length === 0) {
      setMessageEspaceClient("");
      setMessageCumul("");
      return;
    }
    let annule = false;
    const minuteur = setTimeout(async () => {
      let connexion = "";
      let cumul = "";
      for (const identite of identites) {
        try {
          // POST : nom, date de naissance et pièce ne doivent pas passer dans l'URL.
          const res = await fetch(`${BASE}/public/espace-client`, {
            method: "POST",
            headers: entetesJsonClient(),
            body: JSON.stringify({
              ...identite,
              dateNaissance: identite.dateNaissance || undefined,
              numeroPieceIdentite: identite.numeroPieceIdentite || undefined,
              produit: qrInfo?.produit ?? undefined,
            }),
          });
          const data = (await res.json()) as { connexionRequise?: boolean; message?: string; cumulInterdit?: boolean; messageCumul?: string };
          if (annule) return;
          if (data.connexionRequise && !connexion) {
            connexion = data.message ?? "Connectez-vous à votre espace client pour souscrire à un autre produit.";
          }
          if (data.cumulInterdit && !cumul) {
            cumul = data.messageCumul ?? "Vous avez déjà souscrit un produit RelaxAccidents : un client ne peut en détenir qu'un seul.";
          }
        } catch {
          /* vérification indicative : le serveur contrôle de toute façon à la souscription */
        }
      }
      if (annule) return;
      setMessageEspaceClient(connexion);
      setMessageCumul(cumul);
    }, 500);
    return () => {
      annule = true;
      clearTimeout(minuteur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    telephone, nom, prenom, dateNaissance, numeroPieceIdentite, numeroPieceRa,
    telephoneRx, nomRx, prenomRx, numeroPieceRx,
    telephoneInc, nomInc, prenomInc,
    qrInfo?.produit,
  ]);
  const espaceExistant = messageEspaceClient !== "";
  const cumulInterdit = messageCumul !== "";
  const [typePieceRx, setTypePieceRx] = useState<"CNI" | "Permis">("CNI");
  const [piecePhotoRx, setPiecePhotoRx] = useState<string | null>(null);
  const [selfiePhotoRx, setSelfiePhotoRx] = useState<string | null>(null);
  // Requis par l'intégration NOVELIA (services/novelia.ts).
  const [civiliteRx, setCiviliteRx] = useState<"M." | "MLLE" | "MME" | "">("M.");
  const [villeRx, setVilleRx] = useState("");
  const [communeRx, setCommuneRx] = useState("");
  const [adresseRx, setAdresseRx] = useState("");
  // RelaxAccidents Frais Médicaux : le produit exclut les livreurs, le
  // souscripteur doit le déclarer explicitement avant de pouvoir payer.
  const [declarePasLivreur, setDeclarePasLivreur] = useState(false);
  // Bénéficiaire de la garantie Décès (nom + téléphone) — RelaxMoto/RelaxAuto, RelaxVoyage,
  // RelaxAccidents générale, et RelaxAccidents Frais Médicaux (Décès inclus dans la formule).
  const [beneficiaireNom, setBeneficiaireNom] = useState("");
  const [beneficiaireTel, setBeneficiaireTel] = useState(PHONE_PREFIX);

  // Moyen de paiement choisi à l'écran de vérification — Wave (redirection,
  // historique) ou Djogana/Peya Pay (OTP, sans redirection).
  const [moyenPaiement, setMoyenPaiement] = useState<"wave" | "djogana" | "orange_money">("wave");
  // Orange Money (page Orange hébergée, comme Wave) : proposé seulement si le serveur a ses identifiants.
  const [orangeMoneyDispo, setOrangeMoneyDispo] = useState(false);
  // Peya pay n'est proposé que si le serveur le confirme (production avec
  // identifiants configurés) — voir GET /public/moyens-paiement. Faux par
  // défaut : tant que la réponse n'est pas arrivée (ou en cas d'échec), seul
  // Wave est affiché, jamais un moyen que le serveur refuserait.
  const [djoganaDispo, setDjoganaDispo] = useState(false);
  // Paiement désactivé pour le partenaire d'origine du QR (Super Administrateur) : le client souscrit sans
  // payer — plus de choix Wave/Djogana, la souscription est confirmée aussitôt (services/paiementDesactive.ts).
  const [paiementDesactive, setPaiementDesactive] = useState(false);
  useEffect(() => {
    let annule = false;
    fetch(`${BASE}/public/moyens-paiement${token ? `?qrToken=${encodeURIComponent(token)}` : ""}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { djogana?: boolean; orangeMoney?: boolean; paiementDesactive?: boolean } | null) => {
        if (annule) return;
        const dispo = !!d?.djogana;
        const omDispo = !!d?.orangeMoney;
        setDjoganaDispo(dispo);
        setOrangeMoneyDispo(omDispo);
        setPaiementDesactive(!!d?.paiementDesactive);
        // Revient à Wave seulement si le moyen déjà choisi n'est plus proposé.
        setMoyenPaiement((m) => ((m === "djogana" && !dispo) || (m === "orange_money" && !omDispo) ? "wave" : m));
      })
      .catch(() => {
        /* serveur injoignable : Peya pay reste masqué */
      });
    return () => {
      annule = true;
    };
  }, [token]);
  // Paiement Djogana en cours : référence de la ligne à payer (renseignée par
  // finaliserApresInitiate une fois l'OTP envoyé) et état de l'écran de saisie
  // du code — voir POST /public/paiement-djogana/*.
  const [djoganaPaiement, setDjoganaPaiement] = useState<{
    type: "accident" | "echeance";
    id: string;
    telephone: string;
    successUrl?: string;
  } | null>(null);
  const [djoganaOtp, setDjoganaOtp] = useState("");
  const [djoganaSubmitting, setDjoganaSubmitting] = useState(false);
  const [djoganaError, setDjoganaError] = useState("");

  // Résultat souscription
  const [result, setResult] = useState<{
    checkoutUrl?: string;
    souscriptionId?: string;
    numeroPolice?: string;
    lienToken?: string;
    montant?: number;
    capitalGaranti?: number;
    dateDebut?: string;
    dateFin?: string;
    dateNaissance?: string;
    nom?: string;
    prenom?: string;
    telephone?: string;
    partenaire?: string;
    signature?: string | null;
    pieceIdentiteUrl?: string | null;
    selfieUrl?: string | null;
    compagnie?: string | null;
    lieuDepart?: string | null;
    lieuArrivee?: string | null;
    numeroTicket?: string | null;
    dateDepart?: string | null;
    numeroPersonneContact?: string | null;
    fraisSante?: number | null;
    bagages?: string | null;
    classe?: number | null;
    cnpsDeclare?: boolean | null;
    cycle?: "annuel" | "mensuel" | null;
    primeHT?: number | null;
    fg?: number | null;
    taxes?: number | null;
    // SecurPro (Assurances Dommages)
    nomCommercial?: string | null;
    ville?: string | null;
    communeQuartier?: string | null;
    refFacture?: string | null;
    statutOccupation?: "proprietaire" | "locataire" | null;
    valeurBatiment?: number | null;
    loyerMensuel?: number | null;
    contenu?: number | null;
    dansMarche?: boolean | null;
    nombrePieces?: number | null;
    // RelaxAccidents Frais Médicaux (grand public + Livreurs/Taxis) : capital Décès inclus dans la
    // formule, et — souscriptions d'avant le 2026-10-30 — l'ancienne option Décès facultative.
    capitalDeces?: number | null;
    optionDeces?: { capital: number; prime: number; dureeMois: number } | null;
    // SecurMoto (Assurances Dommages).
    valeurMoto?: number | null;
    ageMoto?: AgeMoto | null;
    // Assurances Santé (Solo, Duo, Famille).
    tauxPriseEnCharge?: number | null;
    nombrePersonnesAssurees?: number | null;
    resultat?: ResultatTarifImf | ResultatSecurhome | ResultatSecurMoto | null;
  } | null>(null);

  // Prime d'UN cycle pour la formule RelaxMoto/RelaxAuto sélectionnée — sert
  // à afficher le total (× nombrePeriodes). Le montant réellement facturé est
  // toujours recalculé côté serveur à partir du tarif en base.
  const primeRelaxUnitaire = tarifsRelax.find((t) => t.libelleVariante === cycle)?.prime ?? null;

  // Carte virtuelle de prise en charge — collecte pièce d'identité + selfie
  // après confirmation du paiement (accident), ou téléchargement direct
  // (relax : ces photos sont déjà capturées avant paiement).
  const [cartePieceUrl, setCartePieceUrl] = useState<string | null>(null);
  const [carteSelfieUrl, setCarteSelfieUrl] = useState<string | null>(null);
  const [cartePhotosEnvoyees, setCartePhotosEnvoyees] = useState(false);
  const [cartePhotosBusy, setCartePhotosBusy] = useState(false);
  const [carteBusy, setCarteBusy] = useState(false);
  const [carteErreur, setCarteErreur] = useState("");
  const [factureBusy, setFactureBusy] = useState(false);
  const [factureErreur, setFactureErreur] = useState("");

  useEffect(() => {
    // Retour depuis Wave après paiement réussi
    if (paidId) {
      const finaliser = async () => {
        // Les produits sur le modèle générique (RelaxMoto/RelaxAuto, et
        // désormais RelaxAccidents Frais Médicaux/RelaxVoyage) partagent les
        // mêmes routes "echeances/:id/verify" + ":id/contrat" — seul l'ancien
        // Accident garde ses routes dédiées.
        const generique = produitSurModeleGenerique(produitEffectif);
        const urlVerify = generique
          ? `${BASE}/public/souscriptions/${produitEffectif}/echeances/${paidId}/verify`
          : `${BASE}/public/souscriptions/accident/${paidId}/verify`;
        const urlContrat = generique
          ? `${BASE}/public/souscriptions/${produitEffectif}/${paidId}/contrat`
          : `${BASE}/public/souscriptions/accident/${paidId}/contrat`;

        // 1) Confirme le paiement via Wave (filet de sécurité si le webhook n'arrive pas).
        //    Plusieurs tentatives : Wave peut mettre quelques secondes à valider.
        let statut = "en_attente";
        for (let i = 0; i < 5; i++) {
          try {
            const r = await fetch(urlVerify);
            const v = await r.json();
            statut = v.statut ?? statut;
            if (statut === "confirme" || statut === "paye" || statut === "echoue") break;
          } catch {
            /* on réessaie */
          }
          await new Promise((res) => setTimeout(res, 2000));
        }

        if (statut === "echoue") {
          setErrorMsg("Le paiement n'a pas abouti. Veuillez réessayer.");
          setStep("error");
          return;
        }

        // 2) Récupère le contrat (relax : disponible seulement quand la 1ère échéance est confirmée)
        try {
          const r = await fetch(urlContrat);
          const data = await r.json();
          if (data.error) {
            // Lien de retour de paiement expiré (48 h, voir backend
            // services/retourPaiement.ts) : message dédié, sinon le client
            // croirait son paiement encore en validation et actualiserait en vain.
            setErrorMsg(
              data.code === "lien_expire"
                ? data.error
                : "Paiement en cours de validation. Actualisez la page dans quelques instants."
            );
            setStep("error");
            return;
          }
          setQrInfo({
            produit: (generique ? produitEffectif : "accident") as QrInfo["produit"],
            partenaire: { id: "", nomCommerce: data.partenaire ?? "" },
          });
          setResult({
            souscriptionId: data.souscriptionId,
            numeroPolice: data.numeroPolice,
            montant: data.montant,
            capitalGaranti: data.capitalGaranti,
            dateDebut: data.dateDebut,
            dateFin: data.dateFin,
            dateNaissance: data.dateNaissance,
            nom: data.nom,
            prenom: data.prenom,
            telephone: data.telephone,
            partenaire: data.partenaire,
            signature: data.signature,
            compagnie: data.compagnie ?? null,
            lieuDepart: data.lieuDepart ?? null,
            lieuArrivee: data.lieuArrivee ?? null,
            numeroTicket: data.numeroTicket ?? null,
            dateDepart: data.dateDepart ?? null,
            numeroPersonneContact: data.numeroPersonneContact ?? null,
            fraisSante: data.fraisSante ?? null,
            bagages: data.bagages ?? null,
            classe: data.classe ?? null,
            cnpsDeclare: data.cnpsDeclare ?? null,
            cycle: data.cycle ?? null,
            primeHT: data.primeHT ?? null,
            fg: data.fg ?? null,
            taxes: data.taxes ?? null,
            nomCommercial: data.nomCommercial ?? null,
            ville: data.ville ?? null,
            communeQuartier: data.communeQuartier ?? null,
            refFacture: data.refFacture ?? null,
            statutOccupation: data.statutOccupation ?? null,
            valeurBatiment: data.valeurBatiment ?? null,
            loyerMensuel: data.loyerMensuel ?? null,
            contenu: data.contenu ?? null,
            dansMarche: data.dansMarche ?? null,
            nombrePieces: data.nombrePieces ?? null,
            optionDeces: data.optionDeces ?? null,
            capitalDeces: data.capitalDeces ?? null,
            valeurMoto: data.valeurMoto ?? null,
            ageMoto: data.ageMoto ?? null,
            tauxPriseEnCharge: data.tauxPriseEnCharge ?? null,
            nombrePersonnesAssurees: data.nombrePersonnesAssurees ?? null,
            resultat: data.resultat ?? null,
          });
          // Le serveur ne renvoie plus les IMAGES (audit sécurité 2026-10-05),
          // seulement deux booléens "déjà déposé" — tout ce dont ce écran a besoin.
          setCartePhotosEnvoyees(!!(data.pieceIdentiteDeposee && data.selfieDeposee));
          setStep("success");
          // RelaxAccidents Frais Médicaux : pièce/selfie déjà déposées avant
          // le paiement — la carte de prise en charge est générée et
          // téléchargée automatiquement, sans étape manuelle supplémentaire.
          // Utilise directement `data.souscriptionId` (pas `result.souscriptionId`,
          // pas encore à jour dans cette fermeture au moment de l'appel).
          if (
            (produitEffectif === "relaxaccidents_fraismedicaux" ||
              produitEffectif === "relaxaccidents_fraismedicaux_livreurs") &&
            data.souscriptionId
          ) {
            telechargerCarte(produitEffectif, data.souscriptionId, paidId ?? undefined).catch((e) =>
              setCarteErreur(e instanceof Error ? e.message : "Erreur lors de la génération de la carte.")
            );
          }
        } catch {
          setErrorMsg("Erreur lors de la récupération du contrat.");
          setStep("error");
        }
      };
      finaliser();
      return;
    }

    // Relance depuis SMS (paiement échoué)
    if (retryId) {
      fetch(`${BASE}/public/souscriptions/accident/${retryId}/info`)
        .then((r) => r.json())
        .then((data) => {
          if (data.error) { setErrorMsg("Souscription introuvable."); setStep("error"); return; }
          setQrInfo({ produit: "accident", partenaire: { id: "", nomCommerce: data.partenaire } });
          setNom(data.nom);
          setPrenom(data.prenom);
          setTelephone(data.telephone);
          setDateNaissance(data.dateNaissance ? String(data.dateNaissance).slice(0, 10) : "");
          setRetrySignature(data.signature ?? null);
          setResult({ montant: data.montant, capitalGaranti: data.capitalGaranti, partenaire: data.partenaire });
          setStep("retry");
        })
        .catch(() => { setErrorMsg("Erreur lors du chargement."); setStep("error"); });
      return;
    }

    // Retour depuis Wave après échec (paramètre URL)
    if (paiementEchec) {
      setErrorMsg("Le paiement Wave a échoué ou a été annulé. Veuillez réessayer.");
      setStep("error");
      return;
    }

    if (!token) {
      setErrorMsg("Token QR manquant.");
      setStep("error");
      return;
    }

    fetch(`${BASE}/public/qr/${token}`)
      .then((r) => r.json())
      .then(async (qr) => {
        if (qr.error) {
          setErrorMsg(qr.error);
          setStep("error");
          return;
        }

        // QR unique par partenaire (refonte 2026-08-07) : premier niveau,
        // le prospect choisit d'abord son Assurance (Accidents ou Dommages).
        // Exception : lien "Souscrire" depuis l'espace client (Dashboard.tsx)
        // — l'URL embarque déjà le produit précis visé, donc on saute les
        // écrans de sélection et on va directement au formulaire pré-rempli.
        if (qr.type === "chooser-branche") {
          const branche = produitParam ? sousBrancheDuProduit(produitParam) : null;
          if (branche) {
            try {
              const r2 = await fetch(`${BASE}/public/qr/${token}?sousBranche=${branche}`);
              const qr2 = await r2.json();
              if (!qr2.error && qr2.type === "chooser") {
                const cible = (qr2.produits as ChooserProduit[]).find((p) => p.code === produitParam && p.disponible);
                if (cible) {
                  await selectionnerProduit(cible, qr2.partenaire);
                  return;
                }
                setChooserInfo(qr2);
                setStep("choose-produit");
                return;
              }
            } catch {
              /* repli sur l'écran de choix normal ci-dessous */
            }
          }
          setChooserBrancheInfo(qr);
          setStep("choose-branche");
          return;
        }

        // QR "sélecteur" : affiche la liste des produits de la sous-branche,
        // le prospect en choisit un (sauf lien "Souscrire" espace client, cf. ci-dessus).
        if (qr.type === "chooser") {
          const cible = produitParam
            ? (qr.produits as ChooserProduit[]).find((p) => p.code === produitParam && p.disponible)
            : undefined;
          if (cible) {
            await selectionnerProduit(cible, qr.partenaire);
            return;
          }
          setChooserInfo(qr);
          setStep("choose-produit");
          return;
        }

        // Santé Solo/Duo/Famille retirées de la vente (2026-12-11) : un ancien QR ou lien de
        // produit mène à la demande de groupe.
        if (estProduitSante(qr.produit)) {
          navigate(`/sante/entreprise/${token}`, { replace: true });
          return;
        }
        setQrInfo(qr);
        await chargerTarifsProduit(qr.produit);
        setStep("infos");
      })
      .catch(() => {
        setErrorMsg("Impossible de charger les informations. Veuillez réessayer.");
        setStep("error");
      });
  }, [token, paidId, retryId, paiementEchec, produitEffectif]);

  // Souscription à un nouveau produit depuis l'espace client (lien
  // "Souscrire" du Dashboard, avec ?client=1) : charge une seule fois ce
  // qu'on sait déjà de ce client, sans jamais bloquer l'affichage du
  // formulaire ni rediriger (best-effort, voir getClientProfilIdentite).
  const [clientProfil, setClientProfil] = useState<ClientProfilIdentite | null>(null);
  useEffect(() => {
    if (searchParams.get("client") === "1" && getClientToken()) {
      getClientProfilIdentite().then(setClientProfil);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Applique le pré-remplissage dès que le produit ET les données client sont
  // connus — couvre à la fois un QR pointant directement sur un produit et le
  // cas où le client passe par l'écran sélecteur avant de choisir un produit
  // (choisirProduit ci-dessous, qui fixe qrInfo lui aussi).
  useEffect(() => {
    if (qrInfo?.produit && clientProfil) prefillDepuisClient(qrInfo.produit, clientProfil);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrInfo?.produit, clientProfil]);

  /** Pré-remplit les champs déjà connus du client (voir tableau de correspondance dans le plan) — tout reste modifiable. */
  function prefillDepuisClient(produit: QrInfo["produit"], p: ClientProfilIdentite) {
    const dateNaissanceStr = p.dateNaissance ? String(p.dateNaissance).slice(0, 10) : "";
    const telephoneClient = getClientUser()?.telephone;
    if (isRelax(produit)) {
      if (p.nom) setNomRx(p.nom);
      if (p.prenom) setPrenomRx(p.prenom);
      if (telephoneClient) setTelephoneRx(telephoneClient);
      if (dateNaissanceStr) setDateNaissance(dateNaissanceStr);
      if (p.sexe) setSexe(p.sexe);
      if (p.typePiece === "CNI" || p.typePiece === "Permis") setTypePieceRx(p.typePiece);
      if (p.pieceIdentiteUrl) setPiecePhotoRx(p.pieceIdentiteUrl);
      if (p.selfieUrl) setSelfiePhotoRx(p.selfieUrl);
      if (p.civilite) setCiviliteRx(p.civilite);
      if (p.ville) setVilleRx(p.ville);
      if (p.commune) setCommuneRx(p.commune);
      if (p.adresse) setAdresseRx(p.adresse);
      if (p.numeroPieceIdentite) setNumeroPieceRx(p.numeroPieceIdentite);
      return;
    }
    if (isRelaxAccidentsFraisMedicaux(produit) || isRelaxVoyage(produit)) {
      if (p.nom) setNom(p.nom);
      if (p.prenom) setPrenom(p.prenom);
      if (telephoneClient) setTelephone(telephoneClient);
      if (dateNaissanceStr) setDateNaissance(dateNaissanceStr);
      if (p.sexe) setSexe(p.sexe);
      if (p.civilite) setCivilite(p.civilite);
      if (p.ville) setVille(p.ville);
      if (p.commune) setCommune(p.commune);
      if (p.adresse) setAdresse(p.adresse);
      if (p.numeroPieceIdentite) setNumeroPieceIdentite(p.numeroPieceIdentite);
      if (isRelaxAccidentsFraisMedicaux(produit)) {
        if (p.typePiece === "CNI" || p.typePiece === "Permis") setTypePieceRx(p.typePiece);
        if (p.pieceIdentiteUrl) setPiecePhotoRx(p.pieceIdentiteUrl);
        if (p.selfieUrl) setSelfiePhotoRx(p.selfieUrl);
      } else if (isRelaxVoyage(produit)) {
        // Pas de selfie repris (RelaxVoyage n'en collecte pas).
        if (p.typePiece === "CNI" || p.typePiece === "Passeport") setTypePieceVoyage(p.typePiece);
        if (p.pieceIdentiteUrl) setPiecePhotoVoyage(p.pieceIdentiteUrl);
      }
      return;
    }
    if (isSecurproDommages(produit) || isSecurhomeDommages(produit) || isSecurMoto(produit)) {
      if (p.nom) setNom(p.nom);
      if (p.prenom) setPrenom(p.prenom);
      if (telephoneClient) setTelephone(telephoneClient);
      return;
    }
    if (estProduitSante(produit)) {
      // Un seul champ « Nom complet » pour la Santé.
      const nomComplet = [p.nom, p.prenom].filter(Boolean).join(" ");
      if (nomComplet) setNom(nomComplet);
      if (telephoneClient) setTelephone(telephoneClient);
      if (dateNaissanceStr) setDateNaissance(dateNaissanceStr);
      if (p.sexe) setSexe(p.sexe);
      return;
    }
    if (isRelaxAccidentsGenerale(produit)) {
      if (p.nom) setNom(p.nom);
      if (p.prenom) setPrenom(p.prenom);
      if (telephoneClient) setTelephone(telephoneClient);
      if (dateNaissanceStr) setDateNaissance(dateNaissanceStr);
      if (p.sexe) setSexe(p.sexe);
      if (p.typePiece === "CNI" || p.typePiece === "Passeport") setTypePieceRa(p.typePiece);
      if (p.pieceIdentiteUrl) setPiecePhotoRa(p.pieceIdentiteUrl);
      if (p.selfieUrl) setSelfiePhotoRa(p.selfieUrl);
      if (p.civilite) setCiviliteRa(p.civilite);
      if (p.ville) setVilleRa(p.ville);
      if (p.commune) setCommuneRa(p.commune);
      if (p.adresse) setAdresseRa(p.adresse);
      if (p.numeroPieceIdentite) setNumeroPieceRa(p.numeroPieceIdentite);
    }
  }

  /** Charge les tarifs/formules du produit choisi (QR précis, ou après sélection depuis un QR sélecteur). */
  async function chargerTarifsProduit(produit: string) {
    if (produit === "accident") {
      const acc = await fetch(`${BASE}/public/tarifs/accident`).then((r) => r.json());
      // La formule 1000 FCFA doit apparaître en premier et être sélectionnée par défaut.
      const accTriee = [...acc].sort(
        (a: TarifAccident, b: TarifAccident) =>
          (a.prime === 1000 ? -1 : b.prime === 1000 ? 1 : a.prime - b.prime)
      );
      setTarifsAcc(accTriee);
      if (accTriee.length > 0) setSelectedTarifId(accTriee[0].id);
    } else if (isRelaxAccidentsFraisMedicaux(produit) || produit === "relaxvoyage") {
      const formules: TarifFormule[] = await fetch(`${BASE}/public/tarifs/${produit}`).then((r) => r.json());
      // RelaxAccidents Frais Médicaux : la formule 1000 FCFA doit apparaître
      // en premier et être sélectionnée par défaut. RelaxVoyage : ordre croissant.
      const formulesTriees = isRelaxAccidentsFraisMedicaux(produit)
        ? [...formules].sort((a, b) => (a.prime === 1000 ? -1 : b.prime === 1000 ? 1 : a.prime - b.prime))
        : [...formules].sort((a, b) => a.prime - b.prime);
      setTarifsFormule(formulesTriees);
      if (formulesTriees.length > 0) setSelectedFormule(formulesTriees[0].libelleVariante);
    } else if (isRelaxAccidentsGenerale(produit)) {
      // Pas de présélection : la formule (classe × statut CNPS × périodicité)
      // est dérivée des trois sélecteurs du formulaire, pas d'une liste de
      // prix à choisir directement (voir RelaxAccidentsGeneraleForm).
      const formules: TarifFormule[] = await fetch(`${BASE}/public/tarifs/relaxaccidents`).then((r) => r.json());
      setTarifsFormule(formules);
      setCycle("annuel");
    } else if (isSecurhomeIncendie(produit)) {
      // Pas de présélection : le nombre de pièces (donc la formule) est
      // choisi explicitement par le souscripteur (voir SecurhomeIncendieForm).
      const formules: TarifFormule[] = await fetch(`${BASE}/public/tarifs/securhome`).then((r) => r.json());
      setTarifsFormule(formules);
    } else if (estProduitSante(produit)) {
      // Pas de présélection : entre 70 % et 80 % l'écart de prime est
      // important, le souscripteur choisit explicitement sa formule.
      const formules: TarifFormule[] = await fetch(`${BASE}/public/tarifs/${produit}`).then((r) => r.json());
      setTarifsFormule([...formules].sort((a, b) => a.prime - b.prime));
      setSelectedFormule(null);
    } else if (isRelax(produit)) {
      const tarifs: TarifRelax[] = await fetch(`${BASE}/public/tarifs/${produit}`).then((r) => r.json());
      setTarifsRelax(tarifs);
      setCycle("annuel");
    } else if (isSecurproDommages(produit)) {
      const bareme: BaremeClasseSecurpro[] = await fetch(`${BASE}/public/baremes/securpro`).then((r) => r.json());
      setBaremeSecurpro(bareme);
    }
  }

  /** Choix de l'Assurance depuis l'écran de premier niveau (QR unique, refonte 2026-08-07). */
  async function choisirBranche(sousBranche: ChooserBrancheOption["sousBranche"]) {
    if (!token) return;
    setStep("loading");
    try {
      const r = await fetch(`${BASE}/public/qr/${token}?sousBranche=${sousBranche}`);
      const qr = await r.json();
      if (qr.error) {
        setErrorMsg(qr.error);
        setStep("error");
        return;
      }
      setChooserInfo(qr);
      setStep("choose-produit");
    } catch {
      setErrorMsg("Impossible de charger les informations. Veuillez réessayer.");
      setStep("error");
    }
  }

  /** Retour à l'écran de choix de l'Assurance (uniquement possible depuis un QR unique). */
  function retourChoixAssurance() {
    if (!chooserBrancheInfo) return;
    setChooserInfo(null);
    setStep("choose-branche");
  }

  /** Bascule directement vers le formulaire du produit choisi (Incendie redirige vers son propre token dédié). */
  async function selectionnerProduit(p: ChooserProduit, partenaire: { id: string; nomCommerce: string }) {
    if (p.token) {
      navigate(`/s/incendie/${p.token}`, { replace: true });
      return;
    }
    setQrInfo({ produit: p.code as QrInfo["produit"], partenaire });
    setStep("loading");
    await chargerTarifsProduit(p.code);
    setStep("infos");
  }

  /** Choix d'un produit depuis l'écran sélecteur (QR "sélecteur" — Assurance Accidents/Dommages). */
  async function choisirProduit(p: ChooserProduit) {
    if (!p.disponible || !chooserInfo) return;
    await selectionnerProduit(p, chooserInfo.partenaire);
  }

  /** Retour à l'écran sélecteur (uniquement possible si on y est arrivé via un QR "sélecteur"). */
  function retourListeProduits() {
    if (!chooserInfo) return;
    setQrInfo(null);
    setCycleDommages("");
    setStep("choose-produit");
  }

  /**
   * Montant que le client s'apprête à payer, pour l'écran de vérification.
   * Purement indicatif : le serveur recalcule toujours la prime à partir des
   * tarifs en base. `null` quand le montant n'est pas connu à ce stade
   * (Incendie, réglé en boutique) ou pas encore calculable.
   */
  function montantAPayer(): number | null {
    const p = qrInfo?.produit;
    if (!p) return null;
    // Produits Dommages : le barème est annuel, la prime mensuelle en est le
    // dixième (voir periodiciteDommages.ts) — nul tant que rien n'est choisi.
    if (estProduitDommagesAvecPeriodicite(p)) return primeSelonPeriodicite(primeAnnuelleDommages(), cycleDommages);
    return montantHorsPeriodicite();
  }

  /** Prime ANNUELLE d'un produit Dommages (barème), `null` tant que la saisie est incomplète. */
  function primeAnnuelleDommages(): number | null {
    return montantHorsPeriodicite(true);
  }

  function montantHorsPeriodicite(annuelDommages = false): number | null {
    const p = qrInfo?.produit;
    if (!p) return null;
    if (!annuelDommages && estProduitDommagesAvecPeriodicite(p)) return null;
    try {
      if (p === "accident") return tarifsAcc.find((t) => t.id === selectedTarifId)?.prime ?? null;
      if (isRelaxAccidentsFraisMedicaux(p)) {
        // Décès inclus dans la formule : le prix est celui de la formule, sans supplément.
        return tarifsFormule.find((t) => t.libelleVariante === selectedFormule)?.prime ?? null;
      }
      if (isRelaxVoyage(p))
        return tarifsFormule.find((t) => t.libelleVariante === selectedFormule)?.prime ?? null;
      if (isRelax(p)) return primeRelaxUnitaire != null ? primeRelaxUnitaire * nombrePeriodes : null;
      if (isRelaxAccidentsGenerale(p)) {
        if (!classeRelaxAccidents || cnpsDeclare === null) return null;
        const formule = formuleRelaxAccidentsGenerale(classeRelaxAccidents, cnpsDeclare, cycle);
        const base = tarifsFormule.find((t) => t.libelleVariante === formule)?.prime ?? null;
        if (base == null) return null;
        return base + surchargeMoyenDeplacementRelaxAccidentsGenerale(moyenDeplacementRa, cycle);
      }
      if (isSecurhomeIncendie(p))
        return tarifsFormule.find((t) => t.libelleVariante === nombrePiecesSecurhome)?.prime ?? null;
      if (estProduitSante(p))
        return tarifsFormule.find((t) => t.libelleVariante === selectedFormule)?.prime ?? null;
      if (isSecurproDommages(p) || isSecurhomeDommages(p) || isSecurMoto(p)) return resultatDommagesAnnuel()?.primeTTC ?? null;
    } catch {
      // Saisie encore incomplète : on n'affiche simplement pas de montant.
    }
    return null;
  }

  /**
   * Devis ANNUEL complet (garanties facturées, prime nette, accessoires, taxes,
   * TTC) de SecurPro, SecurHome+ ou SecurMoto d'après la saisie en cours, ou
   * `null` tant qu'elle est incomplète. Source unique du montant affiché ET du
   * détail des garanties de l'écran de vérification : le client voit ainsi
   * exactement ce qui lui est facturé (sinon une garantie — ex. « Vol caisse »,
   * choisie dans une liste — pouvait être facturée sans apparaître nulle part).
   */
  function resultatDommagesAnnuel(): { lignes?: { garantie: string; capital?: number; prime: number }[]; primeTTC: number } | null {
    const p = qrInfo?.produit;
    try {
      if (isSecurproDommages(p)) {
        const bar = baremeSecurpro?.find((b) => b.classe === classeSp);
        if (!bar) return null;
        return calculerSecurpro(
          {
            classe: classeSp as 1 | 2 | 3 | 4,
            statutOccupation: statutOccupationSp,
            valeurBatiment: statutOccupationSp === "proprietaire" ? Number(valeurBatimentSp || 0) : undefined,
            loyerMensuel: statutOccupationSp === "locataire" ? Number(loyerMensuelSp || 0) : undefined,
            contenu: Number(contenuSp || 0),
            dansMarche: dansMarcheSp,
            gardien: gardienSp,
            extincteur: extincteurSp,
            volContenu: volContenuSp,
            majorationVolContenu: volContenuSp ? majorationVolContenuSp : undefined,
            volCaisseCapital: volCaisseCapitalSp ? Number(volCaisseCapitalSp) : undefined,
            majorationVolCaisse: volCaisseCapitalSp ? majorationVolCaisseSp : undefined,
            ddeCapital: ddeCapitalSp ? Number(ddeCapitalSp) : undefined,
            deCapital: deCapitalSp ? Number(deCapitalSp) : undefined,
            bdgCapital: bdgCapitalSp ? Number(bdgCapitalSp) : undefined,
          },
          bar,
          { plafonner: true }
        );
      }
      if (isSecurhomeDommages(p))
        return calculerSecurhome({
          statutOccupation: statutOccupationSh,
          valeurBatiment: statutOccupationSh === "proprietaire" ? Number(valeurBatimentSh || 0) : undefined,
          loyerMensuel: statutOccupationSh === "locataire" ? Number(loyerMensuelSh || 0) : undefined,
          contenu: Number(contenuSh || 0),
          gardien: gardienSh,
          extincteur: extincteurSh,
          camera: cameraSh,
          volContenu: volContenuSh,
          ddeCapital: ddeCapitalSh ? Number(ddeCapitalSh) : undefined,
          deCapital: deCapitalSh ? Number(deCapitalSh) : undefined,
          bdgCapital: bdgCapitalSh ? Number(bdgCapitalSh) : undefined,
        });
      if (isSecurMoto(p))
        return calculerSecurMoto({
          valeurMoto: Number(valeurMotoSm || 0),
          ageMoto: ageMotoSm,
        });
    } catch {
      // Saisie encore incomplète.
    }
    return null;
  }

  /** Assurances Santé : personnes couvertes en plus du souscripteur, ou `null` tant que la saisie est incomplète. */
  function personnesSante(produit: ProduitSante): PersonneAssureeSante[] | null {
    return personnesAssureesSante(produit, {
      conjoint: conjointSante,
      enfants: enfantsSante,
    });
  }

  /** Personnes à interroger sur leur santé : assuré principal, puis conjoint et enfants selon le produit. */
  function personnesQuestionnaire(): { intitule: string; nom: string; sexe: string | null }[] {
    if (!qrInfo || !estProduitSante(qrInfo.produit)) return [];
    const regle = COMPOSITION_SANTE[qrInfo.produit];
    const autres = [
      ...(regle.conjoint === "requis" ? [{ lien: "conjoint" as const, s: conjointSante }] : []),
      ...enfantsSante.slice(0, regle.enfantsMax).map((e) => ({ lien: "enfant" as const, s: e })),
    ];
    const intitules = libellesPersonnesSante(autres);
    return [
      { intitule: intitules[0], nom: nom.trim(), sexe: sexe || null },
      ...autres.map((a, i) => ({ intitule: intitules[i + 1], nom: `${a.s.prenom} ${a.s.nom}`.trim(), sexe: a.s.sexe || null })),
    ];
  }

  /** Vrai quand chaque personne assurée a répondu à toutes ses questions et que la mention « exact et sincère » est cochée. */
  function questionnaireSanteComplet(): boolean {
    if (!rubriquesSante || !declareSante) return false;
    const personnes = personnesQuestionnaire();
    return (
      personnes.length > 0 &&
      reponsesSante.length === personnes.length &&
      personnes.every((p, i) => premiereQuestionManquante(rubriquesSante, p.sexe, reponsesSante[i] ?? {}) === null)
    );
  }

  /** Page suivante du formulaire Santé : charge les questions (servies par le serveur) puis ouvre le questionnaire médical. */
  async function ouvrirQuestionnaireSante() {
    setErrorMsg("");
    try {
      let rubriques = rubriquesSante;
      if (!rubriques) {
        const res = await fetch(`${BASE}/public/sante/questionnaire`);
        if (!res.ok) throw new Error("questionnaire indisponible");
        rubriques = (await res.json()) as RubriqueSante[];
        setRubriquesSante(rubriques);
      }
      const n = personnesQuestionnaire().length;
      // Conserve les réponses déjà données si le souscripteur revient modifier ses informations.
      setReponsesSante((precedentes) => Array.from({ length: n }, (_, i) => precedentes[i] ?? {}));
      setStep("sante-questionnaire");
    } catch {
      setErrorMsg("Impossible de charger le questionnaire médical. Vérifiez votre connexion et réessayez.");
    }
  }

  /** Informations saisies, telles qu'elles seront enregistrées — écran de vérification. */
  function lignesRecapitulatif(): { label: string; valeur: string }[] {
    const p = qrInfo?.produit;
    const dfr = (v: string) => (v ? new Date(v).toLocaleDateString("fr-FR") : "—");
    const oui = (b: boolean) => (b ? "Oui" : "Non");
    const sexeLabel = sexe === "masculin" ? "Masculin" : sexe === "feminin" ? "Féminin" : "—";
    const l: { label: string; valeur: string }[] = [];

    if (isRelax(p)) {
      l.push({ label: "Prénom", valeur: prenomRx });
      l.push({ label: "Nom", valeur: nomRx });
      l.push({ label: "Téléphone", valeur: telephoneRx });
      l.push({ label: "Date de naissance", valeur: dfr(dateNaissance) });
      l.push({ label: "Sexe", valeur: sexeLabel });
      l.push({ label: "Formule", valeur: cycle === "annuel" ? "Annuelle" : "Mensuelle" });
      l.push({ label: "Durée souscrite", valeur: `${nombrePeriodes} ${libellePeriode(cycle, nombrePeriodes)}` });
      l.push({ label: "Pièce d'identité", valeur: typePieceRx === "CNI" ? "CNI" : "Permis de conduire" });
      l.push({ label: "Bénéficiaire en cas de décès", valeur: `${beneficiaireNom.trim()} — ${beneficiaireTel}` });
      return l;
    }

    if (isRelaxAccidentsGenerale(p)) {
      l.push({ label: "Prénom", valeur: prenom });
      l.push({ label: "Nom", valeur: nom });
      l.push({ label: "Téléphone", valeur: telephone });
      l.push({ label: "Date de naissance", valeur: dfr(dateNaissance) });
      l.push({ label: "Sexe", valeur: sexeLabel });
      l.push({ label: "Pièce d'identité", valeur: typePieceRa === "CNI" ? "CNI" : "Passeport" });
      l.push({ label: "Secteur d'activité", valeur: classeRelaxAccidents ? ACTIVITES_RELAXACCIDENTS_GENERALE.find((a) => a.classe === classeRelaxAccidents)?.libelle ?? "—" : "—" });
      l.push({ label: "Moyen de déplacement", valeur: MOYENS_DEPLACEMENT_RELAXACCIDENTS_GENERALE.find((m) => m.valeur === moyenDeplacementRa)?.libelle ?? "—" });
      l.push({ label: "Périodicité de la prime", valeur: cycle === "annuel" ? "Annuelle" : "Mensuelle" });
      l.push({ label: "Travailleur déclaré CNPS ou autre", valeur: cnpsDeclare === null ? "—" : oui(cnpsDeclare) });
      l.push({ label: "Bénéficiaire en cas de décès", valeur: `${beneficiaireNom.trim()} — ${beneficiaireTel}` });
      return l;
    }

    if (isSecurhomeIncendie(p)) {
      l.push({ label: "Prénom", valeur: prenom });
      l.push({ label: "Nom", valeur: nom });
      l.push({ label: "Téléphone", valeur: telephone });
      l.push({ label: "Nombre de pièces", valeur: nombrePiecesSecurhome || "—" });
      l.push({ label: "Statut d'occupation", valeur: statutOccupationSecurhome === "proprietaire" ? "Propriétaire" : statutOccupationSecurhome === "locataire" ? "Locataire" : "—" });
      l.push({ label: "Référence CIE", valeur: refCieSecurhome });
      if (refSodeciLog.trim()) l.push({ label: "Référence SODECI", valeur: refSodeciLog });
      l.push({ label: "Lieu d'habitation", valeur: lieuHabitationLog });
      l.push({ label: "Photo de la facture", valeur: photoFactureLog ? "Fournie" : "—" });
      l.push({ label: "Périodicité de la prime", valeur: cycleDommages ? libellePeriodicite(cycleDommages) : "—" });
      return l;
    }

    if (estProduitSante(p)) {
      const taux = tarifsFormule.find((t) => t.libelleVariante === selectedFormule)?.donneesSpecifiques?.tauxPriseEnCharge;
      const personne = (x: SaisiePersonneSante | PersonneAssureeSante) => `${x.prenom} ${x.nom} (né(e) le ${dfr(x.dateNaissance)})`;
      l.push({ label: "Nom complet", valeur: nom });
      l.push({ label: "Profession", valeur: ficheSante.profession });
      l.push({ label: "Lieu de résidence", valeur: ficheSante.lieuResidence });
      if (ficheSante.numeroCmu.trim()) l.push({ label: "N° CMU", valeur: ficheSante.numeroCmu });
      l.push({ label: "Téléphone mobile", valeur: telephone });
      if (ficheSante.email.trim()) l.push({ label: "Email", valeur: ficheSante.email });
      l.push({ label: "Sexe", valeur: sexe === "masculin" ? "Homme" : sexe === "feminin" ? "Femme" : "—" });
      l.push({ label: "Situation matrimoniale", valeur: libelleSituationMatrimoniale(ficheSante.situationMatrimoniale) });
      l.push({ label: "Poids", valeur: ficheSante.poidsKg ? `${ficheSante.poidsKg} kg` : "—" });
      l.push({ label: "Taille", valeur: ficheSante.tailleCm ? `${ficheSante.tailleCm} cm` : "—" });
      l.push({ label: "Date de naissance", valeur: dfr(dateNaissance) });
      l.push({ label: "Tension artérielle", valeur: ficheSante.tensionArterielle });
      l.push({ label: "Groupe sanguin", valeur: libelleGroupeSanguin(ficheSante.groupeSanguin) });
      l.push({ label: "Produit", valeur: `${COMPOSITION_SANTE[p].libelle} — ${COMPOSITION_SANTE[p].description}` });
      l.push({
        label: "Questionnaire médical",
        valeur: `Renseigné pour ${personnesQuestionnaire().length} personne${personnesQuestionnaire().length > 1 ? "s" : ""} — déclaré exact et sincère`,
      });
      l.push({ label: "Prise en charge", valeur: taux != null ? `${taux} %` : "—" });
      l.push({ label: "Durée du contrat", valeur: `${DUREE_CONTRAT_SANTE_MOIS} mois` });
      let numeroEnfant = 0;
      for (const x of personnesSante(p) ?? []) {
        l.push({ label: x.lien === "conjoint" ? "Conjoint(e)" : `Enfant ${++numeroEnfant}`, valeur: personne(x) });
      }
      return l;
    }

    if (isSecurproDommages(p) || isSecurhomeDommages(p)) {
      const pro = isSecurproDommages(p);
      const statut = pro ? statutOccupationSp : statutOccupationSh;
      l.push({ label: "Prénom", valeur: prenom });
      l.push({ label: "Nom", valeur: nom });
      if (pro && nomCommercialSp) l.push({ label: "Nom commercial", valeur: nomCommercialSp });
      l.push({ label: "Téléphone", valeur: telephone });
      l.push({ label: "Ville", valeur: pro ? villeSp : villeSh });
      l.push({ label: "Commune / quartier", valeur: pro ? communeSp : communeSh });
      l.push({ label: "Référence CIE", valeur: pro ? refFactureSp : refFactureSh });
      if (!pro) {
        if (refSodeciLog.trim()) l.push({ label: "Référence SODECI", valeur: refSodeciLog });
        l.push({ label: "Lieu d'habitation", valeur: lieuHabitationLog });
        l.push({ label: "Photo de la facture", valeur: photoFactureLog ? "Fournie" : "—" });
      }
      if (pro && classeSp) l.push({ label: "Classe d'activité", valeur: `Classe ${classeSp}` });
      if (!pro && nombrePiecesSh) l.push({ label: "Nombre de pièces", valeur: nombrePiecesSh });
      l.push({ label: "Statut d'occupation", valeur: statut === "proprietaire" ? "Propriétaire" : "Locataire" });
      l.push({
        label: statut === "proprietaire" ? "Valeur du bâtiment" : "Loyer mensuel",
        valeur: fcfa(Number((statut === "proprietaire" ? (pro ? valeurBatimentSp : valeurBatimentSh) : pro ? loyerMensuelSp : loyerMensuelSh) || 0)),
      });
      l.push({ label: "Contenu", valeur: fcfa(Number((pro ? contenuSp : contenuSh) || 0)) });
      // Chaque garantie optionnelle est listée, souscrite ou non : « Non souscrit »
      // est une information, un silence laisse croire qu'elle est absente de la facture.
      const capitalOuNon = (v: string) => (v ? fcfa(Number(v)) : "Non souscrit");
      l.push({ label: "Vol du contenu", valeur: (pro ? volContenuSp : volContenuSh) ? "Souscrit" : "Non souscrit" });
      if (pro) l.push({ label: "Vol caisse", valeur: capitalOuNon(volCaisseCapitalSp) });
      l.push({ label: "Dégât des eaux", valeur: capitalOuNon(pro ? ddeCapitalSp : ddeCapitalSh) });
      l.push({ label: "Dommages électriques", valeur: capitalOuNon(pro ? deCapitalSp : deCapitalSh) });
      l.push({ label: "Bris de glace", valeur: capitalOuNon(pro ? bdgCapitalSp : bdgCapitalSh) });
      l.push({ label: "Périodicité de la prime", valeur: cycleDommages ? libellePeriodicite(cycleDommages) : "—" });
      // Garanties réellement facturées, avec leur prime annuelle (le Vol contenu et le
      // Vol caisse sont regroupés dans la ligne « Vol »).
      for (const g of resultatDommagesAnnuel()?.lignes ?? []) {
        l.push({ label: `Prime annuelle — ${g.garantie}`, valeur: fcfa(g.prime) });
      }
      return l;
    }

    if (isSecurMoto(p)) {
      l.push({ label: "Prénom", valeur: prenom });
      l.push({ label: "Nom", valeur: nom });
      l.push({ label: "Téléphone", valeur: telephone });
      l.push({ label: "Valeur de la moto à neuf", valeur: fcfa(Number(valeurMotoSm || 0)) });
      l.push({ label: "Âge de la moto", valeur: ageMotoSm });
      l.push({ label: "Plaque d'immatriculation", valeur: plaqueSm.trim().toUpperCase() });
      l.push({ label: "Photo de la carte grise", valeur: photoCarteGriseSm ? "Fournie" : "—" });
      l.push({ label: "Périodicité de la prime", valeur: cycleDommages ? libellePeriodicite(cycleDommages) : "—" });
      return l;
    }

    if (p === "incendie") {
      l.push({ label: "Prénom", valeur: prenomInc });
      l.push({ label: "Nom", valeur: nomInc });
      l.push({ label: "Téléphone", valeur: telephoneInc });
      l.push({ label: "Ville", valeur: villeInc });
      l.push({ label: "Commune", valeur: communeInc });
      l.push({ label: "Référence facture", valeur: refFactureInc });
      return l;
    }

    // Accident historique, RelaxAccidents Frais Médicaux et RelaxVoyage
    l.push({ label: "Prénom", valeur: prenom });
    l.push({ label: "Nom", valeur: nom });
    l.push({ label: "Téléphone", valeur: telephone });
    l.push({ label: "Date de naissance", valeur: dfr(dateNaissance) });
    l.push({ label: "Sexe", valeur: sexeLabel });
    if (isRelaxAccidentsFraisMedicaux(p)) {
      l.push({ label: "Pièce d'identité", valeur: typePieceRx === "CNI" ? "CNI" : "Permis de conduire" });
      if (isRafLivreurs(p)) {
        l.push({ label: "Activité", valeur: "Livreur / Conducteur de Mototaxi" });
      } else {
        l.push({ label: "Non livreur", valeur: oui(declarePasLivreur) });
      }
      const formuleRaf = tarifsFormule.find((t) => t.libelleVariante === selectedFormule);
      l.push({ label: "Périodicité du contrat", valeur: `${dureeFormuleRaf(formuleRaf, p)} mois` });
      if (formuleRaf) l.push({ label: "Frais médicaux", valeur: fcfa(formuleRaf.capitalGaranti) });
      if (formuleRaf?.donneesSpecifiques?.capitalDeces) {
        l.push({ label: "Décès", valeur: fcfa(formuleRaf.donneesSpecifiques.capitalDeces) });
      }
      l.push({ label: "Bénéficiaire en cas de décès", valeur: `${beneficiaireNom.trim()} — ${beneficiaireTel}` });
    }
    if (isRelaxVoyage(p)) {
      l.push({ label: "Pièce d'identité", valeur: typePieceVoyage === "CNI" ? "CNI" : "Passeport" });
      l.push({ label: "Compagnie", valeur: compagnie });
      l.push({ label: "Trajet", valeur: [lieuDepart, lieuArrivee].filter(Boolean).join(" → ") || "—" });
      l.push({ label: "N° de ticket", valeur: numeroTicket.trim() || "—" });
      l.push({ label: "Date de départ", valeur: dfr(dateDepart) });
      l.push({ label: "Personne à contacter", valeur: numeroPersonneContact });
      l.push({ label: "Bénéficiaire en cas de décès", valeur: `${beneficiaireNom.trim()} — ${beneficiaireTel}` });
    }
    return l;
  }

  /**
   * Appelée à la fin de chaque branche de handleSubmit une fois la
   * souscription/échéance créée côté backend. Deux cas selon le moyen de
   * paiement choisi :
   * - Wave (comportement historique) : `data.checkoutUrl` est renseigné, on
   *   redirige directement (page hébergée Wave, ou stub = successUrl direct).
   * - Djogana : pas de checkoutUrl — on envoie l'OTP puis bascule sur l'écran
   *   de saisie du code (étape "djogana-otp"), qui débitera le compte du
   *   client à la validation (voir confirmerDjogana ci-dessous).
   */
  async function finaliserApresInitiate(data: {
    checkoutUrl?: string | null;
    successUrl?: string;
    souscriptionId?: string;
    echeanceId?: string;
  }) {
    if (data.checkoutUrl) {
      window.location.href = data.checkoutUrl;
      return;
    }
    if (moyenPaiement === "orange_money") {
      await redirigerVersOrangeMoney(data);
      return;
    }
    // Tout le parcours Peya pay (écran OTP + requêtes) utilise le numéro local,
    // sans "+225" — le numéro enregistré sur la souscription le garde, lui,
    // pour les SMS de confirmation et d'accès envoyés après le paiement.
    const telephoneUtilise = phoneLocalPart(isRelax(qrInfo?.produit) ? telephoneRx : telephone);
    const type: "accident" | "echeance" = data.echeanceId ? "echeance" : "accident";
    const id = data.echeanceId ?? data.souscriptionId;
    if (!id) {
      setErrorMsg("Erreur inattendue : référence de paiement manquante");
      return;
    }
    try {
      const res = await fetch(`${BASE}/public/paiement-djogana/otp`, {
        method: "POST",
        headers: entetesJsonClient(),
        body: JSON.stringify({ type, id, telephone: telephoneUtilise }),
      });
      const otpData = await res.json();
      if (!res.ok) throw new Error(otpData.error || "Erreur lors de l'envoi du code Peya pay");
      setDjoganaPaiement({ type, id, telephone: telephoneUtilise, successUrl: data.successUrl });
      setDjoganaOtp("");
      setDjoganaError("");
      setStep("djogana-otp");
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "Erreur lors de l'envoi du code Peya pay");
    }
  }

  /**
   * Orange Money : la souscription vient d'être créée en attente ; le serveur ouvre la session
   * Orange (POST /public/paiement-orange-money/initier) et renvoie l'URL de la page de paiement
   * Orange. Au retour, Orange repasse par le serveur, qui renvoie vers `successUrl` (?paid=…),
   * où la page vérifie le paiement comme pour Wave.
   */
  async function redirigerVersOrangeMoney(data: { successUrl?: string; souscriptionId?: string; echeanceId?: string }) {
    const type: "accident" | "echeance" = data.echeanceId ? "echeance" : "accident";
    const id = data.echeanceId ?? data.souscriptionId;
    if (!id || !data.successUrl) {
      setErrorMsg("Erreur inattendue : référence de paiement manquante");
      return;
    }
    try {
      const res = await fetch(`${BASE}/public/paiement-orange-money/initier`, {
        method: "POST",
        headers: entetesJsonClient(),
        body: JSON.stringify({ type, id, retourUrl: data.successUrl }),
      });
      const om = await res.json();
      if (!res.ok || !om.paymentUrl) throw new Error(om.error || "Orange Money indisponible");
      window.location.href = om.paymentUrl;
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : "Erreur lors de l'ouverture du paiement Orange Money");
    }
  }

  /** Renvoie un nouveau code OTP pour le paiement Djogana en cours. */
  async function renvoyerOtpDjogana() {
    if (!djoganaPaiement) return;
    setDjoganaSubmitting(true);
    setDjoganaError("");
    try {
      const res = await fetch(`${BASE}/public/paiement-djogana/otp`, {
        method: "POST",
        headers: entetesJsonClient(),
        body: JSON.stringify({
          type: djoganaPaiement.type,
          id: djoganaPaiement.id,
          telephone: djoganaPaiement.telephone,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erreur lors de l'envoi du code");
    } catch (e: unknown) {
      setDjoganaError(e instanceof Error ? e.message : "Erreur");
    } finally {
      setDjoganaSubmitting(false);
    }
  }

  /** Valide le code OTP saisi : débite le compte Djogana du client et confirme la souscription. */
  async function confirmerDjogana() {
    if (!djoganaPaiement || !djoganaOtp) return;
    setDjoganaSubmitting(true);
    setDjoganaError("");
    try {
      const res = await fetch(`${BASE}/public/paiement-djogana/confirmer`, {
        method: "POST",
        headers: entetesJsonClient(),
        body: JSON.stringify({
          type: djoganaPaiement.type,
          id: djoganaPaiement.id,
          telephone: djoganaPaiement.telephone,
          otp: djoganaOtp,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Code incorrect ou expiré");
      if (djoganaPaiement.successUrl) window.location.href = djoganaPaiement.successUrl;
    } catch (e: unknown) {
      setDjoganaError(e instanceof Error ? e.message : "Erreur");
      setDjoganaSubmitting(false);
    }
  }

  async function handleSubmit() {
    if (!qrInfo || !token) return;
    if (qrInfo.produit === "accident" && !selectedTarifId) return;
    if ((isRelaxAccidentsFraisMedicaux(qrInfo.produit) || qrInfo.produit === "relaxvoyage") && !selectedFormule) return;
    if (isRelaxAccidentsGenerale(qrInfo.produit) && (!classeRelaxAccidents || cnpsDeclare === null || !moyenDeplacementRa)) return;
    if (isSecurhomeIncendie(qrInfo.produit) && (!nombrePiecesSecurhome || !statutOccupationSecurhome)) return;
    if (estProduitSante(qrInfo.produit) && (!selectedFormule || !personnesSante(qrInfo.produit) || !ficheSanteDepuisSaisie(ficheSante) || !sexe || !questionnaireSanteComplet())) return;
    if (isSecurMoto(qrInfo.produit) && !valeurMotoSm) return;
    if (champsDommagesIncomplets(qrInfo.produit)) return;
    // Produits Dommages : la périodicité (annuelle/mensuelle) doit avoir été choisie.
    if (estProduitDommagesAvecPeriodicite(qrInfo.produit) && !cycleDommages) return;
    // Signature obligatoire (2026-11-19), exigée à l'étape « Vos informations » et par le serveur.
    // Lue depuis signatureCapturee (capturée en quittant l'étape
    // "infos", voir le bouton "Vérifier mes informations") et non depuis
    // sigRef.current, qui est nul ici : le pavé est démonté une fois sur
    // l'écran de récapitulatif.
    const signature =
      qrInfo.produit === "accident" ||
      isRelaxVoyage(qrInfo.produit) ||
      isRelaxAccidentsGenerale(qrInfo.produit) ||
      isSecurproDommages(qrInfo.produit) ||
      isSecurhomeDommages(qrInfo.produit) ||
      isSecurMoto(qrInfo.produit) ||
      isSecurhomeIncendie(qrInfo.produit) ||
      estProduitSante(qrInfo.produit) ||
      isRelaxAccidentsFraisMedicaux(qrInfo.produit) ||
      isRelax(qrInfo.produit)
        ? signatureCapturee ?? undefined
        : undefined;
    setSubmitting(true);
    try {
      if (isRelaxAccidentsGenerale(qrInfo.produit)) {
        if (!classeRelaxAccidents || cnpsDeclare === null || !moyenDeplacementRa) return;
        const res = await fetch(`${BASE}/public/souscriptions/relaxaccidents/initiate-formule`, {
          method: "POST",
          headers: entetesJsonClient(),
          body: JSON.stringify({
            qrToken: token,
            nom,
            prenom,
            telephone,
            dateNaissance,
            sexe: sexe || undefined,
            formule: formuleRelaxAccidentsGenerale(classeRelaxAccidents, cnpsDeclare, cycle),
            moyenDeplacement: moyenDeplacementRa,
            signature,
            civilite: civiliteRa || undefined,
            ville: villeRa,
            commune: communeRa,
            adresse: adresseRa,
            numeroPieceIdentite: numeroPieceRa,
            beneficiaireNom: beneficiaireNom.trim(),
            beneficiaireTelephone: beneficiaireTel,
            moyenPaiement,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erreur lors de la souscription");

        // Pièce d'identité + selfie déposées AVANT le paiement (comme
        // RelaxAccidents Frais Médicaux) — best-effort, ne bloque jamais le
        // paiement si l'envoi échoue.
        const documentsRa = [
          piecePhotoRa ? { type: typePieceRa, url: piecePhotoRa } : null,
          selfiePhotoRa ? { type: "Selfie" as const, url: selfiePhotoRa } : null,
        ].filter((d): d is { type: "CNI" | "Passeport" | "Selfie"; url: string } => d !== null);
        await Promise.all(
          documentsRa.map((doc) =>
            fetch(`${BASE}/public/souscriptions/relaxaccidents/${data.souscriptionId}/documents`, {
              method: "POST",
              headers: entetesJsonClient(),
              body: JSON.stringify(doc),
            }).catch(() => null)
          )
        );

        setResult({
          checkoutUrl: data.checkoutUrl,
          souscriptionId: data.souscriptionId,
          montant: data.montant,
          capitalGaranti: data.capitalGaranti,
        });
        await finaliserApresInitiate(data);
        return;
      } else if (isSecurhomeIncendie(qrInfo.produit)) {
        if (!nombrePiecesSecurhome || !statutOccupationSecurhome) return;
        const res = await fetch(`${BASE}/public/souscriptions/securhome/initiate-formule`, {
          method: "POST",
          headers: entetesJsonClient(),
          body: JSON.stringify({
            qrToken: token,
            nom,
            prenom,
            telephone,
            formule: nombrePiecesSecurhome,
            statutOccupation: statutOccupationSecurhome,
            refFacture: refCieSecurhome,
            refSodeci: refSodeciLog || undefined,
            lieuHabitation: lieuHabitationLog,
            photoFacture: photoFactureLog ?? undefined,
            signature,
            cycle: cycleDommages,
            moyenPaiement,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erreur lors de la souscription");
        setResult({
          checkoutUrl: data.checkoutUrl,
          souscriptionId: data.souscriptionId,
          montant: data.montant,
          capitalGaranti: data.capitalGaranti,
        });
        await finaliserApresInitiate(data);
        return;
      } else if (estProduitSante(qrInfo.produit)) {
        const personnesAssurees = personnesSante(qrInfo.produit);
        const fiche = ficheSanteDepuisSaisie(ficheSante);
        if (!selectedFormule || !personnesAssurees || !fiche || !sexe) return;
        const res = await fetch(`${BASE}/public/souscriptions/${qrInfo.produit}/initiate-formule`, {
          method: "POST",
          headers: entetesJsonClient(),
          body: JSON.stringify({
            qrToken: token,
            // « Nom complet », enregistré tel que saisi (pas de prénom séparé).
            nom: nom.trim(),
            telephone,
            email: ficheSante.email.trim() || undefined,
            sexe,
            dateNaissance,
            ficheSante: fiche,
            formule: selectedFormule,
            personnesAssurees,
            // Questionnaire médical de chaque personne assurée (même ordre que
            // le serveur : assuré principal, conjoint, enfants).
            questionnaireSante: {
              personnes: reponsesSante.map((reponses) => ({ reponses })),
              declareExactEtSincere: true,
            },
            signature,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erreur lors de l'envoi de la demande");
        // Pas de paiement ici : la demande part en validation chez SIM
        // Assurances, le lien de paiement Wave arrivera par SMS.
        setResult({ souscriptionId: data.souscriptionId, montant: data.montant });
        setStep("sante-demande");
        return;
      } else if (qrInfo.produit === "securpro_dommages") {
        const res = await fetch(`${BASE}/public/souscriptions/securpro_dommages/initiate`, {
          method: "POST",
          headers: entetesJsonClient(),
          body: JSON.stringify({
            qrToken: token,
            nom,
            prenom,
            nomCommercial: nomCommercialSp || undefined,
            ville: villeSp,
            communeQuartier: communeSp,
            refFacture: refFactureSp,
            telephone,
            signature,
            classe: classeSp,
            statutOccupation: statutOccupationSp,
            valeurBatiment: statutOccupationSp === "proprietaire" ? Number(valeurBatimentSp || 0) : undefined,
            loyerMensuel: statutOccupationSp === "locataire" ? Number(loyerMensuelSp || 0) : undefined,
            contenu: Number(contenuSp || 0),
            dansMarche: dansMarcheSp,
            gardien: gardienSp,
            extincteur: extincteurSp,
            volContenu: volContenuSp,
            majorationVolContenu: volContenuSp ? majorationVolContenuSp : undefined,
            volCaisseCapital: volCaisseCapitalSp ? Number(volCaisseCapitalSp) : undefined,
            majorationVolCaisse: volCaisseCapitalSp ? majorationVolCaisseSp : undefined,
            ddeCapital: ddeCapitalSp ? Number(ddeCapitalSp) : undefined,
            deCapital: deCapitalSp ? Number(deCapitalSp) : undefined,
            bdgCapital: bdgCapitalSp ? Number(bdgCapitalSp) : undefined,
            cycle: cycleDommages,
            moyenPaiement,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erreur lors de la souscription");
        setResult({
          checkoutUrl: data.checkoutUrl,
          souscriptionId: data.souscriptionId,
          montant: data.montant,
          resultat: data.resultat,
        });
        await finaliserApresInitiate(data);
        return;
      } else if (qrInfo.produit === "securhome_dommages") {
        const res = await fetch(`${BASE}/public/souscriptions/securhome_dommages/initiate`, {
          method: "POST",
          headers: entetesJsonClient(),
          body: JSON.stringify({
            qrToken: token,
            nom,
            prenom,
            ville: villeSh,
            communeQuartier: communeSh,
            refFacture: refFactureSh,
            refSodeci: refSodeciLog || undefined,
            lieuHabitation: lieuHabitationLog,
            photoFacture: photoFactureLog ?? undefined,
            nombrePieces: nombrePiecesSh ? Number(nombrePiecesSh) : undefined,
            telephone,
            signature,
            statutOccupation: statutOccupationSh,
            valeurBatiment: statutOccupationSh === "proprietaire" ? Number(valeurBatimentSh || 0) : undefined,
            loyerMensuel: statutOccupationSh === "locataire" ? Number(loyerMensuelSh || 0) : undefined,
            contenu: Number(contenuSh || 0),
            gardien: gardienSh,
            extincteur: extincteurSh,
            camera: cameraSh,
            volContenu: volContenuSh,
            ddeCapital: ddeCapitalSh ? Number(ddeCapitalSh) : undefined,
            deCapital: deCapitalSh ? Number(deCapitalSh) : undefined,
            bdgCapital: bdgCapitalSh ? Number(bdgCapitalSh) : undefined,
            cycle: cycleDommages,
            moyenPaiement,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erreur lors de la souscription");
        setResult({
          checkoutUrl: data.checkoutUrl,
          souscriptionId: data.souscriptionId,
          montant: data.montant,
          resultat: data.resultat,
        });
        await finaliserApresInitiate(data);
        return;
      } else if (qrInfo.produit === "securmoto") {
        const res = await fetch(`${BASE}/public/souscriptions/securmoto/initiate`, {
          method: "POST",
          headers: entetesJsonClient(),
          body: JSON.stringify({
            qrToken: token,
            nom,
            prenom,
            telephone,
            signature,
            valeurMoto: Number(valeurMotoSm || 0),
            ageMoto: ageMotoSm,
            plaqueImmatriculation: plaqueSm,
            photoCarteGrise: photoCarteGriseSm ?? undefined,
            cycle: cycleDommages,
            moyenPaiement,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erreur lors de la souscription");
        setResult({
          checkoutUrl: data.checkoutUrl,
          souscriptionId: data.souscriptionId,
          montant: data.montant,
          resultat: data.resultat,
        });
        await finaliserApresInitiate(data);
        return;
      } else if (qrInfo.produit === "relaxvoyage") {
        const res = await fetch(`${BASE}/public/souscriptions/relaxvoyage/initiate-formule`, {
          method: "POST",
          headers: entetesJsonClient(),
          body: JSON.stringify({
            qrToken: token,
            nom,
            prenom,
            telephone,
            dateNaissance,
            sexe: sexe || undefined,
            formule: selectedFormule,
            signature,
            compagnie,
            lieuDepart,
            lieuArrivee,
            numeroTicket: numeroTicket.trim() || undefined,
            dateDepart,
            numeroPersonneContact,
            beneficiaireNom: beneficiaireNom.trim(),
            beneficiaireTelephone: beneficiaireTel,
            civilite: civilite || undefined,
            ville,
            commune,
            adresse,
            numeroPieceIdentite,
            moyenPaiement,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erreur lors de la souscription");

        // Pièce d'identité seule (pas de selfie, pas de carte de prise en
        // charge pour RelaxVoyage) — déposée AVANT le paiement, best-effort.
        if (piecePhotoVoyage) {
          await fetch(`${BASE}/public/souscriptions/relaxvoyage/${data.souscriptionId}/documents`, {
            method: "POST",
            headers: entetesJsonClient(),
            body: JSON.stringify({ type: typePieceVoyage, url: piecePhotoVoyage }),
          }).catch(() => null);
        }

        setResult({
          checkoutUrl: data.checkoutUrl,
          souscriptionId: data.souscriptionId,
          montant: data.montant,
          capitalGaranti: data.capitalGaranti,
        });
        await finaliserApresInitiate(data);
        return;
      } else if (qrInfo.produit === "accident") {
        const res = await fetch(`${BASE}/public/souscriptions/accident/initiate`, {
          method: "POST",
          headers: entetesJsonClient(),
          body: JSON.stringify({
            qrToken: token,
            nom,
            prenom,
            telephone,
            dateNaissance,
            tarifAccidentId: selectedTarifId,
            signature,
            moyenPaiement,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erreur lors de la souscription");
        setResult({
          checkoutUrl: data.checkoutUrl,
          souscriptionId: data.souscriptionId,
          montant: data.montant,
          capitalGaranti: data.capitalGaranti,
        });
        // Redirection immédiate vers Wave (ou stub = success URL directe)
        await finaliserApresInitiate(data);
        return;
      } else if (isRelaxAccidentsFraisMedicaux(qrInfo.produit)) {
        const res = await fetch(`${BASE}/public/souscriptions/${qrInfo.produit}/initiate-formule`, {
          method: "POST",
          headers: entetesJsonClient(),
          body: JSON.stringify({
            qrToken: token,
            nom,
            prenom,
            telephone,
            dateNaissance,
            sexe: sexe || undefined,
            formule: selectedFormule,
            signature,
            // Version Livreurs/Taxis : pas de déclaration (le produit couvre
            // justement ce public).
            declarePasLivreur: isRafLivreurs(qrInfo.produit) ? undefined : declarePasLivreur,
            // Bénéficiaire de la garantie Décès, incluse dans toutes les formules.
            beneficiaireNom: beneficiaireNom.trim(),
            beneficiaireTelephone: beneficiaireTel,
            civilite: civilite || undefined,
            ville,
            commune,
            adresse,
            numeroPieceIdentite,
            moyenPaiement,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erreur lors de la souscription");

        // Pièce d'identité + selfie déposées AVANT le paiement (comme
        // RelaxMoto/RelaxAuto) — best-effort, ne bloque jamais le paiement.
        const documentsFraisMedicaux = [
          piecePhotoRx ? { type: typePieceRx, url: piecePhotoRx } : null,
          selfiePhotoRx ? { type: "Selfie" as const, url: selfiePhotoRx } : null,
        ].filter((d): d is { type: "CNI" | "Permis" | "Selfie"; url: string } => d !== null);
        await Promise.all(
          documentsFraisMedicaux.map((doc) =>
            fetch(`${BASE}/public/souscriptions/${qrInfo.produit}/${data.souscriptionId}/documents`, {
              method: "POST",
              headers: entetesJsonClient(),
              body: JSON.stringify(doc),
            }).catch(() => null)
          )
        );

        setResult({
          checkoutUrl: data.checkoutUrl,
          souscriptionId: data.souscriptionId,
          montant: data.montant,
          capitalGaranti: data.capitalGaranti,
        });
        await finaliserApresInitiate(data);
        return;
      } else if (isRelax(qrInfo.produit)) {
        const produit = qrInfo.produit;
        const res = await fetch(`${BASE}/public/souscriptions/${produit}/initiate`, {
          method: "POST",
          headers: entetesJsonClient(),
          body: JSON.stringify({
            qrToken: token,
            nom: nomRx,
            prenom: prenomRx,
            telephone: telephoneRx,
            dateNaissance: dateNaissance || undefined,
            sexe: sexe || undefined,
            cycle,
            nombrePeriodes,
            signature,
            beneficiaireNom: beneficiaireNom.trim(),
            beneficiaireTelephone: beneficiaireTel,
            civilite: civiliteRx || undefined,
            ville: villeRx,
            commune: communeRx,
            adresse: adresseRx,
            numeroPieceIdentite: numeroPieceRx,
            moyenPaiement,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erreur lors de la souscription");

        // Dépôt des photos (pièce d'identité + selfie) — best-effort, ne bloque
        // jamais le paiement si l'envoi échoue (aucune perte de la vente).
        const documents = [
          piecePhotoRx ? { type: typePieceRx, url: piecePhotoRx } : null,
          selfiePhotoRx ? { type: "Selfie" as const, url: selfiePhotoRx } : null,
        ].filter((d): d is { type: "CNI" | "Permis" | "Selfie"; url: string } => d !== null);
        await Promise.all(
          documents.map((doc) =>
            fetch(`${BASE}/public/souscriptions/${produit}/${data.souscriptionId}/documents`, {
              method: "POST",
              headers: entetesJsonClient(),
              body: JSON.stringify(doc),
            }).catch(() => null)
          )
        );

        await finaliserApresInitiate(data);
        return;
      } else {
        const res = await fetch(`${BASE}/public/souscriptions/incendie`, {
          method: "POST",
          headers: entetesJsonClient(),
          body: JSON.stringify({
            qrToken: token,
            telephone: telephoneInc,
            nom: nomInc,
            prenom: prenomInc,
            ville: villeInc,
            commune: communeInc,
            refFacture: refFactureInc,
            montantAchat: montantAchatInc ? Number(montantAchatInc) : undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erreur lors de la souscription");
        setResult({ lienToken: data.lienToken });
        setStep("success");
      }
    } catch (e: unknown) {
      // On reste sur l'écran de vérification : la saisie est conservée et le
      // client peut corriger puis réessayer, plutôt que d'être renvoyé vers
      // une page d'erreur sans issue (ex. doublon, tarif indisponible).
      setErrorMsg(e instanceof Error ? e.message : "Erreur inattendue");
    } finally {
      setSubmitting(false);
    }
  }

  function telechargerContrat() {
    // `souscriptionId` est obligatoire pour TOUS les produits : le serveur
    // relit le contrat en base et ignore ce qui est envoyé (audit sécurité
    // 2026-10-05, voir contract.ts::telechargerContratPdf).
    if (!result || !qrInfo || !result.souscriptionId) return;
    if (isRelaxAccidentsGenerale(qrInfo.produit)) {
      if (!result.classe || result.cnpsDeclare == null) return;
      genererContratRelaxAccidentsGenerale({
        numeroPolice: result.numeroPolice ?? "",
        partenaire: result.partenaire ?? qrInfo.partenaire.nomCommerce,
        dateDebut: result.dateDebut ?? new Date().toISOString(),
        dateFin:
          result.dateFin ??
          new Date(new Date().setMonth(new Date().getMonth() + 3)).toISOString(),
        dateNaissance: result.dateNaissance ?? dateNaissance,
        nom: result.nom ?? nom,
        prenom: result.prenom ?? prenom,
        telephone: result.telephone ?? telephone,
        montant: result.montant ?? 0,
        primeHT: result.primeHT ?? null,
        accessoires: result.fg ?? null,
        taxes: result.taxes ?? null,
        classe: result.classe as 1 | 2 | 3 | 4,
        cnpsDeclare: result.cnpsDeclare,
        cycle: result.cycle ?? null,
        signature: result.signature ?? null,
      }, result.souscriptionId);
      return;
    }
    if (estProduitSante(qrInfo.produit)) {
      genererContratAssuranceSante(result.numeroPolice ?? "", result.souscriptionId);
      return;
    }
    if (isSecurhomeIncendie(qrInfo.produit)) {
      if (!result.nombrePieces || !result.statutOccupation) return;
      genererContratSecurhomeIncendie({
        numeroPolice: result.numeroPolice ?? "",
        partenaire: result.partenaire ?? qrInfo.partenaire.nomCommerce,
        dateDebut: result.dateDebut ?? new Date().toISOString(),
        dateFin:
          result.dateFin ??
          new Date(new Date().setMonth(new Date().getMonth() + 3)).toISOString(),
        nom: result.nom ?? nom,
        prenom: result.prenom ?? prenom,
        telephone: result.telephone ?? telephone,
        nombrePieces: result.nombrePieces as 1 | 2 | 3 | 4 | 5,
        statutOccupation: result.statutOccupation,
        montant: result.montant ?? 0,
        capitalGaranti: result.capitalGaranti ?? 0,
        signature: result.signature ?? null,
      }, result.souscriptionId);
      return;
    }
    if (qrInfo.produit === "securpro_dommages") {
      const resultat = result.resultat as ResultatTarifImf | undefined;
      if (!resultat) return;
      const classeFinale = (result.classe ?? classeSp) as 1 | 2 | 3 | 4;
      const statutFinal = (result.statutOccupation ?? statutOccupationSp) as "proprietaire" | "locataire";
      genererContratSecurproDommages({
        numeroPolice: result.numeroPolice ?? "",
        intermediaire: result.partenaire ?? qrInfo.partenaire.nomCommerce,
        dateDebut: result.dateDebut ?? new Date().toISOString(),
        dateFin:
          result.dateFin ??
          new Date(new Date().setMonth(new Date().getMonth() + 3)).toISOString(),
        dateSouscription: new Date().toISOString(),
        nom: result.nom ?? nom,
        prenom: result.prenom ?? prenom,
        nomCommercial: result.nomCommercial ?? nomCommercialSp,
        referenceCIE: result.refFacture ?? refFactureSp,
        telephone: result.telephone ?? telephone,
        ville: result.ville ?? villeSp,
        communeQuartier: result.communeQuartier ?? communeSp,
        classeLabel: SECURPRO_CLASSE_LABELS[classeFinale],
        statutOccupation: statutFinal,
        valeurBatimentOuLoyer:
          statutFinal === "locataire"
            ? result.loyerMensuel ?? Number(loyerMensuelSp || 0)
            : result.valeurBatiment ?? Number(valeurBatimentSp || 0),
        contenu: result.contenu ?? Number(contenuSp || 0),
        dansMarche: result.dansMarche ?? dansMarcheSp,
        lignes: resultat.lignes,
        primeNetteHT: resultat.primeNetteHT,
        accessoires: resultat.accessoires,
        taxes: resultat.taxes,
        primeTTC: resultat.primeTTC,
        signature: result.signature ?? null,
      }, result.souscriptionId);
      return;
    }
    if (qrInfo.produit === "securhome_dommages") {
      const resultat = result.resultat as ResultatSecurhome | undefined;
      if (!resultat) return;
      const statutFinal = (result.statutOccupation ?? statutOccupationSh) as "proprietaire" | "locataire";
      genererContratSecurhome({
        numeroPolice: result.numeroPolice ?? "",
        partenaire: result.partenaire ?? qrInfo.partenaire.nomCommerce,
        dateDebut: result.dateDebut ?? new Date().toISOString(),
        dateFin:
          result.dateFin ??
          new Date(new Date().setMonth(new Date().getMonth() + 3)).toISOString(),
        nom: result.nom ?? nom,
        prenom: result.prenom ?? prenom,
        telephone: result.telephone ?? telephone,
        ville: result.ville ?? villeSh,
        communeQuartier: result.communeQuartier ?? communeSh,
        referenceCIE: result.refFacture ?? refFactureSh,
        nombrePieces: result.nombrePieces ?? (nombrePiecesSh ? Number(nombrePiecesSh) : null),
        statutOccupation: statutFinal,
        valeurBatimentOuLoyer:
          statutFinal === "locataire"
            ? result.loyerMensuel ?? Number(loyerMensuelSh || 0)
            : result.valeurBatiment ?? Number(valeurBatimentSh || 0),
        contenu: result.contenu ?? Number(contenuSh || 0),
        lignes: resultat.lignes,
        primeNetteHT: resultat.primeNetteHT,
        accessoires: resultat.accessoires,
        taxes: resultat.taxes,
        primeTTC: resultat.primeTTC,
        signature: result.signature ?? null,
      }, result.souscriptionId);
      return;
    }
    if (qrInfo.produit === "securmoto") {
      const resultat = result.resultat as ResultatSecurMoto | undefined;
      if (!resultat) return;
      genererContratSecurMoto({
        numeroPolice: result.numeroPolice ?? "",
        partenaire: result.partenaire ?? qrInfo.partenaire.nomCommerce,
        dateDebut: result.dateDebut ?? new Date().toISOString(),
        dateFin:
          result.dateFin ??
          new Date(new Date().setMonth(new Date().getMonth() + 3)).toISOString(),
        nom: result.nom ?? nom,
        prenom: result.prenom ?? prenom,
        telephone: result.telephone ?? telephone,
        valeurMoto: result.valeurMoto ?? Number(valeurMotoSm || 0),
        ageMoto: result.ageMoto ?? ageMotoSm,
        capitalGaranti: resultat.capitalGaranti,
        primeNetteHT: resultat.primeNetteHT,
        accessoires: resultat.accessoires,
        taxes: resultat.taxes,
        primeTTC: resultat.primeTTC,
        signature: result.signature ?? null,
      }, result.souscriptionId);
      return;
    }
    const contrat = {
      numeroPolice: result.numeroPolice ?? "",
      partenaire: result.partenaire ?? qrInfo.partenaire.nomCommerce,
      dateDebut: result.dateDebut ?? new Date().toISOString(),
      dateFin:
        result.dateFin ??
        new Date(new Date().setMonth(new Date().getMonth() + 3)).toISOString(),
      dateNaissance: result.dateNaissance ?? null,
      nom: result.nom ?? nom,
      prenom: result.prenom ?? prenom,
      telephone: result.telephone ?? telephone,
      montant: result.montant ?? 0,
      capitalGaranti: result.capitalGaranti ?? 0,
      signature: result.signature ?? null,
    };
    if (qrInfo.produit === "relaxvoyage") {
      genererContratRelaxVoyage({
        ...contrat,
        compagnie: result.compagnie ?? compagnie,
        lieuDepart: result.lieuDepart ?? lieuDepart,
        lieuArrivee: result.lieuArrivee ?? lieuArrivee,
        numeroTicket: result.numeroTicket ?? numeroTicket,
        dateDepart: result.dateDepart ?? dateDepart,
        numeroPersonneContact: result.numeroPersonneContact ?? numeroPersonneContact,
        fraisSante: result.fraisSante ?? null,
        bagages: result.bagages ?? null,
      }, result.souscriptionId);
    } else if (isRelaxAccidentsFraisMedicaux(qrInfo.produit)) {
      genererContratRelaxAccidentsFraisMedicaux(
        { ...contrat, capitalDeces: result.capitalDeces ?? null, optionDeces: result.optionDeces ?? null },
        result.souscriptionId
      );
    } else {
      genererContratAccident(contrat, result.souscriptionId);
    }
  }

  // RelaxAccidents Frais Médicaux/RelaxVoyage (modèle générique) : les photos
  // sont déposées via les mêmes routes /documents que RelaxMoto/RelaxAuto —
  // pas de colonnes pieceIdentiteUrl/selfieUrl dédiées comme sur l'ancien Accident.
  async function envoyerPhotosCarteAccident() {
    // Voir le commentaire de telechargerCarteVirtuelle : pour RelaxVoyage
    // (modèle générique), `paidId` est un id d'échéance — /documents attend
    // le véritable id de souscription, porté par `result.souscriptionId`.
    const souscriptionId = result?.souscriptionId ?? paidId;
    if (!souscriptionId || !cartePieceUrl || !carteSelfieUrl || !qrInfo) return;
    setCartePhotosBusy(true);
    setCarteErreur("");
    try {
      if (qrInfo.produit === "relaxvoyage") {
        const results = await Promise.all(
          [
            { type: "CNI" as const, url: cartePieceUrl },
            { type: "Selfie" as const, url: carteSelfieUrl },
          ].map((doc) =>
            fetch(`${BASE}/public/souscriptions/${qrInfo.produit}/${souscriptionId}/documents`, {
              method: "POST",
              headers: entetesJsonClient(),
              body: JSON.stringify(doc),
            })
          )
        );
        if (results.some((r) => !r.ok)) throw new Error("Erreur lors de l'envoi des photos");
      } else {
        const res = await fetch(`${BASE}/public/souscriptions/accident/${paidId}/carte-photos`, {
          method: "PATCH",
          headers: entetesJsonClient(),
          body: JSON.stringify({ pieceIdentiteUrl: cartePieceUrl, selfieUrl: carteSelfieUrl }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "Erreur lors de l'envoi des photos");
      }
      setCartePhotosEnvoyees(true);
    } catch (e) {
      setCarteErreur(e instanceof Error ? e.message : "Erreur");
    } finally {
      setCartePhotosBusy(false);
    }
  }

  // Facture du paiement qui vient d'aboutir : `paidId` désigne le paiement et
  // `result.souscriptionId` sert de preuve d'accès (client sans session, valable
  // 48 h — voir backend/src/routes/factures.ts). Passé ce délai, la facture reste
  // disponible dans l'espace client.
  async function telechargerFactureAchat() {
    if (!paidId || !result?.souscriptionId) return;
    setFactureBusy(true);
    setFactureErreur("");
    try {
      await telechargerFacture(paidId, result.souscriptionId);
    } catch (e) {
      setFactureErreur(e instanceof Error ? e.message : "Erreur");
    } finally {
      setFactureBusy(false);
    }
  }

  async function telechargerCarteVirtuelle() {
    // Pour les produits du modèle générique (RelaxMoto/Auto, RelaxAccidents
    // Frais Médicaux, RelaxVoyage), `paidId` (paramètre `paid` de l'URL de
    // retour Wave) est un identifiant d'ÉCHÉANCE, pas de souscription — or
    // /cartes/png attend un véritable id de souscription. `result.souscriptionId`
    // (renseigné par /contrat) porte la bonne valeur ; on ne retombe sur
    // `paidId` que pour l'ancien Accident, où `paid` est déjà le bon id.
    const souscriptionId = result?.souscriptionId ?? paidId;
    if (!souscriptionId || !qrInfo) return;
    setCarteBusy(true);
    setCarteErreur("");
    try {
      const type =
        isRelax(qrInfo.produit) ||
        isRelaxAccidentsFraisMedicaux(qrInfo.produit) ||
        isRelaxAccidentsGenerale(qrInfo.produit) ||
        qrInfo.produit === "relaxvoyage"
          ? qrInfo.produit
          : "accident";
      // `paidId` sert ici de preuve de paiement pour la route carte (parcours
      // public, sans session) — ignoré côté serveur pour l'ancien Accident, où
      // il désigne la souscription elle-même et non une échéance.
      await telechargerCarte(type, souscriptionId, paidId ?? undefined);
    } catch (e) {
      setCarteErreur(e instanceof Error ? e.message : "Erreur");
    } finally {
      setCarteBusy(false);
    }
  }

  // Choix annuel/mensuel des produits Dommages, passé à leur formulaire (rendu
  // entre l'aperçu du devis et la signature).
  const choixPeriodicite = estProduitDommagesAvecPeriodicite(qrInfo?.produit) ? (
    <ChoixPeriodiciteDommages primeAnnuelle={primeAnnuelleDommages()} cycle={cycleDommages} setCycle={setCycleDommages} />
  ) : undefined;

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#f5f8fc",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "24px 16px",
        fontFamily: "'Montserrat', system-ui, sans-serif",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 480,
          background: "#fff",
          borderRadius: 20,
          overflow: "hidden",
          boxShadow: "0 24px 64px rgba(0,0,0,0.25)",
        }}
      >
        {/* Header */}
        <div
          style={{
            background: "linear-gradient(135deg, #004b9c 0%, #16215e 100%)",
            padding: "28px 32px 24px",
            color: "#fff",
          }}
        >
          <img
            src="/logo_sim.webp"
            alt="SIM Assurances"
            style={{ height: 48, marginBottom: 16, display: "block" }}
          />
          {qrInfo && (
            <div>
              <div style={{ fontSize: 18, fontWeight: 800 }}>
                {qrInfo.produit === "incendie"
                  ? "Assurance Incendie"
                  : estProduitSante(qrInfo.produit)
                  ? `Assurance Santé ${COMPOSITION_SANTE[qrInfo.produit].libelle}`
                  : isRafLivreurs(qrInfo.produit)
                  ? "RelaxAccidents Frais Médicaux Livreurs/MotoTaxis"
                  : isAccidentLike(qrInfo.produit)
                  ? "RelaxAccidents Frais Médicaux"
                  : qrInfo.produit === "relaxaccidents"
                  ? "RelaxAccidents"
                  : qrInfo.produit === "relaxvoyage"
                  ? "RelaxVoyage"
                  : qrInfo.produit === "securpro_dommages"
                  ? "SecurPro"
                  : qrInfo.produit === "securhome_dommages"
                  ? "SecurHome+"
                  : qrInfo.produit === "securhome"
                  ? "SecurHome"
                  : qrInfo.produit === "securmoto"
                  ? "SecurMoto"
                  : qrInfo.produit === "relaxmoto"
                  ? "RelaxMoto"
                  : "RelaxAuto"}
              </div>
              <div style={{ fontSize: 13, opacity: 0.8, marginTop: 4 }}>
                via {qrInfo.partenaire.nomCommerce}
              </div>
            </div>
          )}
          {!qrInfo && !chooserInfo && chooserBrancheInfo && (
            <div>
              {/* Libellé plus long que les autres en-têtes de cet écran
                  (noms de produits courts) — taille réduite pour ne pas
                  déborder sur deux lignes de façon disproportionnée. */}
              <div style={{ fontSize: 15, fontWeight: 800 }}>Assurances Accidents, Dommages et Santé</div>
              <div style={{ fontSize: 13, opacity: 0.8, marginTop: 4 }}>
                via {chooserBrancheInfo.partenaire.nomCommerce}
              </div>
            </div>
          )}
          {!qrInfo && chooserInfo && (
            <div>
              <div style={{ fontSize: 18, fontWeight: 800 }}>
                {LIBELLES_ASSURANCES[chooserInfo.sousBranche] ?? "Nos Assurances"}
              </div>
              <div style={{ fontSize: 13, opacity: 0.8, marginTop: 4 }}>
                via {chooserInfo.partenaire.nomCommerce}
              </div>
            </div>
          )}
        </div>

        {/* Body */}
        <div style={{ padding: "28px 32px" }}>
          {/* ── CHARGEMENT ── */}
          {step === "loading" && (
            <div style={{ textAlign: "center", padding: "32px 0" }}>
              <div
                style={{
                  width: 36,
                  height: 36,
                  border: "3px solid #e9edf3",
                  borderTopColor: "#004b9c",
                  borderRadius: "50%",
                  margin: "0 auto",
                  animation: "spin 0.7s linear infinite",
                }}
              />
              <div style={{ marginTop: 14, color: "#5b6b80", fontSize: 14 }}>
                Chargement…
              </div>
              <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
            </div>
          )}

          {/* ── ERREUR ── */}
          {step === "error" && (
            <div style={{ textAlign: "center", padding: "16px 0" }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}>⚠️</div>
              <div style={{ fontWeight: 700, fontSize: 16, color: "#dc2626" }}>
                Une erreur est survenue
              </div>
              <div style={{ marginTop: 8, color: "#5b6b80", fontSize: 14 }}>
                {errorMsg}
              </div>
              <LienEspaceClient message={errorMsg} />
            </div>
          )}

          {/* ── CHOIX DE L'ASSURANCE (QR unique par partenaire) ── */}
          {step === "choose-branche" && chooserBrancheInfo && (
            <div>
              <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 4 }}>
                Choisissez votre assurance
              </div>
              <div style={{ color: "#5b6b80", fontSize: 13, marginBottom: 20 }}>
                Sélectionnez l'Assurance qui vous intéresse pour découvrir ses produits.
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {chooserBrancheInfo.options.map((o) => (
                  <button
                    key={o.sousBranche}
                    type="button"
                    onClick={() => choisirBranche(o.sousBranche)}
                    style={{
                      width: "100%",
                      padding: "20px 22px",
                      border: "2px solid var(--border-strong, #dde3ec)",
                      borderRadius: 14,
                      background: "#fff",
                      cursor: "pointer",
                      textAlign: "left",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <div style={{ fontWeight: 700, fontSize: 16, color: "#0f1b2d" }}>{o.libelle}</div>
                    <span style={{ color: "#004b9c", fontSize: 18 }}>→</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* ── SÉLECTEUR DE PRODUIT (Assurances Accidents/Dommages) ── */}
          {step === "choose-produit" && chooserInfo && (
            <div>
              {chooserBrancheInfo && (
                <button
                  type="button"
                  onClick={retourChoixAssurance}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    background: "none",
                    border: "none",
                    padding: 0,
                    marginBottom: 18,
                    color: "#004b9c",
                    fontWeight: 600,
                    fontSize: 13,
                    cursor: "pointer",
                  }}
                >
                  ← Retour au choix de l'Assurance
                </button>
              )}
              {/* Assurances Santé : Solo, Duo et Famille retirés de la vente (2026-12-11) — seule
                  la demande de groupe (carte ci-dessous) reste proposée. */}
              {chooserInfo.sousBranche === "ASSURANCES_SANTE" ? (
                <>
                  <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 4 }}>Assurance santé de groupe</div>
                  <div style={{ color: "#5b6b80", fontSize: 13, marginBottom: 16 }}>
                    Entreprise, association ou groupement : faites votre demande, SIM Assurances vous propose une offre adaptée.
                  </div>
                  <MentionOffreSante />
                </>
              ) : (
                chooserInfo.produits.length > 0 && (
                  <>
                    <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 4 }}>
                      Choisissez votre produit
                    </div>
                    <div style={{ color: "#5b6b80", fontSize: 13, marginBottom: 16 }}>
                      Sélectionnez le produit qui vous intéresse pour poursuivre votre souscription.
                    </div>
                  </>
                )
              )}
              {/* Assurance sans produit au catalogue (ex. Assurances Santé à son
                  lancement) : un message plutôt qu'un écran vide. */}
              {chooserInfo.produits.length === 0 && chooserInfo.sousBranche !== "ASSURANCES_SANTE" && (
                <div
                  style={{
                    background: "var(--sim-primary-50, #e6f1fb)",
                    borderRadius: 14,
                    padding: "18px 20px",
                    color: "#0f1b2d",
                    fontSize: 14,
                  }}
                >
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>Bientôt disponible</div>
                  <div style={{ color: "#5b6b80", fontSize: 13 }}>
                    Les produits de cette Assurance arrivent prochainement. Vous pouvez dès maintenant
                    découvrir nos autres Assurances.
                  </div>
                </div>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {chooserInfo.produits.map((p) => (
                  <button
                    key={p.code}
                    type="button"
                    onClick={() => choisirProduit(p)}
                    disabled={!p.disponible}
                    style={{
                      width: "100%",
                      padding: "16px 20px",
                      border: "2px solid var(--border-strong, #dde3ec)",
                      borderRadius: 14,
                      background: p.disponible ? "#fff" : "#f5f8fc",
                      cursor: p.disponible ? "pointer" : "default",
                      textAlign: "left",
                      opacity: p.disponible ? 1 : 0.6,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15, color: "#0f1b2d" }}>
                        {estProduitSante(p.code)
                          ? `${COMPOSITION_SANTE[p.code].pictogramme} ${COMPOSITION_SANTE[p.code].libelle}`
                          : p.libelle}
                      </div>
                      {/* Assurances Santé : qui est couvert (1 personne, couple, famille). */}
                      {estProduitSante(p.code) && (
                        <div style={{ fontSize: 13, color: "#0f1b2d", marginTop: 2 }}>
                          {COMPOSITION_SANTE[p.code].description}
                        </div>
                      )}
                      {p.disponible ? (
                        p.montantPrime != null && (
                          <div style={{ fontSize: 13, color: "#5b6b80", marginTop: 2 }}>
                            À partir de {fcfa(p.montantPrime)}
                          </div>
                        )
                      ) : (
                        <div style={{ fontSize: 12, color: "#b45309", marginTop: 2, fontWeight: 600 }}>
                          Bientôt disponible
                        </div>
                      )}
                    </div>
                    {p.disponible && (
                      <span style={{ color: "#004b9c", fontSize: 18 }}>→</span>
                    )}
                  </button>
                ))}
                {/* Assurance santé de groupe (2026-12-11) : entreprise, association, groupement —
                    demande étudiée par SIM Assurances, sans prime ni paiement en ligne. */}
                {chooserInfo.sousBranche === "ASSURANCES_SANTE" && (
                  <button
                    type="button"
                    onClick={() => navigate(`/sante/entreprise/${token}`)}
                    style={{
                      width: "100%",
                      padding: "16px 20px",
                      border: "2px dashed var(--sim-primary, #004b9c)",
                      borderRadius: 14,
                      background: "#fff",
                      cursor: "pointer",
                      textAlign: "left",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15, color: "#0f1b2d" }}>🏢 Entreprise, association, groupement</div>
                      <div style={{ fontSize: 13, color: "#0f1b2d", marginTop: 2 }}>Assurance santé de groupe pour vos membres</div>
                      <div style={{ fontSize: 13, color: "#5b6b80", marginTop: 2 }}>Sur demande — offre adaptée à votre effectif</div>
                    </div>
                    <span style={{ color: "#004b9c", fontSize: 18 }}>→</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ── FORMULAIRE ── */}
          {step === "infos" && (
            <div>
              {chooserInfo && (
                <button
                  type="button"
                  onClick={retourListeProduits}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    background: "none",
                    border: "none",
                    padding: 0,
                    marginBottom: 18,
                    color: "#004b9c",
                    fontWeight: 600,
                    fontSize: 13,
                    cursor: "pointer",
                  }}
                >
                  ← Retour à la liste des produits
                </button>
              )}

              {/* Accroche marketing par produit, entre le bouton retour et le
                  choix de formule — même carte que "Garanties incluses",
                  avec une bordure qui pulse légèrement pour attirer l'œil. */}
              {qrInfo?.produit && TAGLINES_PRODUITS[qrInfo.produit] && (
                <>
                  <style>{`
                    @keyframes pulseAccroche {
                      0%, 100% { box-shadow: 0 0 0 0 rgba(0, 75, 156, 0.28); }
                      50% { box-shadow: 0 0 0 5px rgba(0, 75, 156, 0); }
                    }
                  `}</style>
                  <div
                    style={{
                      background: "var(--sim-primary-50, #e6f1fb)",
                      border: "1.5px solid var(--sim-primary, #004b9c)",
                      borderRadius: 14,
                      padding: "16px 18px",
                      marginBottom: 24,
                      fontSize: 14.5,
                      fontWeight: 600,
                      color: "var(--sim-primary, #004b9c)",
                      lineHeight: 1.4,
                      animation: "pulseAccroche 2.5s ease-in-out infinite",
                    }}
                  >
                    {TAGLINES_PRODUITS[qrInfo.produit]}
                  </div>
                </>
              )}

              {/* Sélecteur de tarif pour l'accident (ancien modèle, en transition) */}
              {qrInfo?.produit === "accident" && (
                <div style={{ marginBottom: 24 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "#5b6b80", marginBottom: 10 }}>
                    Choisissez votre formule
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {tarifsAcc.map((t) => (
                      <TarifCard
                        key={t.id}
                        prime={t.prime}
                        capitalGaranti={t.capitalGaranti}
                        selected={selectedTarifId === t.id}
                        onSelect={() => setSelectedTarifId(t.id)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Sélecteur de formule pour RelaxAccidents Frais Médicaux / RelaxVoyage */}
              {(isRelaxAccidentsFraisMedicaux(qrInfo?.produit) || qrInfo?.produit === "relaxvoyage") && (
                <div style={{ marginBottom: 24 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "#5b6b80", marginBottom: 10 }}>
                    Choisissez votre formule
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {/* RelaxAccidents Frais Médicaux : une carte par formule de base (1 000 / 500 F) ;
                        la durée se choisit juste en dessous. */}
                    {tarifsFormule
                      .filter((t) => !isRelaxAccidentsFraisMedicaux(qrInfo?.produit) || !t.donneesSpecifiques?.dureeMois)
                      .map((t) => (
                      <TarifCard
                        key={t.id}
                        prime={t.prime}
                        capitalGaranti={t.capitalGaranti}
                        selected={
                          isRelaxAccidentsFraisMedicaux(qrInfo?.produit)
                            ? formuleBaseRaf(selectedFormule) === t.libelleVariante
                            : selectedFormule === t.libelleVariante
                        }
                        onSelect={() => {
                          if (!isRelaxAccidentsFraisMedicaux(qrInfo?.produit)) return setSelectedFormule(t.libelleVariante);
                          // Changer de formule garde la durée déjà cochée.
                          const duree = tarifsFormule.find((x) => x.libelleVariante === selectedFormule)?.donneesSpecifiques?.dureeMois;
                          const memeDuree = tarifsFormule.find(
                            (x) => formuleBaseRaf(x.libelleVariante) === t.libelleVariante && x.donneesSpecifiques?.dureeMois === duree
                          );
                          setSelectedFormule((memeDuree ?? t).libelleVariante);
                        }}
                        masquerCapitalGaranti={qrInfo?.produit === "relaxvoyage"}
                        periodicite={
                          isRelaxAccidentsFraisMedicaux(qrInfo?.produit) &&
                          !tarifsFormule.some((x) => x.donneesSpecifiques?.dureeMois)
                            ? `${dureeContratRafMois(qrInfo?.produit)} mois`
                            : undefined
                        }
                        decesGaranti={
                          isRelaxAccidentsFraisMedicaux(qrInfo?.produit) ? t.donneesSpecifiques?.capitalDeces ?? null : null
                        }
                      />
                    ))}
                  </div>

                  {/* Durée du contrat : grand public 2, 6 ou 12 mois (cases à cocher) ;
                      Livreurs/MotoTaxis 1 à 12 mois (curseur, 12 mois = 2 mois offerts).
                      La prime de la durée choisie s'affiche juste en dessous. */}
                  {isRelaxAccidentsFraisMedicaux(qrInfo?.produit) &&
                    tarifsFormule.some((x) => x.donneesSpecifiques?.dureeMois) && (() => {
                      const base = formuleBaseRaf(selectedFormule);
                      const ligneDuree = (mois: number) =>
                        tarifsFormule.find(
                          (x) => formuleBaseRaf(x.libelleVariante) === base && dureeFormuleRaf(x, qrInfo?.produit) === mois
                        );
                      const choisie = tarifsFormule.find((x) => x.libelleVariante === selectedFormule);
                      const dureeChoisie = dureeFormuleRaf(choisie, qrInfo?.produit);
                      return (
                        <div style={{ marginTop: 18 }}>
                          <div style={{ fontWeight: 700, fontSize: 14, color: "#5b6b80", marginBottom: 10 }}>
                            Choisissez la durée de votre contrat
                          </div>
                          {isRafLivreurs(qrInfo?.produit) ? (
                            <div>
                              <input
                                type="range"
                                min={1}
                                max={12}
                                step={1}
                                value={dureeChoisie}
                                aria-label="Durée du contrat en mois"
                                onChange={(e) => {
                                  const ligne = ligneDuree(Number(e.target.value));
                                  if (ligne) setSelectedFormule(ligne.libelleVariante);
                                }}
                                style={{ width: "100%", accentColor: "var(--sim-primary)" }}
                              />
                              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#5b6b80" }}>
                                <span>1 mois</span>
                                <strong style={{ color: "var(--sim-primary)", fontSize: 14 }}>
                                  {dureeChoisie === 12 ? "12 mois (1 an)" : `${dureeChoisie} mois`}
                                </strong>
                                <span>12 mois</span>
                              </div>
                            </div>
                          ) : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                            {DUREES_RAF.map((d) => {
                              const ligne = ligneDuree(d.mois);
                              if (!ligne) return null;
                              const coche = dureeChoisie === d.mois;
                              return (
                                <label
                                  key={d.mois}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 12,
                                    padding: "12px 16px",
                                    border: `2px solid ${coche ? "var(--sim-primary)" : "var(--border-strong)"}`,
                                    borderRadius: 12,
                                    background: coche ? "var(--sim-primary-50)" : "#fff",
                                    cursor: "pointer",
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={coche}
                                    onChange={() => setSelectedFormule(ligne.libelleVariante)}
                                    style={{ width: 20, height: 20, accentColor: "var(--sim-primary)", flexShrink: 0 }}
                                  />
                                  <span style={{ flex: 1, fontWeight: 600, fontSize: 14 }}>{d.libelle}</span>
                                  <strong style={{ color: "var(--sim-primary)", fontSize: 15 }}>{fcfa(ligne.prime)}</strong>
                                </label>
                              );
                            })}
                          </div>
                          )}
                          {choisie && (
                            <div
                              style={{
                                marginTop: 12,
                                padding: "14px 18px",
                                borderRadius: 12,
                                background: "var(--sim-primary, #004b9c)",
                                color: "#fff",
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: 12,
                              }}
                            >
                              <span style={{ fontSize: 14 }}>
                                Nouvelle prime · {dureeChoisie === 12 ? "12 mois (1 an)" : `${dureeChoisie} mois`}
                                {isRafLivreurs(qrInfo?.produit) && dureeChoisie === 12 && (
                                  <span style={{ display: "block", fontSize: 12, opacity: 0.9 }}>2 mois offerts</span>
                                )}
                              </span>
                              <strong style={{ fontSize: 20 }}>{fcfa(choisie.prime)}</strong>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                  {/* Garanties de la formule sélectionnée — RelaxVoyage
                      uniquement (Décès/IPT/Frais de Santé/Bagages varient
                      selon la formule, contrairement à RelaxAccidents Frais
                      Médicaux). */}
                  {qrInfo?.produit === "relaxvoyage" && (() => {
                    const t = tarifsFormule.find((x) => x.libelleVariante === selectedFormule);
                    if (!t) return null;
                    const lignes: [string, string][] = [
                      ["Décès / IPT", fcfa(t.capitalGaranti)],
                      ["Frais de Santé", t.donneesSpecifiques?.fraisSante != null ? fcfa(t.donneesSpecifiques.fraisSante) : "—"],
                      ["Bagages", t.donneesSpecifiques?.bagages || "—"],
                    ];
                    return (
                      <div
                        style={{
                          marginTop: 16,
                          background: "var(--sim-primary-50, #e6f1fb)",
                          borderRadius: 14,
                          padding: "16px 18px",
                        }}
                      >
                        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>Garanties incluses</div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                          {lignes.map(([label, valeur]) => (
                            <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13 }}>
                              <span style={{ color: "#5b6b80" }}>{label}</span>
                              <strong style={{ textAlign: "right", color: "#0f1b2d" }}>{valeur}</strong>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Sélecteur de formule pour RelaxMoto/RelaxAuto */}
              {qrInfo && isRelax(qrInfo.produit) && (
                <div style={{ marginBottom: 24 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "#5b6b80", marginBottom: 10 }}>
                    Choisissez votre formule
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {[...tarifsRelax]
                      .sort((a, b) => (a.libelleVariante === "annuel" ? -1 : b.libelleVariante === "annuel" ? 1 : 0))
                      .map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setCycle(t.libelleVariante);
                            // Le curseur de durée ne s'applique qu'au mensuel
                            // (souscrire "N mois d'avance") — la formule
                            // annuelle reste à un an, sans multiplication.
                            if (t.libelleVariante === "annuel") setNombrePeriodes(1);
                          }}
                          style={{
                            width: "100%",
                            padding: "16px 20px",
                            border: `2px solid ${cycle === t.libelleVariante ? "var(--sim-primary)" : "var(--border-strong)"}`,
                            borderRadius: 14,
                            background: cycle === t.libelleVariante ? "var(--sim-primary-50)" : "#fff",
                            cursor: "pointer",
                            textAlign: "left",
                          }}
                        >
                          <div style={{ fontSize: 13, color: "#5b6b80", fontWeight: 600 }}>
                            {t.libelleVariante === "annuel" ? "Prime annuelle" : "Prime mensuelle"}
                          </div>
                          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sim-primary)", marginTop: 2 }}>
                            {fcfa(t.prime)}
                            {t.libelleVariante === "mensuel" && <span style={{ fontSize: 13, fontWeight: 600, color: "#5b6b80" }}> / mois</span>}
                          </div>
                        </button>
                      ))}
                  </div>

                  {/* Souscription pour plusieurs cycles d'avance — mensuel
                      uniquement : la formule annuelle reste fixée à un an. */}
                  {cycle === "mensuel" && (
                    <div style={{ marginTop: 18 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
                        <span style={{ fontWeight: 700, fontSize: 14, color: "#5b6b80" }}>
                          Durée de couverture
                        </span>
                        <span style={{ fontWeight: 800, fontSize: 15, color: "var(--sim-primary)" }}>
                          {nombrePeriodes} {libellePeriode(cycle, nombrePeriodes)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={MAX_PERIODES_RELAX}
                        step={1}
                        value={nombrePeriodes}
                        onChange={(e) => setNombrePeriodes(Number(e.target.value))}
                        style={{ width: "100%", accentColor: "var(--sim-primary)" }}
                      />
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "#8fa2bd" }}>
                        <span>1</span>
                        <span>{MAX_PERIODES_RELAX}</span>
                      </div>

                      {primeRelaxUnitaire != null && (
                        <div
                          style={{
                            marginTop: 12,
                            background: "var(--sim-primary-50, #e6f1fb)",
                            borderRadius: 10,
                            padding: "12px 16px",
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <div style={{ fontSize: 12.5, color: "#5b6b80" }}>
                            {fcfa(primeRelaxUnitaire)} × {nombrePeriodes} {libellePeriode(cycle, nombrePeriodes)}
                          </div>
                          <div style={{ fontSize: 18, fontWeight: 800, color: "var(--sim-primary)" }}>
                            {fcfa(primeRelaxUnitaire * nombrePeriodes)}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Garanties RelaxMoto/RelaxAuto — fixes, indépendantes du cycle choisi. */}
              {qrInfo && isRelax(qrInfo.produit) && (
                <div
                  style={{
                    background: "var(--sim-primary-50, #e6f1fb)",
                    borderRadius: 14,
                    padding: "16px 18px",
                    marginBottom: 24,
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>
                    Garanties incluses
                  </div>
                  {(() => {
                    const g = GARANTIES_RELAX_MOTO_AUTO[qrInfo.produit];
                    const lignes: [string, string][] = [
                      [
                        "Indemnité journalière",
                        `${fcfa(g.indemniteJournaliere)} / jour, ${g.dureeMaxJours} jours max (${g.carenceJours} jours de délai de carence)`,
                      ],
                      ["Frais médicaux et pharmaceutiques", fcfa(g.fraisMedicaux)],
                      ["Invalidité permanente totale", fcfa(g.invaliditePermanenteTotale)],
                      ["Décès", fcfa(g.deces)],
                    ];
                    return (
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {lignes.map(([label, valeur]) => (
                          <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13 }}>
                            <span style={{ color: "#5b6b80" }}>{label}</span>
                            <strong style={{ textAlign: "right", color: "#0f1b2d" }}>{valeur}</strong>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Assurances Santé : choix de la formule (taux de prise en charge),
                  puis les garanties — identiques pour toutes les formules. */}
              {estProduitSante(qrInfo?.produit) && (
                <div style={{ marginBottom: 24 }}>
                  <MentionOffreSante />
                  <div style={{ fontWeight: 700, fontSize: 14, color: "#5b6b80", marginBottom: 4 }}>
                    Choisissez votre formule
                  </div>
                  <div style={{ fontSize: 13, color: "#5b6b80", marginBottom: 10 }}>
                    {COMPOSITION_SANTE[qrInfo.produit].description} · contrat de {DUREE_CONTRAT_SANTE_MOIS} mois
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {tarifsFormule.map((t) => (
                      <FormuleSanteCard
                        key={t.id}
                        tarif={t}
                        selected={selectedFormule === t.libelleVariante}
                        onSelect={() => setSelectedFormule(t.libelleVariante)}
                      />
                    ))}
                  </div>
                  <div
                    style={{
                      marginTop: 16,
                      background: "var(--sim-primary-50, #e6f1fb)",
                      borderRadius: 14,
                      padding: "16px 18px",
                    }}
                  >
                    <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>Garanties incluses</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      {GARANTIES_SANTE.map((g) => (
                        <div key={g.rubrique} style={{ fontSize: 13 }}>
                          <strong style={{ color: "#0f1b2d" }}>{g.rubrique}</strong>
                          <div style={{ color: "#5b6b80", marginTop: 2 }}>{g.actes.join(" · ")}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Récapitulatif incendie : capital garanti uniquement (prime masquée) */}
              {qrInfo?.produit === "incendie" && qrInfo.capitalGaranti && (
                <div
                  style={{
                    background: "var(--sim-primary-50, #e6f1fb)",
                    borderRadius: 10,
                    padding: "12px 16px",
                    marginBottom: 22,
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <div style={{ fontSize: 13, color: "#5b6b80" }}>Capital garanti</div>
                  <div style={{ fontWeight: 800, color: "#004b9c", fontSize: 15 }}>
                    {fcfa(qrInfo.capitalGaranti)}
                  </div>
                </div>
              )}

              {estProduitSante(qrInfo?.produit) ? (
                <div style={{ marginBottom: 18 }}>
                  <div style={{ fontWeight: 800, fontSize: 17 }}>🛡️ Assuré principal</div>
                  <div style={{ color: "#5b6b80", fontSize: 13, marginTop: 2 }}>
                    La personne principale couverte par le contrat
                  </div>
                </div>
              ) : (
                <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 18 }}>
                  Vos informations
                </div>
              )}

              {espaceExistant && <BandeauEspaceClient message={messageEspaceClient} />}
              {cumulInterdit && (
                <div
                  role="alert"
                  style={{
                    background: "#fff7ed", border: "1px solid #fed7aa", borderRadius: 12, padding: "14px 16px",
                    marginBottom: 16, color: "#7c2d12", fontSize: 13.5, lineHeight: 1.5,
                  }}
                >
                  {messageCumul}
                </div>
              )}

              {estProduitSante(qrInfo?.produit) ? (
                <AssuranceSanteForm
                  produit={qrInfo.produit}
                  nom={nom}
                  setNom={setNom}
                  telephone={telephone}
                  setTelephone={setTelephone}
                  dateNaissance={dateNaissance}
                  setDateNaissance={setDateNaissance}
                  sexe={sexe}
                  setSexe={setSexe}
                  fiche={ficheSante}
                  setFiche={setFicheSante}
                  conjoint={conjointSante}
                  setConjoint={setConjointSante}
                  enfants={enfantsSante}
                  setEnfants={setEnfantsSante}
                />
              ) : isSecurhomeIncendie(qrInfo?.produit) ? (
                <SecurhomeIncendieForm
                  nom={nom}
                  setNom={setNom}
                  prenom={prenom}
                  setPrenom={setPrenom}
                  telephone={telephone}
                  setTelephone={setTelephone}
                  nombrePieces={nombrePiecesSecurhome}
                  setNombrePieces={setNombrePiecesSecurhome}
                  statutOccupation={statutOccupationSecurhome}
                  setStatutOccupation={setStatutOccupationSecurhome}
                  tarifsFormule={tarifsFormule}
                  sigRef={sigRef}
                  choixPeriodicite={
                    <>
                      <ChampsLogement
                        refCie={refCieSecurhome}
                        setRefCie={setRefCieSecurhome}
                        refSodeci={refSodeciLog}
                        setRefSodeci={setRefSodeciLog}
                        lieu={lieuHabitationLog}
                        setLieu={setLieuHabitationLog}
                        photo={photoFactureLog}
                        setPhoto={setPhotoFactureLog}
                      />
                      {choixPeriodicite}
                    </>
                  }
                />
              ) : isSecurhomeDommages(qrInfo?.produit) ? (
                <SecurhomeDommagesForm
                  nom={nom}
                  setNom={setNom}
                  prenom={prenom}
                  setPrenom={setPrenom}
                  ville={villeSh}
                  setVille={setVilleSh}
                  commune={communeSh}
                  setCommune={setCommuneSh}
                  refFacture={refFactureSh}
                  setRefFacture={setRefFactureSh}
                  nombrePieces={nombrePiecesSh}
                  setNombrePieces={setNombrePiecesSh}
                  telephone={telephone}
                  setTelephone={setTelephone}
                  statutOccupation={statutOccupationSh}
                  setStatutOccupation={setStatutOccupationSh}
                  valeurBatiment={valeurBatimentSh}
                  setValeurBatiment={setValeurBatimentSh}
                  loyerMensuel={loyerMensuelSh}
                  setLoyerMensuel={setLoyerMensuelSh}
                  contenu={contenuSh}
                  setContenu={setContenuSh}
                  gardien={gardienSh}
                  setGardien={setGardienSh}
                  extincteur={extincteurSh}
                  setExtincteur={setExtincteurSh}
                  camera={cameraSh}
                  setCamera={setCameraSh}
                  volContenu={volContenuSh}
                  setVolContenu={setVolContenuSh}
                  ddeCapital={ddeCapitalSh}
                  setDdeCapital={setDdeCapitalSh}
                  deCapital={deCapitalSh}
                  setDeCapital={setDeCapitalSh}
                  bdgCapital={bdgCapitalSh}
                  setBdgCapital={setBdgCapitalSh}
                  sigRef={sigRef}
                  choixPeriodicite={
                    <>
                      <ChampsLogement
                        refSodeci={refSodeciLog}
                        setRefSodeci={setRefSodeciLog}
                        lieu={lieuHabitationLog}
                        setLieu={setLieuHabitationLog}
                        photo={photoFactureLog}
                        setPhoto={setPhotoFactureLog}
                      />
                      {choixPeriodicite}
                    </>
                  }
                />
              ) : isSecurMoto(qrInfo?.produit) ? (
                <SecurMotoForm
                  nom={nom}
                  setNom={setNom}
                  prenom={prenom}
                  setPrenom={setPrenom}
                  telephone={telephone}
                  setTelephone={setTelephone}
                  valeurMoto={valeurMotoSm}
                  setValeurMoto={setValeurMotoSm}
                  ageMoto={ageMotoSm}
                  setAgeMoto={setAgeMotoSm}
                  sigRef={sigRef}
                  choixPeriodicite={
                    <>
                      <ChampsEngin plaque={plaqueSm} setPlaque={setPlaqueSm} photo={photoCarteGriseSm} setPhoto={setPhotoCarteGriseSm} />
                      {choixPeriodicite}
                    </>
                  }
                />
              ) : isSecurproDommages(qrInfo?.produit) ? (
                <SecurproDommagesForm
                  nom={nom}
                  setNom={setNom}
                  prenom={prenom}
                  setPrenom={setPrenom}
                  nomCommercial={nomCommercialSp}
                  setNomCommercial={setNomCommercialSp}
                  ville={villeSp}
                  setVille={setVilleSp}
                  commune={communeSp}
                  setCommune={setCommuneSp}
                  refFacture={refFactureSp}
                  setRefFacture={setRefFactureSp}
                  telephone={telephone}
                  setTelephone={setTelephone}
                  classe={classeSp}
                  setClasse={setClasseSp}
                  statutOccupation={statutOccupationSp}
                  setStatutOccupation={setStatutOccupationSp}
                  valeurBatiment={valeurBatimentSp}
                  setValeurBatiment={setValeurBatimentSp}
                  loyerMensuel={loyerMensuelSp}
                  setLoyerMensuel={setLoyerMensuelSp}
                  contenu={contenuSp}
                  setContenu={setContenuSp}
                  dansMarche={dansMarcheSp}
                  setDansMarche={setDansMarcheSp}
                  gardien={gardienSp}
                  setGardien={setGardienSp}
                  extincteur={extincteurSp}
                  setExtincteur={setExtincteurSp}
                  volContenu={volContenuSp}
                  setVolContenu={setVolContenuSp}
                  majorationVolContenu={majorationVolContenuSp}
                  setMajorationVolContenu={setMajorationVolContenuSp}
                  volCaisseCapital={volCaisseCapitalSp}
                  setVolCaisseCapital={setVolCaisseCapitalSp}
                  majorationVolCaisse={majorationVolCaisseSp}
                  setMajorationVolCaisse={setMajorationVolCaisseSp}
                  ddeCapital={ddeCapitalSp}
                  setDdeCapital={setDdeCapitalSp}
                  deCapital={deCapitalSp}
                  setDeCapital={setDeCapitalSp}
                  bdgCapital={bdgCapitalSp}
                  setBdgCapital={setBdgCapitalSp}
                  bareme={baremeSecurpro}
                  sigRef={sigRef}
                  choixPeriodicite={choixPeriodicite}
                />
              ) : isRelaxAccidentsGenerale(qrInfo?.produit) ? (
                <RelaxAccidentsGeneraleForm
                  nom={nom}
                  setNom={setNom}
                  prenom={prenom}
                  setPrenom={setPrenom}
                  telephone={telephone}
                  setTelephone={setTelephone}
                  dateNaissance={dateNaissance}
                  setDateNaissance={setDateNaissance}
                  sexe={sexe}
                  setSexe={setSexe}
                  classe={classeRelaxAccidents}
                  setClasse={setClasseRelaxAccidents}
                  moyenDeplacement={moyenDeplacementRa}
                  setMoyenDeplacement={setMoyenDeplacementRa}
                  cnpsDeclare={cnpsDeclare}
                  setCnpsDeclare={setCnpsDeclare}
                  cycle={cycle}
                  setCycle={setCycle}
                  typePiece={typePieceRa}
                  setTypePiece={setTypePieceRa}
                  piecePhoto={piecePhotoRa}
                  setPiecePhoto={setPiecePhotoRa}
                  selfiePhoto={selfiePhotoRa}
                  setSelfiePhoto={setSelfiePhotoRa}
                  civilite={civiliteRa}
                  setCivilite={setCiviliteRa}
                  ville={villeRa}
                  setVille={setVilleRa}
                  commune={communeRa}
                  setCommune={setCommuneRa}
                  adresse={adresseRa}
                  setAdresse={setAdresseRa}
                  numeroPieceIdentite={numeroPieceRa}
                  setNumeroPieceIdentite={setNumeroPieceRa}
                  tarifsFormule={tarifsFormule}
                  blocBeneficiaire={
                    <BeneficiaireDecesFields nom={beneficiaireNom} setNom={setBeneficiaireNom} telephone={beneficiaireTel} setTelephone={setBeneficiaireTel} />
                  }
                  sigRef={sigRef}
                />
              ) : isRelaxVoyage(qrInfo?.produit) ? (
                <>
                  <FieldRow label="Prénom *">
                    <input value={prenom} onChange={(e) => setPrenom(e.target.value)} placeholder="Votre prénom" style={inputStyle} />
                  </FieldRow>
                  <FieldRow label="Nom *">
                    <input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Votre nom" style={inputStyle} />
                  </FieldRow>
                  <FieldRow label="Téléphone * (pour recevoir votre confirmation)">
                    <PhoneInput value={telephone} onChange={setTelephone} />
                  </FieldRow>
                  <FieldRow label="Date de naissance *">
                    <DateNaissanceInput value={dateNaissance} onChange={setDateNaissance} />
                  </FieldRow>
                  <SexeField value={sexe} onChange={setSexe} />
                  <NoveliaIdentiteFields
                    civilite={civilite}
                    setCivilite={setCivilite}
                    ville={ville}
                    setVille={setVille}
                    commune={commune}
                    setCommune={setCommune}
                    adresse={adresse}
                    setAdresse={setAdresse}
                    numeroPieceIdentite={numeroPieceIdentite}
                    setNumeroPieceIdentite={setNumeroPieceIdentite}
                  />
                  <FieldRow label="Pièce d'identité *">
                    <div style={{ display: "flex", gap: 16, marginBottom: 10 }}>
                      <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
                        <input type="radio" checked={typePieceVoyage === "CNI"} onChange={() => setTypePieceVoyage("CNI")} />
                        CNI
                      </label>
                      <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
                        <input type="radio" checked={typePieceVoyage === "Passeport"} onChange={() => setTypePieceVoyage("Passeport")} />
                        Passeport
                      </label>
                    </div>
                  </FieldRow>
                  <PhotoCapture
                    label={`Photo de votre ${typePieceVoyage === "CNI" ? "CNI" : "passeport"}`}
                    value={piecePhotoVoyage}
                    onChange={setPiecePhotoVoyage}
                    capture="environment"
                    required
                  />
                  <FieldRow label="Compagnie de transport *">
                    <input value={compagnie} onChange={(e) => setCompagnie(e.target.value)} placeholder="Ex. UTB" style={inputStyle} />
                  </FieldRow>
                  <FieldRow label="Lieu de départ *">
                    <input value={lieuDepart} onChange={(e) => setLieuDepart(e.target.value)} placeholder="Ex. Abidjan" style={inputStyle} />
                  </FieldRow>
                  <FieldRow label="Lieu d'arrivée *">
                    <input value={lieuArrivee} onChange={(e) => setLieuArrivee(e.target.value)} placeholder="Ex. Bouaké" style={inputStyle} />
                  </FieldRow>
                  <FieldRow label="Numéro de ticket (facultatif)">
                    <input value={numeroTicket} onChange={(e) => setNumeroTicket(e.target.value)} placeholder="N° du ticket de voyage" style={inputStyle} />
                  </FieldRow>
                  <FieldRow label="Date de départ *">
                    <DateNaissanceInput value={dateDepart} onChange={setDateDepart} label="de départ" maxToday={false} minToday />
                  </FieldRow>
                  <FieldRow label="Numéro de la personne à contacter *">
                    <PhoneInput value={numeroPersonneContact} onChange={setNumeroPersonneContact} />
                  </FieldRow>
                  <BeneficiaireDecesFields nom={beneficiaireNom} setNom={setBeneficiaireNom} telephone={beneficiaireTel} setTelephone={setBeneficiaireTel} />
                  <SignaturePad ref={sigRef} label="Signature (obligatoire)" />
                </>
              ) : qrInfo?.produit === "accident" ? (
                <>
                  <FieldRow label="Prénom *">
                    <input
                      value={prenom}
                      onChange={(e) => setPrenom(e.target.value)}
                      placeholder="Votre prénom"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Nom *">
                    <input
                      value={nom}
                      onChange={(e) => setNom(e.target.value)}
                      placeholder="Votre nom"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Téléphone * (pour recevoir votre confirmation)">
                    <PhoneInput value={telephone} onChange={setTelephone} />
                  </FieldRow>
                  <FieldRow label="Date de naissance *">
                    <DateNaissanceInput value={dateNaissance} onChange={setDateNaissance} />
                  </FieldRow>
                  <SexeField value={sexe} onChange={setSexe} />
                  <SignaturePad ref={sigRef} label="Signature (obligatoire)" />
                </>
              ) : isRelaxAccidentsFraisMedicaux(qrInfo?.produit) ? (
                <>
                  <FieldRow label="Prénom *">
                    <input
                      value={prenom}
                      onChange={(e) => setPrenom(e.target.value)}
                      placeholder="Votre prénom"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Nom *">
                    <input
                      value={nom}
                      onChange={(e) => setNom(e.target.value)}
                      placeholder="Votre nom"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Téléphone * (pour recevoir votre confirmation)">
                    <PhoneInput value={telephone} onChange={setTelephone} />
                  </FieldRow>
                  <FieldRow label="Date de naissance *">
                    <DateNaissanceInput value={dateNaissance} onChange={setDateNaissance} />
                  </FieldRow>
                  <SexeField value={sexe} onChange={setSexe} />
                  <NoveliaIdentiteFields
                    civilite={civilite}
                    setCivilite={setCivilite}
                    ville={ville}
                    setVille={setVille}
                    commune={commune}
                    setCommune={setCommune}
                    adresse={adresse}
                    setAdresse={setAdresse}
                    numeroPieceIdentite={numeroPieceIdentite}
                    setNumeroPieceIdentite={setNumeroPieceIdentite}
                  />
                  <FieldRow label="Pièce d'identité *">
                    <div style={{ display: "flex", gap: 16, marginBottom: 10 }}>
                      <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
                        <input type="radio" checked={typePieceRx === "CNI"} onChange={() => setTypePieceRx("CNI")} />
                        CNI
                      </label>
                      <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
                        <input type="radio" checked={typePieceRx === "Permis"} onChange={() => setTypePieceRx("Permis")} />
                        Permis de conduire
                      </label>
                    </div>
                  </FieldRow>
                  <PhotoCapture
                    label={`Photo de votre ${typePieceRx === "CNI" ? "CNI" : "permis"}`}
                    value={piecePhotoRx}
                    onChange={setPiecePhotoRx}
                    capture="environment"
                    required
                  />
                  <PhotoCapture
                    label="Selfie (photo de votre visage)"
                    value={selfiePhotoRx}
                    onChange={setSelfiePhotoRx}
                    capture="user"
                    required
                  />
                  {isRafLivreurs(qrInfo?.produit) ? (
                    /* Version Livreurs/MotoTaxis : aucune déclaration — ce produit
                       couvre justement les livreurs et conducteurs de Mototaxi. */
                    <div
                      style={{
                        background: "var(--sim-primary-50, #e6f1fb)", border: "1px solid var(--sim-primary, #004b9c)",
                        borderRadius: 12, padding: "12px 14px", marginTop: 4, marginBottom: 12,
                        fontSize: 12.5, color: "#1e3a5f", lineHeight: 1.5,
                      }}
                    >
                      Ce contrat couvre spécifiquement les <strong>livreurs</strong> et les
                      <strong> conducteurs de Mototaxi</strong> pour leurs frais médicaux en cas d'accident.
                    </div>
                  ) : (
                    <div
                      style={{
                        background: "#fff7ed", border: "1px solid #fed7aa", borderRadius: 12,
                        padding: "12px 14px", marginTop: 4, marginBottom: 12,
                      }}
                    >
                      <div style={{ fontSize: 12.5, color: "#7c2d12", lineHeight: 1.5, marginBottom: 10 }}>
                        <strong>Important :</strong> RelaxAccidents Frais Médicaux ne couvre pas les livreurs.
                        Si vous exercez une activité de livraison, ce contrat ne pourra pas vous indemniser
                        en cas de sinistre.
                      </div>
                      <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 13, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={declarePasLivreur}
                          onChange={(e) => setDeclarePasLivreur(e.target.checked)}
                          style={{ marginTop: 2, width: 18, height: 18, flex: "none" }}
                        />
                        <span>Je déclare ne pas exercer d'activité de livreur. *</span>
                      </label>
                    </div>
                  )}

                  {/* Plus d'option Décès (2026-10-30) : le Décès est inclus dans la formule choisie
                      et affiché sur sa carte ; il faut donc toujours désigner un bénéficiaire. */}
                  <BeneficiaireDecesFields nom={beneficiaireNom} setNom={setBeneficiaireNom} telephone={beneficiaireTel} setTelephone={setBeneficiaireTel} />

                  <SignaturePad ref={sigRef} label="Signature (obligatoire)" />
                </>
              ) : qrInfo && isRelax(qrInfo.produit) ? (
                <>
                  <FieldRow label="Prénom *">
                    <input
                      value={prenomRx}
                      onChange={(e) => setPrenomRx(e.target.value)}
                      placeholder="Votre prénom"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Nom *">
                    <input
                      value={nomRx}
                      onChange={(e) => setNomRx(e.target.value)}
                      placeholder="Votre nom"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Téléphone * (pour recevoir vos accès par SMS)">
                    <PhoneInput value={telephoneRx} onChange={setTelephoneRx} />
                  </FieldRow>
                  <FieldRow label="Date de naissance *">
                    <DateNaissanceInput value={dateNaissance} onChange={setDateNaissance} />
                  </FieldRow>
                  <SexeField value={sexe} onChange={setSexe} />
                  <NoveliaIdentiteFields
                    civilite={civiliteRx}
                    setCivilite={setCiviliteRx}
                    ville={villeRx}
                    setVille={setVilleRx}
                    commune={communeRx}
                    setCommune={setCommuneRx}
                    adresse={adresseRx}
                    setAdresse={setAdresseRx}
                    numeroPieceIdentite={numeroPieceRx}
                    setNumeroPieceIdentite={setNumeroPieceRx}
                  />
                  <FieldRow label="Pièce d'identité *">
                    <div style={{ display: "flex", gap: 16, marginBottom: 10 }}>
                      <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
                        <input type="radio" checked={typePieceRx === "CNI"} onChange={() => setTypePieceRx("CNI")} />
                        CNI
                      </label>
                      <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
                        <input type="radio" checked={typePieceRx === "Permis"} onChange={() => setTypePieceRx("Permis")} />
                        Permis de conduire
                      </label>
                    </div>
                  </FieldRow>
                  <PhotoCapture
                    label={`Photo de votre ${typePieceRx === "CNI" ? "CNI" : "permis"}`}
                    value={piecePhotoRx}
                    onChange={setPiecePhotoRx}
                    capture="environment"
                    required
                  />
                  <PhotoCapture
                    label="Selfie (photo de votre visage)"
                    value={selfiePhotoRx}
                    onChange={setSelfiePhotoRx}
                    capture="user"
                    required
                  />
                  <BeneficiaireDecesFields nom={beneficiaireNom} setNom={setBeneficiaireNom} telephone={beneficiaireTel} setTelephone={setBeneficiaireTel} />
                  <SignaturePad ref={sigRef} label="Signature (obligatoire)" />
                </>
              ) : chooserInfo && !montantAchatIncConfirme ? (
                <FieldRow label="Montant de votre achat (FCFA) *">
                  <input
                    value={montantAchatInc}
                    onChange={(e) => setMontantAchatInc(e.target.value.replace(/\D/g, ""))}
                    type="text"
                    inputMode="numeric"
                    placeholder="Ex. 150000"
                    style={inputStyle}
                  />
                  <div style={{ fontSize: 12, color: "#5b6b80", marginTop: 6 }}>
                    La prime est incluse dans le prix de votre achat — moins de 250 000 FCFA : formule 1 000 FCFA,
                    250 000 FCFA ou plus : formule 2 000 FCFA.
                  </div>
                </FieldRow>
              ) : (
                <>
                  {chooserInfo && (
                    <div
                      style={{
                        background: "var(--sim-primary-50, #e6f1fb)",
                        borderRadius: 10,
                        padding: "12px 16px",
                        marginBottom: 22,
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <div style={{ fontSize: 13, color: "#5b6b80" }}>
                        Formule {Number(montantAchatInc) < 250_000 ? "1 000 FCFA" : "2 000 FCFA"}
                      </div>
                      <div style={{ fontWeight: 800, color: "#004b9c", fontSize: 15 }}>
                        Capital garanti {fcfa(Number(montantAchatInc) < 250_000 ? 500_000 : 1_000_000)}
                      </div>
                    </div>
                  )}
                  <FieldRow label="Téléphone * (pour recevoir le lien par SMS)">
                    <PhoneInput value={telephoneInc} onChange={setTelephoneInc} />
                  </FieldRow>
                  <FieldRow label="Prénom">
                    <input
                      value={prenomInc}
                      onChange={(e) => setPrenomInc(e.target.value)}
                      placeholder="Votre prénom"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Nom">
                    <input
                      value={nomInc}
                      onChange={(e) => setNomInc(e.target.value)}
                      placeholder="Votre nom"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Ville *">
                    <input
                      value={villeInc}
                      onChange={(e) => setVilleInc(e.target.value)}
                      placeholder="Ex. Abidjan"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Commune *">
                    <input
                      value={communeInc}
                      onChange={(e) => setCommuneInc(e.target.value)}
                      placeholder="Ex. Cocody"
                      style={inputStyle}
                    />
                  </FieldRow>
                  <FieldRow label="Référence CIE *">
                    <input
                      value={refFactureInc}
                      onChange={(e) => setRefFactureInc(e.target.value)}
                      placeholder="N° de votre facture CIE"
                      style={inputStyle}
                    />
                  </FieldRow>
                </>
              )}

              {(() => {
                // Étape "montant d'achat" du nouveau scénario Incendie : le
                // bouton "Continuer" remplace le bouton de soumission tant
                // que le montant n'est pas validé (voir formulaire ci-dessus).
                if (qrInfo?.produit === "incendie" && chooserInfo && !montantAchatIncConfirme) {
                  const montantValide = !!montantAchatInc && Number(montantAchatInc) > 0;
                  return (
                    <button
                      type="button"
                      onClick={() => montantValide && setMontantAchatIncConfirme(true)}
                      disabled={!montantValide}
                      style={{
                        marginTop: 8,
                        width: "100%",
                        padding: "13px 0",
                        background: "#004b9c",
                        color: "#fff",
                        border: "none",
                        borderRadius: 12,
                        fontWeight: 700,
                        fontSize: 15,
                        cursor: "pointer",
                        opacity: montantValide ? 1 : 0.5,
                      }}
                    >
                      Continuer →
                    </button>
                  );
                }
                const bloque =
                  submitting ||
                  // Produits Dommages : annuelle ou mensuelle doit être choisie.
                  (estProduitDommagesAvecPeriodicite(qrInfo?.produit) && !cycleDommages) ||
                  (estProduitSante(qrInfo?.produit)
                    ? nom.trim().length < 3 ||
                      phoneInvalid(telephone) ||
                      !sexe ||
                      !ageAssurePrincipalValide(dateNaissance) ||
                      !emailFacultatifValide(ficheSante.email) ||
                      !ficheSanteDepuisSaisie(ficheSante) ||
                      !selectedFormule ||
                      !personnesSante(qrInfo.produit)
                    : isRelaxAccidentsGenerale(qrInfo?.produit)
                    ? !nom ||
                      !prenom ||
                      phoneInvalid(telephone) ||
                      !dateNaissance ||
                      !sexe ||
                      !piecePhotoRa ||
                      !selfiePhotoRa ||
                      !classeRelaxAccidents ||
                      !moyenDeplacementRa ||
                      cnpsDeclare === null ||
                      !beneficiaireNom.trim() ||
                      phoneInvalid(beneficiaireTel)
                    : isRelaxVoyage(qrInfo?.produit)
                    ? !nom ||
                      !prenom ||
                      phoneInvalid(telephone) ||
                      !dateNaissance ||
                      !sexe ||
                      !piecePhotoVoyage ||
                      !selectedFormule ||
                      !compagnie ||
                      !lieuDepart ||
                      !lieuArrivee ||
                      !dateDepart ||
                      phoneInvalid(numeroPersonneContact) ||
                      !beneficiaireNom.trim() ||
                      phoneInvalid(beneficiaireTel)
                    : isAccidentLike(qrInfo?.produit)
                    ? !nom ||
                      !prenom ||
                      phoneInvalid(telephone) ||
                      !dateNaissance ||
                      (qrInfo?.produit === "accident"
                        ? !selectedTarifId
                        : !selectedFormule ||
                          !sexe ||
                          !piecePhotoRx ||
                          !selfiePhotoRx ||
                          (!isRafLivreurs(qrInfo?.produit) && !declarePasLivreur)) ||
                      (qrInfo?.produit !== "accident" && (!beneficiaireNom.trim() || phoneInvalid(beneficiaireTel)))
                    : qrInfo && isRelax(qrInfo.produit)
                    ? !nomRx || !prenomRx || phoneInvalid(telephoneRx) || !dateNaissance || !sexe || !piecePhotoRx || !selfiePhotoRx || !beneficiaireNom.trim() || phoneInvalid(beneficiaireTel)
                    : isSecurproDommages(qrInfo?.produit)
                    ? !nom ||
                      !prenom ||
                      !villeSp ||
                      !communeSp ||
                      !refFactureSp ||
                      phoneInvalid(telephone) ||
                      !classeSp ||
                      (statutOccupationSp === "proprietaire" ? !valeurBatimentSp : !loyerMensuelSp) ||
                      !baremeSecurpro ||
                      (() => {
                        const bar = baremeSecurpro?.find((b) => b.classe === classeSp);
                        if (!bar) return true;
                        const r = calculerSecurpro(
                          {
                            classe: classeSp as 1 | 2 | 3 | 4,
                            statutOccupation: statutOccupationSp,
                            valeurBatiment: statutOccupationSp === "proprietaire" ? Number(valeurBatimentSp || 0) : undefined,
                            loyerMensuel: statutOccupationSp === "locataire" ? Number(loyerMensuelSp || 0) : undefined,
                            contenu: Number(contenuSp || 0),
                            dansMarche: dansMarcheSp,
                            gardien: gardienSp,
                            extincteur: extincteurSp,
                            volContenu: volContenuSp,
                            majorationVolContenu: volContenuSp ? majorationVolContenuSp : undefined,
                            volCaisseCapital: volCaisseCapitalSp ? Number(volCaisseCapitalSp) : undefined,
                            majorationVolCaisse: volCaisseCapitalSp ? majorationVolCaisseSp : undefined,
                            ddeCapital: ddeCapitalSp ? Number(ddeCapitalSp) : undefined,
                            deCapital: deCapitalSp ? Number(deCapitalSp) : undefined,
                            bdgCapital: bdgCapitalSp ? Number(bdgCapitalSp) : undefined,
                          },
                          bar,
                          { plafonner: true }
                        );
                        return r.depassementPlafond;
                      })()
                    : isSecurhomeIncendie(qrInfo?.produit)
                    ? !nom || !prenom || phoneInvalid(telephone) || !nombrePiecesSecurhome || !statutOccupationSecurhome || champsDommagesIncomplets("securhome")
                    : isSecurhomeDommages(qrInfo?.produit)
                    ? !nom ||
                      !prenom ||
                      !villeSh ||
                      !communeSh ||
                      !refFactureSh ||
                      champsDommagesIncomplets("securhome_dommages") ||
                      phoneInvalid(telephone) ||
                      (statutOccupationSh === "proprietaire" ? !valeurBatimentSh : !loyerMensuelSh) ||
                      (() => {
                        try {
                          calculerSecurhome({
                            statutOccupation: statutOccupationSh,
                            valeurBatiment: statutOccupationSh === "proprietaire" ? Number(valeurBatimentSh || 0) : undefined,
                            loyerMensuel: statutOccupationSh === "locataire" ? Number(loyerMensuelSh || 0) : undefined,
                            contenu: Number(contenuSh || 0),
                            gardien: gardienSh,
                            extincteur: extincteurSh,
                            camera: cameraSh,
                            volContenu: volContenuSh,
                            ddeCapital: ddeCapitalSh ? Number(ddeCapitalSh) : undefined,
                            deCapital: deCapitalSh ? Number(deCapitalSh) : undefined,
                            bdgCapital: bdgCapitalSh ? Number(bdgCapitalSh) : undefined,
                          });
                          return false;
                        } catch {
                          return true;
                        }
                      })()
                    : isSecurMoto(qrInfo?.produit)
                    ? !nom ||
                      !prenom ||
                      !valeurMotoSm ||
                      champsDommagesIncomplets("securmoto") ||
                      phoneInvalid(telephone) ||
                      (() => {
                        try {
                          calculerSecurMoto({ valeurMoto: Number(valeurMotoSm || 0), ageMoto: ageMotoSm });
                          return false;
                        } catch {
                          return true;
                        }
                      })()
                    : phoneInvalid(telephoneInc) || !villeInc || !communeInc || !refFactureInc);
                return (
                  <button
                    // Ne soumet plus directement : le client vérifie d'abord
                    // ses informations sur l'écran récapitulatif, d'où il peut
                    // revenir corriger avant de payer. On capture la signature
                    // ici, tant que le pavé est encore monté (voir
                    // signatureCapturee) — sans écraser une signature déjà
                    // capturée si le client revient corriger un champ sans
                    // re-signer (le pavé, remonté vierge, serait sinon lu
                    // comme "vide" et effacerait la signature d'origine).
                    onClick={() => {
                      // Assurances Santé : la page suivante est le questionnaire
                      // médical (la signature y est recueillie, après les réponses).
                      if (estProduitSante(qrInfo?.produit)) {
                        void ouvrirQuestionnaireSante();
                        return;
                      }
                      setErrorMsg("");
                      const nouvelleSignature = sigRef.current?.toDataURL() ?? null;
                      // Signature obligatoire (2026-11-19) : une signature déjà capturée (retour pour
                      // corriger un champ) suffit ; sinon le pavé ne doit pas être vide.
                      if (sigRef.current && !nouvelleSignature && !signatureCapturee) {
                        setErrorMsg("Votre signature est obligatoire : signez dans le cadre prévu avant de continuer.");
                        return;
                      }
                      if (nouvelleSignature) setSignatureCapturee(nouvelleSignature);
                      setStep("confirm");
                    }}
                    disabled={bloque || espaceExistant || cumulInterdit}
                    style={{
                      marginTop: 8,
                      width: "100%",
                      padding: "13px 0",
                      background: "#004b9c",
                      color: "#fff",
                      border: "none",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: "pointer",
                      opacity: bloque || espaceExistant || cumulInterdit ? 0.5 : 1,
                    }}
                  >
                    {estProduitSante(qrInfo?.produit) ? "Suivant : questionnaire médical →" : "Vérifier mes informations →"}
                  </button>
                );
              })()}
            </div>
          )}

          {/* ── VÉRIFICATION AVANT PAIEMENT ── */}
          {/* ── ASSURANCES SANTÉ : QUESTIONNAIRE MÉDICAL (page suivante) ── */}
          {step === "sante-questionnaire" && qrInfo && estProduitSante(qrInfo.produit) && rubriquesSante && (
            <div>
              <QuestionnaireSante
                rubriques={rubriquesSante}
                personnes={personnesQuestionnaire()}
                reponses={reponsesSante}
                setReponses={setReponsesSante}
                declare={declareSante}
                setDeclare={setDeclareSante}
                sigRef={sigRef}
              />
              {errorMsg && (
                <>
                  <div style={{ color: "#dc2626", fontSize: 13, margin: "10px 0" }}>{errorMsg}</div>
                  <LienEspaceClient message={errorMsg} />
                </>
              )}
              <button
                onClick={() => {
                  setErrorMsg("");
                  // Signature capturée ici, tant que le pavé est monté (voir signatureCapturee).
                  const nouvelleSignature = sigRef.current?.toDataURL() ?? null;
                  if (sigRef.current && !nouvelleSignature && !signatureCapturee) {
                    setErrorMsg("Votre signature est obligatoire : signez dans le cadre prévu avant de continuer.");
                    return;
                  }
                  if (nouvelleSignature) setSignatureCapturee(nouvelleSignature);
                  setStep("confirm");
                }}
                disabled={!questionnaireSanteComplet()}
                style={{
                  marginTop: 8,
                  width: "100%",
                  padding: "13px 0",
                  background: "#004b9c",
                  color: "#fff",
                  border: "none",
                  borderRadius: 12,
                  fontWeight: 700,
                  fontSize: 15,
                  cursor: "pointer",
                  opacity: questionnaireSanteComplet() ? 1 : 0.5,
                }}
              >
                Vérifier mes informations →
              </button>
              <button
                onClick={() => {
                  setErrorMsg("");
                  setStep("infos");
                }}
                style={{
                  marginTop: 10, width: "100%", padding: "12px 0", background: "#fff", color: "#004b9c",
                  border: "1.5px solid #004b9c", borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: "pointer",
                }}
              >
                ← Modifier mes informations
              </button>
            </div>
          )}

          {step === "confirm" && qrInfo && (
            <div>
              <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 4 }}>Vérifiez vos informations</div>
              <div style={{ color: "#5b6b80", fontSize: 13, marginBottom: 18 }}>
                Relisez attentivement : ces informations figureront sur votre contrat. Vous pouvez encore les corriger.
              </div>

              <div style={{ border: "1px solid var(--border-strong, #dde3ec)", borderRadius: 14, overflow: "hidden" }}>
                {lignesRecapitulatif().map((ligne, i) => (
                  <div
                    key={ligne.label}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 16,
                      padding: "11px 14px",
                      background: i % 2 ? "#fff" : "#f7f9fc",
                      fontSize: 13.5,
                    }}
                  >
                    <span style={{ color: "#5b6b80", flex: "none" }}>{ligne.label}</span>
                    <span style={{ fontWeight: 700, textAlign: "right", wordBreak: "break-word" }}>
                      {ligne.valeur || "—"}
                    </span>
                  </div>
                ))}
              </div>

              {(() => {
                const montant = montantAPayer();
                if (montant == null) return null;
                return (
                  <div
                    style={{
                      marginTop: 14,
                      background: "var(--sim-primary-50, #e6f1fb)",
                      borderRadius: 12,
                      padding: "14px 16px",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <span style={{ fontSize: 13.5, color: "#5b6b80", fontWeight: 600 }}>
                      {estProduitSante(qrInfo.produit) ? "Prime annuelle" : "Montant à payer"}
                    </span>
                    <span style={{ fontSize: 21, fontWeight: 800, color: "var(--sim-primary)" }}>{fcfa(montant)}</span>
                  </div>
                );
              })()}

              {/* Assurances Santé : rien n'est payé maintenant. */}
              {estProduitSante(qrInfo.produit) && (
                <div
                  style={{
                    marginTop: 14,
                    background: "#fdf3e3",
                    border: "1px solid #f5d9a8",
                    borderRadius: 12,
                    padding: "12px 14px",
                    fontSize: 13,
                    color: "#7a4a05",
                    lineHeight: 1.45,
                  }}
                >
                  <strong>Vous ne payez pas maintenant.</strong> Votre demande est d'abord validée par SIM Assurances ;
                  vous recevrez ensuite par SMS un lien pour télécharger vos documents (CNI recto-verso et photo pour les
                  adultes, extrait de naissance et photo pour les enfants). Le paiement, au montant exact, se fait une fois
                  les documents téléchargés.
                </div>
              )}

              {qrInfo.produit !== "incendie" && !estProduitSante(qrInfo.produit) && paiementDesactive && (
                <div
                  style={{
                    marginTop: 14, background: "var(--sim-primary-50, #e6f1fb)", border: "1px solid var(--sim-primary, #004b9c)",
                    borderRadius: 12, padding: "12px 14px", fontSize: 13, color: "#1e3a5f", lineHeight: 1.5,
                  }}
                >
                  <strong>Aucun paiement à effectuer.</strong> Votre souscription est confirmée immédiatement : votre contrat et
                  votre carte de prise en charge sont disponibles juste après.
                </div>
              )}
              {qrInfo.produit !== "incendie" && !estProduitSante(qrInfo.produit) && !paiementDesactive && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 12.5, color: "#5b6b80", fontWeight: 600, marginBottom: 6 }}>
                    Moyen de paiement
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {(
                      [
                        { value: "wave" as const, label: "Wave", logo: "/logo_wave.png" },
                        // `value` reste "djogana" : c'est la valeur attendue
                        // par l'API (moyenPaiement), seul le nom commercial
                        // affiché au client change.
                        { value: "djogana" as const, label: "Peya pay", logo: "/logo_djogana.png" },
                        // Logo large (texte « Orange Money » inclus) : affiché seul, voir le rendu plus bas.
                        { value: "orange_money" as const, label: "Orange Money", logo: "/OM.png" },
                      ] as { value: "wave" | "djogana" | "orange_money"; label: string; logo: string }[]
                    )
                      .filter((opt) => opt.value !== "djogana" || djoganaDispo)
                      .filter((opt) => opt.value !== "orange_money" || orangeMoneyDispo)
                      .map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setMoyenPaiement(opt.value)}
                        style={{
                          flex: 1,
                          minWidth: 120,
                          padding: "10px 0",
                          borderRadius: 10,
                          border: moyenPaiement === opt.value ? "1.5px solid #004b9c" : "1.5px solid #dde3ec",
                          background: moyenPaiement === opt.value ? "#e6f1fb" : "#fff",
                          color: moyenPaiement === opt.value ? "#004b9c" : "#5b6b80",
                          fontWeight: 700,
                          fontSize: 14,
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 6,
                        }}
                      >
                        {opt.value === "orange_money" ? (
                          // 547×365 avec de larges marges : `cover` dans 96×26 rogne le blanc et garde
                          // flèches + texte lisibles ; `multiply` fond le fond blanc du PNG dans le bleu du bouton choisi.
                          <img src={opt.logo} alt={opt.label} style={{ width: 96, height: 26, objectFit: "cover", mixBlendMode: "multiply" }} />
                        ) : (
                          <>
                            {opt.logo && (
                              <img src={opt.logo} alt="" style={{ width: 20, height: 20, borderRadius: "50%" }} />
                            )}
                            {opt.label}
                          </>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {errorMsg && (
                <>
                  <div style={{ marginTop: 14, color: "#dc2626", fontSize: 13.5, textAlign: "center" }}>{errorMsg}</div>
                  <LienEspaceClient message={errorMsg} />
                </>
              )}

              <button
                onClick={handleSubmit}
                disabled={submitting}
                style={{
                  marginTop: 18, width: "100%", padding: "13px 0", background: "#004b9c", color: "#fff",
                  border: "none", borderRadius: 12, fontWeight: 700, fontSize: 15, cursor: "pointer",
                  opacity: submitting ? 0.5 : 1,
                }}
              >
                {submitting
                  ? "Traitement…"
                  : qrInfo.produit === "incendie"
                  ? "Confirmer la souscription →"
                  : estProduitSante(qrInfo.produit)
                  ? "Envoyer ma demande →"
                  : paiementDesactive
                  ? "Confirmer ma souscription →"
                  : "Confirmer et payer →"}
              </button>
              <button
                onClick={() => {
                  setErrorMsg("");
                  // Santé : on revient au questionnaire (d'où l'on peut encore remonter aux informations).
                  setStep(estProduitSante(qrInfo.produit) ? "sante-questionnaire" : "infos");
                }}
                disabled={submitting}
                style={{
                  marginTop: 10, width: "100%", padding: "12px 0", background: "#fff", color: "#004b9c",
                  border: "1.5px solid #004b9c", borderRadius: 12, fontWeight: 700, fontSize: 14,
                  cursor: "pointer", opacity: submitting ? 0.5 : 1,
                }}
              >
                {estProduitSante(qrInfo.produit) ? "← Modifier mes réponses" : "← Modifier mes informations"}
              </button>
            </div>
          )}

          {/* ── PAIEMENT DJOGANA (validation OTP, sans redirection) ── */}
          {step === "djogana-otp" && djoganaPaiement && (
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                <img src="/logo_djogana.png" alt="" style={{ width: 26, height: 26, borderRadius: "50%" }} />
                <div style={{ fontWeight: 800, fontSize: 17 }}>Code de paiement Peya pay</div>
              </div>
              <div style={{ color: "#5b6b80", fontSize: 13, marginBottom: 18 }}>
                Un code a été envoyé par SMS au {djoganaPaiement.telephone}. Saisissez-le pour valider le paiement
                depuis votre compte Peya pay.
              </div>

              <input
                value={djoganaOtp}
                onChange={(e) => setDjoganaOtp(e.target.value.replace(/[^0-9]/g, ""))}
                placeholder="Code reçu par SMS"
                inputMode="numeric"
                autoFocus
                style={{
                  width: "100%",
                  padding: "13px 14px",
                  borderRadius: 12,
                  border: "1.5px solid #dde3ec",
                  fontSize: 18,
                  letterSpacing: 4,
                  textAlign: "center",
                  boxSizing: "border-box",
                }}
              />

              {djoganaError && (
                <div style={{ marginTop: 14, color: "#dc2626", fontSize: 13.5, textAlign: "center" }}>
                  {djoganaError}
                </div>
              )}

              <button
                onClick={confirmerDjogana}
                disabled={djoganaSubmitting || !djoganaOtp}
                style={{
                  marginTop: 18, width: "100%", padding: "13px 0", background: "#004b9c", color: "#fff",
                  border: "none", borderRadius: 12, fontWeight: 700, fontSize: 15, cursor: "pointer",
                  opacity: djoganaSubmitting || !djoganaOtp ? 0.5 : 1,
                }}
              >
                {djoganaSubmitting ? "Traitement…" : "Valider le paiement →"}
              </button>
              <button
                onClick={renvoyerOtpDjogana}
                disabled={djoganaSubmitting}
                style={{
                  marginTop: 10, width: "100%", padding: "12px 0", background: "#fff", color: "#004b9c",
                  border: "1.5px solid #004b9c", borderRadius: 12, fontWeight: 700, fontSize: 14,
                  cursor: "pointer", opacity: djoganaSubmitting ? 0.5 : 1,
                }}
              >
                Renvoyer le code
              </button>
              <button
                onClick={() => {
                  setDjoganaError("");
                  setDjoganaPaiement(null);
                  setStep("confirm");
                }}
                disabled={djoganaSubmitting}
                style={{
                  marginTop: 10, width: "100%", padding: "10px 0", background: "transparent", color: "#5b6b80",
                  border: "none", fontWeight: 600, fontSize: 13, cursor: "pointer",
                  opacity: djoganaSubmitting ? 0.5 : 1,
                }}
              >
                ← Retour
              </button>
            </div>
          )}

          {/* ── RELANCE PAIEMENT (après échec Wave) ── */}
          {step === "retry" && result && (
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: 44, marginBottom: 12 }}>⚠️</div>
              <div style={{ fontWeight: 800, fontSize: 18, marginBottom: 8, color: "#dc2626" }}>
                Votre paiement a échoué
              </div>
              <div style={{ color: "#5b6b80", fontSize: 14, marginBottom: 24 }}>
                Bonjour <strong>{prenom}</strong>, votre paiement Wave de{" "}
                <strong style={{ color: "#004b9c" }}>{fcfa(result.montant!)}</strong> n'a pas abouti.
                <br />Cliquez ci-dessous pour finaliser votre assurance.
              </div>
              <div style={{
                background: "#f5f8fc",
                borderRadius: 12,
                padding: "14px 18px",
                marginBottom: 20,
                textAlign: "left",
                fontSize: 13,
              }}>
                <div><strong>Assuré :</strong> {prenom} {nom}</div>
                <div><strong>Capital garanti :</strong> {fcfa(result.capitalGaranti!)}</div>
              </div>
              {!retrySignature && (
                <div style={{ textAlign: "left", marginBottom: 12 }}>
                  <SignaturePad ref={retrySigRef} label="Signature (obligatoire)" />
                </div>
              )}
              <button
                onClick={async () => {
                  if (!token || !result.montant) return;
                  const signatureRelance = retrySignature ?? retrySigRef.current?.toDataURL() ?? null;
                  if (!signatureRelance) {
                    setErrorMsg("Votre signature est obligatoire : signez dans le cadre prévu avant de continuer.");
                    return;
                  }
                  setSubmitting(true);
                  try {
                    const res = await fetch(`${BASE}/public/souscriptions/accident/initiate`, {
                      method: "POST",
                      headers: entetesJsonClient(),
                      body: JSON.stringify({
                        qrToken: token,
                        nom,
                        prenom,
                        telephone,
                        dateNaissance,
                        tarifAccidentId: selectedTarifId ?? undefined,
                        signature: signatureRelance,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error);
                    window.location.href = data.checkoutUrl;
                  } catch (e: unknown) {
                    setErrorMsg(e instanceof Error ? e.message : "Erreur");
                    setStep("error");
                  } finally {
                    setSubmitting(false);
                  }
                }}
                disabled={submitting}
                style={{
                  width: "100%",
                  padding: "13px 0",
                  background: "#004b9c",
                  color: "#fff",
                  border: "none",
                  borderRadius: 12,
                  fontWeight: 700,
                  fontSize: 15,
                  cursor: "pointer",
                  opacity: submitting ? 0.5 : 1,
                }}
              >
                {submitting ? "Traitement…" : `Payer ${fcfa(result.montant!)} avec Wave`}
              </button>
            </div>
          )}

          {/* ── ASSURANCES SANTÉ : DEMANDE ENVOYÉE, EN ATTENTE DE VALIDATION ── */}
          {step === "sante-demande" && estProduitSante(qrInfo?.produit) && (
            <div style={{ textAlign: "center" }}>
              <div
                style={{
                  width: 72,
                  height: 72,
                  background: "#e6f1fb",
                  borderRadius: "50%",
                  display: "grid",
                  placeItems: "center",
                  margin: "0 auto 20px",
                  fontSize: 32,
                }}
              >
                📨
              </div>
              <div style={{ fontWeight: 800, fontSize: 19, marginBottom: 8 }}>Demande envoyée</div>
              <div style={{ color: "#5b6b80", fontSize: 14, marginBottom: 20 }}>
                Votre demande d'Assurance Santé {COMPOSITION_SANTE[qrInfo.produit].libelle} a bien été enregistrée.
              </div>
              <div
                style={{
                  textAlign: "left",
                  background: "var(--sim-primary-50, #e6f1fb)",
                  borderRadius: 14,
                  padding: "16px 18px",
                  fontSize: 13.5,
                  color: "#0f1b2d",
                  lineHeight: 1.5,
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 8 }}>Et maintenant ?</div>
                <ol style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
                  <li>SIM Assurances étudie et valide votre demande.</li>
                  <li>
                    Vous recevez un SMS au {telephone} avec un lien pour télécharger vos documents : CNI (recto et verso) et
                    photo numérique pour les adultes, extrait de naissance et photo numérique pour les enfants.
                  </li>
                  <li>
                    Quand tous les documents sont téléchargés, un bouton vous permet de payer votre prime
                    {result?.montant != null && (
                      <>
                        {" "}
                        (<strong>{fcfa(result.montant)}</strong>)
                      </>
                    )}
                    .
                  </li>
                  <li>Après paiement, votre contrat et votre facture sont à télécharger sur votre téléphone.</li>
                  <li>
                    Votre carte de prise en charge vous est remise par SIM Assurances sous{" "}
                    {DELAI_CARTE_PHYSIQUE_JOURS} jours.
                  </li>
                </ol>
              </div>
            </div>
          )}

          {/* ── SUCCÈS ── */}
          {step === "success" && (
            <div style={{ textAlign: "center" }}>
              <div
                style={{
                  width: 72,
                  height: 72,
                  background: "#e8f6ec",
                  borderRadius: "50%",
                  display: "grid",
                  placeItems: "center",
                  margin: "0 auto 20px",
                }}
              >
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M5 13l4 4L19 7"
                    stroke="#15803d"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>

              {estProduitSante(qrInfo?.produit) ? (
                <>
                  <div style={{ fontWeight: 800, fontSize: 19, marginBottom: 8 }}>
                    🎉 Souscription confirmée !
                  </div>
                  <div style={{ color: "#5b6b80", fontSize: 14, marginBottom: 20 }}>
                    Votre Assurance Santé {COMPOSITION_SANTE[qrInfo.produit].libelle} est activée. Votre carte de
                    prise en charge vous sera remise par SIM Assurances sous {DELAI_CARTE_PHYSIQUE_JOURS} jours.
                  </div>
                  {result?.numeroPolice && (
                    <div
                      style={{
                        background: "#e8f6ec",
                        border: "1px solid #bbf7d0",
                        borderRadius: 12,
                        padding: "16px 20px",
                        marginBottom: 16,
                      }}
                    >
                      <div style={{ fontSize: 12, color: "#15803d", fontWeight: 600 }}>
                        Numéro de police
                      </div>
                      <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1, marginTop: 4 }}>
                        {result.numeroPolice}
                      </div>
                      {result.tauxPriseEnCharge != null && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 8 }}>
                          Prise en charge : {result.tauxPriseEnCharge} %
                        </div>
                      )}
                      {result.nombrePersonnesAssurees != null && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 4 }}>
                          Personnes assurées : {result.nombrePersonnesAssurees}
                        </div>
                      )}
                      {result.dateFin && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 4 }}>
                          Valable jusqu'au {new Date(result.dateFin).toLocaleDateString("fr-FR")}
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    onClick={telechargerContrat}
                    style={{
                      width: "100%",
                      padding: "13px 0",
                      background: "#004b9c",
                      color: "#fff",
                      border: "none",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: "pointer",
                    }}
                  >
                    ⬇ Télécharger mon contrat
                  </button>
                </>
              ) : isSecurhomeIncendie(qrInfo?.produit) ? (
                <>
                  <div style={{ fontWeight: 800, fontSize: 19, marginBottom: 8 }}>
                    🎉 Souscription confirmée !
                  </div>
                  <div style={{ color: "#5b6b80", fontSize: 14, marginBottom: 20 }}>
                    Votre assurance SecurHome est activée.
                  </div>
                  {result?.numeroPolice && (
                    <div
                      style={{
                        background: "#e8f6ec",
                        border: "1px solid #bbf7d0",
                        borderRadius: 12,
                        padding: "16px 20px",
                        marginBottom: 16,
                      }}
                    >
                      <div style={{ fontSize: 12, color: "#15803d", fontWeight: 600 }}>
                        Numéro de police
                      </div>
                      <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1, marginTop: 4 }}>
                        {result.numeroPolice}
                      </div>
                      {result.capitalGaranti != null && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 8 }}>
                          Capital garanti : {fcfa(result.capitalGaranti)}
                        </div>
                      )}
                      {result.dateFin && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 4 }}>
                          Valable jusqu'au {new Date(result.dateFin).toLocaleDateString("fr-FR")}
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    onClick={telechargerContrat}
                    style={{
                      width: "100%",
                      padding: "13px 0",
                      background: "#004b9c",
                      color: "#fff",
                      border: "none",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: "pointer",
                    }}
                  >
                    ⬇ Télécharger mon contrat
                  </button>
                </>
              ) : isSecurhomeDommages(qrInfo?.produit) ? (
                <>
                  <div style={{ fontWeight: 800, fontSize: 19, marginBottom: 8 }}>
                    🎉 Souscription confirmée !
                  </div>
                  <div style={{ color: "#5b6b80", fontSize: 14, marginBottom: 20 }}>
                    Votre assurance SecurHome+ est activée.
                  </div>
                  {result?.numeroPolice && (
                    <div
                      style={{
                        background: "#e8f6ec",
                        border: "1px solid #bbf7d0",
                        borderRadius: 12,
                        padding: "16px 20px",
                        marginBottom: 16,
                      }}
                    >
                      <div style={{ fontSize: 12, color: "#15803d", fontWeight: 600 }}>
                        Numéro de police
                      </div>
                      <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1, marginTop: 4 }}>
                        {result.numeroPolice}
                      </div>
                      {result.resultat && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 8 }}>
                          {libellePrimeTtcResultat(result.resultat, cycleDommages)} : {fcfa(result.resultat.primeTTC)}
                        </div>
                      )}
                      {result.dateFin && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 4 }}>
                          Valable jusqu'au {new Date(result.dateFin).toLocaleDateString("fr-FR")}
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    onClick={telechargerContrat}
                    style={{
                      width: "100%",
                      padding: "13px 0",
                      background: "#004b9c",
                      color: "#fff",
                      border: "none",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: "pointer",
                    }}
                  >
                    ⬇ Télécharger mon contrat
                  </button>
                </>
              ) : isSecurMoto(qrInfo?.produit) ? (
                <>
                  <div style={{ fontWeight: 800, fontSize: 19, marginBottom: 8 }}>
                    🎉 Souscription confirmée !
                  </div>
                  <div style={{ color: "#5b6b80", fontSize: 14, marginBottom: 20 }}>
                    Votre assurance SecurMoto est activée.
                  </div>
                  {result?.numeroPolice && (
                    <div
                      style={{
                        background: "#e8f6ec",
                        border: "1px solid #bbf7d0",
                        borderRadius: 12,
                        padding: "16px 20px",
                        marginBottom: 16,
                      }}
                    >
                      <div style={{ fontSize: 12, color: "#15803d", fontWeight: 600 }}>
                        Numéro de police
                      </div>
                      <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1, marginTop: 4 }}>
                        {result.numeroPolice}
                      </div>
                      {result.resultat && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 8 }}>
                          {libellePrimeTtcResultat(result.resultat, cycleDommages)} : {fcfa(result.resultat.primeTTC)}
                        </div>
                      )}
                      {result.dateFin && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 4 }}>
                          Valable jusqu'au {new Date(result.dateFin).toLocaleDateString("fr-FR")}
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    onClick={telechargerContrat}
                    style={{
                      width: "100%",
                      padding: "13px 0",
                      background: "#004b9c",
                      color: "#fff",
                      border: "none",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: "pointer",
                    }}
                  >
                    ⬇ Télécharger mon contrat
                  </button>
                </>
              ) : isSecurproDommages(qrInfo?.produit) ? (
                <>
                  <div style={{ fontWeight: 800, fontSize: 19, marginBottom: 8 }}>
                    🎉 Souscription confirmée !
                  </div>
                  <div style={{ color: "#5b6b80", fontSize: 14, marginBottom: 20 }}>
                    Votre assurance SecurPro est activée.
                  </div>
                  {result?.numeroPolice && (
                    <div
                      style={{
                        background: "#e8f6ec",
                        border: "1px solid #bbf7d0",
                        borderRadius: 12,
                        padding: "16px 20px",
                        marginBottom: 16,
                      }}
                    >
                      <div style={{ fontSize: 12, color: "#15803d", fontWeight: 600 }}>
                        Numéro de police
                      </div>
                      <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1, marginTop: 4 }}>
                        {result.numeroPolice}
                      </div>
                      {result.resultat && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 8 }}>
                          {libellePrimeTtcResultat(result.resultat, cycleDommages)} : {fcfa(result.resultat.primeTTC)}
                        </div>
                      )}
                      {result.dateFin && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 4 }}>
                          Valable jusqu'au {new Date(result.dateFin).toLocaleDateString("fr-FR")}
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    onClick={telechargerContrat}
                    style={{
                      width: "100%",
                      padding: "13px 0",
                      background: "#004b9c",
                      color: "#fff",
                      border: "none",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: "pointer",
                    }}
                  >
                    ⬇ Télécharger mon contrat
                  </button>
                </>
              ) : isRelaxAccidentsGenerale(qrInfo?.produit) ? (
                <>
                  <div style={{ fontWeight: 800, fontSize: 19, marginBottom: 8 }}>
                    🎉 Souscription confirmée !
                  </div>
                  <div style={{ color: "#5b6b80", fontSize: 14, marginBottom: 20 }}>
                    L'assurance RelaxAccidents de <strong>{result?.prenom ?? prenom} {result?.nom ?? nom}</strong> est activée.
                  </div>
                  {result?.numeroPolice && (
                    <div
                      style={{
                        background: "#e8f6ec",
                        border: "1px solid #bbf7d0",
                        borderRadius: 12,
                        padding: "16px 20px",
                        marginBottom: 16,
                      }}
                    >
                      <div style={{ fontSize: 12, color: "#15803d", fontWeight: 600 }}>
                        Numéro de police
                      </div>
                      <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1, marginTop: 4 }}>
                        {result.numeroPolice}
                      </div>
                      {result.resultat && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 8 }}>
                          {libellePrimeTtcResultat(result.resultat, cycleDommages)} : {fcfa(result.resultat.primeTTC)}
                        </div>
                      )}
                      {result.dateFin && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 4 }}>
                          Valable jusqu'au {new Date(result.dateFin).toLocaleDateString("fr-FR")}
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    onClick={telechargerContrat}
                    style={{
                      width: "100%",
                      padding: "13px 0",
                      background: "#004b9c",
                      color: "#fff",
                      border: "none",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: "pointer",
                    }}
                  >
                    ⬇ Télécharger mon contrat
                  </button>

                  <button
                    onClick={telechargerCarteVirtuelle}
                    disabled={carteBusy}
                    style={{
                      width: "100%",
                      padding: "13px 0",
                      background: "#fff",
                      color: "#004b9c",
                      border: "1.5px solid #004b9c",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: carteBusy ? "default" : "pointer",
                      marginTop: 12,
                      opacity: carteBusy ? 0.6 : 1,
                    }}
                  >
                    {carteBusy ? "Génération…" : "⬇ Télécharger ma carte de prise en charge"}
                  </button>
                  <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                    Générée automatiquement à partir des photos fournies avant le paiement.
                  </div>
                  {carteErreur && (
                    <div style={{ color: "#dc2626", fontSize: 13, marginTop: 10 }}>{carteErreur}</div>
                  )}
                </>
              ) : isRelaxAccidentsFraisMedicaux(qrInfo?.produit) ? (
                <>
                  <div style={{ fontWeight: 800, fontSize: 19, marginBottom: 8 }}>
                    🎉 Félicitations !
                  </div>
                  <div style={{ color: "#5b6b80", fontSize: 14, marginBottom: 20 }}>
                    Votre assurance RelaxAccidents Frais Médicaux
                    {isRafLivreurs(qrInfo?.produit) ? " Livreurs/MotoTaxis" : ""} est activée pour{" "}
                    <strong>
                      {dureeFormuleRaf(
                        tarifsFormule.find((t) => t.libelleVariante === selectedFormule),
                        qrInfo?.produit
                      )}{" "}
                      mois
                    </strong>
                    .
                  </div>
                  {result?.numeroPolice && (
                    <div
                      style={{
                        background: "#e8f6ec",
                        border: "1px solid #bbf7d0",
                        borderRadius: 12,
                        padding: "16px 20px",
                        marginBottom: 16,
                      }}
                    >
                      <div style={{ fontSize: 12, color: "#15803d", fontWeight: 600 }}>
                        Numéro de police
                      </div>
                      <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1, marginTop: 4 }}>
                        {result.numeroPolice}
                      </div>
                      {result.dateFin && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 8 }}>
                          Valable jusqu'au{" "}
                          {new Date(result.dateFin).toLocaleDateString("fr-FR")}
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    onClick={telechargerContrat}
                    style={{
                      width: "100%",
                      padding: "13px 0",
                      background: "#004b9c",
                      color: "#fff",
                      border: "none",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: "pointer",
                    }}
                  >
                    ⬇ Télécharger mon contrat
                  </button>

                  <button
                    onClick={telechargerCarteVirtuelle}
                    disabled={carteBusy}
                    style={{
                      width: "100%",
                      padding: "13px 0",
                      background: "#fff",
                      color: "#004b9c",
                      border: "1.5px solid #004b9c",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: carteBusy ? "default" : "pointer",
                      marginTop: 12,
                      opacity: carteBusy ? 0.6 : 1,
                    }}
                  >
                    {carteBusy ? "Génération…" : "⬇ Télécharger ma carte de prise en charge"}
                  </button>
                  <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                    Générée automatiquement à partir des photos fournies avant le paiement.
                  </div>
                  {carteErreur && (
                    <div style={{ color: "#dc2626", fontSize: 13, marginTop: 10 }}>{carteErreur}</div>
                  )}
                </>
              ) : qrInfo?.produit === "accident" || isRelaxVoyage(qrInfo?.produit) ? (
                <>
                  <div style={{ fontWeight: 800, fontSize: 19, marginBottom: 8 }}>
                    🎉 Félicitations !
                  </div>
                  <div style={{ color: "#5b6b80", fontSize: 14, marginBottom: 20 }}>
                    {isRelaxVoyage(qrInfo?.produit) ? (
                      <>Votre assurance voyage est activée.</>
                    ) : (
                      <>Votre assurance accidents est activée pour <strong>3 mois</strong>.</>
                    )}
                  </div>
                  {result?.numeroPolice && (
                    <div
                      style={{
                        background: "#e8f6ec",
                        border: "1px solid #bbf7d0",
                        borderRadius: 12,
                        padding: "16px 20px",
                        marginBottom: 16,
                      }}
                    >
                      <div style={{ fontSize: 12, color: "#15803d", fontWeight: 600 }}>
                        Numéro de police
                      </div>
                      <div
                        style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1, marginTop: 4 }}
                      >
                        {result.numeroPolice}
                      </div>
                      {result.dateFin && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 8 }}>
                          Valable jusqu'au{" "}
                          {new Date(result.dateFin).toLocaleDateString("fr-FR")}
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    onClick={telechargerContrat}
                    style={{
                      width: "100%",
                      padding: "13px 0",
                      background: "#004b9c",
                      color: "#fff",
                      border: "none",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: "pointer",
                    }}
                  >
                    ⬇ Télécharger mon contrat
                  </button>

                  {cartePhotosEnvoyees ? (
                    <>
                      <button
                        onClick={telechargerCarteVirtuelle}
                        disabled={carteBusy}
                        style={{
                          width: "100%",
                          padding: "13px 0",
                          background: "#fff",
                          color: "#004b9c",
                          border: "1.5px solid #004b9c",
                          borderRadius: 12,
                          fontWeight: 700,
                          fontSize: 15,
                          cursor: carteBusy ? "default" : "pointer",
                          marginTop: 12,
                          opacity: carteBusy ? 0.6 : 1,
                        }}
                      >
                        {carteBusy ? "Génération…" : "⬇ Télécharger ma carte de prise en charge"}
                      </button>
                      {carteErreur && (
                        <div style={{ color: "#dc2626", fontSize: 13, marginTop: 10 }}>{carteErreur}</div>
                      )}
                    </>
                  ) : (
                    <div style={{ textAlign: "left", marginTop: 22 }}>
                      <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 4 }}>
                        Carte virtuelle de prise en charge
                      </div>
                      <div style={{ color: "#5b6b80", fontSize: 12.5, marginBottom: 12 }}>
                        Ajoutez une photo de votre pièce d'identité et un selfie pour obtenir votre carte.
                      </div>
                      <PhotoCapture
                        label="Photo de votre pièce d'identité (CNI/Permis)"
                        value={cartePieceUrl}
                        onChange={setCartePieceUrl}
                        capture="environment"
                      />
                      <PhotoCapture
                        label="Selfie (photo de votre visage)"
                        value={carteSelfieUrl}
                        onChange={setCarteSelfieUrl}
                        capture="user"
                      />
                      <button
                        onClick={envoyerPhotosCarteAccident}
                        disabled={cartePhotosBusy || !cartePieceUrl || !carteSelfieUrl}
                        style={{
                          width: "100%",
                          padding: "13px 0",
                          background: "#fff",
                          color: "#004b9c",
                          border: "1.5px solid #004b9c",
                          borderRadius: 12,
                          fontWeight: 700,
                          fontSize: 15,
                          cursor: "pointer",
                          opacity: cartePhotosBusy || !cartePieceUrl || !carteSelfieUrl ? 0.5 : 1,
                        }}
                      >
                        {cartePhotosBusy ? "Envoi…" : "Obtenir ma carte de prise en charge"}
                      </button>
                      {carteErreur && (
                        <div style={{ color: "#dc2626", fontSize: 13, marginTop: 10 }}>{carteErreur}</div>
                      )}
                    </div>
                  )}
                </>
              ) : qrInfo && isRelax(qrInfo.produit) ? (
                <>
                  <div style={{ fontWeight: 800, fontSize: 19, marginBottom: 8 }}>
                    🎉 Bienvenue chez SIM Assurances !
                  </div>
                  <div style={{ color: "#5b6b80", fontSize: 14, marginBottom: 20 }}>
                    Votre contrat {qrInfo.produit === "relaxmoto" ? "RelaxMoto" : "RelaxAuto"} est activé.
                  </div>
                  {result?.numeroPolice && (
                    <div
                      style={{
                        background: "#e8f6ec",
                        border: "1px solid #bbf7d0",
                        borderRadius: 12,
                        padding: "16px 20px",
                        marginBottom: 16,
                      }}
                    >
                      <div style={{ fontSize: 12, color: "#15803d", fontWeight: 600 }}>
                        Numéro de contrat
                      </div>
                      <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1, marginTop: 4 }}>
                        {result.numeroPolice}
                      </div>
                      {result.dateFin && (
                        <div style={{ fontSize: 12, color: "#15803d", marginTop: 8 }}>
                          Valable jusqu'au {new Date(result.dateFin).toLocaleDateString("fr-FR")}
                        </div>
                      )}
                    </div>
                  )}
                  <div
                    style={{
                      background: "#e6f1fb",
                      borderRadius: 10,
                      padding: "12px 16px",
                      fontSize: 13,
                      color: "#004b9c",
                    }}
                  >
                    Vous avez reçu un SMS avec votre mot de passe et le lien de
                    votre espace client — vous pourrez y renouveler votre
                    contrat et déclarer un sinistre.
                  </div>

                  <button
                    onClick={telechargerCarteVirtuelle}
                    disabled={carteBusy}
                    style={{
                      width: "100%",
                      padding: "13px 0",
                      background: "#fff",
                      color: "#004b9c",
                      border: "1.5px solid #004b9c",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: carteBusy ? "default" : "pointer",
                      marginTop: 12,
                      opacity: carteBusy ? 0.6 : 1,
                    }}
                  >
                    {carteBusy ? "Génération…" : "⬇ Télécharger ma carte de prise en charge"}
                  </button>
                  {carteErreur && (
                    <div style={{ color: "#dc2626", fontSize: 13, marginTop: 10 }}>{carteErreur}</div>
                  )}
                </>
              ) : (
                <>
                  <div style={{ fontWeight: 800, fontSize: 18, marginBottom: 8 }}>
                    Souscription enregistrée !
                  </div>
                  <div style={{ color: "#5b6b80", fontSize: 14, marginBottom: 16 }}>
                    Un lien de complétion vous a été envoyé par SMS.
                  </div>
                  <div
                    style={{
                      background: "#e6f1fb",
                      borderRadius: 10,
                      padding: "12px 16px",
                      fontSize: 13,
                      color: "#004b9c",
                    }}
                  >
                    Vous recevrez sous peu un SMS avec votre lien de
                    complétion de formulaire.
                  </div>
                </>
              )}

              {/* Facture du paiement, pour tous les produits du modèle générique. */}
              {paidId && result?.souscriptionId && produitSurModeleGenerique(qrInfo?.produit) && (
                <>
                  <button
                    onClick={telechargerFactureAchat}
                    disabled={factureBusy}
                    style={{
                      width: "100%",
                      padding: "13px 0",
                      background: "#fff",
                      color: "#004b9c",
                      border: "1.5px solid #004b9c",
                      borderRadius: 12,
                      fontWeight: 700,
                      fontSize: 15,
                      cursor: factureBusy ? "default" : "pointer",
                      marginTop: 12,
                      opacity: factureBusy ? 0.6 : 1,
                    }}
                  >
                    {factureBusy ? "Génération…" : "🧾 Télécharger ma facture"}
                  </button>
                  {factureErreur && (
                    <div style={{ color: "#dc2626", fontSize: 13, marginTop: 10 }}>{factureErreur}</div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function FieldRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const parts = label.split("*");
  return (
    <div style={{ marginBottom: 14 }}>
      <label
        style={{
          display: "block",
          fontSize: 12,
          fontWeight: 600,
          color: "#5b6b80",
          marginBottom: 6,
        }}
      >
        {parts.map((part, i) => (
          <span key={i}>
            {part}
            {i < parts.length - 1 && <span style={{ color: "#dc2626" }}>*</span>}
          </span>
        ))}
      </label>
      {children}
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  width: "100%",
  height: 44,
  border: "1px solid #dde3ec",
  borderRadius: 10,
  padding: "0 12px",
  fontSize: 14,
  fontFamily: "inherit",
  outline: "none",
  boxSizing: "border-box",
  color: "#0f1b2d",
};
