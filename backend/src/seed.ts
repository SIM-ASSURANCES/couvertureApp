import { seedProduitsOrange } from "./services/seedProduitsOrange.js";
import { seedProduitsOcabs } from "./services/ocabs.js";
import { Prisma, PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { formuleRelaxAccidentsGenerale, type Classe, type CycleRelaxAccidentsGenerale } from "./services/relaxAccidentsGenerale.js";
import { resoudreOuCreerClient } from "./services/clients.js";
import { emettreFacture } from "./services/facture.js";
import { attribuerIdentifiantsEnAttente } from "./services/identifiantsPartenaires.js";
import { COMPOSITION_SANTE, FORMULES_SANTE, PRODUITS_SANTE, SOUS_BRANCHE_SANTE } from "./services/assurancesSante.js";
import { cycleDeSouscription } from "./services/periodiciteDommages.js";
import {
  ANCIEN_DECES_RAF_PAR_FORMULE,
  DECOMPOSITION_RAF_LIVREURS,
  DUREES_RAF,
  GARANTIES_RAF_PAR_FORMULE,
  MARQUEUR_DECOMPOSITION_RAF_LIVREURS,
  multiplicateurDureeRaf,
} from "./services/garantieDecesFraisMedicaux.js";
const prisma = new PrismaClient();

async function seedSuperAdmin() {
  const email = process.env.SUPER_ADMIN_EMAIL;
  const password = process.env.SUPER_ADMIN_PASSWORD;
  const nom = process.env.SUPER_ADMIN_NOM ?? "Super Admin";

  if (!email || !password) {
    console.log("[seed] SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD non définis — création du super admin ignorée.");
    return;
  }

  const existing = await prisma.admin.findUnique({ where: { email } });
  if (existing) {
    console.log(`[seed] Super admin ${email} existe déjà.`);
    return;
  }

  await prisma.admin.create({
    data: {
      nom,
      email,
      passwordHash: await bcrypt.hash(password, 10),
      role: "SUPER_ADMIN",
    },
  });

  console.log(`[seed] Super admin ${email} créé avec succès.`);
}

/**
 * Correction ponctuelle : le capital garanti Incendie était deux fois trop
 * faible (250 000/500 000 FCFA au lieu de 500 000/1 000 000 FCFA). Ne
 * corrige que les lignes encore sur l'ancienne valeur, pour ne jamais
 * écraser un ajustement manuel fait depuis via la page Paramètres.
 */
async function corrigerCapitalGarantiIncendie() {
  const corrections = [
    { prime: 1000, ancien: 250000, correct: 500000 },
    { prime: 2000, ancien: 500000, correct: 1000000 },
  ];

  for (const c of corrections) {
    const tarif = await prisma.tarifIncendie.findUnique({ where: { prime: c.prime } });
    if (tarif && tarif.capitalGaranti === c.ancien) {
      await prisma.tarifIncendie.update({
        where: { prime: c.prime },
        data: { capitalGaranti: c.correct },
      });
      console.log(`[seed] TarifIncendie prime=${c.prime} : capitalGaranti corrigé ${c.ancien} -> ${c.correct}.`);
    }

    const backfill = await prisma.souscriptionIncendie.updateMany({
      where: { montantPrime: c.prime, capitalGaranti: c.ancien },
      data: { capitalGaranti: c.correct },
    });
    if (backfill.count > 0) {
      console.log(
        `[seed] SouscriptionIncendie prime=${c.prime} : ${backfill.count} contrat(s) corrigé(s) (capitalGaranti).`
      );
    }
  }
}

/**
 * Correction ponctuelle : les taux de commission du catalogue IMF (COUPS
 * DURS, SECURECOLTE) étaient à 0 (valeur de départ à la création des
 * tarifs). Ne corrige que les lignes encore à 0, pour ne jamais écraser un
 * ajustement manuel fait depuis. SECURPRO/SECURSTOCK n'ont pas besoin de
 * cette correction : leur tauxCommission (20%) est le défaut de colonne,
 * déjà appliqué par Postgres à la création de la colonne.
 */
async function corrigerCommissionsImf() {
  const corrections = [
    { produitCode: "coupsdurs_classique", libelleVariante: "maladie", taux: 0.1 },
    { produitCode: "coupsdurs_classique", libelleVariante: "deces", taux: 0.1 },
    { produitCode: "coupsdurs_incapacite", libelleVariante: "plafond_500000", taux: 0.1 },
    { produitCode: "coupsdurs_incapacite", libelleVariante: "plafond_1000000", taux: 0.1 },
    { produitCode: "securecolte", libelleVariante: "pack", taux: 0.22 },
  ];
  for (const c of corrections) {
    const produit = await prisma.produit.findUnique({ where: { code: c.produitCode } });
    if (!produit) continue;
    const tarif = await prisma.tarifProduit.findFirst({
      where: { produitId: produit.id, libelleVariante: c.libelleVariante },
    });
    if (tarif && tarif.commission === 0) {
      await prisma.tarifProduit.update({ where: { id: tarif.id }, data: { commission: c.taux } });
      console.log(`[seed] TarifProduit ${c.produitCode}/${c.libelleVariante} : commission corrigée 0 -> ${c.taux}.`);
    }
  }
}

/**
 * Barèmes SECURPRO / SECURSTOCK (4 classes de risque chacun) et catalogue à
 * prix fixe COUPS DURS / SECURECOLTE, d'après le dossier TARIFS. Idempotent :
 * n'insère que ce qui manque, ne touche jamais aux valeurs déjà éditées via
 * les pages d'administration (upsert sur la clé métier, sans écraser à
 * chaque redémarrage un ajustement fait depuis).
 */
async function seedTarificationImf() {
  const securpro = [
    { classe: 1, limiteCapital: 50_000_000, tauxIncendie: 0.00072 },
    { classe: 2, limiteCapital: 40_000_000, tauxIncendie: 0.000864 },
    { classe: 3, limiteCapital: 30_000_000, tauxIncendie: 0.0010368 },
    { classe: 4, limiteCapital: 20_000_000, tauxIncendie: 0.00124416 },
  ];
  for (const b of securpro) {
    await prisma.baremeSecurpro.upsert({
      where: { classe: b.classe },
      update: {},
      create: b,
    });
  }

  const securstock = [
    { classe: 1, limiteCapital: 20_000_000, tauxDommageElectrique: 0.0014, tauxAutreCause: 0.001 },
    { classe: 2, limiteCapital: 15_000_000, tauxDommageElectrique: 0.0019, tauxAutreCause: 0.001 },
    { classe: 3, limiteCapital: 10_000_000, tauxDommageElectrique: 0.0024, tauxAutreCause: 0.0013 },
    { classe: 4, limiteCapital: 5_000_000, tauxDommageElectrique: 0.0034, tauxAutreCause: 0.0017 },
  ];
  for (const b of securstock) {
    await prisma.baremeSecurstock.upsert({
      where: { classe: b.classe },
      update: {},
      create: b,
    });
  }

  const paliersSecurecolte = [
    { seuil: "forte", pourcentageIndice: 0.75, montantIndemnite: 100_000 },
    { seuil: "moyenne", pourcentageIndice: 0.85, montantIndemnite: 50_000 },
    { seuil: "faible", pourcentageIndice: 0.95, montantIndemnite: 10_000 },
  ];
  for (const p of paliersSecurecolte) {
    const existant = await prisma.palierSecurecolte.findFirst({ where: { seuil: p.seuil } });
    if (!existant) await prisma.palierSecurecolte.create({ data: p });
  }

  // Catalogue à prix fixe : COUPS DURS (produit unique fusionné, garanties
  // combinables — voir calculerDevisImf) et SECURECOLTE (1 pack). Ces
  // produits ne dépendent d'aucune formule — de simples lignes TarifProduit,
  // comme pour Relax.
  //
  // NB : "coupsdurs_classique"/"coupsdurs_incapacite" (ci-dessous) sont les
  // anciens produits, avant la fusion en un seul écran de souscription —
  // conservés uniquement pour l'historique des polices déjà émises (sinistres,
  // bordereaux, contrats), plus jamais proposés à la souscription.
  const produits: {
    code: string;
    libelle: string;
    tarifs: { libelleVariante: string; prime: number; primeHT?: number; fg?: number; taxes?: number; capitalGaranti: number; commission: number }[];
  }[] = [
    {
      code: "coupsdurs",
      libelle: "Coups Durs",
      tarifs: [
        { libelleVariante: "maladie", prime: 14000, capitalGaranti: 500_000, commission: 0.1 },
        { libelleVariante: "deces", prime: 4000, capitalGaranti: 500_000, commission: 0.1 },
        { libelleVariante: "plafond_500000", prime: 4000, primeHT: 3229, fg: 1500, taxes: 271, capitalGaranti: 500_000, commission: 0.1 },
        { libelleVariante: "plafond_1000000", prime: 6000, primeHT: 5094, fg: 1500, taxes: 406, capitalGaranti: 1_000_000, commission: 0.1 },
      ],
    },
    {
      code: "coupsdurs_classique",
      libelle: "Coups Durs — Classique (ancien)",
      tarifs: [
        { libelleVariante: "maladie", prime: 14000, capitalGaranti: 500_000, commission: 0 },
        { libelleVariante: "deces", prime: 4000, capitalGaranti: 500_000, commission: 0 },
      ],
    },
    {
      code: "coupsdurs_incapacite",
      libelle: "Coups Durs — Incapacité temporaire de l'emprunteur (ancien)",
      tarifs: [
        { libelleVariante: "plafond_500000", prime: 4000, primeHT: 3229, fg: 1500, taxes: 271, capitalGaranti: 500_000, commission: 0 },
        { libelleVariante: "plafond_1000000", prime: 6000, primeHT: 5094, fg: 1500, taxes: 406, capitalGaranti: 1_000_000, commission: 0 },
      ],
    },
    {
      code: "securecolte",
      libelle: "SECURECOLTE",
      tarifs: [
        { libelleVariante: "pack", prime: 31300, capitalGaranti: 250_000, commission: 0 },
      ],
    },
    {
      // Cotation JEVEBARA (2026-09-22) : garantie Décès/IPT unique, capital et
      // prime fixes, pas de taxe (0%) — voir routes/imf.ts::calculerDevisImf.
      code: "deces",
      libelle: "Décès",
      tarifs: [
        { libelleVariante: "standard", prime: 3000, primeHT: 2400, fg: 600, taxes: 0, capitalGaranti: 400_000, commission: 0.2 },
      ],
    },
  ];

  for (const p of produits) {
    const produit = await prisma.produit.upsert({
      where: { code: p.code },
      update: {},
      create: { code: p.code, libelle: p.libelle, branche: "IMF", typePaiement: "FACTURE" },
    });
    for (const t of p.tarifs) {
      await prisma.tarifProduit.upsert({
        where: { produitId_libelleVariante: { produitId: produit.id, libelleVariante: t.libelleVariante } },
        update: {},
        create: { produitId: produit.id, ...t },
      });
    }
  }
}

/**
 * Tarifs RelaxMoto/RelaxAuto : deux formules par produit — "mensuel" (contrat
 * d'un mois, renouvelable au même prix) et "annuel" (contrat d'un an,
 * renouvelable au même prix) — le mensuel n'est jamais la prime annuelle
 * divisée, c'est un tarif indépendant (voir services/paiementWave.ts).
 * Valeurs de départ à ajuster depuis l'admin ; idempotent (upsert), ne touche
 * jamais un montant déjà édité en prod.
 */
async function seedTarificationRelax() {
  const produits: {
    code: string;
    libelle: string;
    capitalGaranti: number;
    tarifs: { libelleVariante: string; prime: number; commission: number }[];
  }[] = [
    {
      code: "relaxmoto",
      libelle: "RelaxMoto",
      capitalGaranti: 500_000,
      tarifs: [
        { libelleVariante: "annuel", prime: 25_000, commission: 0.1 },
        { libelleVariante: "mensuel", prime: 2_500, commission: 0.1 },
      ],
    },
    {
      code: "relaxauto",
      libelle: "RelaxAuto",
      capitalGaranti: 1_000_000,
      tarifs: [
        { libelleVariante: "annuel", prime: 25_000, commission: 0.1 },
        { libelleVariante: "mensuel", prime: 2_500, commission: 0.1 },
      ],
    },
  ];

  for (const p of produits) {
    const produit = await prisma.produit.upsert({
      where: { code: p.code },
      update: {},
      create: { code: p.code, libelle: p.libelle, branche: "RELAX", typePaiement: "WAVE" },
    });
    for (const t of p.tarifs) {
      await prisma.tarifProduit.upsert({
        where: { produitId_libelleVariante: { produitId: produit.id, libelleVariante: t.libelleVariante } },
        update: {},
        create: { produitId: produit.id, capitalGaranti: p.capitalGaranti, ...t },
      });
    }
  }
}

/**
 * Catalogue de la refonte Assurances Accidents/Dommages (sélecteur de
 * produit après scan d'un QR "sous-branche") : produits réellement tarifés
 * (RelaxAccidents Frais Médicaux, RelaxVoyage), rattachement de RelaxMoto à
 * la sous-branche Accidents, et lignes présentationnelles pour les produits
 * "Bientôt disponible" (Incendie — ponté vers le modèle historique —,
 * RelaxAccidents générique, SecurHome, SecurPro). Idempotent (upsert) :
 * tourne à chaque démarrage du conteneur, pas besoin de script manuel.
 */
async function seedCatalogueAssurancesAccidentsDommages() {
  // RelaxAccidents Frais Médicaux (remplace l'ancien produit Accident) —
  // capitaux garantis repris des lignes TarifAccident historiques si
  // présentes, pour ne jamais inventer une valeur.
  const raf = await prisma.produit.upsert({
    where: { code: "relaxaccidents_fraismedicaux" },
    update: {},
    create: {
      code: "relaxaccidents_fraismedicaux",
      libelle: "RelaxAccidents Frais Médicaux",
      branche: "INCENDIE_ACCIDENT",
      sousBranche: "ASSURANCES_ACCIDENTS",
      typePaiement: "WAVE",
      couleurQr: "#004b9c",
      ordre: 1,
    },
  });
  const tarifsAccidentHistoriques = await prisma.tarifAccident.findMany();
  for (const t of tarifsAccidentHistoriques) {
    await prisma.tarifProduit.upsert({
      where: { produitId_libelleVariante: { produitId: raf.id, libelleVariante: String(t.prime) } },
      update: {},
      create: {
        produitId: raf.id,
        libelleVariante: String(t.prime),
        prime: t.prime,
        primeHT: t.primeHT,
        fg: t.fg,
        taxes: t.taxes,
        capitalGaranti: t.capitalGaranti,
        commission: 0,
      },
    });
  }
  // Filet de sécurité si aucune ligne TarifAccident n'existe (base neuve) :
  // valeurs connues du catalogue (1000/500 FCFA).
  if (tarifsAccidentHistoriques.length === 0) {
    const filet = [
      { prime: 1000, capitalGaranti: 500_000 },
      { prime: 500, capitalGaranti: 250_000 },
    ];
    for (const f of filet) {
      await prisma.tarifProduit.upsert({
        where: { produitId_libelleVariante: { produitId: raf.id, libelleVariante: String(f.prime) } },
        update: {},
        create: { produitId: raf.id, libelleVariante: String(f.prime), prime: f.prime, capitalGaranti: f.capitalGaranti, commission: 0 },
      });
    }
  }

  // RelaxAccidents Frais Médicaux Livreurs/Taxis (2026-09-10) — produit
  // distinct, dédié aux livreurs et chauffeurs de taxi (que le produit
  // ci-dessus exclut explicitement). Mêmes tarifs et même option Décès :
  // les lignes TarifProduit sont recopiées à l'identique depuis le produit
  // ci-dessus (source de vérité, y compris si un admin en a édité les
  // montants). `update: {}` ensuite : les deux jeux de tarifs évoluent
  // indépendamment après la création (protège les éventuelles retouches).
  const rafLivreurs = await prisma.produit.upsert({
    where: { code: "relaxaccidents_fraismedicaux_livreurs" },
    update: {},
    create: {
      code: "relaxaccidents_fraismedicaux_livreurs",
      libelle: "RelaxAccidents Frais Médicaux Livreurs/MotoTaxis",
      branche: "INCENDIE_ACCIDENT",
      sousBranche: "ASSURANCES_ACCIDENTS",
      typePaiement: "WAVE",
      couleurQr: "#004b9c",
      ordre: 2,
    },
  });
  // Placé juste après le produit "grand public" dans le sélecteur : RelaxVoyage
  // recule d'un cran (ordre fixé à la création, un `update` ne le rattrape pas
  // sur une base déjà seedée — même raison que le bloc RelaxAuto plus bas).
  // `updateMany` (et non `update`) : ne lève pas si RelaxVoyage n'existe pas
  // encore (base neuve) — il est upserté quelques lignes plus bas avec ordre 3.
  await prisma.produit.updateMany({ where: { code: "relaxvoyage" }, data: { ordre: 3 } });
  // Formules de base seulement : les durées (« 1000_6m »…) ont leurs propres prix par produit
  // (voir creerDureesRaf), les recopier donnerait au produit Livreurs ceux du grand public.
  const rafTarifs = (await prisma.tarifProduit.findMany({ where: { produitId: raf.id } })).filter(
    (t) => !(t.libelleVariante ?? "").includes("_")
  );
  for (const t of rafTarifs) {
    await prisma.tarifProduit.upsert({
      where: {
        produitId_libelleVariante: { produitId: rafLivreurs.id, libelleVariante: t.libelleVariante ?? String(t.prime) },
      },
      update: {},
      create: {
        produitId: rafLivreurs.id,
        libelleVariante: t.libelleVariante ?? String(t.prime),
        prime: t.prime,
        primeHT: t.primeHT,
        fg: t.fg,
        taxes: t.taxes,
        capitalGaranti: t.capitalGaranti,
        commission: 0,
      },
    });
  }

  // RelaxVoyage — 4 formules (Décès/IPT en capitalGaranti, Frais de Santé +
  // Bagages en donneesSpecifiques).
  const voyage = await prisma.produit.upsert({
    where: { code: "relaxvoyage" },
    update: {},
    create: {
      code: "relaxvoyage",
      libelle: "RelaxVoyage",
      branche: "INCENDIE_ACCIDENT",
      sousBranche: "ASSURANCES_ACCIDENTS",
      typePaiement: "WAVE",
      couleurQr: "#004b9c",
      // 3 depuis l'ajout de RelaxAccidents Frais Médicaux Livreurs/Taxis (ordre 2).
      ordre: 3,
    },
  });
  const formulesVoyage = [
    { prime: 250, decesIpt: 100_000, fraisSante: 50_000, bagages: "Pas de garantie" },
    { prime: 400, decesIpt: 250_000, fraisSante: 100_000, bagages: "Pas de garantie" },
    { prime: 600, decesIpt: 500_000, fraisSante: 150_000, bagages: "Pas de garantie" },
    { prime: 1000, decesIpt: 1_000_000, fraisSante: 250_000, bagages: "2 500 FCFA / Kg" },
  ];
  for (const f of formulesVoyage) {
    await prisma.tarifProduit.upsert({
      where: { produitId_libelleVariante: { produitId: voyage.id, libelleVariante: String(f.prime) } },
      update: {},
      create: {
        produitId: voyage.id,
        libelleVariante: String(f.prime),
        prime: f.prime,
        capitalGaranti: f.decesIpt,
        commission: 0,
        donneesSpecifiques: { fraisSante: f.fraisSante, bagages: f.bagages },
      },
    });
  }

  // RelaxMoto/RelaxAuto rejoignent le sélecteur Accidents (branche RELAX
  // inchangée). `ordre` fixé explicitement pour RelaxAuto (contrairement à
  // RelaxMoto qui garde son défaut 0) car un `update` ne rattrape pas la
  // valeur `ordre` fixée à la création par seedTarificationRelax() sur les
  // bases déjà seedées — sans ça son rang dans le sélecteur serait indéfini
  // vis-à-vis des autres produits.
  await prisma.produit.update({ where: { code: "relaxmoto" }, data: { sousBranche: "ASSURANCES_ACCIDENTS" } });
  await prisma.produit.update({ where: { code: "relaxauto" }, data: { sousBranche: "ASSURANCES_ACCIDENTS", ordre: 4 } });

  // Incendie : ligne présentationnelle uniquement (flux réel = SouscriptionIncendie,
  // voir POST /public/souscriptions/incendie). `update` renomme le libellé
  // même sur une base déjà seedée. `sousBranche: null` (demande explicite,
  // 2026-09-20) : masque complètement ce produit historique de toute liste
  // scopée à une sous-branche (chooser public, catalogues filtrables,
  // "Produits actifs pour ce partenaire"…) — TOUTES ces requêtes filtrent
  // par `Produit.sousBranche`, donc ce seul champ suffit à le faire
  // disparaître partout sans toucher au flux réel de souscription (QR
  // dédiés qrIncendie1000Token/2000Token, non liés à cette table).
  const incendieProduit = await prisma.produit.upsert({
    where: { code: "incendie" },
    update: { libelle: "Incendie Habitation en Inclusion", sousBranche: null },
    create: {
      code: "incendie",
      libelle: "Incendie Habitation en Inclusion",
      branche: "INCENDIE_ACCIDENT",
      sousBranche: null,
      typePaiement: "FACTURE",
    },
  });
  // Ligne de présentation uniquement (affichage "à partir de 1000 FCFA" dans
  // le sélecteur) — la vraie formule (1000/2000) est déterminée dynamiquement
  // côté serveur à partir du montant d'achat, pas de cette table.
  await prisma.tarifProduit.upsert({
    where: { produitId_libelleVariante: { produitId: incendieProduit.id, libelleVariante: "1000" } },
    update: {},
    create: { produitId: incendieProduit.id, libelleVariante: "1000", prime: 1000, capitalGaranti: 500_000, commission: 0 },
  });

  // RelaxAccidents générale — activée au sélecteur. Passée à un tarif fixe
  // (refonte 2026-08-31, voir services/relaxAccidentsGenerale.ts) : 8
  // formules (4 classes × déclaré/non déclaré CNPS), seedées juste en dessous.
  // `update: { actif: true, ... }` (et non `update: {}`) car ce produit avait
  // été seedé comme placeholder `actif: false` en Phase 2 : sans ça, les
  // bases déjà seedées ne seraient jamais corrigées au redémarrage.
  const relaxAccidentsGenerale = await prisma.produit.upsert({
    where: { code: "relaxaccidents" },
    update: { actif: true, libelle: "RelaxAccidents" },
    create: {
      code: "relaxaccidents",
      libelle: "RelaxAccidents",
      branche: "INCENDIE_ACCIDENT",
      sousBranche: "ASSURANCES_ACCIDENTS",
      typePaiement: "WAVE",
      couleurQr: "#004b9c",
      ordre: 3,
      actif: true,
    },
  });
  // Tableaux de primes fournis par l'utilisateur (annuel 2026-08-31, mensuel
  // 2026-09-01 — la mensuelle n'est PAS l'annuelle divisée par 12, c'est un
  // barème indépendant, comme RelaxMoto/RelaxAuto). capitalGaranti = Décès
  // Accidentel = Invalidité Permanente Totale (identiques, voir
  // garantiesRelaxAccidentsGenerale), 1 000 000 pour les classes 1-2, 500 000
  // pour les classes 3-4 — inchangé quelle que soit la périodicité.
  type PrixParClasse = Record<Classe, { ttc: number; taxes: number; accessoiresHT: number; primeHT: number }>;
  const PRIX_RELAXACCIDENTS_GENERALE: Record<CycleRelaxAccidentsGenerale, Record<"non_declare" | "declare", PrixParClasse>> = {
    annuel: {
      non_declare: {
        1: { ttc: 16_500, taxes: 1_115, accessoiresHT: 2_500, primeHT: 12_885 },
        2: { ttc: 19_000, taxes: 1_284, accessoiresHT: 2_500, primeHT: 15_216 },
        // Mise à jour 2026-09-01 : 23 500 (au lieu de 25 000) — taxes/primeHT
        // recalculés au même taux que les autres lignes (taxes = TTC × 6,76 %,
        // vérifié exact sur les 16 lignes existantes).
        3: { ttc: 23_500, taxes: 1_589, accessoiresHT: 2_500, primeHT: 19_411 },
        4: { ttc: 28_500, taxes: 1_927, accessoiresHT: 2_500, primeHT: 24_073 },
      },
      declare: {
        1: { ttc: 14_000, taxes: 946, accessoiresHT: 2_500, primeHT: 10_554 },
        2: { ttc: 14_500, taxes: 980, accessoiresHT: 2_500, primeHT: 11_020 },
        3: { ttc: 15_000, taxes: 1_014, accessoiresHT: 2_500, primeHT: 11_486 },
        4: { ttc: 17_500, taxes: 1_183, accessoiresHT: 2_500, primeHT: 13_817 },
      },
    },
    // Libellés confirmés avec l'utilisateur : ses deux tableaux mensuels
    // étaient fournis avec les statuts CNPS inversés par rapport à l'annuel
    // (le tableau "déclaré" correspondait exactement à l'annuel "non déclaré"
    // ÷ 10, et vice versa) — corrigés ici pour rester cohérents (déclaré
    // moins cher que non déclaré, comme en annuel).
    mensuel: {
      declare: {
        1: { ttc: 1_400, taxes: 95, accessoiresHT: 250, primeHT: 1_055 },
        2: { ttc: 1_450, taxes: 98, accessoiresHT: 250, primeHT: 1_102 },
        3: { ttc: 1_500, taxes: 101, accessoiresHT: 250, primeHT: 1_149 },
        4: { ttc: 1_750, taxes: 118, accessoiresHT: 250, primeHT: 1_382 },
      },
      non_declare: {
        1: { ttc: 1_650, taxes: 112, accessoiresHT: 250, primeHT: 1_288 },
        2: { ttc: 1_900, taxes: 128, accessoiresHT: 250, primeHT: 1_522 },
        // Mise à jour 2026-09-01 : 2 350 (au lieu de 2 500) — voir la même
        // note que ci-dessus (annuel classe 3 non déclaré).
        3: { ttc: 2_350, taxes: 159, accessoiresHT: 250, primeHT: 1_941 },
        4: { ttc: 2_850, taxes: 193, accessoiresHT: 250, primeHT: 2_407 },
      },
    },
  };
  const libellesValides = new Set<string>();
  for (const cycle of ["annuel", "mensuel"] as const) {
    for (const cnpsDeclare of [false, true]) {
      for (const classe of [1, 2, 3, 4] as const) {
        const prix = PRIX_RELAXACCIDENTS_GENERALE[cycle][cnpsDeclare ? "declare" : "non_declare"][classe];
        const libelleVariante = formuleRelaxAccidentsGenerale(classe, cnpsDeclare, cycle);
        libellesValides.add(libelleVariante);
        await prisma.tarifProduit.upsert({
          where: { produitId_libelleVariante: { produitId: relaxAccidentsGenerale.id, libelleVariante } },
          update: {},
          create: {
            produitId: relaxAccidentsGenerale.id,
            libelleVariante,
            prime: prix.ttc,
            primeHT: prix.primeHT,
            taxes: prix.taxes,
            fg: prix.accessoiresHT,
            capitalGaranti: classe <= 2 ? 1_000_000 : 500_000,
            commission: 0,
          },
        });
      }
    }
  }
  // Nettoie les anciennes formules "classe_statut" (sans périodicité, avant
  // l'introduction du choix annuel/mensuel) — remplacées par les 16 lignes
  // ci-dessus, jamais référencées ailleurs (Souscription fige son propre
  // montantPrime/capitalGaranti, indépendamment de cette table).
  await prisma.tarifProduit.deleteMany({
    where: { produitId: relaxAccidentsGenerale.id, libelleVariante: { notIn: [...libellesValides] } },
  });
  // Correction ponctuelle de prix demandée par l'utilisateur (2026-09-01,
  // classe 3 / non déclaré CNPS : 25 000 → 23 500 annuel, 2 500 → 2 350
  // mensuel) — contrairement à la boucle ci-dessus (`update: {}`, qui ne
  // touche jamais un tarif déjà en base pour ne jamais écraser une
  // modification faite depuis l'admin), on force ICI la mise à jour de ces
  // deux lignes précises pour que la baisse de prime s'applique aussi aux
  // bases déjà seedées (sur une base neuve, la boucle ci-dessus les a déjà
  // créées avec les bonnes valeurs — ce bloc est alors un no-op).
  for (const cycle of ["annuel", "mensuel"] as const) {
    const prix = PRIX_RELAXACCIDENTS_GENERALE[cycle].non_declare[3];
    await prisma.tarifProduit.updateMany({
      where: { produitId: relaxAccidentsGenerale.id, libelleVariante: formuleRelaxAccidentsGenerale(3, false, cycle) },
      data: { prime: prix.ttc, primeHT: prix.primeHT, taxes: prix.taxes, fg: prix.accessoiresHT },
    });
  }

  // SecurHome+ et SecurPro (Assurances Dommages) — mécanisme de prime livré
  // (services/securhomeDommages.ts, et routes/public.ts qui réutilise
  // calculerSecurpro déjà utilisé côté IMF). `update: { actif: true, ... }`
  // (et non `update: {}`) pour corriger les bases déjà seedées avec ces
  // produits encore en placeholder `actif:false`, comme fait pour relaxaccidents.
  const produitsDommagesActives = [
    { code: "securhome_dommages", libelle: "SecurHome+", ordre: 1 },
    { code: "securpro_dommages", libelle: "SecurPro", ordre: 2 },
    // SecurMoto (2026-09-17) — assurance dommages moto, prime calculée
    // dynamiquement à partir de la valeur déclarée (services/securMoto.ts),
    // même mécanisme que SecurHome+/SecurPro.
    { code: "securmoto", libelle: "SecurMoto", ordre: 3 },
  ];
  for (const p of produitsDommagesActives) {
    await prisma.produit.upsert({
      where: { code: p.code },
      update: { actif: true, libelle: p.libelle, ordre: p.ordre },
      create: {
        code: p.code,
        libelle: p.libelle,
        branche: "INCENDIE_ACCIDENT",
        sousBranche: "ASSURANCES_DOMMAGES",
        typePaiement: "WAVE",
        ordre: p.ordre,
        actif: true,
      },
    });
  }

  // SecurHome (2026-09-03) — nouveau produit Assurances Dommages, distinct de
  // SecurHome+ : ne couvre que l'incendie, tarif FIXE selon le nombre de
  // pièces de la maison (1 à 5), pas de devis calculé. Le souscripteur
  // précise aussi s'il est locataire ou propriétaire (champ générique
  // `statutOccupation`, déjà utilisé par SecurHome+/SecurPro).
  const securhome = await prisma.produit.upsert({
    where: { code: "securhome" },
    update: { actif: true, libelle: "SecurHome" },
    create: {
      code: "securhome",
      libelle: "SecurHome",
      branche: "INCENDIE_ACCIDENT",
      sousBranche: "ASSURANCES_DOMMAGES",
      typePaiement: "WAVE",
      ordre: 0,
      actif: true,
    },
  });
  // Tableau de primes fourni par l'utilisateur (2026-09-03) — Capital garanti
  // = 1 333 500 FCFA × nombre de pièces. Accessoires fixés à 2 500 FCFA quel
  // que soit le nombre de pièces.
  const PRIX_SECURHOME: Record<1 | 2 | 3 | 4 | 5, { ttc: number; taxes: number; primeHT: number }> = {
    1: { ttc: 4_913, taxes: 546, primeHT: 1_867 },
    2: { ttc: 7_013, taxes: 779, primeHT: 3_734 },
    // TTC corrigé à 9 114 (l'utilisateur avait indiqué 9 113) : seule valeur
    // cohérente avec Prime HT (5 601) + Accessoires (2 500) + Taxes (1 013)
    // = 9 114, et avec le taux de taxes (TTC × 1/9) vérifié exact sur les
    // 4 autres lignes.
    3: { ttc: 9_114, taxes: 1_013, primeHT: 5_601 },
    4: { ttc: 11_214, taxes: 1_246, primeHT: 7_468 },
    5: { ttc: 13_314, taxes: 1_479, primeHT: 9_335 },
  };
  for (const nombrePieces of [1, 2, 3, 4, 5] as const) {
    const prix = PRIX_SECURHOME[nombrePieces];
    await prisma.tarifProduit.upsert({
      where: { produitId_libelleVariante: { produitId: securhome.id, libelleVariante: String(nombrePieces) } },
      update: {},
      create: {
        produitId: securhome.id,
        libelleVariante: String(nombrePieces),
        prime: prix.ttc,
        primeHT: prix.primeHT,
        taxes: prix.taxes,
        fg: 2_500,
        capitalGaranti: 1_333_500 * nombrePieces,
        commission: 0,
      },
    });
  }

  // Assurances Santé (2026-10-08) — Solo, Duo et Famille, tarif FIXE par
  // formule (taux de prise en charge 70 % ou 80 %), voir
  // services/assurancesSante.ts. `update: {}` partout : un libellé, un statut
  // ou un prix modifié ensuite par l'admin n'est jamais écrasé au redémarrage.
  // Taux de commission posé à 0 à la création : sans cela le défaut de 20 %
  // (services/commission.ts) s'appliquerait à des primes de plusieurs
  // centaines de milliers de francs sans avoir été décidé.
  for (const code of PRODUITS_SANTE) {
    const composition = COMPOSITION_SANTE[code];
    const produit = await prisma.produit.upsert({
      where: { code },
      update: {},
      create: {
        code,
        libelle: composition.libelleProduit,
        branche: "INCENDIE_ACCIDENT",
        sousBranche: SOUS_BRANCHE_SANTE,
        typePaiement: "WAVE",
        ordre: composition.ordre,
        actif: true,
        tauxCommission: 0,
      },
    });
    for (const formule of FORMULES_SANTE[code]) {
      await prisma.tarifProduit.upsert({
        where: { produitId_libelleVariante: { produitId: produit.id, libelleVariante: formule.cle } },
        update: {},
        create: {
          produitId: produit.id,
          libelleVariante: formule.cle,
          prime: formule.prime,
          // Pas de capital en santé : la garantie est un taux de prise en charge.
          capitalGaranti: 0,
          commission: 0,
          donneesSpecifiques: { tauxPriseEnCharge: formule.tauxPriseEnCharge },
        },
      });
    }
  }

  console.log("[seed] Catalogue Assurances Accidents/Dommages/Santé synchronisé.");
}

/**
 * Taux de commission « 20 % de la prime nette » (2026-09) : pose
 * `Produit.tauxCommission = 0,20` sur les produits Accidents du modèle
 * générique quand il est encore null (ne touche jamais une valeur déjà
 * fixée par un admin), et remonte `Parametre.tauxCommissionAccident` de
 * l'ancien défaut 0,15 à 0,20 (idem, seulement si personne ne l'a changé).
 * Voir services/commission.ts.
 */
async function seedTauxCommissionAccidents() {
  const CODES_ACCIDENTS_GENERIQUE = [
    "relaxmoto",
    "relaxauto",
    "relaxaccidents_fraismedicaux",
    "relaxaccidents_fraismedicaux_livreurs",
    "relaxvoyage",
    "relaxaccidents",
  ];
  const maj = await prisma.produit.updateMany({
    where: { code: { in: CODES_ACCIDENTS_GENERIQUE }, tauxCommission: null },
    data: { tauxCommission: 0.2 },
  });
  if (maj.count > 0) console.log(`[seed] tauxCommission 0,20 posé sur ${maj.count} produit(s) Accidents.`);

  // Remonte les taux Incendie/Accident restés à l'ancien défaut 0,15 vers
  // 0,20 (ne touche jamais une valeur déjà réglée à autre chose par un admin).
  const majAcc = await prisma.parametre.updateMany({
    where: { id: 1, tauxCommissionAccident: 0.15 },
    data: { tauxCommissionAccident: 0.2 },
  });
  if (majAcc.count > 0) console.log("[seed] Parametre.tauxCommissionAccident 0,15 -> 0,20.");
  const majInc = await prisma.parametre.updateMany({
    where: { id: 1, tauxCommissionIncendie: 0.15 },
    data: { tauxCommissionIncendie: 0.2 },
  });
  if (majInc.count > 0) console.log("[seed] Parametre.tauxCommissionIncendie 0,15 -> 0,20.");
}

/**
 * Correction ponctuelle : RelaxVoyage ne couvre que le trajet déclaré (24h),
 * jamais 3 mois — corrigé côté confirmation de paiement par le commit
 * 0f81b21 (2026-08-27, voir services/paiementWave.ts::confirmerEcheance),
 * mais les souscriptions confirmées avant cette date ont gardé leur échéance
 * à 3 mois en base, jamais recalculée automatiquement. Ne touche que les
 * lignes dont l'écart dateFin - dateDebut n'est pas déjà ~24h, pour ne
 * jamais écraser un ajustement manuel légitime.
 */
async function corrigerEcheanceRelaxVoyage() {
  const produit = await prisma.produit.findUnique({ where: { code: "relaxvoyage" } });
  if (!produit) return;

  const DUREE_ATTENDUE_H = 24;
  const TOLERANCE_H = 1;

  const rows = await prisma.souscription.findMany({
    where: { produitId: produit.id, waveStatut: "confirme", dateDebut: { not: null }, dateFin: { not: null } },
    select: { id: true, dateDebut: true, dateFin: true },
  });

  let corrections = 0;
  for (const s of rows) {
    const ecartH = (s.dateFin!.getTime() - s.dateDebut!.getTime()) / (1000 * 60 * 60);
    if (Math.abs(ecartH - DUREE_ATTENDUE_H) <= TOLERANCE_H) continue;
    const dateFin = new Date(s.dateDebut!);
    dateFin.setHours(dateFin.getHours() + DUREE_ATTENDUE_H);
    await prisma.souscription.update({ where: { id: s.id }, data: { dateFin } });
    corrections++;
  }
  if (corrections > 0) {
    console.log(`[seed] RelaxVoyage : ${corrections} souscription(s) corrigée(s) (échéance ramenée à 24h).`);
  }
}

/**
 * Correction ponctuelle : SecurPro, SecurHome, SecurHome+ et SecurMoto
 * (Assurances Dommages) sont des contrats annuels
 * (12 mois), mais les souscriptions confirmées avant la correction de
 * services/paiementWave.ts::dureeFormuleMois ont reçu la durée par défaut de
 * 3 mois. Remet leur échéance à dateDebut + 12 mois.
 *
 * Idempotent : une fois corrigée, l'écart dépasse le seuil et la ligne n'est
 * plus reprise. Ne touche que les contrats jamais renouvelés (nombrePaiements
 * ≤ 1) — un contrat déjà renouvelé à 3 mois a une échéance cumulée que seul un
 * humain peut trancher ; il est seulement signalé dans les logs.
 */
async function corrigerEcheanceSecurpro() {
  // SecurPro, puis SecurHome, SecurHome+ et SecurMoto (même décision, 2026-10-09).
  const produits = await prisma.produit.findMany({
    where: { code: { in: ["securpro_dommages", "securhome", "securhome_dommages", "securmoto"] } },
    select: { id: true },
  });
  if (produits.length === 0) return;

  const SEUIL_JOURS = 200; // 3 mois ≈ 90 j, 12 mois ≈ 365 j
  const rows = await prisma.souscription.findMany({
    where: { produitId: { in: produits.map((p) => p.id) }, waveStatut: "confirme", dateDebut: { not: null }, dateFin: { not: null } },
    select: { id: true, dateDebut: true, dateFin: true, nombrePaiements: true, statut: true, donneesSpecifiques: true },
  });

  let corrections = 0;
  let renouveleesIgnorees = 0;
  for (const s of rows) {
    // Prime mensuelle (choix du souscripteur depuis le 2026-10-16) : le contrat
    // dure 1 mois PAR CONSTRUCTION — jamais un contrat annuel mal daté.
    if (cycleDeSouscription(s.donneesSpecifiques) === "mensuel") continue;
    const ecartJours = (s.dateFin!.getTime() - s.dateDebut!.getTime()) / (1000 * 60 * 60 * 24);
    if (ecartJours >= SEUIL_JOURS) continue;
    if ((s.nombrePaiements ?? 1) > 1) {
      renouveleesIgnorees++;
      continue;
    }
    const dateFin = new Date(s.dateDebut!);
    dateFin.setMonth(dateFin.getMonth() + 12);
    await prisma.souscription.update({
      where: { id: s.id },
      // Un contrat marqué « expiré » à tort (3 mois écoulés) redevient actif s'il court encore.
      data: { dateFin, ...(s.statut === "expire" && dateFin > new Date() ? { statut: "complet" as const } : {}) },
    });
    corrections++;
  }
  if (corrections > 0) {
    console.log(`[seed] Dommages (SecurPro/SecurHome/SecurHome+/SecurMoto) : ${corrections} souscription(s) corrigée(s) (échéance portée à 12 mois).`);
  }
  if (renouveleesIgnorees > 0) {
    console.log(`[seed] Dommages : ${renouveleesIgnorees} souscription(s) déjà renouvelée(s) à 3 mois — à examiner manuellement.`);
  }
}

/**
 * Rattache ponctuellement toutes les données de l'ancienne branche « Assurances
 * IMF » historique (zones/agences/agents/simulations/souscriptions/sinistres/
 * bordereaux avec `imfId` encore null) à l'institution RCMEC une fois que
 * celle-ci a été créée côté admin (Gérer les IMF → Nouvelle IMF, avec les
 * vraies coordonnées du responsable — ce script ne les invente pas). Tant que
 * cette IMF n'existe pas encore, ne fait rien.
 *
 * Rattachement (UPDATE du imfId), PAS une copie : plusieurs champs de ces
 * modèles sont uniques dans toute la base (AgentImf.email, SouscriptionImf.
 * numeroPolice, SinistreImf.numeroSinistre, BordereauImf.numero) — dupliquer
 * les lignes échouerait sur ces contraintes. Un rattachement préserve aussi
 * automatiquement toutes les relations internes (zoneId, agenceId, agentId…)
 * sans aucun remappage d'identifiants.
 *
 * Idempotent : une fois `imfId` renseigné, ces lignes ne sont plus jamais
 * reprises par les `where: { imfId: null }` ci-dessous.
 */
async function rattacherHistoriqueImfVersRcmec() {
  const candidats = await prisma.imf.findMany({ where: { nom: { contains: "RCMEC", mode: "insensitive" } } });
  if (candidats.length === 0) {
    // Diagnostic explicite (plutôt qu'un no-op silencieux) : si une IMF existe
    // déjà mais sous un nom qui ne contient pas "RCMEC" (faute de frappe,
    // variante d'orthographe...), ce log le révèle immédiatement sans avoir à
    // interroger la base à la main.
    const toutes = await prisma.imf.findMany({ select: { nom: true } });
    console.log(
      toutes.length === 0
        ? `[seed] Rattachement IMF historique → RCMEC : aucune IMF créée pour l'instant, rien à faire.`
        : `[seed] Rattachement IMF historique → RCMEC : aucune IMF ne correspond à "RCMEC" parmi les ${toutes.length} existante(s) : ${toutes.map((i) => i.nom).join(", ")}.`
    );
    return;
  }
  if (candidats.length > 1) {
    console.warn(
      `[seed] Plusieurs IMF correspondent à "RCMEC" (${candidats.map((i) => i.nom).join(", ")}) — rattachement ignoré, à faire manuellement.`
    );
    return;
  }
  const rcmecId = candidats[0].id;

  const [zones, agences, agents, simulations, souscriptions, sinistres, bordereaux] = await Promise.all([
    prisma.zoneImf.updateMany({ where: { imfId: null }, data: { imfId: rcmecId } }),
    prisma.agenceImf.updateMany({ where: { imfId: null }, data: { imfId: rcmecId } }),
    prisma.agentImf.updateMany({ where: { imfId: null }, data: { imfId: rcmecId } }),
    prisma.simulationImf.updateMany({ where: { imfId: null }, data: { imfId: rcmecId } }),
    prisma.souscriptionImf.updateMany({ where: { imfId: null }, data: { imfId: rcmecId } }),
    prisma.sinistreImf.updateMany({ where: { imfId: null }, data: { imfId: rcmecId } }),
    prisma.bordereauImf.updateMany({ where: { imfId: null }, data: { imfId: rcmecId } }),
  ]);

  const total = zones.count + agences.count + agents.count + simulations.count + souscriptions.count + sinistres.count + bordereaux.count;
  if (total > 0) {
    console.log(
      `[seed] Historique IMF rattaché à RCMEC (${candidats[0].nom}) : ` +
        `${zones.count} zone(s), ${agences.count} agence(s), ${agents.count} agent(s), ` +
        `${simulations.count} simulation(s), ${souscriptions.count} souscription(s), ` +
        `${sinistres.count} sinistre(s), ${bordereaux.count} bordereau(x).`
    );
  }
}

/**
 * Correction ponctuelle : renomme "RelaxAccidents Frais Médicaux
 * Livreurs/Taxis" en "...Livreurs/MotoTaxis" (2026-09-17) — ne touche que
 * les bases déjà seedées avec l'ancien libellé, pour ne jamais écraser un
 * renommage manuel fait depuis via l'admin.
 */
async function corrigerLibelleRafLivreurs() {
  const r = await prisma.produit.updateMany({
    where: { code: "relaxaccidents_fraismedicaux_livreurs", libelle: "RelaxAccidents Frais Médicaux Livreurs/Taxis" },
    data: { libelle: "RelaxAccidents Frais Médicaux Livreurs/MotoTaxis" },
  });
  if (r.count > 0) {
    console.log("[seed] Produit relaxaccidents_fraismedicaux_livreurs : libellé renommé en Livreurs/MotoTaxis.");
  }
}

/**
 * Migration ponctuelle (2026-10-30) : garanties des deux produits RelaxAccidents Frais Médicaux
 * (grand public et Livreurs/MotoTaxis) par formule — voir services/garantieDecesFraisMedicaux.ts.
 *   1 000 FCFA : frais médicaux 200 000 · Décès 100 000 (posé à 50 000 le 2026-10-30, relevé le 2026-11-09)
 *     500 FCFA : frais médicaux  75 000 · Décès  50 000 (posé à 25 000 le 2026-10-30, relevé le 2026-11-09)
 * Pose `capitalGaranti` (plafond de frais médicaux) et `donneesSpecifiques.capitalDeces`.
 *
 * Une seule fois par ligne : seules sont reprises les lignes dont `donneesSpecifiques` est encore
 * vide (c'est le marqueur de la migration). Ensuite un admin peut modifier `capitalGaranti` dans
 * l'écran des tarifs sans que le prochain démarrage ne l'écrase. Ne touche jamais les
 * souscriptions déjà enregistrées : leur capital est figé sur la souscription.
 */
async function appliquerGarantiesRafParFormule() {
  const produits = await prisma.produit.findMany({
    where: { code: { in: ["relaxaccidents_fraismedicaux", "relaxaccidents_fraismedicaux_livreurs"] } },
    select: { id: true, code: true },
  });
  let lignes = 0;
  for (const produit of produits) {
    const tarifs = await prisma.tarifProduit.findMany({ where: { produitId: produit.id } });
    for (const t of tarifs) {
      const garanties = GARANTIES_RAF_PAR_FORMULE[t.libelleVariante ?? ""];
      if (!garanties || t.donneesSpecifiques != null) continue;
      await prisma.tarifProduit.update({
        where: { id: t.id },
        data: { capitalGaranti: garanties.fraisMedicaux, donneesSpecifiques: { capitalDeces: garanties.deces } },
      });
      lignes++;
    }
  }
  if (lignes > 0) {
    console.log(`[seed] RelaxAccidents Frais Médicaux : garanties Décès/frais médicaux posées sur ${lignes} formule(s).`);
  }
}

/**
 * Migration ponctuelle (2026-11-09) : relève le capital Décès des deux produits RelaxAccidents
 * Frais Médicaux, posé à 50 000 (formule 1 000 F) et 25 000 (formule 500 F) par
 * appliquerGarantiesRafParFormule le 2026-10-30 → 100 000 et 50 000.
 *
 * Seules sont reprises les lignes encore EXACTEMENT à l'ancienne valeur de leur formule : une
 * ligne qu'un admin a modifiée entre-temps n'est jamais écrasée, et une base neuve (déjà posée
 * aux nouvelles valeurs) n'est pas touchée — d'où le garde par formule (50 000 est l'ancien
 * capital de la formule 1 000 F mais le nouveau de la formule 500 F). Les souscriptions déjà
 * enregistrées gardent le capital figé à leur vente.
 */
/**
 * RelaxAccidents Frais Médicaux (2026-12-10) : une ligne de barème par durée proposée (voir
 * DUREES_RAF — grand public 6 et 12 mois, Livreurs/MotoTaxis 2 à 12 mois), recopiée depuis chaque
 * formule de base (« 1000 », « 500 ») — prime, prime nette, accessoires, taxes et commission ×
 * multiplicateur de la durée ; mêmes garanties. Création seulement : un admin peut ensuite modifier
 * ces lignes dans l'écran des tarifs sans qu'un redémarrage les écrase.
 */
async function creerDureesRaf() {
  let lignes = 0;
  for (const [code, durees] of Object.entries(DUREES_RAF)) {
  const produit = await prisma.produit.findUnique({ where: { code }, select: { id: true } });
  if (!produit) continue;
  const bases = await prisma.tarifProduit.findMany({ where: { produitId: produit.id, libelleVariante: { in: ["1000", "500"] } } });
  for (const base of bases) {
    for (const { mois, multiplicateur: m } of durees) {
      if (m === 1) continue;
      const libelleVariante = `${base.libelleVariante}_${mois}m`;
      const existe = await prisma.tarifProduit.findUnique({
        where: { produitId_libelleVariante: { produitId: produit.id, libelleVariante } },
        select: { id: true },
      });
      if (existe) continue;
      const fois = (v: number | null) => (v == null ? null : Math.round(v * m * 100) / 100);
      await prisma.tarifProduit.create({
        data: {
          produitId: produit.id,
          libelleVariante,
          prime: base.prime * m,
          primeHT: fois(base.primeHT),
          fg: fois(base.fg),
          taxes: fois(base.taxes),
          commission: fois(base.commission) ?? 0,
          capitalGaranti: base.capitalGaranti,
          donneesSpecifiques: { ...((base.donneesSpecifiques ?? {}) as object), dureeMois: mois },
        },
      });
      lignes++;
    }
  }
  }
  if (lignes > 0) console.log(`[seed] RelaxAccidents Frais Médicaux : ${lignes} formule(s) de durée créée(s).`);
}

/**
 * Migration ponctuelle (2026-12-10) : prime nette / accessoires / taxes de chaque ligne de barème
 * RelaxAccidents Frais Médicaux Livreurs/MotoTaxis selon DECOMPOSITION_RAF_LIVREURS × multiplicateur
 * de la durée. Une fois appliquée, la ligne porte `donneesSpecifiques.decomposition` et n'est plus
 * jamais retouchée (un admin peut la modifier ensuite dans l'écran des tarifs). Une ligne dont la
 * prime ne correspond plus au calcul (modifiée par un admin) est laissée telle quelle.
 */
async function appliquerDecompositionRafLivreurs() {
  const produit = await prisma.produit.findUnique({ where: { code: "relaxaccidents_fraismedicaux_livreurs" }, select: { id: true } });
  if (!produit) return;
  const tarifs = await prisma.tarifProduit.findMany({ where: { produitId: produit.id } });
  let lignes = 0;
  for (const t of tarifs) {
    const donnees = (t.donneesSpecifiques ?? {}) as Record<string, unknown>;
    if (donnees.decomposition) continue;
    const base = DECOMPOSITION_RAF_LIVREURS[(t.libelleVariante ?? "").split("_")[0]];
    if (!base) continue;
    const m = multiplicateurDureeRaf("relaxaccidents_fraismedicaux_livreurs", donnees.dureeMois ?? 1);
    if (t.prime !== base.prime * m) {
      console.warn(`[seed] RAF Livreurs ${t.libelleVariante} : prime ${t.prime} ≠ ${base.prime * m}, décomposition non appliquée.`);
      continue;
    }
    await prisma.tarifProduit.update({
      where: { id: t.id },
      data: {
        primeHT: base.primeHT * m,
        fg: base.fg * m,
        taxes: base.taxes * m,
        donneesSpecifiques: { ...donnees, decomposition: MARQUEUR_DECOMPOSITION_RAF_LIVREURS } as Prisma.InputJsonObject,
      },
    });
    lignes++;
  }
  if (lignes > 0) console.log(`[seed] RAF Livreurs/MotoTaxis : décomposition de la prime appliquée à ${lignes} formule(s).`);
}

async function releverCapitalDecesRaf() {
  const produits = await prisma.produit.findMany({
    where: { code: { in: ["relaxaccidents_fraismedicaux", "relaxaccidents_fraismedicaux_livreurs"] } },
    select: { id: true },
  });
  let lignes = 0;
  for (const produit of produits) {
    const tarifs = await prisma.tarifProduit.findMany({ where: { produitId: produit.id } });
    for (const t of tarifs) {
      const formule = t.libelleVariante ?? "";
      const ancien = ANCIEN_DECES_RAF_PAR_FORMULE[formule];
      const nouveau = GARANTIES_RAF_PAR_FORMULE[formule]?.deces;
      const donnees = t.donneesSpecifiques as { capitalDeces?: unknown } | null;
      if (ancien == null || nouveau == null || donnees?.capitalDeces !== ancien) continue;
      await prisma.tarifProduit.update({
        where: { id: t.id },
        data: { donneesSpecifiques: { ...(donnees as object), capitalDeces: nouveau } },
      });
      lignes++;
    }
  }
  if (lignes > 0) {
    console.log(`[seed] RelaxAccidents Frais Médicaux : capital Décès relevé sur ${lignes} formule(s).`);
  }
}

/**
 * Partenaire virtuel "Souscription directe" + son QR unique — point d'entrée
 * public de l'app mobile permettant de souscrire à un produit Assurances
 * Accidents/Dommages sans intermédiaire humain (voir AppMobile.tsx côté
 * frontend). Réutilise tel quel le mécanisme de QR unique par partenaire
 * (produitId ET sousBranche null → réponse "chooser-branche", voir GET
 * /qr/:token dans routes/public.ts) : ce partenaire n'a simplement jamais
 * d'agent humain derrière lui (pas d'email de connexion réel, pas de
 * commission versée). Identifié par un email sentinelle (unique) pour rester
 * idempotent d'un redémarrage à l'autre ; le token du QR est fixe et
 * volontairement lisible, embarqué en dur côté app mobile — voir
 * frontend/.env.mobile (VITE_DIRECT_QR_TOKEN), qui DOIT rester synchronisé
 * avec la constante ci-dessous.
 */
const EMAIL_PARTENAIRE_DIRECT = "souscription-directe@simassurances.internal";
export const TOKEN_QR_DIRECT = "app-mobile-direct";
// Affiché tel quel côté client ("via {nomCommerce}", voir Souscription.tsx)
// — volontairement court, "Souscription directe (app mobile)" y était
// redondant avec le contexte (l'app mobile elle-même).
const NOM_COMMERCE_PARTENAIRE_DIRECT = "SIM Assurances";

async function seedPartenaireSouscriptionDirecte() {
  const partenaire = await prisma.partenaire.upsert({
    where: { email: EMAIL_PARTENAIRE_DIRECT },
    // `update` (pas seulement `create`) pour que renommer la constante
    // ci-dessus corrige aussi une base déjà seedée, pas uniquement une
    // nouvelle installation.
    update: { nomCommerce: NOM_COMMERCE_PARTENAIRE_DIRECT },
    create: {
      nomCommerce: NOM_COMMERCE_PARTENAIRE_DIRECT,
      nomResponsable: "SIM Assurances",
      telephone: "0000000000",
      email: EMAIL_PARTENAIRE_DIRECT,
      statut: "actif",
      branche: "INCENDIE_ACCIDENT",
    },
  });

  const qr = await prisma.qrCode.upsert({
    where: { token: TOKEN_QR_DIRECT },
    update: {},
    create: {
      partenaireId: partenaire.id,
      token: TOKEN_QR_DIRECT,
      actif: true,
    },
  });

  console.log(`[seed] Partenaire "Souscription directe" prêt (QR ${qr.token}).`);
}

/**
 * Rattache rétroactivement à un Client (modèle introduit le 2026-10-01, voir
 * services/clients.ts) toute police déjà existante créée avant l'introduction
 * de `clientId` — nécessaire une seule fois par base : dès qu'une police a
 * son `clientId`, elle sort du filtre `clientId: null` et n'est plus
 * retouchée aux démarrages suivants. Regroupe d'abord par téléphone BRUT
 * (un par table) puis laisse resoudreOuCreerClient fusionner les variantes de
 * format (+225 ou non) d'un même client sur son téléphone normalisé — un même
 * client peut ainsi récupérer des polices Incendie, Accident et génériques
 * sous un seul `Client`, même si elles ont été saisies avec des formats de
 * téléphone différents.
 */
async function rattacherClientsRetroactivement() {
  const [gen, inc, acc] = await Promise.all([
    prisma.souscription.findMany({ where: { clientId: null }, select: { telephone: true, nom: true, prenom: true }, distinct: ["telephone"] }),
    prisma.souscriptionIncendie.findMany({ where: { clientId: null }, select: { telephone: true, nom: true, prenom: true }, distinct: ["telephone"] }),
    prisma.souscriptionAccident.findMany({ where: { clientId: null }, select: { telephone: true, nom: true, prenom: true }, distinct: ["telephone"] }),
  ]);

  const parTelephone = new Map<string, { nom: string | null; prenom: string | null }>();
  for (const row of [...gen, ...inc, ...acc]) {
    if (!row.telephone || parTelephone.has(row.telephone)) continue;
    parTelephone.set(row.telephone, { nom: row.nom ?? null, prenom: row.prenom ?? null });
  }
  if (parTelephone.size === 0) return;

  let totalPolices = 0;
  for (const [telephone, info] of parTelephone) {
    let client: { id: string };
    try {
      client = await resoudreOuCreerClient(telephone, info.nom, info.prenom);
    } catch {
      // Téléphone vide/invalide (quelques lignes historiques) — ignoré,
      // reste sans clientId plutôt que de faire échouer tout le rattrapage.
      continue;
    }
    const [a, b, c] = await Promise.all([
      prisma.souscription.updateMany({ where: { clientId: null, telephone }, data: { clientId: client.id } }),
      prisma.souscriptionIncendie.updateMany({ where: { clientId: null, telephone }, data: { clientId: client.id } }),
      prisma.souscriptionAccident.updateMany({ where: { clientId: null, telephone }, data: { clientId: client.id } }),
    ]);
    totalPolices += a.count + b.count + c.count;
  }
  if (totalPolices > 0) {
    console.log(`[seed] ${parTelephone.size} client(s) rattaché(s) rétroactivement (${totalPolices} police(s) au total).`);
  }
}

/**
 * Numérote les paiements confirmés AVANT l'introduction des factures (2026-10-06),
 * du plus ancien au plus récent pour que la suite FAC-AAAA-NNNNNN suive
 * l'ordre réel des encaissements. Idempotent : une fois numéroté, un paiement
 * sort du filtre `numeroFacture: null` et n'est plus retouché aux démarrages
 * suivants. Une erreur sur un paiement n'empêche pas les suivants — il sera
 * numéroté à sa première consultation (routes/factures.ts).
 */
async function emettreFacturesRetroactivement() {
  const aEmettre = await prisma.paiement.findMany({
    where: { statut: "paye", numeroFacture: null },
    orderBy: [{ datePaiement: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  if (aEmettre.length === 0) return;

  let emises = 0;
  for (const { id } of aEmettre) {
    try {
      await emettreFacture(id, { rattrapage: true });
      emises++;
    } catch (err) {
      console.error("[seed] Facture rétroactive non émise pour le paiement", id, err);
    }
  }
  console.log(`[seed] ${emises}/${aEmettre.length} facture(s) émise(s) rétroactivement.`);
}

async function main() {
  await seedSuperAdmin();
  await seedTarificationRelax();
  await seedCatalogueAssurancesAccidentsDommages();
  // Produits de la clé API Orange Money (créés s'ils manquent, jamais écrasés).
  await seedProduitsOrange(prisma);
  // Packs de l'API O'CABS (Chauffeur, Livreur) — mêmes règles que ceux d'Orange.
  await seedProduitsOcabs(prisma);
  await seedTauxCommissionAccidents();
  await corrigerCapitalGarantiIncendie();
  await corrigerEcheanceRelaxVoyage();
  await corrigerEcheanceSecurpro();
  await corrigerLibelleRafLivreurs();
  await appliquerGarantiesRafParFormule();
  await releverCapitalDecesRaf();
  await creerDureesRaf();
  await appliquerDecompositionRafLivreurs();
  await seedPartenaireSouscriptionDirecte();
  await seedTarificationImf();
  await corrigerCommissionsImf();
  await rattacherHistoriqueImfVersRcmec();
  await rattacherClientsRetroactivement();
  await emettreFacturesRetroactivement();
  // Identifiants partenaires/agents : institutions de microfinance (catégorie 5°),
  // partenaires existants = agents mandataires (catégorie 3°, décision SIM
  // Assurances du 2026-10-06), puis leurs sous-agents. Idempotent. Le compte
  // technique de souscription directe n'est pas un partenaire du réseau.
  const identifiants = await attribuerIdentifiantsEnAttente({ exclureEmails: [EMAIL_PARTENAIRE_DIRECT] });
  if (identifiants.partenaires + identifiants.agents > 0) {
    console.log(`[seed] identifiants attribués : ${identifiants.partenaires} partenaire(s), ${identifiants.agents} agent(s).`);
  }
}

main()
  .catch((e) => { console.error("[seed] Erreur :", e); process.exit(1); })
  .finally(() => prisma.$disconnect());
