import { produitsDeGestion, sousBrancheDeGestion } from "../services/sousBranches.js";
import { Router, type Response } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { estSuperAdminBranche, requireAuth, requireSuperAdminBranche, type AuthedRequest } from "../auth.js";
import {
  enregistrerReferences,
  ErreurCarteNovelia,
  etatCarteNovelia,
  forcerSynchronisation,
  type EtatCarteNovelia,
} from "../services/carteNovelia.js";
import { asyncHandler, toCsv, sendCsv } from "../util.js";
import { logAction } from "../journal.js";
import { SANS_IMAGES_GENERIQUE, SANS_LOURD_GENERIQUE, allegerJsonSouscription, avecDonneesAllegees } from "../services/allegement.js";
import { PRODUITS_SANTE, estProduitSante, tauxDepuisCleFormuleSante } from "../services/assurancesSante.js";

/**
 * Routes admin pour la sous-branche "Assurances Accidents" (refonte
 * Incendie/Accident) — mêmes patrons que relax.ts (modèle générique
 * Produit/Souscription), mais filtrées par `Produit.sousBranche` plutôt que
 * par `Produit.branche` : ces produits restent rattachés à
 * Branche.INCENDIE_ACCIDENT (permissions super-admin inchangées), l'ancien
 * Incendie/Accident et cette sous-branche cohabitant sous la même branche.
 */
export const assurancesAccidentsRouter = Router();
assurancesAccidentsRouter.use(requireAuth("admin"));

const SOUS_BRANCHE = "ASSURANCES_ACCIDENTS";

async function produitsSousBranche() {
  return prisma.produit.findMany({ where: produitsDeGestion(SOUS_BRANCHE) });
}

async function resolveProduitId(code: string) {
  const p = await prisma.produit.findUnique({ where: { code } });
  return p && sousBrancheDeGestion(p) === SOUS_BRANCHE ? p.id : undefined;
}

/**
 * Produits Assurances Dommages à tarif fixe (TarifProduit), édités depuis
 * cette même page admin "Tarifs" bien qu'ils ne soient pas de la sous-branche
 * ASSURANCES_ACCIDENTS — même exception explicite que
 * PRODUITS_COMMISSION_TAUX_UNIQUE ci-dessous pour la commission SecurHome+.
 */
const PRODUITS_DOMMAGES_TARIF_FIXE = ["securhome"] as const;

function produitAutoriseTarifs(p: { sousBranche: string | null; code: string }) {
  return (
    p.sousBranche === SOUS_BRANCHE ||
    (PRODUITS_DOMMAGES_TARIF_FIXE as readonly string[]).includes(p.code) ||
    // Assurances Santé (Solo, Duo, Famille) : tarif fixe par formule, édité ici aussi.
    estProduitSante(p.code)
  );
}

const MESSAGE_CLE_FORMULE_SANTE =
  "Pour un produit Santé, le libellé de la formule commence par son taux de prise en charge (ex. 70, 80, 80-2).";

async function resolveProduitIdTarifs(code: string) {
  const p = await prisma.produit.findUnique({ where: { code } });
  return p && produitAutoriseTarifs(p) ? p.id : undefined;
}

/** Vue d'ensemble de la sous-branche (pour le tableau de bord dédié) */
assurancesAccidentsRouter.get(
  "/overview",
  asyncHandler(async (req, res) => {
    const produits = await produitsSousBranche();
    // Un seul regroupement SQL au lieu de 2 comptages par produit (~40 requêtes).
    const parStatut = await prisma.souscription.groupBy({
      by: ["produitId", "waveStatut"],
      where: { produitId: { in: produits.map((p) => p.id) }, waveStatut: { in: ["confirme", "en_attente", "echoue"] } },
      _count: { _all: true },
    });
    const nombre = (produitId: string, statuts: string[]) =>
      parStatut.filter((g) => g.produitId === produitId && g.waveStatut && statuts.includes(g.waveStatut)).reduce((t, g) => t + g._count._all, 0);
    const counts = produits.map((p) => ({
      produit: p.code,
      libelle: p.libelle,
      confirmes: nombre(p.id, ["confirme"]),
      enAttente: nombre(p.id, ["en_attente", "echoue"]),
    }));
    // Compte les partenaires ayant soit un QR précis pour l'un de ces
    // produits (comportement historique), soit un QR "sélecteur" scopé à
    // cette sous-branche, soit le nouveau QR unique (refonte 2026-08-07 —
    // ni produit précis ni sousBranche, un partenaire au QR unique peut
    // vendre dans les deux Assurances donc compte pour les deux dashboards).
    const partenaires = await prisma.partenaire.count({
      where: {
        qrCodes: {
          some: {
            OR: [
              { produitId: { in: produits.map((p) => p.id) } },
              { sousBranche: SOUS_BRANCHE },
              { produitId: null, sousBranche: null },
            ],
          },
        },
      },
    });
    const derniers = await prisma.souscription.findMany({
      where: { produitId: { in: produits.map((p) => p.id) }, waveStatut: "confirme" },
      take: 5,
      orderBy: { createdAt: "desc" },
      omit: SANS_IMAGES_GENERIQUE,
      include: { partenaire: { select: { nomCommerce: true } }, produit: { select: { code: true, libelle: true } } },
    });
    res.json({ partenaires, produits: counts, derniers: derniers.map(allegerJsonSouscription) });
  })
);

