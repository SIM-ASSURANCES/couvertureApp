export type Produit = "incendie" | "accident";

export type StatutIncendie = "en_cours" | "complet" | "expire";
export type StatutAccident = "paye_formulaire_attente" | "complet";
export type WaveStatut = "en_attente" | "confirme" | "echoue";

export interface Partenaire {
  id: string;
  nomCommerce: string;
  nomResponsable: string;
  telephone: string;
  localisation: string | null;
  typeCommerce: "Electronique" | "Vulcanisateur" | "MecaniqueGarage" | "AccessoireAuto" | null;
  // Catégorie d'intermédiaire (1 à 16) et identifiant qui en découle
  // ("<catégorie>.<n° d'ordre>", ex. 1.0001) — null tant que l'admin n'a pas
  // choisi la catégorie ; figés ensemble une fois attribués.
  categorie?: number | null;
  identifiant?: string | null;
  // Taux de commission propre au partenaire (fraction, ex. 0,25 = 25 %) ; null/absent =
  // rien de saisi, le taux par défaut s'applique d'office.
  tauxCommission?: number | null;
  // Paiement (Wave/Djogana) désactivé par le Super Administrateur : ses clients souscrivent sans payer.
  paiementDesactive?: boolean;
  orangeMoneyOnly?: boolean;
  produitIncendie: boolean;
  produitAccident: boolean;
  branche?: "INCENDIE_ACCIDENT" | "RELAX" | null;
  statut: "actif" | "inactif";
  email: string | null;
  createdAt: string;
  clientsIncendie: number;
  clientsAccident: number;
  clientsRelax?: number;
  // Assurance assignée (QR "sélecteur" scopé à une seule Assurance, figé à la
  // création) — null pour un partenaire encore sur l'ancien modèle
  // (produitIncendie/produitAccident) OU pour un partenaire au QR unique
  // (voir qrUnifie ci-dessous).
  sousBranche?: "ASSURANCES_ACCIDENTS" | "ASSURANCES_DOMMAGES" | null;
  // Vrai si le partenaire a un QR sélecteur unique (ni produit précis ni
  // Assurance figée) — le client choisit son Assurance puis son produit
  // après le scan (refonte 2026-08-07).
  qrUnifie?: boolean;
}

// --- Vue unifiée branche "Assurances Accidents et Dommages" (modèle générique
// + les deux modèles historiques Incendie/Accident), voir backend
// routes/assurancesBranche.ts — alimente les filtres "type d'assurance"/
// "type de produit" du tableau de bord, des détails partenaire et des pages
// Clients/Contrats. ---

// Nom historique : couvre aussi « Assurances Santé » depuis le 2026-10-08.
export type SousBrancheAccidentsDommages = "ASSURANCES_ACCIDENTS" | "ASSURANCES_DOMMAGES" | "ASSURANCES_SANTE";

export interface CatalogueProduitBranche {
  sousBranche: SousBrancheAccidentsDommages;
  code: string;
  libelle: string;
}

export interface SouscriptionBranche {
  id: string;
  sousBranche: SousBrancheAccidentsDommages;
  produit: string;
  produitLibelle: string;
  telephone: string;
  nom: string;
  prenom: string;
  montantPrime: number;
  statut: string;
  partenaireId: string;
  partenaireNom: string;
  partenaireResponsable?: string | null;
  createdAt: string;
  dateDebut?: string | null;
  dateFin?: string | null;
  renouvellementEnCoursDepuis?: string | null;
  renouveleAt?: string | null;
  cycleFacturation?: string | null;
  espaceClientActif?: boolean;
  // Identifiant client unique ("CL-XXXXXXXX") — un même client peut avoir
  // plusieurs polices (produits différents) sous ce même identifiant.
  clientIdentifiant?: string | null;
}

// --- Branche RelaxMoto / RelaxAuto (abonnement à paiement échelonné) ---

export type ProduitRelax = "relaxmoto" | "relaxauto";
export type CycleFacturation = "mensuel" | "annuel";
export type StatutAbonnement = "actif" | "suspendu" | "expire" | "resilie";
export type StatutEcheance = "en_attente" | "paye" | "echoue";
export type StatutCarte = "generee" | "envoyee" | "activee";

