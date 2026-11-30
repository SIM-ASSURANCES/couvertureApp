// Ce que devient chaque catégorie de données après une demande de suppression de
// compte. Affiché sur la page publique /suppression-compte, que Google consulte :
// n'y inscrire que ce que SIM Assurances applique réellement.
export type RegleConservation =
  | { donnees: string; sort: "supprimees" }
  | { donnees: string; sort: "conservees"; duree: string; motif: string };

// Durées proposées le 2026-11-30, à valider par SIM Assurances (juridique /
// comptabilité) : les 10 ans reprennent la règle comptable OHADA des pièces
// justificatives, étendue par prudence aux dossiers de contrat et de sinistre.
// Rien n'est purgé automatiquement : suppressions et échéances sont manuelles.
export const REGLES_CONSERVATION: RegleConservation[] = [
  { donnees: "Votre accès à l'espace client (mot de passe)", sort: "supprimees" },
  { donnees: "Les informations et photos d'une souscription qui n'a donné lieu à aucun contrat", sort: "supprimees" },
  {
    donnees: "Vos contrats : identité, coordonnées, signature, bénéficiaires et personnes assurées",
    sort: "conservees",
    duree: "10 ans après la fin du contrat",
    motif: "preuve du contrat, réclamations et obligations légales de l'assureur",
  },
  {
    donnees: "Les justificatifs du contrat : pièce d'identité, selfie, documents du bien assuré, questionnaire médical",
    sort: "conservees",
    duree: "10 ans après la fin du contrat",
    motif: "vérification des garanties et lutte contre la fraude",
  },
  {
    donnees: "Vos paiements et factures",
    sort: "conservees",
    duree: "10 ans",
    motif: "obligations comptables",
  },
  {
    donnees: "Vos dossiers de sinistre",
    sort: "conservees",
    duree: "10 ans après la clôture du dossier",
    motif: "règlement des sinistres et des réclamations",
  },
];