// Fenêtre de la liste "Renouvellements à venir" — 5 jours avant l'échéance
// (aligné sur le rappel SMS automatique J-5, voir services/relances.ts).
const RENOUVELLEMENT_FENETRE_MS = 5 * 24 * 60 * 60 * 1000;

/**
 * Liste des souscriptions de la sous-branche, filtrable par produit /
 * partenaire / attente. `renouvellementProche=1` : échéances (dateFin) à J-5
 * ou déjà dépassées — pas de borne basse, un client en retard doit rester
 * visible tant qu'il n'a pas renouvelé — pour la section d'alerte ; exclut
 * toujours RelaxMoto/Auto (cycleFacturation non-null, leur propre
 * renouvellement se fait côté espace client, pas via relance admin).
 */
assurancesAccidentsRouter.get(
  "/souscriptions",
  asyncHandler(async (req, res) => {
    const { produit, attente, partenaireId, renouvellementProche } = req.query as {
      produit?: string;
      attente?: string;
      partenaireId?: string;
      renouvellementProche?: string;
    };
    const produitId = produit ? await resolveProduitId(produit) : undefined;
    if (produit && !produitId) return res.status(404).json({ error: "Produit inconnu" });

    const produits = await produitsSousBranche();
    const produitIds = produitId ? [produitId] : produits.map((p) => p.id);
    const procheDeLecheance = renouvellementProche === "1";

    const rows = await prisma.souscription.findMany({
      where: {
        produitId: { in: produitIds },
        waveStatut: attente === "1" ? { in: ["en_attente", "echoue"] } : "confirme",
        partenaireId: partenaireId || undefined,
        ...(procheDeLecheance
          ? {
              cycleFacturation: null,
              // RelaxVoyage (trajet ponctuel de 24h) ne se renouvelle jamais —
              // ne doit donc jamais apparaître dans l'alerte "renouvellements
              // à venir" (voir aussi POST .../relance-renouvellement).
              produit: { code: { not: "relaxvoyage" } },
              dateFin: { lte: new Date(Date.now() + RENOUVELLEMENT_FENETRE_MS) },
            }
          : {}),
      },
      // Photo de pièce d'identité et JSON `donneesSpecifiques` (signature)
      // hors de la requête, relus allégés (voir services/allegement.ts).
      omit: SANS_LOURD_GENERIQUE,
      include: {
        partenaire: { select: { nomCommerce: true, nomResponsable: true } },
        produit: { select: { code: true, libelle: true } },
        client: { select: { identifiant: true } },
        // Suivi NOVELIA de la carte de prise en charge : n° de police NOVELIA (distinct
        // du n° de police SIM `numeroPolice`) et état de la synchronisation. La ligne
        // brute n'est jamais renvoyée (son lien porte un jeton NOVELIA).
        carte: true,
      },
      orderBy: procheDeLecheance ? { dateFin: "asc" } : { createdAt: "desc" },
    });
    res.json(
      (await avecDonneesAllegees(rows)).map(allegerJsonSouscription).map((r) => ({
        ...r,
        clientPasswordHash: undefined,
        espaceClientActif: !!r.clientPasswordHash,
        partenaireNom: r.partenaire.nomCommerce,
        partenaireResponsable: r.partenaire.nomResponsable,
        clientIdentifiant: r.client?.identifiant ?? null,
        client: undefined,
        numeroPoliceNovelia: r.carte?.numeroPoliceNovelia ?? null,
        carteNovelia: etatCarteNovelia(
          { waveStatut: r.waveStatut, dateFin: r.dateFin ? new Date(r.dateFin) : null, produit: r.produit },
          r.carte
        ),
        carte: undefined,
      }))
    );
  })
);

