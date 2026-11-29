import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth, type AuthedRequest } from "../auth.js";
import { asyncHandler } from "../util.js";
import { attribuerIdentifiantAgent } from "../services/identifiantsPartenaires.js";
import { qrDataUrl, newQrToken } from "../services/qr.js";
import { commissionStatsPartenaire, commissionTotaleAgentsDuPartenaire, commissionTotalePartenaire } from "../services/commission.js";
import { statsGeneriques } from "./stats.js";
import { SOUS_BRANCHES_ASSURANCES } from "../services/sousBranches.js";
import {
  parseFiltres,
  fetchGenerique,
  fetchIncendieHistorique,
  fetchAccidentHistorique,
  CODE_ACCIDENT_HISTORIQUE,
} from "./assurancesBranche.js";
import { genererMotDePasseClient } from "../services/notify.js";
import { notifyAdmins } from "../services/notifications.js";
import { registerCotationRoutes } from "./cotationsCommun.js";
import { SANS_IMAGES_GENERIQUE, SANS_IMAGES_HISTORIQUE } from "../services/allegement.js";

export const meRouter = Router();
meRouter.use(requireAuth("partenaire"));
registerCotationRoutes(meRouter);

const JOURS_CYCLE = 14;

function parseDateRange(req: {
  query: { from?: string; to?: string };
}): { gte?: Date; lte?: Date } | undefined {
  const { from, to } = req.query;
  const range: { gte?: Date; lte?: Date } = {};
  if (from) range.gte = new Date(`${from}T00:00:00`);
  if (to) range.lte = new Date(`${to}T23:59:59.999`);
  return range.gte || range.lte ? range : undefined;
}

/**
 * Primes (TTC), CA (Prime TTC − Taxes) et commission depuis le barème.
 * `count` (nombre de clients distincts) reste basé sur les LIGNES ; les
 * montants financiers sont pondérés par `_sum.nombrePaiements` quand
 * disponible (Accident : un renouvellement paie de nouveau la même ligne,
 * voir services/accident.ts) — sinon retombe sur le nombre de lignes.
 */
function depuisBareme(
  groups: { montantPrime: number; _count: { _all: number }; _sum?: { nombrePaiements: number | null } }[],
  tarifs: { prime: number; taxes: number | null; commission: number }[]
) {
  const map = new Map(tarifs.map((t) => [t.prime, t]));
  let primes = 0;
  let ca = 0;
  let commission = 0;
  let count = 0;
  for (const g of groups) {
    const t = map.get(g.montantPrime);
    const tx = t?.taxes ?? 0;
    const com = t?.commission ?? 0;
    const n = g._count._all;
    const poids = g._sum?.nombrePaiements ?? n;
    primes += g.montantPrime * poids;
    ca += (g.montantPrime - tx) * poids;
    commission += com * poids;
    count += n;
  }
  return { primes, ca, commission, count };
}

