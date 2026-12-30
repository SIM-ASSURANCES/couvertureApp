import { Router } from "express";
import { estProduitOcabs, notifierSinistreOcabs } from "../services/ocabs.js";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { prisma } from "../db.js";
import { requireAuth, requireAnySuperAdmin, requireSuperAdmin, type AuthedRequest } from "../auth.js";
import { asyncHandler } from "../util.js";
import { logAction } from "../journal.js";
import {
  sendSMS,
  initiateWavePayment,
  messageRelanceRenouvellement,
  genererMotDePasseClient,
  lienClientRelax,
  messageReinitialisationMotDePasse,
  numeroPoliceIncendieSynthetique,
} from "../services/notify.js";
import { DELAI_EXPIRATION_ATTENTE_MS, confirmerEcheance, verifierPaiementEcheance } from "../services/paiementWave.js";
import { paiementBloqueParValidation } from "../services/assurancesSante.js";
import { estSousBrancheAssurance, produitsDeGestion, sousBrancheDeGestion, type SousBrancheAssurance } from "../services/sousBranches.js";
import {
  CorrectionRefusee,
  MODELES_SOUSCRIPTION,
  correctionIdentiteSchema,
  corrigerIdentite,
  lireIdentiteCorrigeable,
} from "../services/correctionIdentite.js";
import { construireExportSim, lireFiltresExportSim } from "../services/exportFormatSim.js";
import { calculerSinistralite } from "../services/sinistralite.js";
import { classementPartenaires, evolutionMensuelle } from "../services/tableauDeBord.js";
import { analyserSinistreIA } from "../services/fraudeIA.js";
import { numeroSinistre } from "./client.js";

/**
 * Vue unifiée, tous produits confondus, de la branche "Assurances Accidents
 * et Dommages" — combine le modèle générique Produit/Souscription (RelaxMoto,
 * RelaxAuto, RelaxAccidents Frais Médicaux/générale, RelaxVoyage, SecurHome+,
 * SecurPro Dommages) ET les deux modèles historiques (SouscriptionIncendie,
 * SouscriptionAccident) qui ne migrent pas vers le modèle générique (décision
 * assumée, voir mémoire de session). Sert les filtres "type d'assurance" /
 * "type de produit" du tableau de bord, des détails partenaire et de la page
 * Clients Dommages — jamais utilisée pour la persistance, uniquement en
 * lecture (+ une suppression générique pour le modèle générique).
 */
export const assurancesBrancheRouter = Router();
assurancesBrancheRouter.use(requireAuth("admin"));

// Assurances Santé (2026-10-08) rejoint la vue unifiée — voir services/sousBranches.ts.
type SousBranche = SousBrancheAssurance;

export const CODE_INCENDIE_HISTORIQUE = "incendie_historique";
export const CODE_ACCIDENT_HISTORIQUE = "accident_historique";

export interface SouscriptionBranche {
  id: string;
  sousBranche: SousBranche;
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
  // Échéance/renouvellement — voir services/paiementWave.ts::confirmerEcheance
  // (générique, cycleFacturation null) et routes/public.ts (Incendie). null
  // pour un abonnement RelaxMoto/Auto (cycleFacturation non-null, son propre
  // renouvellement côté espace client, hors périmètre de ces champs) tant que
  // non demandé — dateDebut/dateFin y existent mais ne sont pas exposés ici.
  dateDebut?: string | null;
  dateFin?: string | null;
  renouvellementEnCoursDepuis?: string | null;
  renouveleAt?: string | null;
  cycleFacturation?: string | null;
  // Espace client (voir refonte "espace client universel") — permet à l'admin
  // de savoir si une réinitialisation de mot de passe est pertinente.
  espaceClientActif?: boolean;
  // Canal de vente ("direct" | "api") — renseigné pour le modèle générique.
  canalVente?: string;
  // Analyse anti-fraude IA (souscriptions canal API uniquement) — voir
  // services/fraudeIA.ts::analyserSouscriptionApiIA. `niveauRisqueIA` :
  // "faible" | "moyen" | "eleve", null si l'analyse a échoué ou pas encore eu lieu.
  niveauRisqueIA?: string | null;
  analyseIA?: unknown;
  analyseIAAt?: string | null;
  // Identité client unique ("CL-XXXXXXXX", voir services/clients.ts) — un même
  // client peut avoir plusieurs polices (produits différents) sous le même
  // identifiant. Absent pour une poignée de lignes historiques pas encore
  // rattachées (voir seed.ts::rattacherClientsRetroactivement).
  clientIdentifiant?: string | null;
}

export interface Filtres {
  sousBranche?: SousBranche;
  produit?: string;
  partenaireId?: string;
  from?: Date;
  to?: Date;
  // "confirme" : uniquement les souscriptions confirmées (paiement Wave
  // confirmé, ou statut "complet" pour Incendie). "attente" : uniquement les
  // souscriptions dont le paiement Wave est en attente/échoué — Incendie et
  // l'ancien Accident en sont exclus (Incendie n'a pas de paiement Wave à
  // proprement parler ; l'ancien Accident a sa propre page dédiée). Undefined
  // : tout, comportement historique de cet endpoint.
  statut?: "confirme" | "attente";
  // Exclut les deux modèles historiques (Incendie/Accident) — ne renvoie que
  // le modèle générique, utile pour un total qui ne doit jamais faire
  // doublon avec des compteurs déjà basés sur les modèles historiques.
  generiqueSeul?: boolean;
  // Ne renvoie que les souscriptions dont l'échéance (dateFin) est à J-5 ou
  // déjà dépassée — pas de borne basse, un client en retard doit rester
  // visible tant qu'il n'a pas renouvelé — pour la section d'alerte
  // "Renouvellements à venir". N'inclut jamais un abonnement RelaxMoto/Auto
  // (cycleFacturation non-null, son propre renouvellement côté espace
  // client) ni Incendie (traité à part via routes/souscriptions.ts, même
  // politique que Accident historique).
  renouvellementProche?: boolean;
}

export function parseFiltres(query: Record<string, string | undefined>): Filtres {
  const { sousBranche, produit, partenaireId, from, to, statut, generiqueSeul, renouvellementProche } = query;
  return {
    sousBranche: estSousBrancheAssurance(sousBranche) ? sousBranche : undefined,
    produit: produit || undefined,
    partenaireId: partenaireId || undefined,
    from: from ? new Date(`${from}T00:00:00`) : undefined,
    to: to ? new Date(`${to}T23:59:59.999`) : undefined,
    statut: statut === "confirme" || statut === "attente" ? statut : undefined,
    generiqueSeul: generiqueSeul === "1",
    renouvellementProche: renouvellementProche === "1",
  };
}

// Fenêtre de la liste "Renouvellements à venir" — 5 jours avant l'échéance
// (aligné sur le rappel SMS automatique J-5, voir services/relances.ts).
const RENOUVELLEMENT_FENETRE_MS = 5 * 24 * 60 * 60 * 1000;

/**
 * Supprime les souscriptions du modèle générique (branche Accidents/Dommages)
 * encore en attente/échouées 72h après leur création (DELAI_EXPIRATION_ATTENTE_MS) — même politique que
 * l'ancien Accident (voir routes/souscriptions.ts). Appelé avant toute
 * lecture en mode "attente" pour que la liste affichée soit toujours à jour,
 * sans dépendre d'une tâche planifiée séparée.
 */
async function purgerAttentesExpirees(): Promise<void> {
  const produits = await prisma.produit.findMany({
    where: produitsDeGestion(),
    select: { id: true },
  });
  if (produits.length === 0) return;
  await prisma.souscription.deleteMany({
    where: {
      produitId: { in: produits.map((p) => p.id) },
      waveStatut: { in: ["en_attente", "echoue"] },
      // Jamais une demande Santé : elle attend la validation d'un admin, puis
      // le paiement du client par le lien reçu par SMS — sans délai imposé.
      validationStatut: null,
      createdAt: { lt: new Date(Date.now() - DELAI_EXPIRATION_ATTENTE_MS) },
    },
  });
}

/**
 * Filtre « paiement en attente » : une demande Santé non encore validée (ou
 * refusée) n'attend aucun paiement — elle relève de la page Demandes Santé.
 * Seules les demandes validées, dont le lien Wave est parti, y figurent.
 */
const HORS_DEMANDES_NON_VALIDEES = { OR: [{ validationStatut: null }, { validationStatut: "validee" }] };

