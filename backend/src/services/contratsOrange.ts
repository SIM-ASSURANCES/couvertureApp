// Contrats des trois produits de la clé API Orange (conditions particulières du 2026-12-03).
// Séparés des gabarits partagés de contractHtml.ts : leurs mentions suivent les formulaires Orange.
import type { Souscription } from "@prisma/client";
import { prisma } from "../db.js";
import type { DonneesContratGenerique } from "./contratGenerique.js";
import {
  dfr,
  document_,
  esc,
  fcfa,
  header,
  loadCG,
  RECLAMATION,
  signatures,
  val,
} from "./contractHtml.js";
import {
  CONFIRMATION_CONSTRUCTION_INCENDIE,
  decompositionDuTarif,
  dureeContratOrangeAffichee,
  dureeIncendieOrangeMois,
  MENTION_AMPERAGE_INCENDIE,
  PRODUITS_API_ORANGE,
} from "./partnerOrangeProducts.js";

/** Visa porté par le modèle de conditions particulières Incendie Habitation fourni par SIM Assurances. */
const VISA_INCENDIE = "MFB/DGTCP/DA/N° 01501 du 19 JUIN 2025";

const LIBELLES_PROFESSION: Record<string, string> = { livreur: "Livreur", moto_taxi: "Moto-taxi", autre: "Autre" };
const LIBELLES_SEXE: Record<string, string> = { masculin: "Masculin", feminin: "Féminin" };
const LIBELLES_CIVILITE: Record<string, string> = { "M.": "M.", MLLE: "Mlle", MME: "Mme" };
const LIBELLES_CONSTRUCTION: Record<string, string> = { bois: "Bois", dur: "Dur", toit_paille: "Toit en paille", banco: "Banco" };

type Beneficiaire = { nom: string; telephone: string } | null;
/** `null` si le tarif n'a pas de décomposition cohérente avec la prime payée. */
type Decomposition = { primeNette: number; accessoires: number; taxes: number } | null;

type Commun = {
  numeroPolice: string;
  partenaire: string;
  dateSouscription: string;
  dateDebut: string;
  dateFin: string;
  dureeContrat: string | null;
  nom: string | null;
  prenom: string | null;
  telephone: string;
  montant: number;
  capitalGaranti: number;
  signature: string | null;
};

export type ContratAccidentOrange = Commun & {
  gabaritOrange: "accidents";
  effetApresCarence: string | null;
  civilite: string | null;
  sexe: string | null;
  dateNaissance: string | null;
  typePiece: string | null;
  numeroPieceIdentite: string | null;
  profession: string | null;
  ville: string | null;
  commune: string | null;
  adresse: string | null;
  capitalDeces: number | null;
  beneficiaire: Beneficiaire;
};

export type ContratIncendieOrange = Commun & {
  gabaritOrange: "incendie";
  effetApresCarence: string | null;
  ville: string | null;
  commune: string | null;
  quartier: string | null;
  nombrePieces: number | null;
  referenceFacture: string | null;
  constructionConfirmee: boolean;
  /** Ventes d'avant la case de confirmation : type de construction déclaré à la souscription. */
  typeConstruction: string | null;
  /** Dernière période ajoutée depuis l'espace client ; `null` tant que le contrat n'a pas été prolongé. */
  prolongation: { debut: string; fin: string } | null;
  decomposition: Decomposition;
};

export type ContratVoyageOrange = Commun & {
  gabaritOrange: "voyage";
  compagnie: string | null;
  lieuDepart: string | null;
  lieuArrivee: string | null;
  dateDepart: string | null;
  fraisSante: number | null;
  bagages: string | null;
  beneficiaire: Beneficiaire;
  decomposition: Decomposition;
};

function commun(s: Souscription, d: DonneesContratGenerique, codeProduit: string): Commun {
  const profession = (s.donneesSpecifiques as { profession?: unknown } | null)?.profession;
  // Incendie prolongé : la durée affichée est celle de la dernière période payée.
  const dureeIncendie = dureeIncendieOrangeMois(s.donneesSpecifiques);
  return {
    numeroPolice: d.numeroPolice ?? "",
    partenaire: d.partenaire,
    dateSouscription: s.createdAt.toISOString(),
    dateDebut: d.dateDebut ? d.dateDebut.toISOString() : "",
    dateFin: d.dateFin ? d.dateFin.toISOString() : "",
    dureeContrat: dureeContratOrangeAffichee(codeProduit, profession, dureeIncendie),
    nom: d.nom,
    prenom: d.prenom,
    telephone: d.telephone,
    montant: d.montant,
    capitalGaranti: d.capitalGaranti,
    signature: d.signature,
  };
}

