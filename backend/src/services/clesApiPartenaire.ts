import { randomBytes } from "crypto";
import { z } from "zod";
import type { CanalApiPartenaire, PartnerApiKey } from "@prisma/client";
import { prisma } from "../db.js";
import { logAction } from "../journal.js";
import { genererCleApi, SCOPES_API, EVENEMENTS_WEBHOOK } from "../apiKey.js";
import { webhookUrlValide } from "./partnerWebhook.js";

// =====================================================================
// Clés d'accès à l'API partenaire — règles communes aux deux écrans qui les
// gèrent : la fenêtre « Accès API » de la page Partenaires (par partenaire,
// routes/partenaires.ts) et la page « API » du Super Administrateur global
// (toutes les clés, routes/clesApi.ts, 2026-12-30).
//
//   - une seule clé ACTIVE par partenaire et par canal (standard / orange_money) :
//     toute création révoque la précédente du même canal ;
//   - le secret n'est renvoyé qu'à la création, jamais stocké en clair ;
//   - clé Orange Money : portées et événements fixes (les trois produits Orange).
// =====================================================================

const scopeEnum = z.enum([...SCOPES_API] as [string, ...string[]]);
const evenementWebhookEnum = z.enum([...EVENEMENTS_WEBHOOK] as [string, ...string[]]);

export const apiKeyCreateSchema = z.object({
  label: z.string().min(1).max(120),
  environnement: z.enum(["live", "test"]).default("live"),
  scopes: z.array(scopeEnum).min(1),
  ipAllowlist: z.array(z.string().min(1).max(64)).max(50).default([]),
  expireAt: z.string().datetime().optional(),
  webhookUrl: z
    .string()
    .url()
    .refine(webhookUrlValide, "URL webhook invalide (HTTPS et hôte public requis).")
    .optional(),
  webhookEvents: z.array(evenementWebhookEnum).default([]),
});
export type DonneesCreationCle = z.infer<typeof apiKeyCreateSchema>;

export const apiKeyPatchSchema = z.object({
  label: z.string().min(1).max(120).optional(),
  scopes: z.array(scopeEnum).min(1).optional(),
  ipAllowlist: z.array(z.string().min(1).max(64)).max(50).optional(),
  expireAt: z.string().datetime().nullable().optional(),
  webhookUrl: z
    .string()
    .url()
    .refine(webhookUrlValide, "URL webhook invalide (HTTPS et hôte public requis).")
    .nullable()
    .optional(),
  webhookEvents: z.array(evenementWebhookEnum).optional(),
  regenererWebhookSecret: z.boolean().optional(),
});
export type DonneesModificationCle = z.infer<typeof apiKeyPatchSchema>;

/** Erreur métier avec son code HTTP (partenaire introuvable, canal interdit...). */
export class ErreurCleApi extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Projection publique d'une clé : jamais le secret, jamais le hash. */
export function vueCleApi(c: PartnerApiKey) {
  return {
    id: c.id,
    canal: c.canal,
    label: c.label,
    prefix: c.prefix,
    environnement: c.environnement,
    scopes: c.scopes,
    ipAllowlist: c.ipAllowlist,
    statut: c.statut,
    webhookUrl: c.webhookUrl,
    webhookEvents: c.webhookEvents,
    webhookSecretDefini: !!c.webhookSecret,
    dernierUsageAt: c.dernierUsageAt,
    expireAt: c.expireAt,
    createdAt: c.createdAt,
    revokedAt: c.revokedAt,
  };
}

/**
 * Crée une clé pour le partenaire et révoque la clé active précédente du même canal.
 * Clé standard ou O'CABS : refusée aux partenaires limités à Orange Money. Clé O'CABS : mêmes réglages
 * qu'une clé standard (portées, webhook), catalogue limité aux packs O'CABS (cataloguePartenaire.ts). Clé Orange Money :
 * toutes les portées et tous les événements, sans webhook (comportement d'origine).
 */