/** Catalogue des produits filtrables (modèle générique + les deux entrées historiques). */
assurancesBrancheRouter.get(
  "/catalogue",
  asyncHandler(async (_req, res) => {
    const produits = await prisma.produit.findMany({
      where: produitsDeGestion(),
      orderBy: { ordre: "asc" },
    });
    res.json([
      { sousBranche: "ASSURANCES_ACCIDENTS", code: CODE_ACCIDENT_HISTORIQUE, libelle: "Accidents (historique)" },
      // "Incendie Habitation en Inclusion" (CODE_INCENDIE_HISTORIQUE) volontairement
      // absent de ce catalogue filtrable (masqué à la demande, 2026-09-18) : produit
      // historique, plus vendu. Les clients déjà souscrits restent visibles dans les
      // listes générales (ClientsIncendie.tsx notamment), seul le filtre disparaît.
      ...produits.map((p) => ({ sousBranche: sousBrancheDeGestion(p) as SousBranche, code: p.code, libelle: p.libelle })),
    ]);
  })
);

export async function fetchGenerique(f: Filtres, limit?: number): Promise<SouscriptionBranche[]> {
  if (f.produit && f.produit !== CODE_INCENDIE_HISTORIQUE && f.produit !== CODE_ACCIDENT_HISTORIQUE) {
    const produit = await prisma.produit.findUnique({ where: { code: f.produit } });
    if (!produit) return [];
    return fetchGeneriqueParProduitIds([produit.id], f, limit);
  }
  if (f.produit === CODE_INCENDIE_HISTORIQUE || f.produit === CODE_ACCIDENT_HISTORIQUE) return [];

  const produits = await prisma.produit.findMany({ where: produitsDeGestion(f.sousBranche) });
  return fetchGeneriqueParProduitIds(produits.map((p) => p.id), f, limit);
}

/**
 * `limit`, quand fourni, est poussé jusqu'à la requête SQL (`take`) plutôt que
 * tronqué après coup en JS — indispensable pour "Dernières souscriptions" du
 * tableau de bord (limit=10), qui sinon rapatriait TOUTES les souscriptions
 * confirmées du système à chaque chargement de page pour n'en garder que 10.
 * Les 3 sources étant déjà triées par le même critère, prendre le top `limit`
 * de chacune avant fusion donne bien le top `limit` global une fois fusionné.
 */
async function fetchGeneriqueParProduitIds(produitIds: string[], f: Filtres, limit?: number): Promise<SouscriptionBranche[]> {
  if (produitIds.length === 0) return [];
  const rows = await prisma.souscription.findMany({
    where: {
      produitId: { in: produitIds },
      partenaireId: f.partenaireId,
      createdAt: f.from || f.to ? { gte: f.from, lte: f.to } : undefined,
      waveStatut:
        f.statut === "confirme"
          ? "confirme"
          : f.statut === "attente"
          ? { in: ["en_attente", "echoue"] }
          : undefined,
      ...(f.statut === "attente" ? HORS_DEMANDES_NON_VALIDEES : {}),
      ...(f.renouvellementProche
        ? {
            cycleFacturation: null,
            dateFin: { lte: new Date(Date.now() + RENOUVELLEMENT_FENETRE_MS) },
          }
        : {}),
    },
    // `select` ciblé : sans lui, chaque ligne ramenait aussi ses images
    // base64 (pièce d'identité, signature, selfie dans donneesSpecifiques) pour
    // n'en afficher aucune — cette fonction alimente le tableau de bord.
    select: {
      id: true,
      telephone: true,
      nom: true,
      prenom: true,
      montantPrime: true,
      waveStatut: true,
      partenaireId: true,
      createdAt: true,
      dateDebut: true,
      dateFin: true,
      renouvellementEnCoursDepuis: true,
      renouveleAt: true,
      cycleFacturation: true,
      clientPasswordHash: true,
      canalVente: true,
      niveauRisqueIA: true,
      analyseIA: true,
      analyseIAAt: true,
      partenaire: { select: { nomCommerce: true, nomResponsable: true } },
      produit: { select: { code: true, libelle: true, sousBranche: true } },
      client: { select: { identifiant: true } },
    },
    orderBy: f.renouvellementProche ? { dateFin: "asc" } : { createdAt: "desc" },
    take: limit,
  });
  return rows.map((r) => ({
    id: r.id,
    sousBranche: sousBrancheDeGestion(r.produit) as SousBranche,
    produit: r.produit.code,
    produitLibelle: r.produit.libelle,
    clientIdentifiant: r.client?.identifiant ?? null,
    telephone: r.telephone,
    nom: r.nom ?? "",
    prenom: r.prenom ?? "",
    montantPrime: r.montantPrime,
    statut: r.waveStatut ?? "confirme",
    partenaireId: r.partenaireId,
    partenaireNom: r.partenaire.nomCommerce,
    partenaireResponsable: r.partenaire.nomResponsable,
    createdAt: r.createdAt.toISOString(),
    dateDebut: r.dateDebut ? r.dateDebut.toISOString() : null,
    dateFin: r.dateFin ? r.dateFin.toISOString() : null,
    renouvellementEnCoursDepuis: r.renouvellementEnCoursDepuis ? r.renouvellementEnCoursDepuis.toISOString() : null,
    renouveleAt: r.renouveleAt ? r.renouveleAt.toISOString() : null,
    cycleFacturation: r.cycleFacturation,
    espaceClientActif: !!r.clientPasswordHash,
    canalVente: r.canalVente,
    niveauRisqueIA: r.niveauRisqueIA,
    analyseIA: r.analyseIA,
    analyseIAAt: r.analyseIAAt ? r.analyseIAAt.toISOString() : null,
  }));
}

export async function fetchIncendieHistorique(f: Filtres, limit?: number): Promise<SouscriptionBranche[]> {
  if (f.generiqueSeul) return [];
  // Incendie n'a pas de paiement Wave en attente à proprement parler (la
  // prime est incluse dans l'achat) — exclu du mode "attente".
  if (f.statut === "attente") return [];
  // Incendie historique n'appartient qu'aux Dommages : écarté pour tout autre
  // filtre d'Assurance (un « sauf Accidents » l'aurait rangé dans la Santé).
  if (f.sousBranche && f.sousBranche !== "ASSURANCES_DOMMAGES") return [];
  if (f.produit && f.produit !== CODE_INCENDIE_HISTORIQUE) return [];
  const rows = await prisma.souscriptionIncendie.findMany({
    where: {
      partenaireId: f.partenaireId,
      statut: f.statut === "confirme" ? "complet" : undefined,
      createdAt: f.from || f.to ? { gte: f.from, lte: f.to } : undefined,
      ...(f.renouvellementProche
        ? { dateFin: { lte: new Date(Date.now() + RENOUVELLEMENT_FENETRE_MS) } }
        : {}),
    },
    // `select` ciblé : voir fetchGeneriqueParProduitIds (pas d'images base64).
    select: {
      id: true,
      telephone: true,
      nom: true,
      prenom: true,
      montantPrime: true,
      statut: true,
      partenaireId: true,
      createdAt: true,
      dateDebut: true,
      dateFin: true,
      renouvellementEnCoursDepuis: true,
      renouveleAt: true,
      clientPasswordHash: true,
      partenaire: { select: { nomCommerce: true, nomResponsable: true } },
      client: { select: { identifiant: true } },
    },
    orderBy: f.renouvellementProche ? { dateFin: "asc" } : { createdAt: "desc" },
    take: limit,
  });
  return rows.map((r) => ({
    id: r.id,
    sousBranche: "ASSURANCES_DOMMAGES",
    produit: CODE_INCENDIE_HISTORIQUE,
    produitLibelle: "Incendie Habitation en Inclusion",
    clientIdentifiant: r.client?.identifiant ?? null,
    telephone: r.telephone,
    nom: r.nom ?? "",
    prenom: r.prenom ?? "",
    montantPrime: r.montantPrime,
    statut: r.statut,
    partenaireId: r.partenaireId,
    partenaireNom: r.partenaire.nomCommerce,
    partenaireResponsable: r.partenaire.nomResponsable,
    createdAt: r.createdAt.toISOString(),
    dateDebut: r.dateDebut ? r.dateDebut.toISOString() : null,
    dateFin: r.dateFin ? r.dateFin.toISOString() : null,
    renouvellementEnCoursDepuis: r.renouvellementEnCoursDepuis ? r.renouvellementEnCoursDepuis.toISOString() : null,
    renouveleAt: r.renouveleAt ? r.renouveleAt.toISOString() : null,
    espaceClientActif: !!r.clientPasswordHash,
  }));
}

