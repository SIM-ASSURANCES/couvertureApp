/**
 * Construction du classeur Excel « format SIM Assurances » : une feuille aux 25
 * colonnes du modèle fourni (TEMPLATE PLATEFORME QR CODE.xlsx, feuille
 * « PROPOSITION SIM ASSURANCES »). Fonction pure — pas d'appel réseau ni de
 * téléchargement ici, voir exportSim.ts.
 */

/** Réponse de GET /assurances-branche/export-sim : lignes déjà mises en forme par le serveur (« NA » si la donnée n'existe pas). */
export interface ReponseExportSim {
  colonnes: string[];
  /** Colonnes dont les valeurs sont des dates AAAA-MM-JJ (ou « NA »). */
  colonnesDate: string[];
  lignes: Record<string, string | number>[];
}

const JOURS_1900_A_1970 = 25569;

/** « AAAA-MM-JJ » → numéro de série Excel, ou `null` si ce n'est pas une date (« NA »). */
function serieExcel(valeur: unknown): number | null {
  if (typeof valeur !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valeur);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000 + JOURS_1900_A_1970;
}

/**
 * Largeurs relevées dans le modèle (« model.xlsx », 2026-12-08), par nom de
 * colonne : une colonne ajoutée ne décale pas les suivantes.
 */
const LARGEURS_MODELE: Record<string, number> = {
  "Identifiant client": 20.83203125,
  "Nom Assuré": 26.83203125,
  "Prénom Assuré": 34.83203125,
  "Téléphone Assuré": 18.83203125,
  "Partenaire": 29.83203125,
  "Agent souscripteur": 34.83203125,
  "Catégorie": 22.83203125,
  "Produit": 42.83203125,
  "N° police": 25.83203125,
  "N° police Novelia": 25.83203125,
  "Statut": 12.83203125,
  "Type d'émission": 18.83203125,
  "Date d'émission": 17.83203125,
  "Période de couverture": 23.83203125,
  "Date d'effet": 14.83203125,
  "Date d'échéance": 17.83203125,
  "Prime ht": 12.83203125,
  "Accessoires": 13.83203125,
  "Taxes": 12.83203125,
  "Prime ttc": 12.83203125,
  "Règlement": 12.83203125,
  "Restant dû (Arriérés)": 23.83203125,
  "Commission due": 16.83203125,
  "Commission payée": 18.83203125,
  "Année d'émission": 18.83203125,
  "Référence Wave": 31.83203125,
  "Bagages": 31.83203125,
};

/** Colonnes absentes du modèle (les garanties) : assez larges pour leur titre. */
const largeur = (nom: string) => LARGEURS_MODELE[nom] ?? Math.max(14.83203125, nom.length + 3);

/** Format de date intégré n° 14 : Excel l'affiche selon la langue du poste (jj/mm/aaaa en français). */
const FORMAT_DATE = "m/d/yy";

/** Bâtit le classeur (une feuille « SIM ASSURANCES ») à partir de la réponse du serveur. */
export function construireClasseurSim(XLSX: typeof import("xlsx"), { colonnes, colonnesDate, lignes }: ReponseExportSim) {
  const feuille = XLSX.utils.aoa_to_sheet([colonnes, ...lignes.map((l) => colonnes.map((c) => l[c]))]);

  // Dates : vraies dates Excel (triables, filtrables) ; « NA » reste du texte.
  colonnes.forEach((nom, col) => {
    if (!colonnesDate.includes(nom)) return;
    lignes.forEach((l, i) => {
      const serie = serieExcel(l[nom]);
      if (serie === null) return;
      feuille[XLSX.utils.encode_cell({ r: i + 1, c: col })] = { t: "n", v: serie, z: FORMAT_DATE };
    });
  });
  feuille["!cols"] = colonnes.map((nom) => ({ width: largeur(nom) }));

  const classeur = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(classeur, feuille, "SIM ASSURANCES");
  return classeur;
}