// ─── Carte de prise en charge NOVELIA : reprise après un échec ───────────────
// L'authentification et la branche sont exigées au montage (index.ts) : tout admin Accidents.

async function souscriptionDeLaBranche(id: string): Promise<boolean> {
  const s = await prisma.souscription.findFirst({ where: { id, produit: produitsDeGestion(SOUS_BRANCHE) }, select: { id: true } });
  return !!s;
}

/** Exécute une action NOVELIA, la journalise (succès comme refus de NOVELIA) et renvoie le nouvel état. */
async function actionCarteNovelia(
  req: AuthedRequest,
  res: Response,
  action: string,
  executer: () => Promise<EtatCarteNovelia>
) {
  if (!(await souscriptionDeLaBranche(req.params.id))) return res.status(404).json({ error: "Souscription introuvable" });
  try {
    const etat = await executer();
    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "carte_novelia",
      objetId: req.params.id,
      valeurApres: { action, etat: etat.etat, cause: etat.cause, numeroPoliceNovelia: etat.numeroPolice, bordereau: etat.bordereau },
    });
    res.json(etat);
  } catch (e) {
    if (e instanceof ErreurCarteNovelia) return res.status(e.status).json({ error: e.message, code: e.code });
    throw e;
  }
}

assurancesAccidentsRouter.post(
  "/souscriptions/:id/carte-novelia/synchroniser",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { confirmerRejet } = z.object({ confirmerRejet: z.boolean().default(false) }).parse(req.body ?? {});
    await actionCarteNovelia(req, res, "synchronisation", () =>
      forcerSynchronisation(req.params.id, { superAdmin: estSuperAdminBranche(req.user, "INCENDIE_ACCIDENT"), confirmerRejet })
    );
  })
);

assurancesAccidentsRouter.post(
  "/souscriptions/:id/carte-novelia/references",
  requireSuperAdminBranche("INCENDIE_ACCIDENT"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const saisie = z
      .object({
        lienOuBordereau: z.string().trim().min(3).max(2000),
        numeroPolice: z.string().trim().min(1).max(60),
        numeroCarte: z.string().trim().max(60).optional(),
      })
      .parse(req.body ?? {});
    await actionCarteNovelia(req, res, "saisie_references", () => enregistrerReferences(req.params.id, saisie));
  })
);