export async function fetchAccidentHistorique(f: Filtres, limit?: number): Promise<SouscriptionBranche[]> {
  if (f.generiqueSeul) return [];
  // L'ancien Accident a sa propre page "Paiement en attente" ET sa propre
  // alerte de renouvellement dédiées (routes/souscriptions.ts) — pas de
  // doublon ici.
  if (f.statut === "attente") return [];
  if (f.renouvellementProche) return [];
  if (f.sousBranche && f.sousBranche !== "ASSURANCES_ACCIDENTS") return [];
  if (f.produit && f.produit !== CODE_ACCIDENT_HISTORIQUE) return [];
  const rows = await prisma.souscriptionAccident.findMany({
    where: {
      waveStatut: "confirme",
      partenaireId: f.partenaireId,
      createdAt: f.from || f.to ? { gte: f.from, lte: f.to } : undefined,
    },
    // `select` ciblé : voir fetchGeneriqueParProduitIds (pas d'images base64).
    select: {
      id: true,
      telephone: true,
      nom: true,
      prenom: true,
      montantPrime: true,
      waveStatut: true,
      partenaireId: true,
      createdAt: true,
      clientPasswordHash: true,
      partenaire: { select: { nomCommerce: true, nomResponsable: true } },
      client: { select: { identifiant: true } },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return rows.map((r) => ({
    id: r.id,
    sousBranche: "ASSURANCES_ACCIDENTS",
    produit: CODE_ACCIDENT_HISTORIQUE,
    produitLibelle: "Accidents (historique)",
    clientIdentifiant: r.client?.identifiant ?? null,
    telephone: r.telephone,
    nom: r.nom,
    prenom: r.prenom,
    montantPrime: r.montantPrime,
    statut: r.waveStatut ?? "confirme",
    partenaireId: r.partenaireId,
    partenaireNom: r.partenaire.nomCommerce,
    partenaireResponsable: r.partenaire.nomResponsable,
    createdAt: r.createdAt.toISOString(),
    espaceClientActif: !!r.clientPasswordHash,
  }));
}

/**
 * Variantes "agrégat" (nombre + chiffre d'affaires) des trois fonctions
 * fetch* ci-dessus — mêmes filtres, mais un COUNT/SUM en base plutôt qu'un
 * rapatriement de toutes les lignes juste pour les compter/sommer côté JS.
 * Sert la carte "Production par produit" et le total générique du tableau de
 * bord, qui rapatriaient jusqu'ici l'intégralité des souscriptions confirmées
 * du système à chaque chargement de page.
 */
async function agregatGenerique(f: Filtres): Promise<{ nombre: number; montant: number }> {
  let produitIds: string[];
  if (f.produit && f.produit !== CODE_INCENDIE_HISTORIQUE && f.produit !== CODE_ACCIDENT_HISTORIQUE) {
    const produit = await prisma.produit.findUnique({ where: { code: f.produit } });
    if (!produit) return { nombre: 0, montant: 0 };
    produitIds = [produit.id];
  } else if (f.produit === CODE_INCENDIE_HISTORIQUE || f.produit === CODE_ACCIDENT_HISTORIQUE) {
    return { nombre: 0, montant: 0 };
  } else {
    const produits = await prisma.produit.findMany({
      where: produitsDeGestion(f.sousBranche),
      select: { id: true },
    });
    produitIds = produits.map((p) => p.id);
  }
  if (produitIds.length === 0) return { nombre: 0, montant: 0 };
  const agg = await prisma.souscription.aggregate({
    where: {
      produitId: { in: produitIds },
      partenaireId: f.partenaireId,
      createdAt: f.from || f.to ? { gte: f.from, lte: f.to } : undefined,
      waveStatut:
        f.statut === "confirme" ? "confirme" : f.statut === "attente" ? { in: ["en_attente", "echoue"] } : undefined,
      ...(f.statut === "attente" ? HORS_DEMANDES_NON_VALIDEES : {}),
    },
    _count: true,
    _sum: { montantPrime: true },
  });
  return { nombre: agg._count, montant: agg._sum.montantPrime ?? 0 };
}

async function agregatIncendieHistorique(f: Filtres): Promise<{ nombre: number; montant: number }> {
  if (f.generiqueSeul || f.statut === "attente" || (f.sousBranche && f.sousBranche !== "ASSURANCES_DOMMAGES")) return { nombre: 0, montant: 0 };
  if (f.produit && f.produit !== CODE_INCENDIE_HISTORIQUE) return { nombre: 0, montant: 0 };
  const agg = await prisma.souscriptionIncendie.aggregate({
    where: {
      partenaireId: f.partenaireId,
      statut: f.statut === "confirme" ? "complet" : undefined,
      createdAt: f.from || f.to ? { gte: f.from, lte: f.to } : undefined,
    },
    _count: true,
    _sum: { montantPrime: true },
  });
  return { nombre: agg._count, montant: agg._sum.montantPrime ?? 0 };
}

async function agregatAccidentHistorique(f: Filtres): Promise<{ nombre: number; montant: number }> {
  if (f.generiqueSeul || f.statut === "attente" || (f.sousBranche && f.sousBranche !== "ASSURANCES_ACCIDENTS")) return { nombre: 0, montant: 0 };
  if (f.produit && f.produit !== CODE_ACCIDENT_HISTORIQUE) return { nombre: 0, montant: 0 };
  const agg = await prisma.souscriptionAccident.aggregate({
    where: {
      waveStatut: "confirme",
      partenaireId: f.partenaireId,
      createdAt: f.from || f.to ? { gte: f.from, lte: f.to } : undefined,
    },
    _count: true,
    _sum: { montantPrime: true },
  });
  return { nombre: agg._count, montant: agg._sum.montantPrime ?? 0 };
}

/** Agrégat (nombre de souscriptions + chiffre d'affaires) — mêmes filtres que /souscriptions, sans rapatrier les lignes. */
assurancesBrancheRouter.get(
  "/souscriptions/agregat",
  asyncHandler(async (req, res) => {
    const f = parseFiltres(req.query as Record<string, string | undefined>);
    const [generique, incendie, accident] = await Promise.all([
      agregatGenerique(f),
      agregatIncendieHistorique(f),
      agregatAccidentHistorique(f),
    ]);
    res.json({
      nombre: generique.nombre + incendie.nombre + accident.nombre,
      montant: generique.montant + incendie.montant + accident.montant,
    });
  })
);

/**
 * Classement des produits par nombre de souscriptions CONFIRMÉES (puis par chiffre d'affaires en cas
 * d'égalité) — mêmes filtres de période/partenaire/sous-branche que l'agrégat ci-dessus. Sert la carte
 * « Produit le plus vendu » de « Production par produit » (tableau de bord admin) : un `groupBy` en
 * base plutôt que le rapatriement des lignes. Les produits sans vente n'apparaissent pas ; Incendie
 * Habitation en Inclusion reste exclu, comme du catalogue filtrable (masqué à la demande, 2026-09-18).
 */
assurancesBrancheRouter.get(
  "/souscriptions/classement-produits",
  asyncHandler(async (req, res) => {
    const f = parseFiltres({ ...(req.query as Record<string, string | undefined>), statut: "confirme", produit: undefined });
    const produits = await prisma.produit.findMany({
      where: produitsDeGestion(f.sousBranche),
      select: { id: true, code: true, libelle: true },
    });
    const [groupes, accident] = await Promise.all([
      produits.length === 0
        ? Promise.resolve([])
        : prisma.souscription.groupBy({
            by: ["produitId"],
            where: {
              produitId: { in: produits.map((p) => p.id) },
              partenaireId: f.partenaireId,
              createdAt: f.from || f.to ? { gte: f.from, lte: f.to } : undefined,
              waveStatut: "confirme",
            },
            _count: true,
            _sum: { montantPrime: true },
          }),
      agregatAccidentHistorique(f),
    ]);
    const parId = new Map(produits.map((p) => [p.id, p]));
    const lignes: { code: string; libelle: string; nombre: number; montant: number }[] = [];
    for (const g of groupes) {
      const p = parId.get(g.produitId);
      if (p) lignes.push({ code: p.code, libelle: p.libelle, nombre: g._count, montant: g._sum.montantPrime ?? 0 });
    }
    if (accident.nombre > 0) {
      lignes.push({ code: CODE_ACCIDENT_HISTORIQUE, libelle: "Accidents (historique)", nombre: accident.nombre, montant: accident.montant });
    }
    lignes.sort((a, b) => b.nombre - a.nombre || b.montant - a.montant);
    res.json(lignes);
  })
);

/** Liste unifiée, filtrable par sous-branche / produit / partenaire / période. */
assurancesBrancheRouter.get(
  "/souscriptions",
  asyncHandler(async (req, res) => {
    const f = parseFiltres(req.query as Record<string, string | undefined>);
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    if (f.statut === "attente") await purgerAttentesExpirees();

    const [generique, incendie, accident] = await Promise.all([
      fetchGenerique(f, limit),
      fetchIncendieHistorique(f, limit),
      fetchAccidentHistorique(f, limit),
    ]);

    let rows = [...generique, ...incendie, ...accident].sort((a, b) =>
      f.renouvellementProche
        ? new Date(a.dateFin ?? 0).getTime() - new Date(b.dateFin ?? 0).getTime()
        : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    if (limit) rows = rows.slice(0, limit);
    res.json(rows);
  })
);

/**
 * Relance le RENOUVELLEMENT d'une souscription générique — formule unique
 * (RelaxAccidents Frais Médicaux/générale, SecurHome+, SecurPro Dommages) OU
 * abonnement à cycle (RelaxMoto/RelaxAuto, `cycleFacturation` non-null) :
 * crée une nouvelle échéance (Paiement estRenouvellement) et envoie le lien
 * Wave par SMS. Pour un abonnement à cycle, le montant est recalculé au
 * tarif COURANT du cycle (comme POST /client/renouveler), pas simplement
 * `s.montantPrime` qui peut dater d'un ancien tarif. Ne touche jamais
 * `Souscription.waveStatut` (reste "confirme" tout du long, contrairement à
 * SouscriptionAccident qui n'a pas de table Paiement séparée) — la couverture
 * en cours n'est donc jamais interrompue pendant l'attente du paiement.
 */
assurancesBrancheRouter.post(
  "/souscriptions/:id/relance-renouvellement",
  asyncHandler(async (req: AuthedRequest, res) => {
    const s = await prisma.souscription.findUnique({
      where: { id: req.params.id },
      include: { produit: { select: { code: true, sousBranche: true, apiOnly: true } } },
    });
    if (!s) return res.status(404).json({ error: "Introuvable" });
    if (estProduitOcabs(s.produit.code)) {
      return res.status(400).json({ error: "Les adhésions O'CABS sont payées chaque jour par prélèvement O'CABS : pas de renouvellement." });
    }
    // Produits Orange Money : payés uniquement par Orange Money — jamais de lien Wave.
    if (s.produit.apiOnly) {
      return res.status(400).json({ error: "Les produits Orange Money ne se renouvellent pas par un lien Wave." });
    }
    // Trajet ponctuel de 24h : rien à reconduire, un nouveau voyage suppose
    // une nouvelle souscription (voir aussi POST /client/renouveler).
    if (s.produit.code === "relaxvoyage") {
      return res.status(400).json({ error: "RelaxVoyage ne se renouvelle pas." });
    }
    if (s.waveStatut !== "confirme" || !s.numeroPolice) {
      return res.status(400).json({ error: "Cette souscription n'est pas encore confirmée." });
    }
    if (!process.env.WAVE_API_KEY) {
      return res.status(400).json({ error: "Wave n'est pas configuré (WAVE_API_KEY manquant)." });
    }
    // Même résolution que le scan public (routes/public.ts::resoudreQrCodeGenerique) :
    // un QR scopé exactement à ce produit, OU le QR sélecteur de sa sous-branche,
    // OU le QR unique du partenaire (produitId/sousBranche tous deux null, refonte
    // du 2026-08-07) conviennent tous les trois pour rebâtir le lien de paiement —
    // se limiter au premier cas faisait échouer la relance dès qu'un partenaire
    // n'avait jamais eu de QR dédié à ce produit précis.
    const qr = await prisma.qrCode.findFirst({
      where: {
        partenaireId: s.partenaireId,
        OR: [
          { produitId: s.produitId },
          ...(s.produit.sousBranche ? [{ produitId: null, sousBranche: s.produit.sousBranche }] : []),
          { produitId: null, sousBranche: null },
        ],
      },
    });
    if (!qr) return res.status(400).json({ error: "QR introuvable pour ce partenaire/produit." });

    let montant = s.montantPrime;
    if (s.cycleFacturation) {
      const tarif = await prisma.tarifProduit.findFirst({
        where: { produitId: s.produitId, libelleVariante: s.cycleFacturation },
      });
      if (!tarif) return res.status(400).json({ error: "Tarif indisponible pour ce produit." });
      montant = tarif.prime * s.nombrePeriodes;
    }

    const dejaExistantes = await prisma.paiement.count({ where: { souscriptionId: s.id } });
    const paiement = await prisma.paiement.create({
      data: {
        souscriptionId: s.id,
        numeroEcheance: dejaExistantes + 1,
        montant,
        dateEcheance: new Date(),
        estRenouvellement: true,
      },
    });

    const appUrl = process.env.APP_PUBLIC_URL || "http://localhost:5173";
    const successUrl = `${appUrl}/s/${s.produit.code}/${qr.token}?paid=${paiement.id}`;
    const errorUrl = `${appUrl}/s/${s.produit.code}/${qr.token}?paiement=echec`;
    const wave = await initiateWavePayment(paiement.montant, paiement.id, successUrl, errorUrl);
    await prisma.paiement.update({ where: { id: paiement.id }, data: { waveTransactionId: wave.transactionId } });
    const updated = await prisma.souscription.update({
      where: { id: s.id },
      data: {
        renouvellementEnCoursDepuis: new Date(),
        relanceRenouvellementCount: { increment: 1 },
      },
    });

    await sendSMS(s.telephone, messageRelanceRenouvellement(s.prenom ?? "", paiement.montant, wave.checkoutUrl));
    await logAction({
      adminId: req.user!.sub,
      typeAction: "relance",
      objetType: "souscription_renouvellement",
      objetId: s.id,
    });
    res.json({ ok: true, relanceRenouvellementCount: updated.relanceRenouvellementCount });
  })
);

/**
 * Re-vérifie auprès de Wave l'échéance la plus récente d'une souscription
 * (première prime ou renouvellement) — filet de sécurité manuel quand le
 * webhook Wave n'a pas abouti, symétrique de POST /accident/:id/verifier
 * (souscriptions.ts) pour ce modèle générique.
 */
assurancesBrancheRouter.post(
  "/souscriptions/:id/verifier",
  asyncHandler(async (req: AuthedRequest, res) => {
    const echeance = await prisma.paiement.findFirst({
      where: { souscriptionId: req.params.id },
      orderBy: { numeroEcheance: "desc" },
    });
    if (!echeance) return res.status(404).json({ error: "Aucune échéance pour cette souscription" });
    const dejaPayeeAvant = echeance.statut === "paye";
    const statut = await verifierPaiementEcheance(echeance);
    // Si la dernière échéance n'est pas un renouvellement (c'est la prime
    // initiale, déjà confirmée depuis longtemps), le dire explicitement :
    // sinon "paye" laisse croire à tort qu'un renouvellement vient d'être
    // confirmé, alors qu'aucun n'est même en cours.
    if (statut === "paye" && !echeance.estRenouvellement) {
      return res.json({ statut, estRenouvellement: false, dejaPayeeAvant });
    }
    if (statut === "paye" && echeance.statut !== "paye") {
      await logAction({
        adminId: req.user!.sub,
        typeAction: "modification",
        objetType: "paiement_echeance",
        objetId: echeance.id,
        valeurApres: { statut: "paye", source: "verification_wave" },
      });
    }
    res.json({ statut });
  })
);

const paiementManuelSchema = z.object({
  moyen: z.enum(["wave", "djogana"]),
  reference: z.string().trim().min(4, "Référence trop courte.").max(120),
});

/**
 * Paiement MANUEL (Super Administrateur) : le client a payé hors du parcours automatique (Wave
 * ou Djogana/Peya pay) — l'admin saisit la référence de la transaction et valide. La
 * souscription en attente passe alors en « confirmée » par le point d'entrée UNIQUE de toute
 * confirmation (paiementWave.ts::confirmerEcheance) : police, dates, accès client + SMS, carte de
 * prise en charge, commission et facture, exactement comme après un paiement en ligne.
 *
 * La référence est conservée sur l'échéance (préfixe MANUEL-, pour la distinguer d'une
 * transaction retrouvée par l'API) et refusée si une autre échéance la porte déjà.
 */
assurancesBrancheRouter.post(
  "/souscriptions/:id/paiement-manuel",
  requireSuperAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    const data = paiementManuelSchema.parse(req.body);
    const s = await prisma.souscription.findUnique({
      where: { id: req.params.id },
      include: { paiements: true, produit: { select: { apiOnly: true } } },
    });
    if (!s) return res.status(404).json({ error: "Souscription introuvable." });
    // Le paiement manuel ne connaît que Wave et Djogana : il fausserait la référence d'une vente Orange.
    if (s.produit.apiOnly) {
      return res.status(400).json({ error: "Ce produit se paie uniquement par Orange Money : pas de paiement manuel." });
    }
    if (s.waveStatut === "confirme") {
      return res.status(409).json({ error: "Cette souscription est déjà confirmée." });
    }
    // Demande Santé : jamais de paiement avant la validation de la demande (même verrou que le paiement en ligne).
    if (paiementBloqueParValidation(s.validationStatut)) {
      return res.status(400).json({ error: "Cette demande doit d'abord être validée avant tout paiement." });
    }
    const echeance = s.paiements.find((p) => p.numeroEcheance === 1 && !p.estRenouvellement);
    if (!echeance) return res.status(404).json({ error: "Aucune échéance à payer pour cette souscription." });
    if (echeance.statut === "paye") {
      return res.status(409).json({ error: "L'échéance est déjà payée." });
    }

    const marque = data.moyen === "wave" ? `MANUEL-WAVE-${data.reference}` : `MANUEL-DJOGANA-${data.reference}`;
    const dejaUtilisee = await prisma.paiement.findFirst({
      where: { id: { not: echeance.id }, OR: [{ waveTransactionId: marque }, { djoganaTransactionId: marque }] },
      select: { id: true },
    });
    if (dejaUtilisee) {
      return res.status(409).json({ error: "Cette référence a déjà été utilisée pour un autre paiement." });
    }

    const identifiants =
      data.moyen === "wave" ? { waveTransactionId: marque } : { djoganaTransactionId: marque };
    await prisma.paiement.update({ where: { id: echeance.id }, data: identifiants });
    try {
      await confirmerEcheance({ ...echeance, ...identifiants });
    } catch (e) {
      // Le verrou n'a pas été franchi : on retire la référence posée pour ne pas bloquer une nouvelle tentative.
      await prisma.paiement.update({
        where: { id: echeance.id },
        data: { waveTransactionId: echeance.waveTransactionId, djoganaTransactionId: echeance.djoganaTransactionId },
      });
      return res.status(400).json({ error: e instanceof Error ? e.message : "Confirmation impossible." });
    }

    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "paiement_echeance",
      objetId: echeance.id,
      valeurApres: { statut: "paye", source: "paiement_manuel", moyen: data.moyen, reference: data.reference },
    });
    const apres = await prisma.souscription.findUniqueOrThrow({
      where: { id: s.id },
      select: { waveStatut: true, numeroPolice: true, dateDebut: true, dateFin: true },
    });
    res.json({ ok: true, ...apres });
  })
);