/**
 * Date d'effet quand un délai de carence a réellement séparé le paiement de la prise d'effet ; `null`
 * pour les ventes à effet immédiat (antérieures au 2026-12-03), dont le contrat ne doit pas l'annoncer.
 */
async function effetApresCarence(s: Souscription): Promise<string | null> {
  if (!s.dateDebut) return null;
  const paiement = await prisma.paiement.findFirst({
    where: { souscriptionId: s.id, numeroEcheance: 1, estRenouvellement: false },
    select: { datePaiement: true },
  });
  if (!paiement?.datePaiement) return null;
  const heures = (s.dateDebut.getTime() - paiement.datePaiement.getTime()) / 3_600_000;
  return heures >= 23 ? s.dateDebut.toISOString() : null;
}

function mentionCarence(effet: string | null): string {
  if (!effet) return "";
  const heure = new Date(effet).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  return `<p><b>Délai de carence : 24 heures.</b> Les garanties sont accordées après un délai de carence de vingt-quatre (24) heures à compter du paiement de la prime, soit à partir du ${dfr(effet)} à ${heure}.</p>`;
}

async function decompositionDeLaPrime(s: Souscription): Promise<Decomposition> {
  const tarif = await prisma.tarifProduit.findFirst({
    where: { produitId: s.produitId, prime: s.montantPrime },
    select: { primeHT: true, fg: true, taxes: true },
  });
  return tarif ? decompositionDuTarif({ prime: s.montantPrime, ...tarif }) : null;
}

export type ContratOrange = ContratAccidentOrange | ContratIncendieOrange | ContratVoyageOrange;

export const estContratOrange = (donnees: object): donnees is ContratOrange => "gabaritOrange" in donnees;

/** Données du contrat d'une vente Orange, relues en base ; `null` pour tout autre produit. */
export function donneesContratOrange(
  s: Souscription,
  d: DonneesContratGenerique,
  codeProduit: string
): Promise<ContratOrange> | null {
  if (codeProduit === PRODUITS_API_ORANGE.ACCIDENTS) return donneesContratAccidentOrange(s, d, codeProduit);
  if (codeProduit === PRODUITS_API_ORANGE.INCENDIE) return donneesContratIncendieOrange(s, d, codeProduit);
  if (codeProduit === PRODUITS_API_ORANGE.VOYAGE) return donneesContratVoyageOrange(s, d, codeProduit);
  return null;
}

export function renderContratOrange(c: ContratOrange): Promise<string> {
  switch (c.gabaritOrange) {
    case "accidents":
      return renderContratAccidentOrange(c);
    case "incendie":
      return renderContratIncendieOrange(c);
    case "voyage":
      return renderContratVoyageOrange(c);
  }
}

async function donneesContratAccidentOrange(
  s: Souscription,
  d: DonneesContratGenerique,
  codeProduit: string
): Promise<ContratAccidentOrange> {
  const piece = await prisma.document.findFirst({
    where: { souscriptionId: s.id, type: { in: ["CNI", "Passeport", "Autres"] } },
    orderBy: { createdAt: "desc" },
    select: { type: true },
  });
  return {
    ...commun(s, d, codeProduit),
    gabaritOrange: "accidents",
    effetApresCarence: await effetApresCarence(s),
    civilite: s.civilite,
    sexe: s.sexe,
    dateNaissance: s.dateNaissance ? s.dateNaissance.toISOString() : null,
    typePiece: piece?.type ?? null,
    numeroPieceIdentite: s.numeroPieceIdentite,
    profession: d.profession,
    ville: d.ville,
    commune: d.communeQuartier,
    adresse: s.adresse,
    capitalDeces: d.capitalDeces,
    beneficiaire: d.beneficiaire,
  };
}