assurancesAccidentsRouter.get(
  "/souscriptions/export.csv",
  asyncHandler(async (req: AuthedRequest, res) => {
    const produits = await produitsSousBranche();
    const rows = await prisma.souscription.findMany({
      where: { produitId: { in: produits.map((p) => p.id) } },
      select: {
        id: true,
        telephone: true,
        nom: true,
        prenom: true,
        montantPrime: true,
        waveStatut: true,
        numeroPolice: true,
        createdAt: true,
        partenaire: { select: { nomCommerce: true, nomResponsable: true } },
        produit: { select: { libelle: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "export",
      objetType: "souscription",
      objetId: "CSV",
    });
    sendCsv(
      res,
      "clients_assurances_accidents.csv",
      toCsv(
        rows.map((r) => ({
          id: r.id,
          produit: r.produit.libelle,
          telephone: r.telephone,
          nom: r.nom ?? "",
          prenom: r.prenom ?? "",
          montantPrime: r.montantPrime,
          waveStatut: r.waveStatut ?? "",
          numeroPolice: r.numeroPolice ?? "",
          partenaire: r.partenaire.nomResponsable || r.partenaire.nomCommerce,
          date: r.createdAt.toISOString(),
        }))
      )
    );
  })
);

/** Documents (CNI/Permis/Selfie) déposés pour une souscription */
assurancesAccidentsRouter.get(
  "/souscriptions/:id/documents",
  asyncHandler(async (req, res) => {
    const documents = await prisma.document.findMany({
      where: { souscriptionId: req.params.id },
      orderBy: { createdAt: "desc" },
    });
    res.json(documents);
  })
);

assurancesAccidentsRouter.delete(
  "/souscriptions/:id",
  requireSuperAdminBranche("INCENDIE_ACCIDENT"),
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

/**
 * Tarifs (formules) éditables d'un produit de la sous-branche — commission
 * réglable indépendamment de la prime, sur le modèle des barèmes IMF.
 */
assurancesAccidentsRouter.get(
  "/produits/:code/tarifs",
  asyncHandler(async (req, res) => {
    const produitId = await resolveProduitIdTarifs(req.params.code);
    if (!produitId) return res.status(404).json({ error: "Produit inconnu" });
    const tarifs = await prisma.tarifProduit.findMany({
      where: { produitId },
      orderBy: { prime: "desc" },
    });
    res.json(tarifs);
  })
);

const tarifChampsSchema = {
  libelleVariante: z.string().min(1).max(60).nullish(),
  prime: z.number().finite().min(0),
  primeHT: z.number().finite().min(0).nullish(),
  fg: z.number().finite().min(0).nullish(),
  taxes: z.number().finite().min(0).nullish(),
  capitalGaranti: z.number().finite().min(0),
  commission: z.number().finite().min(0),
};

const tarifPatchSchema = z.object(tarifChampsSchema).partial();

assurancesAccidentsRouter.patch(
  "/tarifs/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    const data = tarifPatchSchema.parse(req.body);
    const tarif = await prisma.tarifProduit.findUnique({
      where: { id: Number(req.params.id) },
      include: { produit: true },
    });
    if (!tarif || !produitAutoriseTarifs(tarif.produit)) {
      return res.status(404).json({ error: "Tarif introuvable" });
    }
    // Assurances Santé : le taux de prise en charge suit le libellé de la
    // formule — un libellé sans taux rendrait la formule invendable.
    let donneesSpecifiques: { tauxPriseEnCharge: number } | undefined;
    if (estProduitSante(tarif.produit.code) && data.libelleVariante !== undefined) {
      const taux = tauxDepuisCleFormuleSante(data.libelleVariante);
      if (taux == null) return res.status(400).json({ error: MESSAGE_CLE_FORMULE_SANTE });
      donneesSpecifiques = { tauxPriseEnCharge: taux };
    }
    const updated = await prisma.tarifProduit.update({
      where: { id: tarif.id },
      data: { ...data, ...(donneesSpecifiques ? { donneesSpecifiques } : {}) },
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "tarif_produit",
      objetId: String(updated.id),
      valeurApres: updated,
    });
    res.json(updated);
  })
);

const tarifCreateSchema = z.object(tarifChampsSchema);

/** Ajoute une nouvelle formule (ligne TarifProduit) à un produit de la sous-branche. */
assurancesAccidentsRouter.post(
  "/produits/:code/tarifs",
  asyncHandler(async (req: AuthedRequest, res) => {
    const produitId = await resolveProduitIdTarifs(req.params.code);
    if (!produitId) return res.status(404).json({ error: "Produit inconnu" });
    const data = tarifCreateSchema.parse(req.body);
    const existante = await prisma.tarifProduit.findFirst({
      where: { produitId, libelleVariante: data.libelleVariante ?? null },
    });
    if (existante) return res.status(409).json({ error: "Une formule avec ce libellé existe déjà pour ce produit." });
    let donneesSpecifiques: { tauxPriseEnCharge: number } | undefined;
    if (estProduitSante(req.params.code)) {
      const taux = tauxDepuisCleFormuleSante(data.libelleVariante);
      if (taux == null) return res.status(400).json({ error: MESSAGE_CLE_FORMULE_SANTE });
      donneesSpecifiques = { tauxPriseEnCharge: taux };
    }
    const created = await prisma.tarifProduit.create({
      data: { produitId, ...data, ...(donneesSpecifiques ? { donneesSpecifiques } : {}) },
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "creation",
      objetType: "tarif_produit",
      objetId: String(created.id),
      valeurApres: created,
    });
    res.status(201).json(created);
  })
);

/** Supprime une formule (ligne TarifProduit) — réservé au Super Administrateur de la branche. */
assurancesAccidentsRouter.delete(
  "/tarifs/:id",
  requireSuperAdminBranche("INCENDIE_ACCIDENT"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const tarif = await prisma.tarifProduit.findUnique({
      where: { id: Number(req.params.id) },
      include: { produit: true },
    });
    if (!tarif || !produitAutoriseTarifs(tarif.produit)) {
      return res.status(404).json({ error: "Tarif introuvable" });
    }
    await prisma.tarifProduit.delete({ where: { id: tarif.id } });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "suppression",
      objetType: "tarif_produit",
      objetId: String(tarif.id),
      valeurAvant: tarif,
    });
    res.status(204).end();
  })
);