/**
 * Correction des informations d'un client qui s'est trompé à la souscription
 * (nom, date de naissance, téléphone… — voir services/correctionIdentite.ts),
 * tous produits : `modele` désigne la table (générique, Incendie ou Accident
 * historiques). GET renvoie les champs corrigeables et leurs valeurs ; PATCH
 * applique la correction et l'inscrit au journal avec les valeurs avant/après.
 */
/**
 * Export Excel au format SIM Assurances (25 colonnes du modèle fourni) : listes
 * des clients et des contrats. Renvoie les lignes déjà mises en forme (« NA » là
 * où la donnée n'existe pas) ; le classeur est bâti côté navigateur. Lecture seule.
 */
assurancesBrancheRouter.get(
  "/export-sim",
  asyncHandler(async (req, res) => {
    res.json(await construireExportSim(lireFiltresExportSim(req.query)));
  })
);

assurancesBrancheRouter.get(
  "/souscriptions/:id/identite",
  asyncHandler(async (req, res) => {
    const modele = z.enum(MODELES_SOUSCRIPTION).safeParse(req.query.modele ?? "generique");
    if (!modele.success) return res.status(400).json({ error: "Modèle inconnu." });
    const fiche = await lireIdentiteCorrigeable(modele.data, req.params.id);
    if (!fiche) return res.status(404).json({ error: "Souscription introuvable." });
    res.json(fiche);
  })
);

