import { Router, type Response } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth, requireSuperAdmin, type AuthedRequest } from "../auth.js";
import { asyncHandler } from "../util.js";
import { logAction } from "../journal.js";
import { SCOPES_API } from "../apiKey.js";
import { emettreWebhook } from "../services/partnerWebhook.js";
import {
  apiKeyCreateSchema,
  apiKeyPatchSchema,
  creerCleApi,
  ErreurCleApi,
  modifierCleApi,
  vueCleApi,
} from "../services/clesApiPartenaire.js";

// =====================================================================
// Page « API » (2026-12-30) — demande : « je veux que tu crees une page API
// qui va permet de liste et configurer les api disponible qui sera accessible
// seulement par le super administrateur global ».
//
// Vue centrale de TOUTES les clés de l'API partenaire (standard et Orange
// Money), avec leur activité, et leur configuration. Réservée au rôle
// SUPER_ADMIN (pas au super administrateur de branche). Les règles de
// création/modification sont celles de la page Partenaires
// (services/clesApiPartenaire.ts) ; ici les clés sont adressées par leur id.
// =====================================================================

export const clesApiRouter = Router();
clesApiRouter.use(requireAuth("admin"), requireSuperAdmin);

const JOURS_ACTIVITE = 30;

function repondreErreurCle(e: unknown, res: Response) {
  if (e instanceof ErreurCleApi) return res.status(e.status).json({ error: e.message });
  throw e;
}

/** Liste des clés + compteurs d'activité sur 30 jours. `?statut=active|revoquee|toutes` (défaut active). */
clesApiRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const statut = req.query.statut === "revoquee" || req.query.statut === "toutes" ? req.query.statut : "active";
    const depuis = new Date(Date.now() - JOURS_ACTIVITE * 24 * 3600 * 1000);

    const cles = await prisma.partnerApiKey.findMany({
      where: statut === "toutes" ? {} : { statut },
      orderBy: [{ statut: "asc" }, { createdAt: "desc" }],
      include: {
        partenaire: { select: { id: true, nomCommerce: true, nomResponsable: true, identifiant: true, statut: true } },
      },
    });
    const ids = cles.map((c) => c.id);
    const surIds = { apiKeyId: { in: ids }, createdAt: { gte: depuis } };

    const [appels, erreurs, webhooksEchec, resumeActives, resumeAppels, resumeErreurs] = await Promise.all([
      ids.length ? prisma.partnerApiRequest.groupBy({ by: ["apiKeyId"], where: surIds, _count: true }) : [],
      ids.length
        ? prisma.partnerApiRequest.groupBy({ by: ["apiKeyId"], where: { ...surIds, statusCode: { gte: 400 } }, _count: true })
        : [],
      ids.length
        ? prisma.partnerWebhookDelivery.groupBy({ by: ["apiKeyId"], where: { ...surIds, statut: "echec" }, _count: true })
        : [],
      // Résumé : toujours sur l'ensemble des clés actives / des appels reçus, quel que soit le filtre.
      prisma.partnerApiKey.findMany({ where: { statut: "active" }, select: { partenaireId: true } }),
      prisma.partnerApiRequest.count({ where: { createdAt: { gte: depuis } } }),
      prisma.partnerApiRequest.count({ where: { createdAt: { gte: depuis }, statusCode: { gte: 400 } } }),
    ]);
    const parCle = (groupes: { apiKeyId: string; _count: number }[]) => new Map(groupes.map((g) => [g.apiKeyId, g._count]));
    const appelsPar = parCle(appels);
    const erreursPar = parCle(erreurs);
    const webhooksPar = parCle(webhooksEchec);

    res.json({
      resume: {
        clesActives: resumeActives.length,
        partenairesConnectes: new Set(resumeActives.map((c) => c.partenaireId)).size,
        appels30j: resumeAppels,
        erreurs30j: resumeErreurs,
      },
      cles: cles.map((c) => ({
        ...vueCleApi(c),
        partenaire: {
          id: c.partenaire.id,
          nom: c.partenaire.nomResponsable || c.partenaire.nomCommerce,
          commerce: c.partenaire.nomCommerce,
          identifiant: c.partenaire.identifiant,
          statut: c.partenaire.statut,
        },
        appels30j: appelsPar.get(c.id) ?? 0,
        erreurs30j: erreursPar.get(c.id) ?? 0,
        webhooksEchec30j: webhooksPar.get(c.id) ?? 0,
      })),
    });
  })
);

/** Partenaires pouvant recevoir une clé (branche Accidents & Dommages), avec leurs clés actives. */
clesApiRouter.get(
  "/partenaires",
  asyncHandler(async (_req, res) => {
    const partenaires = await prisma.partenaire.findMany({
      where: { branche: "INCENDIE_ACCIDENT" },
      orderBy: { nomCommerce: "asc" },
      select: {
        id: true,
        nomCommerce: true,
        nomResponsable: true,
        identifiant: true,
        orangeMoneyOnly: true,
        apiKeys: { where: { statut: "active" }, select: { canal: true } },
      },
    });
    res.json(
      partenaires.map((p) => ({
        id: p.id,
        nom: p.nomResponsable || p.nomCommerce,
        commerce: p.nomCommerce,
        identifiant: p.identifiant,
        orangeMoneyOnly: p.orangeMoneyOnly,
        cleStandard: p.apiKeys.some((k) => k.canal === "standard"),
        cleOrange: p.apiKeys.some((k) => k.canal === "orange_money"),
        cleOcabs: p.apiKeys.some((k) => k.canal === "ocabs"),
      }))
    );
  })
);