export interface SouscriptionRelax {
  id: string;
  partenaireId: string;
  partenaireNom: string;
  agentDistributionId?: string | null;
  produit: { code: ProduitRelax; libelle: string };
  telephone: string;
  nom?: string | null;
  prenom?: string | null;
  montantPrime: number;
  capitalGaranti: number;
  commissionCalculee?: number | null;
  waveStatut: WaveStatut | null;
  numeroPolice?: string | null;
  cycleFacturation?: CycleFacturation | null;
  statutAbonnement?: StatutAbonnement | null;
  nombreEcheances?: number | null;
  nombrePeriodes?: number | null;
  dateDebut?: string | null;
  dateFin?: string | null;
  renouvellementEnCoursDepuis?: string | null;
  renouveleAt?: string | null;
  espaceClientActif?: boolean;
  createdAt: string;
}

export interface Echeance {
  id: string;
  souscriptionId: string;
  numeroEcheance: number;
  montant: number;
  statut: StatutEcheance;
  dateEcheance: string;
  datePaiement?: string | null;
}

export interface CarteRelax {
  id: string;
  souscriptionId: string;
  numero: string;
  statut: StatutCarte;
  dateGeneration: string;
  dateEnvoi?: string | null;
  dateActivation?: string | null;
  dateRenouvellement?: string | null;
  souscription?: {
    nom?: string | null;
    prenom?: string | null;
    telephone: string;
    produit: { code: string; libelle: string };
  };
}

export interface ClientIncendie {
  id: string;
  partenaireId: string;
  partenaireNom: string;
  partenaireResponsable?: string | null;
  partenaireLocalisation?: string | null;
  telephone: string;
  nom?: string;
  prenom?: string;
  email?: string | null;
  refFacture?: string;
  commune?: string;
  quartier?: string;
  numeroMaison?: string;
  montantPrime: number;
  capitalGaranti: number;
  statut: StatutIncendie;
  relanceCount?: number;
  signature?: string | null;
  selfieUrl?: string | null;
  /** Une photo de carte existe (la photo elle-même n'est plus dans la liste — voir MiniaturePhotoCarte). */
  aSelfie?: boolean;
  createdAt: string;
  dateDebut?: string | null;
  dateFin?: string | null;
  renouvellementEnCoursDepuis?: string | null;
  renouveleAt?: string | null;
  relanceRenouvellementCount?: number;
  espaceClientActif?: boolean;
  clientIdentifiant?: string | null;
}

export interface ClientAccident {
  id: string;
  partenaireId: string;
  partenaireNom: string;
  partenaireResponsable?: string | null;
  partenaireLocalisation?: string | null;
  telephone: string;
  nom: string;
  prenom: string;
  dateNaissance?: string;
  montantPrime: number;
  capitalGaranti: number;
  waveStatut: WaveStatut;
  numeroPolice?: string;
  statutDossier: StatutAccident;
  relanceCount?: number;
  signature?: string | null;
  selfieUrl?: string | null;
  /** Une photo de carte existe (la photo elle-même n'est plus dans la liste — voir MiniaturePhotoCarte). */
  aSelfie?: boolean;
  createdAt: string;
  dateDebut?: string | null;
  dateFin?: string | null;
  renouvellementEnCoursDepuis?: string | null;
  renouveleAt?: string | null;
  relanceRenouvellementCount?: number;
  espaceClientActif?: boolean;
  clientIdentifiant?: string | null;
}

// --- Branche IMF : hiérarchie Zone -> Agence -> Agent ---

export type RoleImf = "AGENT" | "RESPONSABLE_AGENCE" | "RESPONSABLE_ZONE" | "CHEF_ZONE" | "FINANCE_COMPTABLE";

/** Institution de microfinance de la branche « IMF Partenaires » (1:1 avec un Partenaire). */
export interface Imf {
  id: string;
  code: string;
  nom: string;
  statut: "actif" | "inactif";
  logoUrl: string | null;
  couleurPrimaire: string | null;
  couleurSecondaire: string | null;
  mentionsLegales: string | null;
  createdAt: string;
  updatedAt: string;
  partenaireId: string;
  nomResponsable: string;
  telephone: string;
  email: string | null;
  localisation: string | null;
  nbZones: number;
  nbAgences: number;
  nbAgents: number;
  nbSouscriptions: number;
}