meRouter.get(
  "/overview",
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = req.user!.sub;
    const createdAt = parseDateRange(req as { query: { from?: string; to?: string } });
    const dateWhere = createdAt ? { createdAt } : {};

    const [p, incGroups, accCount, accGroups, tarifsInc, tarifsAcc, commissionTotale, generique] =
      await Promise.all([
        prisma.partenaire.findUnique({ where: { id } }),
        prisma.souscriptionIncendie.groupBy({
          by: ["montantPrime"],
          where: { partenaireId: id, ...dateWhere },
          _count: { _all: true },
        }),
        prisma.souscriptionAccident.count({ where: { partenaireId: id, ...dateWhere } }),
        prisma.souscriptionAccident.groupBy({
          by: ["montantPrime"],
          where: { partenaireId: id, ...dateWhere, waveStatut: "confirme" },
          _count: { _all: true },
          _sum: { nombrePaiements: true },
        }),
        prisma.tarifIncendie.findMany(),
        prisma.tarifAccident.findMany(),
        // Source unique de vérité (part du partage 75/25 agent/partenaire déjà
        // appliquée, inclut aussi les produits Accidents/Dommages à devis
        // dynamique) — voir services/commission.ts.
        commissionTotalePartenaire(id, dateWhere),
        // Modèle générique (RelaxMoto/Auto, RelaxAccidents, RelaxVoyage,
        // SecurHome+, SecurPro Dommages) — sans ceci, le CA affiché à un
        // partenaire au QR unique (dont les ventes se font surtout sur ces
        // produits) ne comptait jamais que les deux modèles historiques.
        statsGeneriques({ ...dateWhere, partenaireId: id }),
      ]);

    if (!p) return res.status(404).json({ error: "Introuvable" });

    const produit = p.produitIncendie ? "incendie" : "accident";
    const inc = depuisBareme(incGroups, tarifsInc);
    const acc = depuisBareme(accGroups, tarifsAcc);
    const caGenerique =
      generique.ASSURANCES_ACCIDENTS.ca + generique.ASSURANCES_DOMMAGES.ca + generique.ASSURANCES_SANTE.ca;

    const estIncendie = produit === "incendie";

    res.json({
      partenaire: {
        id: p.id,
        identifiant: p.identifiant,
        nomCommerce: p.nomCommerce,
        nomResponsable: p.nomResponsable,
        localisation: p.localisation,
        orangeMoneyOnly: p.orangeMoneyOnly,
      },
      produit,
      clientsIncendie: inc.count,
      clientsAccident: accCount,
      primesIncendie: inc.primes,
      primesAccident: acc.primes,
      // Un partenaire legacy Incendie n'a jamais de ventes sur le modèle
      // générique (produit figé à la création) — seul le partenaire
      // Accident/QR unique/sousBranche peut en avoir, d'où l'ajout ici.
      chiffreAffaires: Math.round(estIncendie ? inc.ca : acc.ca + caGenerique),
      commission: Math.round(commissionTotale),
    });
  })
);

meRouter.get(
  "/souscriptions",
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = req.user!.sub;
    const [incendie, accident] = await Promise.all([
      // Photos et signature (base64) hors de la liste : voir services/allegement.ts.
      prisma.souscriptionIncendie.findMany({
        where: { partenaireId: id },
        omit: SANS_IMAGES_HISTORIQUE,
        orderBy: { createdAt: "desc" },
      }),
      prisma.souscriptionAccident.findMany({
        where: { partenaireId: id },
        omit: SANS_IMAGES_HISTORIQUE,
        orderBy: { createdAt: "desc" },
      }),
    ]);
    res.json({ incendie, accident });
  })
);

/** Catalogue des produits filtrables de la branche Accidents/Dommages (pour le filtre "Mes dernières souscriptions"). */
meRouter.get(
  "/catalogue-branche",
  asyncHandler(async (req: AuthedRequest, res) => {
    const partenaire = await prisma.partenaire.findUnique({
      where: { id: req.user!.sub },
      select: { orangeMoneyOnly: true },
    });
    if (partenaire?.orangeMoneyOnly) return res.json([]);
    const produits = await prisma.produit.findMany({
      where: { sousBranche: { in: [...SOUS_BRANCHES_ASSURANCES] } },
      orderBy: { ordre: "asc" },
    });
    res.json([
      { sousBranche: "ASSURANCES_ACCIDENTS", code: CODE_ACCIDENT_HISTORIQUE, libelle: "Accidents (historique)" },
      // "Incendie Habitation en Inclusion" volontairement absent (masqué, 2026-09-18) —
      // voir assurancesBranche.ts, même raison.
      ...produits.map((p) => ({ sousBranche: p.sousBranche, code: p.code, libelle: p.libelle })),
    ]);
  })
);

/**
 * Vue unifiée (modèle générique + Incendie/Accident historiques) des
 * souscriptions DU PARTENAIRE CONNECTÉ, toujours confirmées uniquement
 * (jamais les paiements en attente — ceux-ci ne concernent que la page
 * "Paiement en attente" admin) — filtrable par produit / type d'assurance.
 * `partenaireId` et `statut` du query sont ignorés : toujours forcés au
 * partenaire connecté et à "confirme".
 */