/** Derniers appels reçus (50) et derniers webhooks envoyés (20) pour une clé — sans les contenus. */
clesApiRouter.get(
  "/:id/activite",
  asyncHandler(async (req, res) => {
    const cle = await prisma.partnerApiKey.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!cle) return res.status(404).json({ error: "Clé introuvable" });
    const [requetes, webhooks] = await Promise.all([
      prisma.partnerApiRequest.findMany({
        where: { apiKeyId: cle.id },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: { id: true, methode: true, chemin: true, statusCode: true, ip: true, dureeMs: true, createdAt: true },
      }),
      prisma.partnerWebhookDelivery.findMany({
        where: { apiKeyId: cle.id },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { id: true, evenement: true, statut: true, tentatives: true, dernierStatusCode: true, createdAt: true, livreAt: true },
      }),
    ]);
    res.json({ requetes, webhooks });
  })
);

const creationSchema = apiKeyCreateSchema.extend({
  partenaireId: z.string().min(1),
  canal: z.enum(["standard", "orange_money", "ocabs"]).default("standard"),
  // Clé Orange Money : portées fixes, le formulaire n'en envoie pas.
  scopes: apiKeyCreateSchema.shape.scopes.optional(),
});

/** Crée une clé (révoque la clé active précédente du même partenaire et du même canal). */
clesApiRouter.post(
  "/",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { partenaireId, canal, ...data } = creationSchema.parse(req.body);
    if (canal !== "orange_money" && !data.scopes?.length) {
      return res.status(400).json({ error: "Choisissez au moins une portée." });
    }
    try {
      const { cle, secret, webhookSecret } = await creerCleApi(req.user!.sub, partenaireId, canal, {
        ...data,
        scopes: data.scopes ?? [...SCOPES_API],
      });
      res.status(201).json({ ...vueCleApi(cle), secret, webhookSecret });
    } catch (e) {
      repondreErreurCle(e, res);
    }
  })
);

/** Régénère une clé : nouvelle clé aux mêmes réglages, l'ancienne est révoquée. */
clesApiRouter.post(
  "/:id/regenerer",
  asyncHandler(async (req: AuthedRequest, res) => {
    const ancienne = await prisma.partnerApiKey.findUnique({ where: { id: req.params.id } });
    if (!ancienne) return res.status(404).json({ error: "Clé introuvable" });
    if (ancienne.statut !== "active") return res.status(409).json({ error: "Cette clé est déjà révoquée." });
    try {
      const { cle, secret, webhookSecret } = await creerCleApi(req.user!.sub, ancienne.partenaireId, ancienne.canal, {
        label: ancienne.label,
        environnement: ancienne.environnement,
        scopes: ancienne.scopes,
        ipAllowlist: ancienne.ipAllowlist,
        expireAt: ancienne.expireAt?.toISOString(),
        webhookUrl: ancienne.webhookUrl ?? undefined,
        webhookEvents: ancienne.webhookEvents,
      });
      res.status(201).json({ ...vueCleApi(cle), secret, webhookSecret });
    } catch (e) {
      repondreErreurCle(e, res);
    }
  })
);

/** Modifie une clé active (libellé, portées, IP, webhook, expiration). */
clesApiRouter.patch(
  "/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    const cle = await prisma.partnerApiKey.findUnique({ where: { id: req.params.id } });
    if (!cle) return res.status(404).json({ error: "Clé introuvable" });
    const data = apiKeyPatchSchema.parse(req.body);
    try {
      const { cle: updated, webhookSecret } = await modifierCleApi(req.user!.sub, cle, data);
      res.json({ ...vueCleApi(updated), ...(webhookSecret ? { webhookSecret } : {}) });
    } catch (e) {
      repondreErreurCle(e, res);
    }
  })
);

/** Révoque immédiatement une clé : les appels du partenaire avec cette clé sont refusés. */
clesApiRouter.post(
  "/:id/revoquer",
  asyncHandler(async (req: AuthedRequest, res) => {
    const cle = await prisma.partnerApiKey.findUnique({ where: { id: req.params.id } });
    if (!cle) return res.status(404).json({ error: "Clé introuvable" });
    if (cle.statut !== "active") return res.status(409).json({ error: "Cette clé est déjà révoquée." });
    const updated = await prisma.partnerApiKey.update({
      where: { id: cle.id },
      data: { statut: "revoquee", revokedAt: new Date() },
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "suppression",
      objetType: "partner_api_key",
      objetId: cle.id,
      valeurApres: { partenaireId: cle.partenaireId, canal: cle.canal, prefix: cle.prefix },
    });
    res.json(vueCleApi(updated));
  })
);

/** Envoie un événement de test à l'URL webhook de la clé. */
clesApiRouter.post(
  "/:id/webhook-test",
  asyncHandler(async (req, res) => {
    const cle = await prisma.partnerApiKey.findUnique({ where: { id: req.params.id } });
    if (!cle) return res.status(404).json({ error: "Clé introuvable" });
    if (cle.statut !== "active") return res.status(409).json({ error: "Cette clé est révoquée." });
    if (!cle.webhookUrl) return res.status(400).json({ error: "Aucune URL webhook configurée sur cette clé" });
    await emettreWebhook(
      cle.id,
      "test",
      { message: "Événement de test SIM Assurances", horodatage: new Date().toISOString() },
      true
    );
    res.json({ ok: true, url: cle.webhookUrl });
  })
);