export interface StatsImfPartenaires {
  total: number;
  actives: number;
  inactives: number;
  souscriptions: number;
}

/** Garantie d'un produit IMF, telle que paramétrée pour une IMF donnée. */
export interface ImfGarantieConfig {
  code: string;
  libelle: string;
  actif: boolean;
  plafond: number | null;
  // Sous-option (Décès Parrainage) : option parente et capital standard (plafond vide = ce capital).
  parent?: string;
  plafondDefaut?: number;
}

/** Produit IMF activé pour une IMF, avec ses surcharges (branche « IMF Partenaires », phase 2a). */
export interface ImfProduitConfig {
  code: string;
  libelle: string;
  aFormule: boolean;
  actif: boolean;
  plafond: number | null;
  garanties: ImfGarantieConfig[];
  updatedAt: string;
}

/* Barèmes / tarifs par IMF (branche « IMF Partenaires », phase 2b). */
export interface ImfBaremeSecurproLigne {
  classe: number;
  limiteCapital: number;
  tauxIncendie: number;
  tauxCommission: number;
}
export interface ImfBaremeSecurstockLigne {
  classe: number;
  limiteCapital: number;
  tauxDommageElectrique: number;
  tauxAutreCause: number;
  tauxCommission: number;
}
export interface ImfPalierSecurecolteLigne {
  seuil: string;
  pourcentageIndice: number;
  montantIndemnite: number;
}
export interface ImfTarifFixeLigne {
  produitCode: string;
  libelleVariante: string;
  prime: number;
  primeHT: number | null;
  fg: number | null;
  taxes: number | null;
  capitalGaranti: number;
  commission: number;
}
export interface ImfBaremes {
  securpro: ImfBaremeSecurproLigne[];
  securstock: ImfBaremeSecurstockLigne[];
  securecolte: ImfPalierSecurecolteLigne[];
  tarifsFixes: ImfTarifFixeLigne[];
}

/** Modèle de document paramétrable par IMF (branche « IMF Partenaires », phase 2c). */
export interface ImfDocumentModeleView {
  cle: string;
  libelle: string;
  contenuHtml: string;
  /** false = le rendu retombe sur le document de la branche. */
  personnalise: boolean;
  updatedAt: string | null;
}

export interface ZoneImf {
  id: string;
  nom: string;
  createdAt: string;
  nbAgences?: number;
  nbAgents?: number;
}

export interface AgenceImf {
  id: string;
  nom: string;
  zoneId: string;
  zoneNom?: string;
  telephone?: string | null;
  localisation?: string | null;
  createdAt: string;
  nbAgents?: number;
}

export interface AgentImf {
  id: string;
  nom: string;
  prenom: string;
  telephone: string;
  email: string;
  roleImf: RoleImf;
  agenceId: string | null;
  zoneId: string | null;
  agenceNom?: string | null;
  zoneNom?: string | null;
  statut: "actif" | "inactif";
  createdAt: string;
}

export interface BaremeSecurpro {
  id: string;
  classe: number;
  limiteCapital: number;
  tauxIncendie: number;
  updatedAt: string;
}

export interface BaremeSecurstock {
  id: string;
  classe: number;
  limiteCapital: number;
  tauxDommageElectrique: number;
  tauxAutreCause: number;
  updatedAt: string;
}

export interface IndiceArcImf {
  id: string;
  region: string;
  annee: number;
  valeur: number;
  reference: number;
  palier: "forte" | "moyenne" | "faible" | "aucune";
  createdAt: string;
  updatedAt: string;
}

export interface SousPrefectureArc {
  id: string;
  region: string;
  district: string;
  sousPrefecture: string;
  populationAgricole: number;
  moyenneIndemnite: number;
  createdAt: string;
  updatedAt: string;
}

export interface TarifProduitImf {
  id: number;
  produitId: string;
  libelleVariante: string | null;
  prime: number;
  primeHT: number | null;
  fg: number | null;
  taxes: number | null;
  capitalGaranti: number;
  commission: number;
}