async function donneesContratIncendieOrange(
  s: Souscription,
  d: DonneesContratGenerique,
  codeProduit: string
): Promise<ContratIncendieOrange> {
  const donnees = (s.donneesSpecifiques ?? {}) as Record<string, unknown>;
  return {
    ...commun(s, d, codeProduit),
    gabaritOrange: "incendie",
    effetApresCarence: await effetApresCarence(s),
    ville: s.ville,
    commune: s.commune,
    quartier: typeof donnees.quartier === "string" ? donnees.quartier : null,
    nombrePieces: d.nombrePieces,
    // Les ventes d'avant la fusion des champs avaient deux références (CIE et SODECI).
    referenceFacture: [d.refFacture, d.refSodeci].filter(Boolean).join(" / ") || null,
    constructionConfirmee: donnees.confirmeConstructionAssurable === true,
    typeConstruction: d.typeConstruction,
    prolongation: await dernierePeriodeAjoutee(s),
    decomposition: await decompositionDeLaPrime(s),
  };
}

async function dernierePeriodeAjoutee(s: Souscription): Promise<{ debut: string; fin: string } | null> {
  const p = await prisma.paiement.findFirst({
    where: { souscriptionId: s.id, estRenouvellement: true, statut: "paye" },
    orderBy: { numeroEcheance: "desc" },
    select: { periodeDebut: true, periodeFin: true },
  });
  return p?.periodeDebut && p.periodeFin ? { debut: p.periodeDebut.toISOString(), fin: p.periodeFin.toISOString() } : null;
}

async function donneesContratVoyageOrange(
  s: Souscription,
  d: DonneesContratGenerique,
  codeProduit: string
): Promise<ContratVoyageOrange> {
  return {
    ...commun(s, d, codeProduit),
    gabaritOrange: "voyage",
    compagnie: d.compagnie,
    lieuDepart: d.lieuDepart,
    lieuArrivee: d.lieuArrivee,
    dateDepart: d.dateDepart,
    fraisSante: d.fraisSante,
    bagages: d.bagages,
    beneficiaire: d.beneficiaire,
    decomposition: await decompositionDeLaPrime(s),
  };
}

function tableauPrime(montant: number, p: Decomposition, libelleTaxe = "Taxe"): string {
  return `<table>
    <tr><td class="k" style="width:25%">Prime nette</td><td class="k" style="width:25%">Accessoires</td><td class="k" style="width:25%">${libelleTaxe}</td><td class="k" style="width:25%">Prime TTC</td></tr>
    <tr><td>${p ? fcfa(p.primeNette) : "—"}</td><td>${p ? fcfa(p.accessoires) : "—"}</td><td>${p ? fcfa(p.taxes) : "—"}</td><td><strong>${fcfa(montant)}</strong></td></tr>
  </table>`;
}

/** Tableaux à quatre colonnes : plus de place aux valeurs (n° de police, intermédiaire), sans justification. */
const STYLE_TABLEAUX = `<style>td.k{text-align:left;}.quatre td{text-align:left;}.quatre td.k{width:22%;}.quatre td:not(.k){width:28%;}b.chiffre{color:#004b9c;font-weight:700;}.serre .head{padding-bottom:10px;margin-bottom:12px;}.serre h2{margin:10px 0 4px;}.serre .sub{margin-bottom:8px;}.serre table{margin-bottom:6px;}.serre td{padding:3px 9px;line-height:1.3;}.serre .note{line-height:1.35;padding-top:6px;margin-top:8px;}.serre .sign{margin-top:14px;}</style>`;

/**
 * Chiffres des garanties et durée du contrat : en gras et en bleu, avec leur unité (2026-12-04).
 * Reçoit du HTML déjà échappé : les entités (« &#39; ») sont laissées intactes.
 */
