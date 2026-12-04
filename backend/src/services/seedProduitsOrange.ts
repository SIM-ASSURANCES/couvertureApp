import { Prisma, type PrismaClient } from "@prisma/client";
import { PRODUITS_API_ORANGE, GARANTIES_VOYAGE_ORANGE, DECOMPOSITION_PRIMES_ORANGE } from "./partnerOrangeProducts.js";

// Les 3 produits réservés à la clé API Orange Money (`apiOnly`, sans sous-branche : invisibles des
// parcours publics). Ici, dans src/, pour exister dans l'image de production : src/seed.ts les crée à
// chaque démarrage du conteneur (le dossier scripts/ n'est pas copié dans l'image).

const PRODUITS = [
  {
    code: PRODUITS_API_ORANGE.ACCIDENTS,
    libelle: "Accidents Frais Médicaux",
    ordre: 1,
    tarifs: [
      {
        libelleVariante: "unique",
        prime: 1_000,
        capitalGaranti: 200_000,
        donneesSpecifiques: { fraisMedicaux: 200_000, decesAccidentel: 100_000 },
      },
    ],
  },
  {
    code: PRODUITS_API_ORANGE.INCENDIE,
    libelle: "Forfait Incendie Habitation",
    ordre: 2,
    tarifs: [
      { libelleVariante: "500", prime: 500, capitalGaranti: 500_000, donneesSpecifiques: { incendie: 500_000 } },
      { libelleVariante: "1000", prime: 1_000, capitalGaranti: 1_000_000, donneesSpecifiques: { incendie: 1_000_000 } },
      // Durées au choix (2026-12-04) : voir partnerOrangeProducts.ts::dureeIncendieOrangeDeFormule.
      { libelleVariante: "500_6mois", prime: 1_500, capitalGaranti: 500_000, donneesSpecifiques: { incendie: 500_000 } },
      { libelleVariante: "1000_6mois", prime: 3_000, capitalGaranti: 1_000_000, donneesSpecifiques: { incendie: 1_000_000 } },
      { libelleVariante: "500_12mois", prime: 2_500, capitalGaranti: 500_000, donneesSpecifiques: { incendie: 500_000 } },
      { libelleVariante: "1000_12mois", prime: 5_000, capitalGaranti: 1_000_000, donneesSpecifiques: { incendie: 1_000_000 } },
    ],
  },
  {
    code: PRODUITS_API_ORANGE.VOYAGE,
    libelle: "Assurance Voyage",
    ordre: 3,
    tarifs: [250, 400, 600, 1_000].map((prime, index) => ({
      libelleVariante: String(prime),
      prime,
      capitalGaranti: GARANTIES_VOYAGE_ORANGE.decesAccidentelIpt[index],
      donneesSpecifiques: {
        fraisMedicaux: GARANTIES_VOYAGE_ORANGE.fraisMedicaux[index],
        decesAccidentelIpt: GARANTIES_VOYAGE_ORANGE.decesAccidentelIpt[index],
        ...(prime === 1_000
          ? {
              bagagesParKg: GARANTIES_VOYAGE_ORANGE.bagagesParKg,
              bagagesPoidsMaxKg: GARANTIES_VOYAGE_ORANGE.bagagesPoidsMaxKg,
            }
          : {}),
      },
    })),
  },
];

/**
 * Crée les produits et tarifs Orange absents. Par défaut (démarrage du serveur), ce qui existe déjà
 * n'est PAS écrasé (libellé, activation, tarifs), hormis les invariants : hors du public et sans
 * commission. `resynchroniser` (commande manuelle `seed:orange-api`) réapplique tout le catalogue ci-dessus.
 */
export async function seedProduitsOrange(prisma: PrismaClient, { resynchroniser = false } = {}) {
  for (const definition of PRODUITS) {
    const fiche = {
      libelle: definition.libelle,
      branche: "INCENDIE_ACCIDENT" as const,
      sousBranche: null,
      typePaiement: "WAVE" as const,
      actif: true,
      apiOnly: true,
      ordre: definition.ordre,
      // Aucune commission sur les produits Orange (décision du 2026-11-29).
      tauxCommission: 0,
      tauxCommissionApi: 0,
    };
    const produit = await prisma.produit.upsert({
      where: { code: definition.code },
      update: resynchroniser ? fiche : { apiOnly: true, sousBranche: null, tauxCommission: 0, tauxCommissionApi: 0 },
      create: { code: definition.code, ...fiche },
    });

    for (const tarif of definition.tarifs) {
      const valeurs = {
        prime: tarif.prime,
        capitalGaranti: tarif.capitalGaranti,
        commission: 0,
        donneesSpecifiques: tarif.donneesSpecifiques as Prisma.InputJsonValue,
        ...DECOMPOSITION_PRIMES_ORANGE[definition.code]?.[tarif.prime],
      };
      await prisma.tarifProduit.upsert({
        where: {
          produitId_libelleVariante: { produitId: produit.id, libelleVariante: tarif.libelleVariante },
        },
        update: resynchroniser ? valeurs : { commission: 0 },
        create: { produitId: produit.id, libelleVariante: tarif.libelleVariante, ...valeurs },
      });
    }
  }
  await reduirePlafondBagagesVoyage(prisma);
  await completerDecompositionPrimes(prisma);
}

/**
 * Mise à jour du 2026-12-03 : les tarifs Incendie et Voyage existants n'ont pas de décomposition de
 * prime. Ne remplit que les tarifs où les trois montants sont vides : une saisie existante est gardée.
 */
async function completerDecompositionPrimes(prisma: PrismaClient) {
  for (const [code, formules] of Object.entries(DECOMPOSITION_PRIMES_ORANGE)) {
    for (const [prime, decomposition] of Object.entries(formules)) {
      await prisma.tarifProduit.updateMany({
        where: { produit: { code }, prime: Number(prime), primeHT: null, fg: null, taxes: null },
        data: decomposition,
      });
    }
  }
}

/**
 * Mise à jour du 2026-12-01 : le démarrage n'écrase pas les tarifs existants, il faut donc ramener ici
 * le plafond bagages de 50 à 20 kg. Ne touche que la valeur 50 : un réglage différent est conservé.
 */
async function reduirePlafondBagagesVoyage(prisma: PrismaClient) {
  const tarifs = await prisma.tarifProduit.findMany({
    where: { produit: { code: PRODUITS_API_ORANGE.VOYAGE }, prime: 1_000 },
  });
  for (const tarif of tarifs) {
    const donnees = (tarif.donneesSpecifiques ?? {}) as Record<string, unknown>;
    if (donnees.bagagesPoidsMaxKg !== 50) continue;
    const { bagagesCapitalMax: _ancienPlafond, ...reste } = donnees;
    await prisma.tarifProduit.update({
      where: { id: tarif.id },
      data: {
        donneesSpecifiques: { ...reste, bagagesPoidsMaxKg: GARANTIES_VOYAGE_ORANGE.bagagesPoidsMaxKg } as Prisma.InputJsonValue,
      },
    });
  }
}