export interface PieceSinistre {
  label: string;
  fournie: boolean;
}

export interface SinistreImf {
  id: string;
  numeroSinistre: string;
  souscriptionId: string;
  agentId: string | null;
  adminId?: string | null;
  agentNom?: string | null;
  adminNom?: string | null;
  numeroPolice: string;
  clientNom: string;
  clientPrenom: string;
  clientTelephone: string;
  produitCode: string;
  typeEvenement: string;
  dateSurvenance: string;
  dateDeclaration: string;
  pieces: PieceSinistre[];
  montantEstime?: number | null;
  montantRegle?: number | null;
  montantIMF?: number | null;
  montantSouscripteur?: number | null;
  motifRejet?: string | null;
  statut: "declare" | "pieces_attente" | "complet" | "instruction" | "accepte" | "rejete" | "regle";
  createdAt: string;
}

export interface SouscriptionImf {
  id: string;
  numeroPolice: string;
  agentId: string | null;
  adminId?: string | null;
  simulationId: string | null;
  produitCode: string;
  nom: string;
  prenom: string;
  telephone: string;
  email: string | null;
  typePiece?: "cni" | "passeport" | "permis_conduire" | null;
  numeroPiece?: string | null;
  ville?: string | null;
  communeQuartier?: string | null;
  // N° de compte CEPE-CI (Décès Emprunteur / Décès Parrainage), null pour les autres produits.
  numeroCompte?: string | null;
  signature?: string | null;
  entrees: Record<string, unknown>;
  resultat: Record<string, unknown>;
  primeTTC: number;
  statut: "en_cours" | "active" | "annulee";
  createdAt: string;
  agentNom?: string | null;
  agenceNom?: string | null;
  zoneNom?: string | null;
  adminNom?: string | null;
  // true pour une souscription directe de l'admin (sans agent/zone/agence).
  directe?: boolean;
}

export interface StatsImf {
  global: { ca: number; taxes: number; accessoires: number; nombre: number };
  parProduit: { famille: string; ca: number; taxes: number; accessoires: number; nombre: number }[];
  evolution: ({ mois: string } & Record<string, number>)[];
}

export interface StatsSinistresImf {
  global: { primes: number; sinistres: number; ratio: number };
  parProduit: { famille: string; primes: number; sinistres: number; ratio: number }[];
}

/** Réservé au finance comptable d'une agence — le responsable d'agence n'y a pas accès. */
export interface FinanceImf {
  global: { nombreSouscriptions: number; primeTTC: number; commission: number };
  parAgent: { agentId: string; nom: string; prenom: string; nombreSouscriptions: number; primeTTC: number; commission: number }[];
  parProduit: { famille: string; nombreSouscriptions: number; primeTTC: number; commission: number }[];
}

export interface VirementBordereau {
  montant: number;
  date: string;
  reference: string;
}

export interface BordereauImf {
  id: string;
  numero: string;
  agenceId: string;
  agenceNom: string;
  zoneNom: string;
  periodeDebut: string;
  periodeFin: string;
  nombreSouscriptions: number;
  primeTotal: number;
  virements: VirementBordereau[];
  montantRecu: number;
  statut: "emis" | "partiellement_regle" | "regle";
  genereParNom?: string | null;
  createdAt: string;
}

export interface BordereauImfDetail extends BordereauImf {
  souscriptions: {
    numeroPolice: string;
    nom: string;
    prenom: string;
    produitCode: string;
    primeTTC: number;
    agentNom: string | null;
    createdAt: string;
  }[];
}

export interface SimulationImf {
  id: string;
  agentId?: string | null;
  adminId?: string | null;
  produitCode: string;
  entrees: Record<string, unknown>;
  resultat: Record<string, unknown>;
  primeTTC: number;
  createdAt: string;
  agent?: { nom: string; prenom: string };
}

export interface JournalEntry {
  id: string;
  date: string;
  admin: string;
  typeAction:
    | "creation"
    | "modification"
    | "suppression"
    | "export"
    | "connexion"
    | "relance";
  objet: string;
  identifiant: string;
}