meRouter.get(
  "/souscriptions-branche",
  asyncHandler(async (req: AuthedRequest, res) => {
    const f = parseFiltres(req.query as Record<string, string | undefined>);
    f.partenaireId = req.user!.sub;
    f.statut = "confirme";
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    const [generique, incendie, accident] = await Promise.all([
      fetchGenerique(f),
      fetchIncendieHistorique(f),
      fetchAccidentHistorique(f),
    ]);
    let rows = [...generique, ...incendie, ...accident].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    if (limit) rows = rows.slice(0, limit);
    res.json(rows);
  })
);

meRouter.get(
  "/qr/:produit",
  asyncHandler(async (req: AuthedRequest, res) => {
    const produit = req.params.produit as
      | "incendie1000"
      | "incendie2000"
      | "accident"
      | "ASSURANCES_ACCIDENTS"
      | "ASSURANCES_DOMMAGES"
      | "UNIFIE";
    const p = await prisma.partenaire.findUnique({ where: { id: req.user!.sub } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    if (p.orangeMoneyOnly) {
      return res.status(403).json({ error: "Ce partenaire n'a pas accès aux QR standards." });
    }

    // QR "sélecteur" scopé à une seule Assurance (figé à la création, rétrocompatibilité).
    if (produit === "ASSURANCES_ACCIDENTS" || produit === "ASSURANCES_DOMMAGES") {
      const qr = await prisma.qrCode.findFirst({ where: { partenaireId: p.id, sousBranche: produit } });
      if (!qr) return res.status(404).json({ error: "QR non disponible" });
      const couleur = produit === "ASSURANCES_ACCIDENTS" ? "#15803d" : "#b45309";
      return res.json({ produit, token: qr.token, dataUrl: await qrDataUrl("choisir", qr.token, couleur) });
    }

    // QR unique (refonte 2026-08-07) : ni produit précis ni Assurance figée.
    if (produit === "UNIFIE") {
      const qr = await prisma.qrCode.findFirst({ where: { partenaireId: p.id, produitId: null, sousBranche: null } });
      if (!qr) return res.status(404).json({ error: "QR non disponible" });
      return res.json({ produit, token: qr.token, dataUrl: await qrDataUrl("choisir", qr.token, "#004b9c") });
    }

    const token =
      produit === "incendie1000" ? p.qrIncendie1000Token
      : produit === "incendie2000" ? p.qrIncendie2000Token
      : p.qrAccidentToken;

    if (!token) return res.status(404).json({ error: "QR non disponible" });

    const qrProduit: "incendie" | "accident" = produit === "accident" ? "accident" : "incendie";
    res.json({ produit, token, dataUrl: await qrDataUrl(qrProduit, token) });
  })
);

/* ── Commission : stats + cycle de demande (14 jours) ── */

function prochaineDate(derniere: Date): Date {
  const d = new Date(derniere);
  d.setDate(d.getDate() + JOURS_CYCLE);
  return d;
}

meRouter.get(
  "/commission",
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = req.user!.sub;
    const [stats, demandes] = await Promise.all([
      commissionStatsPartenaire(id),
      prisma.demandeCommission.findMany({
        where: { partenaireId: id },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    const enAttente = demandes.some((d) => d.statut === "en_attente");
    const derniere = demandes[0];
    const prochaine = derniere ? prochaineDate(derniere.createdAt) : null;
    const cycleAtteint = !prochaine || prochaine <= new Date();
    const canRequest = stats.due > 0 && !enAttente && cycleAtteint;

    res.json({
      ...stats,
      canRequest,
      enAttente,
      prochaineDate: prochaine,
      demandes,
    });
  })
);

meRouter.post(
  "/commission/demande",
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = req.user!.sub;
    const stats = await commissionStatsPartenaire(id);
    if (stats.due <= 0)
      return res.status(400).json({ error: "Aucune commission due actuellement." });

    const demandes = await prisma.demandeCommission.findMany({
      where: { partenaireId: id },
      orderBy: { createdAt: "desc" },
    });
    if (demandes.some((d) => d.statut === "en_attente"))
      return res.status(409).json({ error: "Une demande est déjà en attente de validation." });
    const derniere = demandes[0];
    if (derniere) {
      const prochaine = prochaineDate(derniere.createdAt);
      if (prochaine > new Date())
        return res.status(429).json({
          error: `Prochaine demande possible le ${prochaine.toLocaleDateString("fr-FR")}.`,
        });
    }

    const p = await prisma.partenaire.findUnique({ where: { id } });
    const demande = await prisma.demandeCommission.create({
      data: { partenaireId: id, montant: stats.due },
    });
    await notifyAdmins(
      p?.branche ?? "INCENDIE_ACCIDENT",
      "commission_demande",
      "Nouvelle demande de commission",
      `${p?.nomCommerce ?? "Un partenaire"} demande le versement de ${stats.due} FCFA.`,
      "/admin/performance"
    );
    res.status(201).json(demande);
  })
);

/* ── Édition du profil partenaire ── */

const profilSchema = z.object({
  nomResponsable: z.string().min(1).optional(),
  telephone: z.string().min(1).optional(),
  email: z.string().email().optional().or(z.literal("")),
  motDePasse: z.string().min(6).optional(),
});

meRouter.get(
  "/profile",
  asyncHandler(async (req: AuthedRequest, res) => {
    const p = await prisma.partenaire.findUnique({ where: { id: req.user!.sub } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    res.json({
      id: p.id,
      identifiant: p.identifiant,
      categorie: p.categorie,
      nomCommerce: p.nomCommerce,
      nomResponsable: p.nomResponsable,
      telephone: p.telephone,
      localisation: p.localisation,
      orangeMoneyOnly: p.orangeMoneyOnly,
      email: p.email,
    });
  })
);

meRouter.patch(
  "/profile",
  asyncHandler(async (req: AuthedRequest, res) => {
    const data = profilSchema.parse(req.body);
    const updated = await prisma.partenaire.update({
      where: { id: req.user!.sub },
      data: {
        nomResponsable: data.nomResponsable,
        telephone: data.telephone,
        email: data.email === "" ? null : data.email,
        passwordHash: data.motDePasse
          ? await bcrypt.hash(data.motDePasse, 10)
          : undefined,
      },
    });
    res.json({
      id: updated.id,
      identifiant: updated.identifiant,
      categorie: updated.categorie,
      nomCommerce: updated.nomCommerce,
      nomResponsable: updated.nomResponsable,
      telephone: updated.telephone,
      localisation: updated.localisation,
      email: updated.email,
    });
  })
);

/* ── Agents de distribution (Incendie/Accident) : créés par le partenaire
 * lui-même, mêmes QR codes que lui (selon ses produits), suivi individuel des
 * souscriptions et de la commission générée. Chaque agent perçoit 75% de la
 * commission sur ses propres ventes (le reste, 25%, revient au partenaire) et
 * gère sa propre demande de versement (voir agentDistribution.ts). ── */

const agentSchema = z.object({
  nom: z.string().min(1),
  telephone: z.string().min(1),
  localisation: z.string().min(1).optional(),
});

meRouter.get(
  "/agents",
  asyncHandler(async (req: AuthedRequest, res) => {
    const agents = await prisma.agentDistribution.findMany({
      where: { partenaireId: req.user!.sub },
      orderBy: { createdAt: "desc" },
    });
    // Un seul groupBy par modèle (au lieu d'un count() par agent) + un seul
    // calcul de commission pour tous les agents (audit perf 2026-09-11, N+1
    // critique #1) — voir services/commission.ts::commissionTotaleAgentsDuPartenaire.
    const agentIds = agents.map((a) => a.id);
    const [nbIncendieGroups, nbAccidentGroups, nbGeneriqueGroups, commissionParAgent] = await Promise.all([
      prisma.souscriptionIncendie.groupBy({
        by: ["agentDistributionId"],
        where: { agentDistributionId: { in: agentIds } },
        _count: { _all: true },
      }),
      prisma.souscriptionAccident.groupBy({
        by: ["agentDistributionId"],
        where: { agentDistributionId: { in: agentIds }, waveStatut: "confirme" },
        _count: { _all: true },
      }),
      // Modèle générique (RelaxMoto/Auto, RelaxAccidents, RelaxVoyage,
      // SecurHome+, SecurPro Dommages) — sans ceci, un agent qui ne vend
      // que ces produits affichait toujours 0 souscription ici.
      prisma.souscription.groupBy({
        by: ["agentDistributionId"],
        where: { agentDistributionId: { in: agentIds }, waveStatut: "confirme" },
        _count: { _all: true },
      }),
      commissionTotaleAgentsDuPartenaire(req.user!.sub, agents),
    ]);
    const nbIncendieMap = new Map(nbIncendieGroups.map((g) => [g.agentDistributionId, g._count._all]));
    const nbAccidentMap = new Map(nbAccidentGroups.map((g) => [g.agentDistributionId, g._count._all]));
    const nbGeneriqueMap = new Map(nbGeneriqueGroups.map((g) => [g.agentDistributionId, g._count._all]));
    const rows = agents.map((a) => ({
      id: a.id,
      identifiant: a.identifiant,
      nom: a.nom,
      telephone: a.telephone,
      localisation: a.localisation,
      statut: a.statut,
      createdAt: a.createdAt,
      nombreSouscriptions:
        (nbIncendieMap.get(a.id) ?? 0) + (nbAccidentMap.get(a.id) ?? 0) + (nbGeneriqueMap.get(a.id) ?? 0),
      commissionTotale: Math.round(commissionParAgent.get(a.id) ?? 0),
      // Part (%) de la commission qui revient à l'agent — le partenaire
      // touche le complément. Réglable via PATCH /me/agents/:id.
      tauxCommissionAgentPct: Math.round((a.tauxCommissionAgent ?? 0.75) * 100),
    }));
    res.json(rows);
  })
);

meRouter.post(
  "/agents",
  asyncHandler(async (req: AuthedRequest, res) => {
    const data = agentSchema.parse(req.body);
    const p = await prisma.partenaire.findUnique({ where: { id: req.user!.sub } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    if (p.orangeMoneyOnly) {
      return res.status(403).json({ error: "Les partenaires Orange Money n'ont pas accès aux ventes par agents." });
    }

    // L'agent hérite de(s) Assurance(s)/produit(s) du partenaire — même QR
    // sélecteur que lui, qu'il soit scopé à une Assurance (`sousBranche`
    // renseigné) ou unique (`sousBranche` null, refonte 2026-08-07) — d'où le
    // filtre sur `produitId: null` plutôt que `sousBranche: { not: null }`.
    const qrSelecteurPartenaire = await prisma.qrCode.findFirst({
      where: { partenaireId: p.id, agentDistributionId: null, produitId: null },
    });

    const motDePasse = genererMotDePasseClient();
    // Création + identifiant dans UNE transaction (ex. 1.0001.01 pour le premier
    // agent du partenaire 1.0001). Un partenaire sans identifiant (catégorie pas
    // encore choisie par l'admin) crée quand même son agent, qui reçoit le sien
    // dès que le partenaire recevra le sien.
    const hash = await bcrypt.hash(motDePasse, 10);
    const created = await prisma.$transaction(async (tx) => {
      const agent = await tx.agentDistribution.create({
        data: {
          partenaireId: p.id,
          nom: data.nom,
          telephone: data.telephone,
          localisation: data.localisation,
          passwordHash: hash,
          qrIncendie1000Token: p.produitIncendie ? newQrToken("i1k") : null,
          qrIncendie2000Token: p.produitIncendie ? newQrToken("i2k") : null,
          qrAccidentToken: p.produitAccident ? newQrToken("acc") : null,
        },
      });
      const identifiant = await attribuerIdentifiantAgent(agent.id, tx);
      return { ...agent, identifiant };
    });

    if (qrSelecteurPartenaire) {
      await prisma.qrCode.create({
        data: {
          partenaireId: p.id,
          agentDistributionId: created.id,
          sousBranche: qrSelecteurPartenaire.sousBranche,
          token: newQrToken(
            qrSelecteurPartenaire.sousBranche === "ASSURANCES_ACCIDENTS"
              ? "acc"
              : qrSelecteurPartenaire.sousBranche === "ASSURANCES_DOMMAGES"
              ? "dom"
              : "qr"
          ),
        },
      });
    }

    // Le mot de passe en clair n'est renvoyé qu'ici, une seule fois — jamais
    // stocké ni récupérable ensuite (seul son hash est conservé).
    res.status(201).json({ ...created, motDePasseProvisoire: motDePasse });
  })
);

/** Régénère le mot de passe d'un agent (perdu/oublié) — affiché une seule fois au partenaire. */
meRouter.post(
  "/agents/:id/reinitialiser-mot-de-passe",
  asyncHandler(async (req: AuthedRequest, res) => {
    const agent = await prisma.agentDistribution.findUnique({ where: { id: req.params.id } });
    if (!agent || agent.partenaireId !== req.user!.sub) {
      return res.status(404).json({ error: "Introuvable" });
    }
    const motDePasse = genererMotDePasseClient();
    await prisma.agentDistribution.update({
      where: { id: agent.id },
      // Le mot de passe réinitialisé est connu du partenaire : l'agent doit en choisir un
      // à lui dès sa prochaine connexion (sans ressaisir l'ancien, voir PATCH /mot-de-passe).
      data: { passwordHash: await bcrypt.hash(motDePasse, 10), forcerChangementMotDePasse: true },
    });
    res.json({ motDePasseProvisoire: motDePasse });
  })
);

const agentPatchSchema = z.object({
  nom: z.string().min(1).optional(),
  telephone: z.string().min(1).optional(),
  localisation: z.string().min(1).optional(),
  statut: z.enum(["actif", "inactif"]).optional(),
  // Part de la commission qui revient à l'agent, en POURCENTAGE entier (0 à
  // 100). 75 par défaut (l'agent touche 75 %, le partenaire 25 %).
  tauxCommissionAgentPct: z.number().int().min(0).max(100).optional(),
});

meRouter.patch(
  "/agents/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    const agent = await prisma.agentDistribution.findUnique({ where: { id: req.params.id } });
    if (!agent || agent.partenaireId !== req.user!.sub) {
      return res.status(404).json({ error: "Introuvable" });
    }
    const { tauxCommissionAgentPct, ...rest } = agentPatchSchema.parse(req.body);
    const updated = await prisma.agentDistribution.update({
      where: { id: agent.id },
      data: {
        ...rest,
        ...(tauxCommissionAgentPct !== undefined ? { tauxCommissionAgent: tauxCommissionAgentPct / 100 } : {}),
      },
      select: { id: true, nom: true, telephone: true, localisation: true, statut: true, tauxCommissionAgent: true },
    });
    res.json({ ...updated, tauxCommissionAgentPct: Math.round((updated.tauxCommissionAgent ?? 0.75) * 100) });
  })
);

meRouter.get(
  "/agents/:id/souscriptions",
  asyncHandler(async (req: AuthedRequest, res) => {
    const agent = await prisma.agentDistribution.findUnique({ where: { id: req.params.id } });
    if (!agent || agent.partenaireId !== req.user!.sub) {
      return res.status(404).json({ error: "Introuvable" });
    }
    const [incendie, accident, generique] = await Promise.all([
      prisma.souscriptionIncendie.findMany({
        where: { agentDistributionId: agent.id },
        omit: SANS_IMAGES_HISTORIQUE,
        orderBy: { createdAt: "desc" },
      }),
      prisma.souscriptionAccident.findMany({
        where: { agentDistributionId: agent.id },
        omit: SANS_IMAGES_HISTORIQUE,
        orderBy: { createdAt: "desc" },
      }),
      // Modèle générique (RelaxMoto/Auto, RelaxAccidents Frais Médicaux
      // [+ Livreurs/Taxis], RelaxVoyage, RelaxAccidents générale, SecurHome+,
      // SecurPro Dommages) — sans ceci, la production d'un agent qui ne vend
      // que ces produits n'apparaissait pas du tout dans l'espace du partenaire.
      prisma.souscription.findMany({
        where: { agentDistributionId: agent.id, waveStatut: "confirme" },
        omit: SANS_IMAGES_GENERIQUE,
        include: { produit: { select: { code: true, libelle: true } } },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    res.json({
      incendie: incendie.map((s) => ({
        id: s.id,
        produit: "incendie" as const,
        produitLibelle: "Incendie Habitation en Inclusion",
        nom: s.nom,
        prenom: s.prenom,
        telephone: s.telephone,
        montantPrime: s.montantPrime,
        statut: s.statut,
        createdAt: s.createdAt,
      })),
      accident: accident.map((s) => ({
        id: s.id,
        produit: "accident" as const,
        produitLibelle: "Accidents (historique)",
        nom: s.nom,
        prenom: s.prenom,
        telephone: s.telephone,
        montantPrime: s.montantPrime,
        statut: s.waveStatut,
        createdAt: s.createdAt,
      })),
      generique: generique.map((s) => ({
        id: s.id,
        produit: s.produit.code,
        produitLibelle: s.produit.libelle,
        nom: s.nom,
        prenom: s.prenom,
        telephone: s.telephone,
        montantPrime: s.montantPrime,
        statut: s.waveStatut,
        createdAt: s.createdAt,
      })),
    });
  })
);

/**
 * Tous les QR d'un agent, quel que soit le modèle du partenaire qui l'a créé
 * — un partenaire peut avoir jusqu'à 3 QR historiques par palier (Incendie)
 * ou un seul (Accident), ou un QR générique (refonte 2026-08-07 : figé sur
 * une sous-branche, ou "unique" — ni produit ni sous-branche, le client
 * choisit tout après le scan). Remplace l'ancien /agents/:id/qr/:produit
 * (le frontend devait deviner le bon paramètre selon le partenaire — cause
 * du bug "le QR code du sous-agent ne s'affiche pas" pour tout partenaire
 * créé après la refonte). Même logique de résolution que
 * agentDistributionRouter's /qr/:produit (vue "self-service" de l'agent).
 */
meRouter.get(
  "/agents/:id/qr",
  asyncHandler(async (req: AuthedRequest, res) => {
    const agent = await prisma.agentDistribution.findUnique({ where: { id: req.params.id } });
    if (!agent || agent.partenaireId !== req.user!.sub) {
      return res.status(404).json({ error: "Introuvable" });
    }

    const items: { label: string; token: string; dataUrl: string }[] = [];

    if (agent.qrIncendie1000Token) {
      items.push({
        label: "QR — jusqu'à 250 000 FCFA",
        token: agent.qrIncendie1000Token,
        dataUrl: await qrDataUrl("incendie", agent.qrIncendie1000Token),
      });
    }
    if (agent.qrIncendie2000Token) {
      items.push({
        label: "QR — au-dessus de 250 000 FCFA",
        token: agent.qrIncendie2000Token,
        dataUrl: await qrDataUrl("incendie", agent.qrIncendie2000Token),
      });
    }
    if (agent.qrAccidentToken) {
      items.push({
        label: "QR Accidents",
        token: agent.qrAccidentToken,
        dataUrl: await qrDataUrl("accident", agent.qrAccidentToken),
      });
    }

    const qrGeneriques = await prisma.qrCode.findMany({ where: { agentDistributionId: agent.id } });
    for (const qr of qrGeneriques) {
      const label =
        qr.sousBranche === "ASSURANCES_ACCIDENTS" ? "QR Assurances Accidents"
        : qr.sousBranche === "ASSURANCES_DOMMAGES" ? "QR Assurances Dommages"
        : "QR (le client choisit son Assurance puis son produit)";
      const couleur =
        qr.sousBranche === "ASSURANCES_ACCIDENTS" ? "#15803d"
        : qr.sousBranche === "ASSURANCES_DOMMAGES" ? "#b45309"
        : "#004b9c";
      items.push({ label, token: qr.token, dataUrl: await qrDataUrl("choisir", qr.token, couleur) });
    }

    res.json(items);
  })
);