assurancesBrancheRouter.patch(
  "/souscriptions/:id/identite",
  asyncHandler(async (req: AuthedRequest, res) => {
    const correction = correctionIdentiteSchema.parse(req.body);
    try {
      const resultat = await corrigerIdentite(req.params.id, correction);
      if (resultat.modifies.length) {
        await logAction({
          adminId: req.user!.sub,
          typeAction: "modification",
          objetType: `souscription_identite_${correction.modele}`,
          objetId: req.params.id,
          valeurAvant: resultat.avant,
          valeurApres: resultat.apres,
        });
      }
      res.json({ ok: true, modifies: resultat.modifies, avertissements: resultat.avertissements });
    } catch (e) {
      if (e instanceof CorrectionRefusee) return res.status(e.statut).json({ error: e.message });
      throw e;
    }
  })
);

// Même régime que les data URL image validées ailleurs (contrats.ts,
// public.ts) : regex stricte (pas startsWith, qui ne borne que le début),
// bornée en taille — voir la note de sécurité correspondante dans ces fichiers.
const dataUrlImage = z
  .string()
  .max(2_000_000)
  .regex(/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+=*$/, "Image invalide");

const photoCarteSchema = z.object({
  selfieUrl: dataUrlImage,
  produit: z.string().min(1),
});

/**
 * Remplace la photo (selfie) utilisée sur la carte virtuelle de prise en
 * charge d'un client — réservé au Super Administrateur (global ou de la
 * branche Assurances Accidents/Dommages, déjà garanti par le montage du
 * routeur dans index.ts), pour corriger une photo de mauvaise qualité ou
 * incorrecte sans repasser par le parcours public (verrouillé côté client
 * une fois la photo déposée, voir routes/public.ts).
 */
assurancesBrancheRouter.patch(
  "/souscriptions/:id/photo-carte",
  requireAnySuperAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { selfieUrl, produit } = photoCarteSchema.parse(req.body);

    if (produit === CODE_INCENDIE_HISTORIQUE) {
      const s = await prisma.souscriptionIncendie.findUnique({ where: { id: req.params.id } });
      if (!s) return res.status(404).json({ error: "Introuvable" });
      await prisma.souscriptionIncendie.update({ where: { id: s.id }, data: { selfieUrl } });
    } else if (produit === CODE_ACCIDENT_HISTORIQUE) {
      const s = await prisma.souscriptionAccident.findUnique({ where: { id: req.params.id } });
      if (!s) return res.status(404).json({ error: "Introuvable" });
      await prisma.souscriptionAccident.update({ where: { id: s.id }, data: { selfieUrl } });
    } else {
      const s = await prisma.souscription.findUnique({ where: { id: req.params.id } });
      if (!s) return res.status(404).json({ error: "Introuvable" });
      // Le modèle générique n'a pas de champ selfieUrl direct : la carte lit
      // le document "Selfie" le plus récent (voir routes/cartes.ts) — en
      // déposer un nouveau le remplace donc naturellement pour la carte.
      await prisma.document.create({
        data: { souscriptionId: s.id, type: "Selfie", url: selfieUrl },
      });
    }

    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "souscription_photo_carte",
      objetId: req.params.id,
    });
    res.json({ ok: true });
  })
);

const photoPieceSchema = z.object({
  pieceUrl: dataUrlImage,
  produitType: z.enum(["generique", "incendie", "accident"]),
});

/**
 * Remplace la photo de la pièce d'identité d'un client (2026-12-30), depuis
 * la section « Pièces fournies par le client » du détail client — même régime
 * que PATCH .../photo-carte (Super Administrateur seulement). Même lecture que
 * GET /clients/:produitType/:id/photos, pour que la nouvelle photo soit celle
 * affichée ensuite : champ `pieceIdentiteUrl` des modèles historiques ; pour
 * le générique, ce champ s'il est rempli (ventes API partenaire), sinon un
 * nouveau document du MÊME type que la pièce actuelle (CNI par défaut) — tous
 * les lecteurs (contrat, NOVELIA, fraude IA, espace client) prennent le plus
 * récent. Le journal n'enregistre jamais l'image elle-même.
 */
assurancesBrancheRouter.patch(
  "/souscriptions/:id/photo-piece",
  requireAnySuperAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { pieceUrl, produitType } = photoPieceSchema.parse(req.body);
    const id = req.params.id;
    let typePiece: string | null = null;

    if (produitType === "incendie") {
      const s = await prisma.souscriptionIncendie.findUnique({ where: { id }, select: { id: true } });
      if (!s) return res.status(404).json({ error: "Souscription introuvable." });
      await prisma.souscriptionIncendie.update({ where: { id }, data: { pieceIdentiteUrl: pieceUrl } });
    } else if (produitType === "accident") {
      const s = await prisma.souscriptionAccident.findUnique({ where: { id }, select: { id: true } });
      if (!s) return res.status(404).json({ error: "Souscription introuvable." });
      await prisma.souscriptionAccident.update({ where: { id }, data: { pieceIdentiteUrl: pieceUrl } });
    } else {
      const s = await prisma.souscription.findUnique({ where: { id }, select: { id: true, pieceIdentiteUrl: true } });
      if (!s) return res.status(404).json({ error: "Souscription introuvable." });
      if (s.pieceIdentiteUrl) {
        await prisma.souscription.update({ where: { id }, data: { pieceIdentiteUrl: pieceUrl } });
      } else {
        const actuelle = await prisma.document.findFirst({
          where: { souscriptionId: id, type: { in: ["CNI", "Permis", "Passeport", "Autres"] } },
          orderBy: { createdAt: "desc" },
          select: { type: true },
        });
        const type = actuelle?.type ?? "CNI";
        typePiece = type;
        await prisma.document.create({ data: { souscriptionId: id, type, url: pieceUrl } });
      }
    }

    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "souscription_photo_piece",
      objetId: id,
      valeurApres: { produitType, ...(typePiece ? { typePiece } : {}) },
    });
    res.json({ ok: true });
  })
);