/**
 * Taux de commission par produit (décimal, appliqué sur la prime NETTE / HT)
 * réglé ici — voir services/commission.ts. Concerne :
 *  - SecurHome+ (devis calculé, pas de table de formules) ;
 *  - les produits Accidents du modèle générique (RelaxMoto/Auto,
 *    RelaxAccidents Frais Médicaux [+ Livreurs/Taxis], RelaxVoyage,
 *    RelaxAccidents générale) — règle « 20 % de la prime nette » par défaut,
 *    ajustable ici (le champ "Commission (FCFA)" par formule de
 *    ProduitTarifsTable n'est plus utilisé pour ces produits).
 */
const PRODUITS_COMMISSION_TAUX_UNIQUE = [
  "securhome_dommages",
  // SecurMoto : carte affichée sur la page Tarifs, mais absente de cette liste
  // jusqu'ici → « Produit inconnu ». Son taux est lu par services/commission.ts.
  "securmoto",
  "relaxmoto",
  "relaxauto",
  "relaxaccidents_fraismedicaux",
  "relaxaccidents_fraismedicaux_livreurs",
  "relaxvoyage",
  "relaxaccidents",
  // Assurances Santé : taux à 0 à la création (voir seed.ts), à régler ici.
  ...PRODUITS_SANTE,
] as const;
type ProduitCommissionTauxUnique = (typeof PRODUITS_COMMISSION_TAUX_UNIQUE)[number];
function estProduitCommissionTauxUnique(code: string): code is ProduitCommissionTauxUnique {
  return (PRODUITS_COMMISSION_TAUX_UNIQUE as readonly string[]).includes(code);
}

const commissionTauxSchema = z.object({ tauxCommission: z.number().min(0).max(1) });

assurancesAccidentsRouter.get(
  "/produits/:code/commission",
  asyncHandler(async (req, res) => {
    if (!estProduitCommissionTauxUnique(req.params.code)) {
      return res.status(404).json({ error: "Produit inconnu" });
    }
    const produit = await prisma.produit.findUnique({ where: { code: req.params.code } });
    if (!produit) return res.status(404).json({ error: "Produit inconnu" });
    res.json({ code: produit.code, tauxCommission: produit.tauxCommission ?? 0 });
  })
);

assurancesAccidentsRouter.patch(
  "/produits/:code/commission",
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!estProduitCommissionTauxUnique(req.params.code)) {
      return res.status(404).json({ error: "Produit inconnu" });
    }
    const { tauxCommission } = commissionTauxSchema.parse(req.body);
    const produit = await prisma.produit.findUnique({ where: { code: req.params.code } });
    if (!produit) return res.status(404).json({ error: "Produit inconnu" });
    const updated = await prisma.produit.update({
      where: { id: produit.id },
      data: { tauxCommission },
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "produit_commission",
      objetId: updated.id,
      valeurApres: { code: updated.code, tauxCommission: updated.tauxCommission },
    });
    res.json({ code: updated.code, tauxCommission: updated.tauxCommission });
  })
);

/** SecurPro : taux de commission par classe de risque (réutilise BaremeSecurpro.tauxCommission, déjà en base). */
assurancesAccidentsRouter.get(
  "/baremes/securpro-commission",
  asyncHandler(async (_req, res) => {
    const baremes = await prisma.baremeSecurpro.findMany({ orderBy: { classe: "asc" } });
    res.json(baremes.map((b) => ({ classe: b.classe, tauxCommission: b.tauxCommission })));
  })
);

assurancesAccidentsRouter.patch(
  "/baremes/securpro/:classe/commission",
  asyncHandler(async (req: AuthedRequest, res) => {
    const classe = Number(req.params.classe);
    const { tauxCommission } = commissionTauxSchema.parse(req.body);
    const bareme = await prisma.baremeSecurpro.findUnique({ where: { classe } });
    if (!bareme) return res.status(404).json({ error: "Classe introuvable" });
    const updated = await prisma.baremeSecurpro.update({
      where: { classe },
      data: { tauxCommission },
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "bareme_securpro_commission",
      objetId: String(updated.id),
      valeurApres: { classe: updated.classe, tauxCommission: updated.tauxCommission },
    });
    res.json({ classe: updated.classe, tauxCommission: updated.tauxCommission });
  })
);