export async function creerCleApi(
  adminId: string,
  partenaireId: string,
  canal: CanalApiPartenaire,
  data: DonneesCreationCle
): Promise<{ cle: PartnerApiKey; secret: string; webhookSecret: string | null }> {
  const p = await prisma.partenaire.findUnique({ where: { id: partenaireId } });
  if (!p) throw new ErreurCleApi(404, "Introuvable");
  if (canal !== "orange_money" && p.orangeMoneyOnly) {
    throw new ErreurCleApi(403, "Ce partenaire est limité aux produits Orange Money via API.");
  }

  const { secret, prefix, hash } = genererCleApi(data.environnement);
  const orange = canal === "orange_money";
  const webhookSecret = !orange && data.webhookUrl ? randomBytes(32).toString("hex") : null;

  const cle = await prisma.$transaction(async (tx) => {
    await tx.partnerApiKey.updateMany({
      where: { partenaireId: p.id, statut: "active", canal },
      data: { statut: "revoquee", revokedAt: new Date() },
    });
    return tx.partnerApiKey.create({
      data: {
        partenaireId: p.id,
        label: data.label,
        prefix,
        hash,
        environnement: data.environnement,
        canal,
        scopes: orange ? [...SCOPES_API] : data.scopes,
        ipAllowlist: data.ipAllowlist,
        expireAt: data.expireAt ? new Date(data.expireAt) : null,
        webhookUrl: orange ? null : data.webhookUrl ?? null,
        webhookSecret,
        webhookEvents: orange ? [...EVENEMENTS_WEBHOOK] : data.webhookEvents,
      },
    });
  });

  await logAction({
    adminId,
    typeAction: "creation",
    objetType: "partner_api_key",
    objetId: cle.id,
    valeurApres: { partenaireId: p.id, canal, prefix, environnement: data.environnement, scopes: cle.scopes },
  });
  return { cle, secret, webhookSecret };
}

/**
 * Modifie une clé ACTIVE (libellé, portées, IP, webhook, expiration). Clé Orange Money :
 * seuls le libellé, les IP autorisées et l'expiration sont modifiables.
 * Renvoie le nouveau secret webhook s'il a été (re)généré — affiché une seule fois.
 */
export async function modifierCleApi(
  adminId: string,
  cle: PartnerApiKey,
  data: DonneesModificationCle
): Promise<{ cle: PartnerApiKey; webhookSecret: string | null }> {
  if (cle.statut !== "active") throw new ErreurCleApi(409, "Cette clé est révoquée : elle ne peut plus être modifiée.");
  if (cle.canal === "orange_money" && (data.scopes || data.webhookUrl !== undefined || data.webhookEvents || data.regenererWebhookSecret)) {
    throw new ErreurCleApi(400, "Clé Orange Money : portées et webhook sont fixes ; seuls le libellé, les IP et l'expiration se modifient.");
  }

  // `undefined` = champ non transmis (on garde) ; `null` = retrait explicite.
  const urlFinale = data.webhookUrl === undefined ? cle.webhookUrl : data.webhookUrl;
  let nouveauWebhookSecret: string | null | undefined;
  if (cle.canal === "standard") {
    if (!urlFinale) nouveauWebhookSecret = null; // pas d'URL → pas de secret
    else if (data.regenererWebhookSecret || !cle.webhookSecret) nouveauWebhookSecret = randomBytes(32).toString("hex");
  }

  const updated = await prisma.partnerApiKey.update({
    where: { id: cle.id },
    data: {
      label: data.label ?? undefined,
      scopes: data.scopes ?? undefined,
      ipAllowlist: data.ipAllowlist ?? undefined,
      expireAt: data.expireAt === undefined ? undefined : data.expireAt === null ? null : new Date(data.expireAt),
      webhookUrl: data.webhookUrl === undefined ? undefined : data.webhookUrl,
      webhookEvents: data.webhookEvents ?? undefined,
      webhookSecret: nouveauWebhookSecret === undefined ? undefined : nouveauWebhookSecret,
    },
  });

  await logAction({
    adminId,
    typeAction: "modification",
    objetType: "partner_api_key",
    objetId: updated.id,
    valeurApres: {
      label: updated.label,
      scopes: updated.scopes,
      ipAllowlist: updated.ipAllowlist,
      webhookUrl: updated.webhookUrl,
      expireAt: updated.expireAt,
    },
  });
  return { cle: updated, webhookSecret: nouveauWebhookSecret ?? null };
}