/**
 * Supprime une souscription du modèle générique (RelaxMoto/Auto,
 * RelaxAccidents, RelaxVoyage, SecurHome+, SecurPro Dommages) — suppression
 * définitive, y compris d'un contrat déjà payé/confirmé : réservé au Super
 * Administrateur, même niveau que PATCH .../photo-carte et la suppression
 * d'un partenaire (routes/partenaires.ts).
 */
assurancesBrancheRouter.delete(
  "/souscriptions/:id",
  requireAnySuperAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    const s = await prisma.souscription.findUnique({ where: { id: req.params.id } });
    if (!s) return res.status(404).json({ error: "Introuvable" });
    await prisma.souscription.delete({ where: { id: req.params.id } });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "suppression",
      objetType: "souscription",
      objetId: req.params.id,
    });
    res.status(204).end();
  })
);

// ─── Sinistres (SinistreRelax, tous produits confondus) ───

type ProduitTypeClient = "generique" | "incendie" | "accident";

async function enrichirSinistres(
  rows: Awaited<ReturnType<typeof prisma.sinistreRelax.findMany>>
) {
  const idsIncendie = rows.filter((r) => r.produitType === "incendie").map((r) => r.souscriptionIncendieId!);
  const idsAccident = rows.filter((r) => r.produitType === "accident").map((r) => r.souscriptionAccidentId!);
  const idsGenerique = rows.filter((r) => r.produitType === "generique").map((r) => r.souscriptionId!);

  const [incendies, accidents, generiques] = await Promise.all([
    idsIncendie.length ? prisma.souscriptionIncendie.findMany({ where: { id: { in: idsIncendie } } }) : [],
    idsAccident.length ? prisma.souscriptionAccident.findMany({ where: { id: { in: idsAccident } } }) : [],
    idsGenerique.length
      ? prisma.souscription.findMany({
          where: { id: { in: idsGenerique } },
          include: { produit: { select: { libelle: true } } },
        })
      : [],
  ]);
  const mapInc = new Map(incendies.map((s) => [s.id, s]));
  const mapAcc = new Map(accidents.map((s) => [s.id, s]));
  const mapGen = new Map(generiques.map((s) => [s.id, s]));

  return rows.map((r) => {
    const souscriptionId = r.souscriptionIncendieId ?? r.souscriptionAccidentId ?? r.souscriptionId ?? "";
    let clientNom: string | null = null;
    let clientPrenom: string | null = null;
    let clientTelephone = "";
    let numeroPolice: string | null = null;
    let produitLibelle = r.produitType;
    let pieceIdentiteUrl: string | null = null;

    if (r.produitType === "incendie") {
      const s = mapInc.get(souscriptionId);
      if (s) {
        clientNom = s.nom;
        clientPrenom = s.prenom;
        clientTelephone = s.telephone;
        numeroPolice = numeroPoliceIncendieSynthetique(s.id, s.dateDebut ?? s.createdAt);
        pieceIdentiteUrl = s.pieceIdentiteUrl;
      }
      produitLibelle = "Incendie Habitation en Inclusion";
    } else if (r.produitType === "accident") {
      const s = mapAcc.get(souscriptionId);
      if (s) {
        clientNom = s.nom;
        clientPrenom = s.prenom;
        clientTelephone = s.telephone;
        numeroPolice = s.numeroPolice;
        pieceIdentiteUrl = s.pieceIdentiteUrl;
      }
      produitLibelle = "Accidents (historique)";
    } else {
      const s = mapGen.get(souscriptionId);
      if (s) {
        clientNom = s.nom;
        clientPrenom = s.prenom;
        clientTelephone = s.telephone;
        numeroPolice = s.numeroPolice;
        produitLibelle = s.produit.libelle;
        pieceIdentiteUrl = s.pieceIdentiteUrl;
      }
    }

    return {
      id: r.id,
      produitType: r.produitType,
      souscriptionId,
      numeroSinistre: r.numeroSinistre,
      typeEvenement: r.typeEvenement,
      dateSurvenance: r.dateSurvenance,
      description: r.description,
      photosAccidentUrls: r.photosAccidentUrls,
      statut: r.statut,
      motifRejet: r.motifRejet,
      analyseIA: r.analyseIA,
      analyseIAAt: r.analyseIAAt,
      // Règlement saisi pour le S/P (null tant que l'admin ne l'a pas enregistré).
      montantRegle: r.montantRegle,
      dateReglement: r.dateReglement,
      referenceReglement: r.referenceReglement,
      piecesManquantes: r.piecesManquantes,
      declareParAdmin: r.declareParAdminId != null,
      createdAt: r.createdAt,
      clientNom,
      clientPrenom,
      clientTelephone,
      numeroPolice,
      produitLibelle,
      pieceIdentiteUrl,
    };
  });
}