function chiffres(html: string): string {
  return html.replace(
    /(&#?\w+;)|\d(?:[\d\s.,]*\d)?(?:\s*(?:FCFA\/kg|FCFA|kg|mois|ans?\b|[Aa]mpères|heures))?/g,
    (trouve, entite) => (entite ? trouve : `<b class="chiffre">${trouve}</b>`)
  );
}

/**
 * Personne saisie à la souscription : « bénéficiaire en cas de décès » pour les Accidents (2026-12-07),
 * « personne en cas d'urgence » pour le Voyage, dont le capital va aux ayants droit.
 */
function lignesPersonne(b: Beneficiaire, qui: "du bénéficiaire en cas de décès" | "de la personne en cas d'urgence", colonnes: 2 | 4): string {
  const nom = `<td class="k">Nom &amp; Prénoms ${qui}</td><td>${val(b?.nom)}</td>`;
  const numero = `<td class="k">Numéro ${qui}</td><td>${val(b?.telephone)}</td>`;
  return colonnes === 4 ? `<tr>${nom}${numero}</tr>` : `<tr>${nom}</tr><tr>${numero}</tr>`;
}

function avecConditionsGenerales(numeroPolice: string, cp: string, titre: string, cg: string): string {
  return document_(`Contrat ${numeroPolice}`, `${STYLE_TABLEAUX}${cp}<div class="pagebreak"></div><h2>Conditions Générales — ${titre}</h2><div class="cg">${cg}</div>`);
}

async function renderContratAccidentOrange(c: ContratAccidentOrange): Promise<string> {
  // « serre » : les champs de la carte de prise en charge ne doivent pas repousser les signatures en page 2.
  const cp = `<div class="serre">
  ${header(c.numeroPolice)}
  <h1>Bulletin de souscription — ACCIDENTS FRAIS MÉDICAUX</h1>
  <div class="sub">Assurance Accidents · Distribué via ${val(c.partenaire)}</div>

  <h2>Conditions Particulières</h2>
  <table class="quatre">
    <tr><td class="k">Numéro de police</td><td>${val(c.numeroPolice)}</td><td class="k">Intermédiaire</td><td>${val(c.partenaire)}</td></tr>
    <tr><td class="k">Date de souscription</td><td>${dfr(c.dateSouscription)}</td><td class="k">Durée du contrat</td><td>${chiffres(val(c.dureeContrat))}</td></tr>
    <tr><td class="k">Date d'effet</td><td>${dfr(c.dateDebut)}</td><td class="k">Date d'échéance</td><td>${dfr(c.dateFin)}</td></tr>
    <tr><td class="k">Prime TTC</td><td colspan="3">${fcfa(c.montant)}</td></tr>
  </table>

  <h2>Assuré</h2>
  <table class="quatre">
    <tr><td class="k">Nom</td><td>${val(c.nom)}</td><td class="k">Prénoms</td><td>${val(c.prenom)}</td></tr>
    <tr><td class="k">Téléphone (mobile money)</td><td>${val(c.telephone)}</td><td class="k">Sexe</td><td>${val(LIBELLES_SEXE[c.sexe ?? ""])}</td></tr>
    <tr><td class="k">Date de naissance</td><td>${dfr(c.dateNaissance)}</td><td class="k">Type de pièce d'identité</td><td>${val(c.typePiece)}</td></tr>
    <tr><td class="k">Profession</td><td>${val(LIBELLES_PROFESSION[c.profession ?? ""] ?? c.profession)}</td><td class="k">Lieu d'habitation</td><td>${val([c.ville, c.commune].filter(Boolean).join(", "))}</td></tr>
    ${
      // Ventes d'avant le 2026-12-04 : ces informations n'étaient pas demandées.
      c.civilite || c.numeroPieceIdentite || c.adresse
        ? `<tr><td class="k">Civilité</td><td>${val(LIBELLES_CIVILITE[c.civilite ?? ""] ?? c.civilite)}</td><td class="k">N° de la pièce d'identité</td><td>${val(c.numeroPieceIdentite)}</td></tr>
    <tr><td class="k">Adresse</td><td colspan="3">${val(c.adresse)}</td></tr>`
        : ""
    }
    ${lignesPersonne(c.beneficiaire, "du bénéficiaire en cas de décès", 4)}
  </table>

  <h2>Garanties</h2>
  <table class="quatre">
    <tr><td class="k">Frais médicaux &amp; pharmaceutiques</td><td>${chiffres(fcfa(c.capitalGaranti))}</td><td class="k">Décès accidentel</td><td>${c.capitalDeces ? chiffres(fcfa(c.capitalDeces)) : "—"}</td></tr>
  </table>
  <div class="cg">${mentionCarence(c.effetApresCarence)}</div>

  <div class="note">
    Le présent contrat conclu entre le Souscripteur (ci-dessus) et SIM ASSURANCES CI (l'Assureur) est constitué par
    les Conditions Générales police RELAXACCIDENTS (MFB/DGTCP/DA/N° 01507 du 19 JUIN 2025) et les présentes Conditions Particulières.
    <br/><br/>
    <b>En cas de sinistre :</b> le déclarer à SIM ASSURANCES (e-mail info@simassurances.com, 08 BP M4141 ABIDJAN 08,
    ou tél/WhatsApp 07 99 44 57 57), muni de la pièce d'identité, des ordonnances et factures médicales et du numéro Orange Money.
    Le paiement intervient sous 10 jours maximum après réception des pièces.
    Le souscripteur reconnaît avoir pris connaissance des Conditions Générales RELAXACCIDENTS.
  </div>
  ${RECLAMATION}
  ${signatures(c.signature)}
  </div>`;

  return avecConditionsGenerales(c.numeroPolice, cp, "RELAXACCIDENTS", await loadCG("accident"));
}

async function renderContratIncendieOrange(c: ContratIncendieOrange): Promise<string> {
  const construction = c.constructionConfirmee
    ? `<p>☑ ${esc(CONFIRMATION_CONSTRUCTION_INCENDIE)}</p>`
    : c.typeConstruction
      ? `<p>Type de construction déclaré : ${val(LIBELLES_CONSTRUCTION[c.typeConstruction] ?? c.typeConstruction)}.</p>`
      : "";
  const cp = `
  ${header(c.numeroPolice)}
  <div class="sub">${VISA_INCENDIE}</div>
  <h1>CONDITIONS PARTICULIÈRES — INCENDIE HABITATION</h1>
  <div class="sub">Forfait Incendie Habitation · Distribué via ${val(c.partenaire)}</div>

  <table style="table-layout:fixed">
    <colgroup><col style="width:18%"><col style="width:37%"><col style="width:25%"><col style="width:20%"></colgroup>
    <tr><td class="k">MTL/POL</td><td>${val(c.numeroPolice)}</td><td class="k">Date de souscription</td><td>${dfr(c.dateSouscription)}</td></tr>
    <tr><td class="k">Souscripteur</td><td>${val([c.prenom, c.nom].filter(Boolean).join(" "))}</td><td class="k">Date d'effet</td><td>${dfr(c.dateDebut)}</td></tr>
    <tr><td class="k">Téléphone</td><td>${val(c.telephone)}</td><td class="k">Date d'échéance</td><td>${dfr(c.dateFin)}</td></tr>
  </table>
  ${tableauPrime(c.montant, c.decomposition)}
  ${
    c.prolongation
      ? `<div class="cg"><p><b>Contrat prolongé de ${chiffres(val(c.dureeContrat))}</b> : période du ${dfr(c.prolongation.debut)} au ${dfr(c.prolongation.fin)}, prime ci-dessus.</p></div>`
      : ""
  }

  <div class="cg">
    <p>Le présent contrat qui est conclu entre le souscripteur, ci-dessus mentionné, et SIM Assurances CI, 08 BP 4141 Abidjan 08, dénommée le Micro-Assureur, est constitué par :</p>
    <ul>
      <li>les Conditions Générales Contrat SECURDOMMAGE ${VISA_INCENDIE} ;</li>
      <li>et les Conditions Particulières qui suivent, lesquelles annulent et remplacent toutes dispositions des conditions générales et éventuelles conventions spéciales qui seraient plus restrictives que celles desdites conditions particulières ou qui présenteraient par rapport à celles-ci une divergence ou une incompatibilité.</li>
    </ul>
    <p>Toute réclamation relative à l'exécution du contrat doit être adressée à « SIM ASSURANCES » ou à son mandataire désigné par :</p>
    <ul>
      <li>courrier contre décharge ;</li>
      <li>courrier électronique à l'adresse : info@simassurances.com ;</li>
      <li>tout autre moyen faisant foi.</li>
    </ul>
    <p>La réclamation est gratuite. « SIM ASSURANCES » est tenue d'apporter une réponse dans un délai maximum de cinq (05) jours ouvrés à compter de la date de réception de la réclamation.</p>
    <p>En cas d'insatisfaction ou d'absence de réponse dans les délais requis, le client peut saisir gratuitement, à sa convenance :</p>
    <ul>
      <li>l'Observatoire de la Qualité des Services Financiers de Côte d'Ivoire (OQSF-CI) : www.oqsf.ci ou infos@oqsf.finances.gouv.ci ;</li>
      <li>la Direction des Assurances : https://baobab.tresor.gouv.ci ;</li>
      <li>la Médiation de l'Assurance : https://www.mediationassuranceci.net.</li>
    </ul>
  </div>

  <h2>Déclaration du souscripteur</h2>
  <div class="cg"><p>Le souscripteur déclare ce qui suit et la compagnie lui en donne acte :</p></div>
  <table style="table-layout:fixed">
    <colgroup><col style="width:23%"><col style="width:27%"><col style="width:23%"><col style="width:27%"></colgroup>
    <tr><td class="k" colspan="2">Souscripteur / Assuré</td><td class="k" colspan="2">Informations sur le local</td></tr>
    <tr><td class="k">Nom</td><td>${val(c.nom)}</td><td class="k">Ville</td><td>${val(c.ville)}</td></tr>
    <tr><td class="k">Prénoms</td><td>${val(c.prenom)}</td><td class="k">Commune</td><td>${val(c.commune)}</td></tr>
    <tr><td class="k">Téléphone (mobile money)</td><td>${val(c.telephone)}</td><td class="k">Quartier</td><td>${val(c.quartier)}</td></tr>
    <tr><td class="k">Durée du contrat</td><td>${chiffres(val(c.dureeContrat))}</td><td class="k">N° de facture CIE ou SODECI</td><td>${c.referenceFacture ? val(c.referenceFacture) : "Photo de la facture jointe au dossier"}</td></tr>
    <tr><td colspan="2"></td><td class="k">Nombre de pièces</td><td>${val(c.nombrePieces)}</td></tr>
  </table>
  <div class="cg">${construction}</div>

  <h2>Risques garantis</h2>
  <div class="cg">
    <p>Ne sont garantis que les risques précisés et définis ci-après à l'exclusion de tout autre risque.</p>
    <h3>Ce que nous couvrons</h3>
    <p><b>INCENDIE DE LA MAISON ET DU CONTENU</b> telle que définie ci-après : au sens du présent contrat, l'Incendie est défini comme étant la combustion avec flamme en dehors d'un foyer normal, dans le local désigné aux présentes Conditions Particulières et nécessitant l'intervention, la constatation ou la présence de la Gendarmerie Nationale, de la Police Nationale, du Groupement des Sapeurs-Pompiers Militaires/Civils ou de toutes autres forces de secours étatiques ; ainsi que l'explosion de toutes natures, cette dernière étant définie comme l'action subite et violente de la dépression, de gaz ou de vapeur.</p>
    <h3>Ce que nous ne couvrons pas</h3>
    <p><b>NOUS N'ASSURONS PAS LES HABITATIONS CONSTRUITES EN BOIS OU LES TOITURES EN PAILLE OU PLASTIQUE.</b></p>
    <p><b>N.B. :</b> en cas de déménagement, le Souscripteur ou l'Assuré doit résilier le présent contrat et souscrire un nouveau contrat. Dans ce cas, le souscripteur devra nous informer dans les cinq (5) jours qui suivent le déménagement et résilier le contrat en cours. La résiliation du contrat pour motif de déménagement devra être justifiée par la nouvelle référence CIE ou SODECI.</p>
    <p>La prime période est une prime forfaitaire qui ne peut être remboursée en cas de résiliation.</p>
  </div>

  <h2>Indemnisation</h2>
  <table>
    <tr><td class="k">Montant du capital garanti en cas de sinistre</td><td>${chiffres(fcfa(c.capitalGaranti))}</td></tr>
  </table>
  <div class="cg">
    <p><b>${chiffres(esc(MENTION_AMPERAGE_INCENDIE))}</b></p>
    ${mentionCarence(c.effetApresCarence)}
    <p>Dans le cadre du présent contrat, le montant de l'indemnité à payer en cas de sinistre est fixé forfaitairement à ${chiffres(fcfa(c.capitalGaranti))} (Limitation Contractuelle d'Indemnité). Dans le cas où il apparaît clairement à dire d'expert que le montant du sinistre réel n'atteint pas cette limitation, l'indemnité est réglée au montant du sinistre réel.</p>
    <p>Le souscripteur reconnaît avoir reçu et pris connaissance des Conditions Générales DOMMAGES ${VISA_INCENDIE}.</p>
    <p style="text-align:right;">Abidjan, le ${dfr(c.dateSouscription)}</p>
  </div>
  ${signatures(c.signature)}`;

  // Mêmes conditions générales que les produits Assurances Dommages (clé « incendie »).
  return avecConditionsGenerales(c.numeroPolice, cp, "SECURDOMMAGE", await loadCG("incendie"));
}

async function renderContratVoyageOrange(c: ContratVoyageOrange): Promise<string> {
  const capital = fcfa(c.capitalGaranti);
  const cp = `
  ${header(c.numeroPolice)}
  <h1>CONDITIONS PARTICULIÈRES — ASSURANCE VOYAGE</h1>
  <div class="sub">Assurance Voyage · Distribué via ${val(c.partenaire)}</div>

  <table class="quatre">
    <tr><td class="k">Numéro de police</td><td>${val(c.numeroPolice)}</td><td class="k">Intermédiaire</td><td>${val(c.partenaire)}</td></tr>
    <tr><td class="k">Date de souscription</td><td>${dfr(c.dateSouscription)}</td><td class="k">Date d'effet</td><td>${dfr(c.dateDebut)}</td></tr>
    <tr><td class="k">Durée du contrat</td><td colspan="3">${val(c.dureeContrat)}</td></tr>
  </table>
  ${tableauPrime(c.montant, c.decomposition, "Taxe (7,25 %)")}

  <h2>Souscripteur / Assuré et trajet</h2>
  <table class="quatre">
    <tr><td class="k">Nom</td><td>${val(c.nom)}</td><td class="k">Prénoms</td><td>${val(c.prenom)}</td></tr>
    <tr><td class="k">Téléphone (mobile money)</td><td>${val(c.telephone)}</td><td class="k">Compagnie de transport</td><td>${val(c.compagnie)}</td></tr>
    <tr><td class="k">Lieu de départ</td><td>${val(c.lieuDepart)}</td><td class="k">Lieu d'arrivée</td><td>${val(c.lieuArrivee)}</td></tr>
    <tr><td class="k">Date de départ</td><td colspan="3">${dfr(c.dateDepart)}</td></tr>
  </table>

  <div class="cg">
    <p><b>Définition du produit :</b> ce produit est destiné à couvrir le souscripteur (Assuré) effectuant un voyage par voie terrestre en cas de survenance d'un Accident (pour les frais médicaux), de Décès accidentel ou d'Invalidité Totale Permanente des suites d'un Accident.</p>
  </div>

  <h2>Garanties</h2>
  <table>
    <tr><td class="k">Frais médicaux et pharmaceutiques</td><td>${c.fraisSante != null ? chiffres(fcfa(c.fraisSante)) : "—"}</td></tr>
    <tr><td class="k">Invalidité Permanente Totale</td><td>${chiffres(capital)}</td></tr>
    <tr><td class="k">Décès accidentel</td><td>${chiffres(capital)}</td></tr>
    ${c.bagages ? `<tr><td class="k">Perte / dommages de bagages</td><td>${chiffres(val(c.bagages))}</td></tr>` : ""}
  </table>

  <h2>Bénéficiaire</h2>
  <div class="cg">
    <p>Le bénéficiaire est l'Assuré lui-même. Cependant, en cas de décès ou d'Invalidité Totale Permanente, le capital prévu au contrat est payé aux ayants droit de l'Assuré.</p>
  </div>
  <h2>Personne en cas d'urgence</h2>
  <table>
    ${lignesPersonne(c.beneficiaire, "de la personne en cas d'urgence", 2)}
  </table>

  <div class="cg">
    <p><b>Frais médicaux :</b> au bénéfice de l'Assuré lui-même, via prise en charge dans le réseau de soins de SIM Assurances ou par remboursement des frais exposés pour les soins de l'assuré victime de l'accident, sur justificatifs et suivant le plafond contractuel.</p>
    <p><b>Réseau de soins :</b> NOVELIA.</p>
    <p><b>Paiement de la prime :</b> conformément à l'article 13 du code CIMA, la prime est payable à l'émission de la police.</p>
    <p><b>Territorialité :</b> Côte d'Ivoire.</p>
  </div>

  <div class="note">
    Le présent contrat conclu entre le Souscripteur (ci-dessus) et SIM ASSURANCES CI (l'Assureur) est constitué par
    les Conditions Générales police RELAXVOYAGE et les présentes Conditions Particulières.
    <br/><br/>
    <b>En cas de sinistre :</b> le déclarer à SIM ASSURANCES (e-mail info@simassurances.com, 08 BP M4141 ABIDJAN 08,
    ou tél/WhatsApp 07 99 44 57 57), muni de la pièce d'identité, du ticket de voyage et des pièces justificatives.
    Le souscripteur reconnaît avoir pris connaissance des Conditions Générales RELAXVOYAGE.
  </div>
  ${RECLAMATION}
  ${signatures(c.signature)}`;

  // Mêmes conditions générales que RelaxVoyage (repli sur la famille Accidents).
  return avecConditionsGenerales(c.numeroPolice, cp, "RELAXVOYAGE", await loadCG("relaxvoyage", "cg-accident.html"));
}