/** Liste unifiée des sinistres, tous produits confondus (filtrable statut/produitType/souscriptionId). */
assurancesBrancheRouter.get(
  "/sinistres",
  asyncHandler(async (req, res) => {
    const { statut, produitType, souscriptionId } = req.query as {
      statut?: string;
      produitType?: string;
      souscriptionId?: string;
    };
    const rows = await prisma.sinistreRelax.findMany({
      where: {
        // « a_enregistrer » : traités dont le règlement n'est pas encore saisi (absents du S/P).
        ...(statut === "a_enregistrer"
          ? { statut: "traite" as const, montantRegle: null }
          : { statut: (statut as "declare" | "en_cours" | "traite" | "rejete") || undefined }),
        produitType: produitType || undefined,
        ...(souscriptionId
          ? {
              OR: [
                { souscriptionId },
                { souscriptionIncendieId: souscriptionId },
                { souscriptionAccidentId: souscriptionId },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
    });
    res.json(await enrichirSinistres(rows));
  })
);

/** Transition manuelle du statut d'un sinistre — l'analyse IA (voir services/fraudeIA.ts) est purement indicative, jamais automatisée. */
const statutSinistreSchema = z.object({
  statut: z.enum(["traite", "rejete"]),
  motifRejet: z.string().min(1).max(1000).optional(),
});
assurancesBrancheRouter.patch(
  "/sinistres/:id/statut",
  asyncHandler(async (req: AuthedRequest, res) => {
    const data = statutSinistreSchema.parse(req.body);
    if (data.statut === "rejete" && !data.motifRejet?.trim()) {
      return res.status(400).json({ error: "Le motif de rejet est obligatoire." });
    }
    const sinistre = await prisma.sinistreRelax.findUnique({ where: { id: req.params.id } });
    if (!sinistre) return res.status(404).json({ error: "Introuvable" });
    const updated = await prisma.sinistreRelax.update({
      where: { id: sinistre.id },
      data: {
        statut: data.statut,
        motifRejet: data.statut === "rejete" ? data.motifRejet!.trim() : null,
      },
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "sinistre",
      objetId: updated.id,
      valeurApres: { statut: updated.statut, motifRejet: updated.motifRejet },
    });
    await notifierSinistreOcabs(updated.id);
    res.json(updated);
  })
);

/**
 * Enregistrement du règlement d'un sinistre traité (2026-12-17) : montant réglé, date, référence.
 * Alimente le ratio S/P (services/sinistralite.ts). Modifiable (correction de saisie), journalisé
 * avec l'avant/après ; réservé aux sinistres au statut « traité ».
 */
const reglementSinistreSchema = z.object({
  montantRegle: z.number({ invalid_type_error: "Montant réglé invalide." }).int("Montant réglé : nombre entier de FCFA.").min(0, "Le montant réglé ne peut pas être négatif.").max(1_000_000_000, "Montant réglé trop élevé."),
  dateReglement: z.coerce.date({ errorMap: () => ({ message: "Date de règlement invalide." }) }),
  referenceReglement: z.string().trim().max(120).optional().transform((v) => v || null),
});
assurancesBrancheRouter.post(
  "/sinistres/:id/reglement",
  asyncHandler(async (req: AuthedRequest, res) => {
    const parsed = reglementSinistreSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Données invalides" });
    const data = parsed.data;
    if (data.dateReglement.getTime() > Date.now() + 24 * 3600 * 1000) {
      return res.status(400).json({ error: "La date de règlement ne peut pas être dans le futur." });
    }
    const sinistre = await prisma.sinistreRelax.findUnique({ where: { id: req.params.id } });
    if (!sinistre) return res.status(404).json({ error: "Introuvable" });
    if (sinistre.statut !== "traite") {
      return res.status(409).json({ error: "Validez d'abord le sinistre : seul un sinistre traité peut être enregistré pour le S/P." });
    }
    const updated = await prisma.sinistreRelax.update({
      where: { id: sinistre.id },
      data: {
        montantRegle: data.montantRegle,
        dateReglement: data.dateReglement,
        referenceReglement: data.referenceReglement,
        reglementParAdminId: req.user!.sub,
      },
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "sinistre_reglement",
      objetId: updated.id,
      valeurAvant: sinistre.montantRegle != null
        ? { montantRegle: sinistre.montantRegle, dateReglement: sinistre.dateReglement, referenceReglement: sinistre.referenceReglement }
        : undefined,
      valeurApres: { montantRegle: updated.montantRegle, dateReglement: updated.dateReglement, referenceReglement: updated.referenceReglement },
    });
    await notifierSinistreOcabs(updated.id);
    res.json(updated);
  })
);

/**
 * Pièces manquantes d'un dossier (2026-12-30) : liste libre que le gestionnaire tient à jour (vide = rien
 * ne manque). Renvoyée à O'CABS par l'API et poussée par webhook pour l'afficher dans « Mon assurance ».
 */
const piecesManquantesSchema = z.object({
  piecesManquantes: z.array(z.string().trim().min(1, "Pièce vide.").max(200, "Libellé de pièce trop long.")).max(20, "20 pièces au plus."),
});
assurancesBrancheRouter.patch(
  "/sinistres/:id/pieces-manquantes",
  asyncHandler(async (req: AuthedRequest, res) => {
    const parsed = piecesManquantesSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Données invalides" });
    const sinistre = await prisma.sinistreRelax.findUnique({ where: { id: req.params.id } });
    if (!sinistre) return res.status(404).json({ error: "Introuvable" });
    const pieces = [...new Set(parsed.data.piecesManquantes)];
    const updated = await prisma.sinistreRelax.update({ where: { id: sinistre.id }, data: { piecesManquantes: pieces } });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "sinistre",
      objetId: updated.id,
      valeurAvant: { piecesManquantes: sinistre.piecesManquantes },
      valeurApres: { piecesManquantes: updated.piecesManquantes },
    });
    await notifierSinistreOcabs(updated.id);
    res.json(updated);
  })
);

/** Ratio S/P (sinistres réglés / primes encaissées), global et par produit ; `?annee=2026`, `?from=&to=` (tableau de bord) ou toutes années. */
assurancesBrancheRouter.get(
  "/sinistralite",
  asyncHandler(async (req, res) => {
    const brut = typeof req.query.annee === "string" ? Number(req.query.annee) : NaN;
    const annee = Number.isInteger(brut) && brut >= 2000 && brut <= 2100 ? brut : null;
    // Filtre Du/Au du tableau de bord (AAAA-MM-JJ), mêmes bornes que parseFiltres : jour de fin inclus.
    const jour = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    const from = jour(req.query.from);
    const to = jour(req.query.to);
    const periode = from || to
      ? {
          gte: from ? new Date(`${from}T00:00:00`) : undefined,
          lt: to ? new Date(new Date(`${to}T00:00:00`).getTime() + 24 * 3600 * 1000) : undefined,
        }
      : undefined;
    res.json(await calculerSinistralite(annee, periode));
  })
);

/**
 * Graphiques du tableau de bord (refonte visuelle 2026-12-30) : évolution des 12 derniers mois
 * (indépendante du filtre Du/Au, toujours glissante) et top 8 des partenaires sur la période.
 * `?sousBranche=` filtre les deux (bouton « Assurance » du tableau de bord).
 */
assurancesBrancheRouter.get(
  "/tableau-de-bord/graphiques",
  asyncHandler(async (req, res) => {
    const f = parseFiltres(req.query as Record<string, string | undefined>);
    const [evolution, partenaires] = await Promise.all([
      evolutionMensuelle(12, f.sousBranche),
      classementPartenaires({ gte: f.from, lte: f.to }, f.sousBranche, 8),
    ]);
    res.json({ evolution, partenaires });
  })
);

// ─── Déclaration d'un sinistre par l'admin (2026-12-18) ───
// Demande : « donne la possibilité à l'admin d'enregistrer les sinistres via l'espace admin dans la
// page Sinistres ». Même rattachement que la déclaration client (routes/client.ts POST /sinistres),
// mais le contrat est choisi par recherche (téléphone, n° de police, nom) et un sinistre déjà réglé
// peut être saisi d'emblée « traité » avec son règlement, pour entrer directement dans le S/P.
// Placé après reglementSinistreSchema, réutilisé ci-dessous (const : doit être déclarée avant usage).

type ContratSinistrable = {
  produitType: "generique" | "accident" | "incendie";
  id: string;
  produitLibelle: string;
  numeroPolice: string | null;
  clientNom: string;
  telephone: string;
  dateFin: Date | null;
};

/** Contrats confirmés de la branche pouvant recevoir un sinistre, recherchés par téléphone, n° de police ou nom (≥ 3 caractères). */
assurancesBrancheRouter.get(
  "/sinistres/contrats",
  asyncHandler(async (req, res) => {
    const q = String(req.query.q ?? "").trim().slice(0, 60);
    if (q.length < 3) return res.json([]);
    const contient = { contains: q, mode: "insensitive" as const };
    const identite = [{ telephone: { contains: q } }, { nom: contient }, { prenom: contient }];
    const [generiques, accidents, incendies] = await Promise.all([
      prisma.souscription.findMany({
        where: {
          waveStatut: "confirme",
          produit: produitsDeGestion(),
          OR: [...identite, { numeroPolice: contient }],
        },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { id: true, numeroPolice: true, nom: true, prenom: true, telephone: true, dateFin: true, produit: { select: { libelle: true } } },
      }),
      prisma.souscriptionAccident.findMany({
        where: { waveStatut: "confirme", OR: [...identite, { numeroPolice: contient }] },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { id: true, numeroPolice: true, nom: true, prenom: true, telephone: true, dateFin: true },
      }),
      prisma.souscriptionIncendie.findMany({
        where: { statut: "complet", OR: identite },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { id: true, nom: true, prenom: true, telephone: true, dateDebut: true, createdAt: true },
      }),
    ]);
    const nomComplet = (p: string | null, n: string | null) => [p, n].filter(Boolean).join(" ") || "—";
    const contrats: ContratSinistrable[] = [
      ...generiques.map((s) => ({
        produitType: "generique" as const, id: s.id, produitLibelle: s.produit.libelle, numeroPolice: s.numeroPolice,
        clientNom: nomComplet(s.prenom, s.nom), telephone: s.telephone, dateFin: s.dateFin,
      })),
      ...accidents.map((s) => ({
        produitType: "accident" as const, id: s.id, produitLibelle: "Accidents (historique)", numeroPolice: s.numeroPolice,
        clientNom: nomComplet(s.prenom, s.nom), telephone: s.telephone, dateFin: s.dateFin,
      })),
      ...incendies.map((s) => ({
        produitType: "incendie" as const, id: s.id, produitLibelle: "Incendie Habitation en Inclusion",
        numeroPolice: numeroPoliceIncendieSynthetique(s.id, s.dateDebut ?? s.createdAt),
        clientNom: nomComplet(s.prenom, s.nom), telephone: s.telephone, dateFin: null,
      })),
    ];
    res.json(contrats);
  })
);

const declarationAdminSchema = z.object({
  cible: z.object({ produitType: z.enum(["generique", "accident", "incendie"]), id: z.string().min(1) }, {
    errorMap: () => ({ message: "Choisissez le contrat concerné." }),
  }),
  typeEvenement: z.string().trim().min(1, "Le type d'événement est obligatoire.").max(120),
  dateSurvenance: z.coerce.date({ errorMap: () => ({ message: "Date de survenance invalide." }) }),
  description: z.string().trim().max(2000).optional().transform((v) => v || undefined),
  photosAccidentUrls: z
    .array(z.string().max(2_000_000).regex(/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+=*$/, "Image invalide"))
    .max(5, "5 photos au maximum.")
    .optional(),
  // Sinistre déjà réglé : enregistré directement « traité », avec son règlement (entre dans le S/P).
  reglement: reglementSinistreSchema.optional(),
});
assurancesBrancheRouter.post(
  "/sinistres",
  asyncHandler(async (req: AuthedRequest, res) => {
    const parsed = declarationAdminSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Données invalides" });
    const data = parsed.data;
    const demain = Date.now() + 24 * 3600 * 1000;
    if (data.dateSurvenance.getTime() > demain) {
      return res.status(400).json({ error: "La date de survenance ne peut pas être dans le futur." });
    }
    if (data.reglement && data.reglement.dateReglement.getTime() > demain) {
      return res.status(400).json({ error: "La date de règlement ne peut pas être dans le futur." });
    }

    const { produitType, id } = data.cible;
    let produitCode: string;
    if (produitType === "incendie") {
      if (!(await prisma.souscriptionIncendie.findUnique({ where: { id }, select: { id: true } }))) return res.status(404).json({ error: "Contrat introuvable." });
      produitCode = "incendie";
    } else if (produitType === "accident") {
      if (!(await prisma.souscriptionAccident.findUnique({ where: { id }, select: { id: true } }))) return res.status(404).json({ error: "Contrat introuvable." });
      produitCode = "accident";
    } else {
      const s = await prisma.souscription.findUnique({ where: { id }, select: { produit: { select: { code: true } } } });
      if (!s) return res.status(404).json({ error: "Contrat introuvable." });
      produitCode = s.produit.code;
    }

    const created = await prisma.sinistreRelax.create({
      data: {
        produitType,
        souscriptionId: produitType === "generique" ? id : undefined,
        souscriptionIncendieId: produitType === "incendie" ? id : undefined,
        souscriptionAccidentId: produitType === "accident" ? id : undefined,
        numeroSinistre: "TMP",
        typeEvenement: data.typeEvenement,
        dateSurvenance: data.dateSurvenance,
        description: data.description,
        photosAccidentUrls: data.photosAccidentUrls ?? [],
        declareParAdminId: req.user!.sub,
        ...(data.reglement
          ? {
              statut: "traite" as const,
              montantRegle: data.reglement.montantRegle,
              dateReglement: data.reglement.dateReglement,
              referenceReglement: data.reglement.referenceReglement,
              reglementParAdminId: req.user!.sub,
            }
          : {}),
      },
    });
    const sinistre = await prisma.sinistreRelax.update({
      where: { id: created.id },
      data: { numeroSinistre: numeroSinistre(produitCode, created.id) },
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "creation",
      objetType: "sinistre",
      objetId: sinistre.id,
      valeurApres: {
        numeroSinistre: sinistre.numeroSinistre,
        contrat: data.cible,
        typeEvenement: sinistre.typeEvenement,
        statut: sinistre.statut,
        montantRegle: sinistre.montantRegle,
      },
    });
    // Analyse anti-fraude IA, comme pour une déclaration client — indicative, ne bloque jamais.
    analyserSinistreIA(sinistre.id).catch((e) => console.error("[fraudeIA]", e));
    const [enrichi] = await enrichirSinistres([sinistre]);
    res.status(201).json(enrichi);
  })
);

// ─── Pièces justificatives déposées par le client ───

/**
 * Photos fournies par le client à la souscription (pièce d'identité + selfie),
 * pour consultation/téléchargement par l'admin. Non incluses dans les listes
 * de clients : ce sont des data URL volumineuses, on ne les charge qu'à la
 * demande, contrat par contrat. Résolution identique à
 * services/fraudeIA.ts::resoudreIdentite (colonne dédiée sur les modèles
 * historiques, colonne puis table Document sur le modèle générique).
 */
assurancesBrancheRouter.get(
  "/clients/:produitType/:id/photos",
  asyncHandler(async (req: AuthedRequest, res) => {
    const produitType = req.params.produitType as ProduitTypeClient;
    const id = req.params.id;

    if (produitType === "incendie") {
      const s = await prisma.souscriptionIncendie.findUnique({ where: { id } });
      if (!s) return res.status(404).json({ error: "Introuvable" });
      return res.json({ pieceIdentiteUrl: s.pieceIdentiteUrl, selfieUrl: s.selfieUrl, typePiece: null });
    }

    if (produitType === "accident") {
      const s = await prisma.souscriptionAccident.findUnique({ where: { id } });
      if (!s) return res.status(404).json({ error: "Introuvable" });
      return res.json({ pieceIdentiteUrl: s.pieceIdentiteUrl, selfieUrl: s.selfieUrl, typePiece: null });
    }

    const s = await prisma.souscription.findUnique({ where: { id } });
    if (!s) return res.status(404).json({ error: "Introuvable" });
    const documents = await prisma.document.findMany({
      where: { souscriptionId: id, type: { in: ["CNI", "Permis", "Passeport", "Autres", "Selfie"] } },
      orderBy: { createdAt: "desc" },
    });
    const piece = documents.find((d) => d.type === "CNI" || d.type === "Permis" || d.type === "Passeport" || d.type === "Autres");
    const selfie = documents.find((d) => d.type === "Selfie");
    // Facture CIE/SODECI (SecurHome, SecurHome+) et carte grise (SecurMoto) — services/champsDommages.ts.
    const justificatifs = await prisma.document.findMany({
      where: { souscriptionId: id, type: { in: ["Facture", "CarteGrise"] } },
      orderBy: { createdAt: "desc" },
    });
    res.json({
      pieceIdentiteUrl: s.pieceIdentiteUrl ?? piece?.url ?? null,
      selfieUrl: selfie?.url ?? null,
      typePiece: s.pieceIdentiteUrl ? null : piece?.type ?? null,
      factureUrl: justificatifs.find((d) => d.type === "Facture")?.url ?? null,
      carteGriseUrl: justificatifs.find((d) => d.type === "CarteGrise")?.url ?? null,
    });
  })
);

// ─── Accès client (réinitialisation de mot de passe) ───

/**
 * Réinitialise le mot de passe de l'espace client d'une souscription, à la
 * demande du client ou à tout moment — envoyé par SMS (voir
 * services/notify.ts::messageReinitialisationMotDePasse) ET renvoyé une seule
 * fois à l'admin, qui peut le communiquer lui-même quand le SMS n'arrive pas.
 * Ouvert à tout admin (retiré de isSuper/requireAnySuperAdmin sur demande
 * explicite — voir mémoire acces-espace-client-tout-admin), contrairement à
 * PATCH .../photo-carte et DELETE .../souscriptions/:id qui restent réservés
 * au Super Administrateur.
 */
assurancesBrancheRouter.post(
  "/clients/:produitType/:id/reinitialiser-mot-de-passe",
  asyncHandler(async (req: AuthedRequest, res) => {
    const produitType = req.params.produitType as ProduitTypeClient;
    const id = req.params.id;
    const motDePasse = genererMotDePasseClient();
    const hash = await bcrypt.hash(motDePasse, 10);

    let telephone: string;
    let numeroPolice: string | null;

    if (produitType === "incendie") {
      const s = await prisma.souscriptionIncendie.findUnique({ where: { id } });
      if (!s) return res.status(404).json({ error: "Introuvable" });
      await prisma.souscriptionIncendie.update({ where: { id }, data: { clientPasswordHash: hash } });
      telephone = s.telephone;
      numeroPolice = numeroPoliceIncendieSynthetique(s.id, s.dateDebut ?? s.createdAt);
    } else if (produitType === "accident") {
      const s = await prisma.souscriptionAccident.findUnique({ where: { id } });
      if (!s) return res.status(404).json({ error: "Introuvable" });
      await prisma.souscriptionAccident.update({ where: { id }, data: { clientPasswordHash: hash } });
      telephone = s.telephone;
      numeroPolice = s.numeroPolice;
    } else {
      const s = await prisma.souscription.findUnique({ where: { id } });
      if (!s) return res.status(404).json({ error: "Introuvable" });
      await prisma.souscription.update({ where: { id }, data: { clientPasswordHash: hash } });
      telephone = s.telephone;
      numeroPolice = s.numeroPolice;
    }

    // La connexion client (auth.ts POST /client/login) vérifie le mot de passe sur le contrat le PLUS
    // RÉCENT de ce numéro, pas forcément celui-ci : on aligne donc tous les contrats du même téléphone
    // qui ont déjà un espace client, sinon le mot de passe communiqué serait refusé (2e produit).
    const memeCompte = { telephone, clientPasswordHash: { not: null } };
    await Promise.all([
      prisma.souscription.updateMany({ where: memeCompte, data: { clientPasswordHash: hash } }),
      prisma.souscriptionIncendie.updateMany({ where: memeCompte, data: { clientPasswordHash: hash } }),
      prisma.souscriptionAccident.updateMany({ where: memeCompte, data: { clientPasswordHash: hash } }),
    ]);

    const lienConnexion = lienClientRelax();
    const sms = await sendSMS(telephone, messageReinitialisationMotDePasse(numeroPolice ?? "—", motDePasse, lienConnexion));
    // Le mot de passe n'est JAMAIS journalisé (seule l'empreinte bcrypt est en base).
    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "client_mot_de_passe",
      objetId: id,
    });
    // Affiché UNE fois à l'admin (2026-11-24) pour qu'il le communique au client quand le SMS n'arrive
    // pas : rien ne permet de le relire ensuite (il faudrait réinitialiser à nouveau). Jamais mis en cache.
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, motDePasse, telephone, lienConnexion, smsEnvoye: sms.ok });
  })
);
