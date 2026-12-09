import { Router } from "express";
import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth, requireAnySuperAdmin, requireSuperAdmin, requireSuperAdminBranche, estSuperAdminBranche, hasBranche, type AuthedRequest, type BrancheAcces } from "../auth.js";
import { asyncHandler } from "../util.js";
import { logAction } from "../journal.js";
import { newQrToken, qrDataUrl, qrDataUrlLien, urlPublique } from "../services/qr.js";
import {
  commissionTotalePartenaire,
  commissionEncaisseePartenaire,
  commissionMensuellePartenaire,
} from "../services/commission.js";
import { notifyAdmins } from "../services/notifications.js";
import { commissionTotaleAgentsDuPartenaire } from "../services/commission.js";
import { genererCleApi, SCOPES_API, EVENEMENTS_WEBHOOK } from "../apiKey.js";
import { emettreWebhook, webhookUrlValide } from "../services/partnerWebhook.js";
import { attribuerIdentifiantPartenaire, categorieValide, CategorieVerrouilleeError } from "../services/identifiantsPartenaires.js";
import { SANS_IMAGES_HISTORIQUE } from "../services/allegement.js";
import { orangeMoneyDisponible, orangeMoneySandboxDisponible } from "../services/orangeMoney.js";
import { ErreurOrangeMoney, ouvrirPaiementOrangeMoney, synchroniserOrangeMoneyPour } from "../services/paiementOrangeMoney.js";
import { contratsOrangeDuTelephone, lancerRenouvellementOrange } from "../services/renouvellementOrange.js";
import { resoudreProduitPourPartenaire, souscriptionGeneriqueDejaConfirmee } from "../services/cataloguePartenaire.js";
import { souscriptionOrangeSchema, souscrireProduitOrange } from "./partnerApi.js";
import {
  CODES_PRODUITS_API_ORANGE,
  affichageProduitOrange,
  dureeContratOrangeAffichee,
  dureeIncendieOrangeDeFormule,
  garantiesVoyageOrangePourPrime,
  libelleBagagesOrange,
  PRODUITS_API_ORANGE,
} from "../services/partnerOrangeProducts.js";

export const partenairesRouter = Router();
partenairesRouter.use(requireAuth("admin"));

function objetJson(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nombreJson(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function garantiesApercuOrange(
  code: string,
  prime: number,
  capitalGaranti: number,
  donneesSpecifiques: unknown
): { libelle: string; montant: number | null; detail: string | null }[] {
  const donneesProduit =
    code === PRODUITS_API_ORANGE.VOYAGE
      ? garantiesVoyageOrangePourPrime(prime, donneesSpecifiques)
      : donneesSpecifiques;
  const donnees = objetJson(donneesProduit) ? donneesProduit : {};
  const nombre = (cle: string) => nombreJson(donnees[cle]);
  const garanties: { libelle: string; montant: number | null; detail: string | null }[] = [];
  const ajouter = (libelle: string, montant: number | null, detail: string | null = null) => {
    if (montant !== null || detail !== null) garanties.push({ libelle, montant, detail });
  };

  if (code === PRODUITS_API_ORANGE.ACCIDENTS) {
    ajouter("Frais médicaux", nombre("fraisMedicaux") ?? capitalGaranti);
    ajouter("Décès accidentel", nombre("decesAccidentel"));
  } else if (code === PRODUITS_API_ORANGE.INCENDIE) {
    ajouter("Incendie habitation", nombre("incendie") ?? capitalGaranti);
  } else if (code === PRODUITS_API_ORANGE.VOYAGE) {
    ajouter("Frais médicaux", nombre("fraisMedicaux") ?? nombre("fraisSante"));
    ajouter("Décès accidentel / IPT", nombre("decesAccidentelIpt") ?? capitalGaranti);
    const parKg = nombre("bagagesParKg");
    const poidsMax = nombre("bagagesPoidsMaxKg");
    if (parKg !== null && poidsMax !== null) {
      ajouter("Bagages", null, libelleBagagesOrange(parKg, poidsMax));
    } else if (typeof donnees.bagages === "string") {
      ajouter("Bagages", null, donnees.bagages);
    }
  }

  return garanties;
}

partenairesRouter.get(
  "/orange-preview/catalogue",
  requireAnySuperAdmin,
  asyncHandler(async (_req, res) => {
    const produits = await prisma.produit.findMany({
      where: { code: { in: [...CODES_PRODUITS_API_ORANGE] } },
      select: {
        code: true,
        tarifs: {
          orderBy: { prime: "asc" },
          select: {
            libelleVariante: true,
            prime: true,
            capitalGaranti: true,
            donneesSpecifiques: true,
          },
        },
      },
    });

    res.json({
      produits: produits.map((produit) => ({
        code: produit.code,
        // Mêmes textes que l'API : accroche, mention, case à cocher, durée par profession.
        ...affichageProduitOrange(produit.code),
        formules: produit.tarifs.map((tarif) => ({
          id: tarif.libelleVariante ?? String(tarif.prime),
          prime: tarif.prime,
          capitalGaranti: tarif.capitalGaranti,
          dureeContrat: dureeContratOrangeAffichee(produit.code, undefined, dureeIncendieOrangeDeFormule(tarif.libelleVariante)),
          garanties: garantiesApercuOrange(
            produit.code,
            tarif.prime,
            tarif.capitalGaranti,
            tarif.donneesSpecifiques
          ),
        })),
      })),
    });
  })
);

partenairesRouter.get(
  "/orange-preview/link",
  requireAnySuperAdmin,
  asyncHandler(async (_req, res) => {
    const url = urlPublique("/admin/orange-preview");
    const dataUrl = await qrDataUrlLien(url, "#f97316");
    res.json({ url, dataUrl });
  })
);

partenairesRouter.get(
  "/orange-preview/status",
  requireAnySuperAdmin,
  (_req, res) => {
    res.json({ sandboxReady: orangeMoneySandboxDisponible(), paiementDisponible: orangeMoneyDisponible() });
  }
);

// ─────────────────────────────────────────────────────────────────────
// Aperçu Orange : parcours réel (2026-12-09)
//
// Les super-admins (global et de branche) testent en production le parcours de la clé Orange :
// souscription, paiement Orange Money réel, renouvellement par téléphone — mêmes fonctions que
// l'API (souscrireProduitOrange, lancerRenouvellementOrange). Les contrats sont rattachés au
// partenaire interne « SIM Assurances » (celui du QR de l'app mobile, voir seed.ts) SANS clé API :
// ils se comportent comme une vente Orange (tout dépend du code produit), mais aucun webhook ni
// aucune notification ne part vers le partenaire Orange.
// ─────────────────────────────────────────────────────────────────────

/** = TOKEN_QR_DIRECT de seed.ts (non importable : le seed s'exécute dès son import). */
const TOKEN_QR_PARTENAIRE_APERCU_ORANGE = "app-mobile-direct";

async function partenaireApercuOrangeId(): Promise<string | null> {
  const qr = await prisma.qrCode.findUnique({
    where: { token: TOKEN_QR_PARTENAIRE_APERCU_ORANGE },
    select: { partenaireId: true },
  });
  return qr?.partenaireId ?? null;
}

/** Retour d'Orange vers l'aperçu, qui affiche alors l'état du paiement. */
function retourApercuOrange(souscriptionId: string, type: "souscription" | "renouvellement"): string {
  return urlPublique(`/admin/orange-preview?suivi=${type}&souscription=${encodeURIComponent(souscriptionId)}`);
}

/** Souscription créée depuis l'aperçu (jamais une vente réelle d'un partenaire). */
async function souscriptionApercuOrange(id: string) {
  const partenaireId = await partenaireApercuOrangeId();
  if (!partenaireId) return null;
  return prisma.souscription.findFirst({
    where: {
      id,
      partenaireId,
      canalVente: "api",
      apiKeyId: null,
      produit: { code: { in: [...CODES_PRODUITS_API_ORANGE] } },
    },
    include: { produit: { select: { code: true, libelle: true } } },
  });
}

const ORANGE_MONEY_NON_CONFIGURE = "Orange Money n'est pas configuré sur ce serveur (variables ORANGE_MONEY_*).";

partenairesRouter.post(
  "/orange-preview/souscriptions",
  requireAnySuperAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    const partenaireId = await partenaireApercuOrangeId();
    if (!partenaireId) return res.status(503).json({ error: "Partenaire interne « SIM Assurances » introuvable." });
    const data = souscriptionOrangeSchema.parse(req.body);
    const resol = await resoudreProduitPourPartenaire(partenaireId, data.produit, "orange_money");
    if (!resol.ok) return res.status(400).json({ error: "Ce produit Orange n'est pas disponible." });
    if (await souscriptionGeneriqueDejaConfirmee(resol.produit.id, data.prospect.nom, data.prospect.telephone)) {
      return res.status(409).json({
        error: "Une souscription confirmée existe déjà pour ce nom et ce numéro sur ce produit : changez le nom ou le numéro.",
      });
    }
    await souscrireProduitOrange({ partenaireId, apiKeyId: null }, res, data, resol.produit);
    if (res.statusCode === 201 && res.locals.souscriptionId) {
      await logAction({
        adminId: req.user!.sub,
        typeAction: "creation",
        objetType: "souscription",
        objetId: res.locals.souscriptionId,
        valeurApres: { source: "apercu_orange", produit: resol.produit.code },
      });
    }
  })
);

partenairesRouter.post(
  "/orange-preview/souscriptions/:id/paiement",
  requireAnySuperAdmin,
  asyncHandler(async (req, res) => {
    const s = await souscriptionApercuOrange(req.params.id);
    if (!s) return res.status(404).json({ error: "Souscription de test introuvable." });
    if (s.waveStatut === "confirme") return res.status(409).json({ error: "Cette souscription est déjà payée." });
    if (!orangeMoneyDisponible()) return res.status(503).json({ error: ORANGE_MONEY_NON_CONFIGURE });
    const echeance = await prisma.paiement.findFirst({
      where: { souscriptionId: s.id, numeroEcheance: 1, estRenouvellement: false },
    });
    if (!echeance) return res.status(500).json({ error: "Aucune échéance à payer pour cette souscription." });
    if (echeance.statut === "paye") return res.status(409).json({ error: "Cette échéance est déjà payée." });
    try {
      const paymentUrl = await ouvrirPaiementOrangeMoney({
        cible: "echeance",
        cibleId: echeance.id,
        montant: echeance.montant,
        retourUrl: retourApercuOrange(s.id, "souscription"),
      });
      res.json({ paymentUrl, montant: echeance.montant });
    } catch (error) {
      if (!(error instanceof ErreurOrangeMoney)) throw error;
      res.status(502).json({ error: `Orange Money : ${error.message}` });
    }
  })
);

/** État d'une souscription de test (et de son dernier renouvellement), Orange interrogé si besoin. */
partenairesRouter.get(
  "/orange-preview/souscriptions/:id",
  requireAnySuperAdmin,
  asyncHandler(async (req, res) => {
    const trouvee = await souscriptionApercuOrange(req.params.id);
    if (!trouvee) return res.status(404).json({ error: "Souscription de test introuvable." });
    const paiements = () =>
      prisma.paiement.findMany({
        where: {
          souscriptionId: trouvee.id,
          OR: [{ numeroEcheance: 1, estRenouvellement: false }, { estRenouvellement: true, modePaiementApi: "orange_money" }],
        },
        orderBy: { numeroEcheance: "desc" },
      });
    // Filet si la notification d'Orange n'est pas (encore) arrivée.
    for (const p of await paiements()) {
      if (p.statut !== "paye") await synchroniserOrangeMoneyPour("echeance", p.id);
    }
    const [s, apres] = await Promise.all([souscriptionApercuOrange(trouvee.id), paiements()]);
    const premiere = apres.find((p) => !p.estRenouvellement);
    const renouvellement = apres.find((p) => p.estRenouvellement);
    res.json({
      id: s!.id,
      produit: s!.produit.libelle,
      statut: s!.waveStatut === "confirme" ? "confirmee" : "en_attente_paiement",
      montant: premiere?.montant ?? s!.montantPrime,
      numeroPolice: s!.numeroPolice,
      dateDebut: s!.dateDebut,
      dateFin: s!.dateFin,
      dernierRenouvellement: renouvellement
        ? { id: renouvellement.id, statut: renouvellement.statut === "paye" ? "paye" : "en_attente", montant: renouvellement.montant }
        : null,
    });
  })
);

partenairesRouter.post(
  "/orange-preview/renouvellement/contrats",
  requireAnySuperAdmin,
  asyncHandler(async (req, res) => {
    const partenaireId = await partenaireApercuOrangeId();
    if (!partenaireId) return res.status(503).json({ error: "Partenaire interne « SIM Assurances » introuvable." });
    const { telephone } = z.object({ telephone: z.string().trim().min(8).max(30) }).parse(req.body ?? {});
    res.json({ contrats: await contratsOrangeDuTelephone(partenaireId, telephone) });
  })
);

partenairesRouter.post(
  "/orange-preview/souscriptions/:id/renouvellement",
  requireAnySuperAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { formule } = z.object({ formule: z.string().trim().min(1).max(40).optional() }).parse(req.body ?? {});
    const s = await souscriptionApercuOrange(req.params.id);
    if (!s) return res.status(404).json({ error: "Contrat de test introuvable." });
    if (!orangeMoneyDisponible()) return res.status(503).json({ error: ORANGE_MONEY_NON_CONFIGURE });
    const lancement = await lancerRenouvellementOrange(s, formule, retourApercuOrange(s.id, "renouvellement"));
    if (!lancement.ok) return res.status(lancement.statut).json({ error: lancement.message });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "creation",
      objetType: "paiement",
      objetId: lancement.renouvellementId,
      valeurApres: { source: "apercu_orange", renouvellement: true, souscriptionId: s.id, montant: lancement.montant },
    });
    res.status(201).json({ paymentUrl: lancement.paymentUrl, montant: lancement.montant });
  })
);

function parseDateRange(req: {
  query: { from?: string; to?: string };
}): { gte?: Date; lte?: Date } | undefined {
  const { from, to } = req.query;
  const range: { gte?: Date; lte?: Date } = {};
  if (from) range.gte = new Date(`${from}T00:00:00`);
  if (to) range.lte = new Date(`${to}T23:59:59.999`);
  return range.gte || range.lte ? range : undefined;
}

// Math.random() (xorshift128+) est prédictible à partir de quelques sorties
// observées — un mot de passe provisoire (même temporaire) doit venir d'un
// générateur cryptographique, comme genererMotDePasseClient (notify.ts).
function genMotDePasseProvisoire(): string {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const part = (n: number) => {
    const octets = randomBytes(n);
    let s = "";
    for (let i = 0; i < n; i++) s += chars[octets[i] % chars.length];
    return s;
  };
  return `${part(3)}-${part(4)}`;
}

const baseSchema = z.object({
  // Nom de l'entreprise : requis pour Incendie/Accident (imposé par ce
  // formulaire dédié), facultatif pour Relax (formulaire dédié, replié sur
  // nomResponsable si absent — voir POST /).
  nomCommerce: z.string().optional(),
  nomResponsable: z.string().min(1),
  telephone: z.string().min(1),
  // Facultatifs : ne concernent pas la branche Relax.
  localisation: z.string().min(1).optional(),
  typeCommerce: z.enum(["Electronique", "Vulcanisateur", "MecaniqueGarage", "AccessoireAuto"]).optional(),
  // Catégorie d'intermédiaire (1 à 16), dont dépend l'identifiant du partenaire
  // (ex. 1.0001) — requise à la création (voir createSchema), modifiable
  // seulement tant qu'aucun identifiant n'est attribué (voir PATCH /:id).
  categorie: z.number().int().refine(categorieValide, "Catégorie inconnue").optional(),
  // Trois façons (mutuellement exclusives) d'assigner un partenaire :
  // - `produit` (historique) : un produit précis (Incendie/Accident restants,
  //   ou Relax) — un QR précis par produit.
  // - `sousBranche` (Phase 2, conservé pour rétrocompatibilité API) : une
  //   Assurance entière figée à la création (Accidents OU Dommages) — un QR
  //   "sélecteur" scopé à cette seule Assurance. Le formulaire admin ne
  //   propose plus ce choix (voir POST / ci-dessous) mais un appel API direct
  //   peut encore l'utiliser.
  // - ni l'un ni l'autre (défaut du formulaire admin depuis la refonte QR
  //   unique) : un seul QrCode entièrement générique (produitId et
  //   sousBranche tous deux null) — le prospect choisit son Assurance
  //   (Accidents ou Dommages) PUIS son produit après le scan (voir routes
  //   publiques /qr/:token).
  produit: z
    .enum([
      "incendie",
      "accident",
      "relaxmoto",
      "relaxauto",
      "relaxaccidents_fraismedicaux",
      "relaxaccidents_fraismedicaux_livreurs",
    ])
    .optional(),
  sousBranche: z.enum(["ASSURANCES_ACCIDENTS", "ASSURANCES_DOMMAGES"]).optional(),
  email: z.string().min(1, "Email requis").email("Email invalide"),
  // Taux de commission propre au partenaire, en % (0-100) de la prime nette.
  // Absent ou null = rien de saisi : le taux par défaut s'applique d'office
  // (voir Partenaire.tauxCommission). Stocké en fraction (25 → 0,25).
  tauxCommissionPct: z.number().min(0).max(100).nullable().optional(),
});

/** % saisi par l'admin → fraction stockée ; `undefined` = ne pas toucher, `null` = revenir au taux par défaut. */
function fractionDepuisPct(pct: number | null | undefined): number | null | undefined {
  if (pct === undefined) return undefined;
  return pct === null ? null : Math.round(pct * 100) / 10000;
}

const PRODUITS_RELAX = ["relaxmoto", "relaxauto"] as const;
type ProduitRelax = (typeof PRODUITS_RELAX)[number];
function isProduitRelax(p: string): p is ProduitRelax {
  return (PRODUITS_RELAX as readonly string[]).includes(p);
}

// Sous-branche "Assurances Accidents" (refonte Incendie/Accident) : reste
// rattachée à Branche.INCENDIE_ACCIDENT (permissions super-admin inchangées),
// mais utilise le modèle générique QrCode/Souscription comme Relax, pas les
// colonnes qrAccidentToken/produitAccident historiques.
const PRODUITS_ACCIDENTS_GENERIQUE = [
  "relaxaccidents_fraismedicaux",
  "relaxaccidents_fraismedicaux_livreurs",
] as const;
type ProduitAccidentsGenerique = (typeof PRODUITS_ACCIDENTS_GENERIQUE)[number];
function isProduitAccidentsGenerique(p: string): p is ProduitAccidentsGenerique {
  return (PRODUITS_ACCIDENTS_GENERIQUE as readonly string[]).includes(p);
}
function isProduitGenerique(p: string): p is ProduitRelax | ProduitAccidentsGenerique {
  return isProduitRelax(p) || isProduitAccidentsGenerique(p);
}
function prefixeQr(produit: string): string {
  if (produit === "relaxmoto") return "rmo";
  if (produit === "relaxauto") return "rau";
  if (produit === "relaxaccidents_fraismedicaux_livreurs") return "rafl";
  return "raf"; // relaxaccidents_fraismedicaux
}

const createSchema = baseSchema.extend({
  apiOrangeMoney: z.boolean().default(false),
  environnementApiOrangeMoney: z.enum(["live", "test"]).default("test"),
})
  .refine((d) => !(d.produit != null && d.sousBranche != null), {
    message: "Indiquer soit un produit, soit une Assurance (sousBranche), jamais les deux.",
  })
  .refine((d) => !d.apiOrangeMoney || (d.produit == null && d.sousBranche == null), {
    message: "Un partenaire Orange Money ne peut pas être associé au catalogue QR standard.",
    path: ["apiOrangeMoney"],
  })
  .refine((d) => d.categorie != null, { message: "La catégorie du partenaire est requise.", path: ["categorie"] });

// Pas de champ mot de passe ici : cette route générique n'est protégée que
// par requireAuth("admin") (aucun contrôle de branche), donc permettre d'y
// réinitialiser un mot de passe reviendrait à laisser n'importe quel admin
// prendre le contrôle du compte d'un partenaire d'une autre branche.
const patchSchema = baseSchema.partial();

/** Branches auxquelles cet admin a accès (toutes pour un SUPER_ADMIN). */
function branchesAutorisees(req: AuthedRequest): BrancheAcces[] {
  return (["INCENDIE_ACCIDENT", "RELAX"] as BrancheAcces[]).filter((b) => hasBranche(req.user, b));
}

// Ne bloque la suppression d'un partenaire que pour une souscription déjà
// confirmée (paiement Wave confirmé pour Accident/générique ; formulaire
// complet pour Incendie, qui n'a pas de paiement Wave à proprement parler —
// voir le commentaire équivalent dans routes/assurancesBranche.ts) — une
// tentative en attente/échouée ou un formulaire Incendie inachevé, jamais
// devenu un client réel, ne doit pas empêcher la suppression.
async function withCounts(id: string) {
  const [incendie, accident, relax] = await Promise.all([
    prisma.souscriptionIncendie.count({ where: { partenaireId: id, statut: "complet" } }),
    prisma.souscriptionAccident.count({ where: { partenaireId: id, waveStatut: "confirme" } }),
    prisma.souscription.count({ where: { partenaireId: id, waveStatut: "confirme" } }),
  ]);
  return { clientsIncendie: incendie, clientsAccident: accident, clientsRelax: relax };
}

partenairesRouter.get(
  "/",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { q, statut, branche, produit } = req.query as { q?: string; statut?: string; branche?: string; produit?: string };
    const autorisees = branchesAutorisees(req);
    const brancheDemandee = branche === "INCENDIE_ACCIDENT" || branche === "RELAX" ? branche : undefined;
    // Un admin ne peut jamais élargir sa propre visibilité via le paramètre
    // `branche` : l'intersection avec ses branches autorisées reste la borne.
    const branchesFiltre = brancheDemandee ? autorisees.filter((b) => b === brancheDemandee) : autorisees;
    const list = await prisma.partenaire.findMany({
      where: {
        statut: statut === "actif" || statut === "inactif" ? statut : undefined,
        branche: { in: branchesFiltre },
        // Filtre par produit générique précis (ex. "relaxaccidents_fraismedicaux")
        // — nécessaire quand plusieurs produits génériques partagent la même
        // branche (Assurances Accidents reste rattachée à INCENDIE_ACCIDENT).
        qrCodes: produit ? { some: { produit: { code: produit } } } : undefined,
        OR: q
          ? [
              { nomCommerce: { contains: q, mode: "insensitive" } },
              { localisation: { contains: q, mode: "insensitive" } },
              { nomResponsable: { contains: q, mode: "insensitive" } },
            ]
          : undefined,
      },
      orderBy: { createdAt: "desc" },
      include: {
        // Un accident/relax n'est compté comme client qu'une fois le paiement Wave confirmé.
        _count: {
          select: {
            incendie: true,
            accident: { where: { waveStatut: "confirme" } },
            souscriptionsGen: { where: { waveStatut: "confirme" } },
          },
        },
        // QR sélecteur (au plus un par partenaire, voir contrainte d'unicité
        // sur QrCode) : filtré sur `produitId: null` (et non plus
        // `sousBranche: { not: null }`) pour couvrir aussi bien l'ancien QR
        // scopé à une seule Assurance (`sousBranche` renseigné) que le nouveau
        // QR unique (`sousBranche` null) — voir `qrUnifie` ci-dessous.
        qrCodes: { where: { produitId: null }, select: { sousBranche: true }, take: 1 },
      },
    });
    res.json(
      list.map((p) => ({
        ...p,
        passwordHash: undefined,
        clientsIncendie: p._count.incendie,
        clientsAccident: p._count.accident,
        clientsRelax: p._count.souscriptionsGen,
        sousBranche: p.qrCodes[0]?.sousBranche ?? null,
        // Vrai si le partenaire a un QR sélecteur mais qu'il n'est PAS figé
        // sur une Assurance précise (nouveau QR unique, refonte 2026-08-07).
        qrUnifie: p.qrCodes.length > 0 && p.qrCodes[0].sousBranche == null,
      }))
    );
  })
);

/**
 * Réseau de distribution pour la carte interactive (page admin « Carte
 * interactive ») : partenaires de la branche Assurances Accidents et Dommages
 * et leurs agents de distribution, avec leur localisation en texte libre — le
 * rapprochement avec les villes/communes se fait côté carte
 * (frontend/carte/src/lib/reseau.ts). Nom et téléphone des agents réservés au
 * super-administrateur de la branche, comme pour GET /:id/agents.
 * Déclarée avant GET /:id pour ne pas être capturée par le paramètre.
 */
partenairesRouter.get(
  "/carte",
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!hasBranche(req.user, "INCENDIE_ACCIDENT")) {
      return res.status(403).json({ error: "Accès refusé pour cette branche" });
    }
    const detailAgents = estSuperAdminBranche(req.user, "INCENDIE_ACCIDENT");
    const partenaires = await prisma.partenaire.findMany({
      where: { OR: [{ branche: "INCENDIE_ACCIDENT" }, { branche: null }] },
      orderBy: { nomCommerce: "asc" },
      select: {
        id: true,
        nomCommerce: true,
        nomResponsable: true,
        telephone: true,
        localisation: true,
        statut: true,
        agents: {
          orderBy: { nom: "asc" },
          select: { id: true, nom: true, telephone: true, localisation: true, statut: true },
        },
      },
    });
    res.json(
      partenaires.map((p) => ({
        ...p,
        agents: p.agents.map((a) => (detailAgents ? a : { id: a.id, localisation: a.localisation, statut: a.statut })),
      }))
    );
  })
);

partenairesRouter.get(
  "/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    const p = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    if (!hasBranche(req.user, p.branche ?? "INCENDIE_ACCIDENT")) {
      return res.status(403).json({ error: "Accès refusé pour cette branche" });
    }
    const counts = await withCounts(p.id);
    res.json({ ...p, passwordHash: undefined, ...counts });
  })
);

/** Détails d'un partenaire : souscripteurs + commission (totale / encaissée / due), avec filtre période */
partenairesRouter.get(
  "/:id/details",
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = req.params.id;
    const p = await prisma.partenaire.findUnique({ where: { id } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    if (!hasBranche(req.user, p.branche ?? "INCENDIE_ACCIDENT")) {
      return res.status(403).json({ error: "Accès refusé pour cette branche" });
    }

    const range = parseDateRange(req as { query: { from?: string; to?: string } });
    const dateWhere = range ? { createdAt: range } : {};

    const [incendie, accident, totaleAllTime, genereePeriode, encaissee, mensuelle] =
      await Promise.all([
        prisma.souscriptionIncendie.findMany({
          where: { partenaireId: id, ...dateWhere },
          omit: SANS_IMAGES_HISTORIQUE,
          orderBy: { createdAt: "desc" },
        }),
        prisma.souscriptionAccident.findMany({
          where: { partenaireId: id, ...dateWhere, waveStatut: "confirme" },
          omit: SANS_IMAGES_HISTORIQUE,
          orderBy: { createdAt: "desc" },
        }),
        commissionTotalePartenaire(id),
        commissionTotalePartenaire(id, dateWhere),
        commissionEncaisseePartenaire(id),
        commissionMensuellePartenaire(id),
      ]);

    res.json({
      partenaire: {
        id: p.id,
        nomCommerce: p.nomCommerce,
        nomResponsable: p.nomResponsable,
        telephone: p.telephone,
        localisation: p.localisation,
        email: p.email,
        statut: p.statut,
        branche: p.branche,
        produitIncendie: p.produitIncendie,
        produitAccident: p.produitAccident,
      },
      souscripteursIncendie: incendie,
      souscripteursAccident: accident,
      commissionTotale: Math.round(totaleAllTime),
      commissionGenereePeriode: Math.round(genereePeriode),
      commissionEncaissee: Math.round(encaissee),
      commissionDue: Math.round(totaleAllTime - encaissee),
      commissionMensuelle: mensuelle,
    });
  })
);

partenairesRouter.post(
  "/",
  asyncHandler(async (req: AuthedRequest, res) => {
    const data = createSchema.parse(req.body);
    if (data.apiOrangeMoney && req.user?.role !== "SUPER_ADMIN") {
      return res.status(403).json({ error: "Seul le super-administrateur global peut attribuer une clé API Orange Money." });
    }
    const relax = data.produit ? isProduitRelax(data.produit) : false;
    const generique = data.produit ? isProduitGenerique(data.produit) : false;
    const isIncendie = data.produit === "incendie";
    const isAccident = data.produit === "accident";

    if (!hasBranche(req.user, relax ? "RELAX" : "INCENDIE_ACCIDENT")) {
      return res.status(403).json({ error: "Accès refusé pour cette branche" });
    }

    const motDePasseProvisoire = data.email ? genMotDePasseProvisoire() : null;
    const apiOrangeMoney = data.apiOrangeMoney ? genererCleApi(data.environnementApiOrangeMoney) : null;

    // Création + identifiant dans UNE transaction : un partenaire n'existe
    // jamais sans l'identifiant que sa catégorie lui donne.
    const created = await prisma.$transaction(async (tx) => {
    const cree = await tx.partenaire.create({
      data: {
        // Replié sur le nom du responsable si aucun nom d'entreprise n'est fourni (branche Relax).
        nomCommerce: data.nomCommerce?.trim() || data.nomResponsable,
        nomResponsable: data.nomResponsable,
        telephone: data.telephone,
        localisation: data.localisation,
        typeCommerce: data.typeCommerce,
        tauxCommission: fractionDepuisPct(data.tauxCommissionPct) ?? null,
        branche: relax ? "RELAX" : "INCENDIE_ACCIDENT",
        produitIncendie: !data.apiOrangeMoney && data.produit === "incendie",
        produitAccident: !data.apiOrangeMoney && isAccident,
        orangeMoneyOnly: data.apiOrangeMoney,
        email: data.email || null,
        passwordHash: motDePasseProvisoire
          ? await bcrypt.hash(motDePasseProvisoire, 10)
          : null,
        qrIncendie1000Token: !data.apiOrangeMoney && isIncendie ? newQrToken("i1k") : null,
        qrIncendie2000Token: !data.apiOrangeMoney && isIncendie ? newQrToken("i2k") : null,
        qrAccidentToken: !data.apiOrangeMoney && isAccident ? newQrToken("acc") : null,
      },
    });
    const attribue = await attribuerIdentifiantPartenaire(cree.id, data.categorie!, tx);
    const cle = apiOrangeMoney
      ? await tx.partnerApiKey.create({
          data: {
            partenaireId: cree.id,
            label: "API Orange Money",
            prefix: apiOrangeMoney.prefix,
            hash: apiOrangeMoney.hash,
            environnement: data.environnementApiOrangeMoney,
            canal: "orange_money",
            scopes: ["catalogue:read", "souscriptions:write", "souscriptions:read", "documents:read"],
            webhookEvents: [...EVENEMENTS_WEBHOOK],
          },
        })
      : null;
    return { partenaire: { ...cree, ...attribue }, cle };
    });

    if (!data.apiOrangeMoney && generique && data.produit) {
      const produit = await prisma.produit.findUnique({ where: { code: data.produit } });
      if (produit) {
        await prisma.qrCode.create({
          data: {
            partenaireId: created.partenaire.id,
            produitId: produit.id,
            token: newQrToken(prefixeQr(data.produit)),
          },
        });
      }
    }

    // Un seul QR "sélecteur" pour toute l'Assurance choisie (le prospect
    // scanne, puis choisit son produit — voir GET /public/qr/:token).
    // Rétrocompatibilité API uniquement : le formulaire admin n'envoie plus
    // `sousBranche` (voir le cas générique juste en dessous).
    if (!data.apiOrangeMoney && data.sousBranche) {
      await prisma.qrCode.create({
        data: {
          partenaireId: created.partenaire.id,
          sousBranche: data.sousBranche,
          token: newQrToken(data.sousBranche === "ASSURANCES_ACCIDENTS" ? "acc" : "dom"),
        },
      });
    }

    // Nouveau QR unique (refonte 2026-08-07) : ni produit précis ni Assurance
    // figée — le prospect choisit son Assurance (Accidents ou Dommages) PUIS
    // son produit après le scan (voir GET /public/qr/:token, branche
    // `!produitId && !sousBranche`).
    if (!data.apiOrangeMoney && !data.produit && !data.sousBranche) {
      await prisma.qrCode.create({
        data: {
          partenaireId: created.partenaire.id,
          token: newQrToken("qr"),
        },
      });
    }

    await logAction({
      adminId: req.user!.sub,
      typeAction: "creation",
      objetType: "partenaire",
      objetId: created.partenaire.id,
      valeurApres: {
        ...created.partenaire,
        passwordHash: undefined,
        apiOrangeMoney: !!created.cle,
      },
    });
    await notifyAdmins(
      created.partenaire.branche ?? "INCENDIE_ACCIDENT",
      "partenaire_cree",
      "Nouveau partenaire",
      `${created.partenaire.nomCommerce} (${created.partenaire.localisation}) a été ajouté au réseau.`,
      "/admin/partenaires"
    );
    res.status(201).json({
      ...created.partenaire,
      passwordHash: undefined,
      motDePasseProvisoire,
      ...(apiOrangeMoney
        ? {
            cleApiOrangeMoney: {
              secret: apiOrangeMoney.secret,
              prefix: apiOrangeMoney.prefix,
              environnement: data.environnementApiOrangeMoney,
            },
          }
        : {}),
    });
  })
);

partenairesRouter.patch(
  "/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    const before = await prisma.partenaire.findUnique({
      where: { id: req.params.id },
    });
    if (!before) return res.status(404).json({ error: "Introuvable" });
    if (!hasBranche(req.user, before.branche ?? "INCENDIE_ACCIDENT")) {
      return res.status(403).json({ error: "Accès refusé pour cette branche" });
    }
    const data = patchSchema.parse(req.body);
    if (before.orangeMoneyOnly && (data.produit != null || data.sousBranche != null)) {
      return res.status(403).json({ error: "Ce partenaire est limité aux produits Orange Money via API." });
    }
    const relax = data.produit != null ? isProduitRelax(data.produit) : before.branche === "RELAX";
    const generique = data.produit != null ? isProduitGenerique(data.produit) : false;

    const isIncendie = data.produit != null
      ? data.produit === "incendie"
      : before.produitIncendie;
    const isAccident = data.produit != null
      ? data.produit === "accident"
      : before.produitAccident;

    // Catégorie : attribuable une seule fois. Déjà un identifiant → la même
    // catégorie est ignorée, une autre est refusée (409) car elle changerait un
    // identifiant déjà communiqué. Fait AVANT la mise à jour : un refus
    // n'applique aucune des autres modifications de la requête.
    if (data.categorie != null) {
      try {
        await attribuerIdentifiantPartenaire(before.id, data.categorie);
      } catch (err) {
        if (err instanceof CategorieVerrouilleeError) return res.status(409).json({ error: err.message });
        throw err;
      }
    }

    const updated = await prisma.partenaire.update({
      where: { id: req.params.id },
      data: {
        nomCommerce: data.nomCommerce,
        nomResponsable: data.nomResponsable,
        telephone: data.telephone,
        localisation: data.localisation,
        typeCommerce: data.typeCommerce,
        // undefined = inchangé ; null = l'admin a vidé le champ (taux par défaut).
        tauxCommission: fractionDepuisPct(data.tauxCommissionPct),
        branche: data.produit != null ? (relax ? "RELAX" : "INCENDIE_ACCIDENT") : undefined,
        produitIncendie: data.produit != null ? isIncendie : undefined,
        produitAccident: data.produit != null ? isAccident : undefined,
        email: data.email,
        qrIncendie1000Token:
          data.produit != null && isIncendie && !before.qrIncendie1000Token
            ? newQrToken("i1k")
            : undefined,
        qrIncendie2000Token:
          data.produit != null && isIncendie && !before.qrIncendie2000Token
            ? newQrToken("i2k")
            : undefined,
        qrAccidentToken:
          data.produit != null && isAccident && !before.qrAccidentToken
            ? newQrToken("acc")
            : undefined,
      },
    });

    if (data.produit != null && generique) {
      const produit = await prisma.produit.findUnique({ where: { code: data.produit } });
      if (produit) {
        const existing = await prisma.qrCode.findFirst({
          where: { partenaireId: updated.id, produitId: produit.id, libelleVariante: null },
        });
        if (!existing) {
          await prisma.qrCode.create({
            data: {
              partenaireId: updated.id,
              produitId: produit.id,
              token: newQrToken(prefixeQr(data.produit)),
            },
          });
        }
      }
    }

    if (data.sousBranche != null) {
      const existing = await prisma.qrCode.findFirst({
        where: { partenaireId: updated.id, sousBranche: data.sousBranche },
      });
      if (!existing) {
        await prisma.qrCode.create({
          data: {
            partenaireId: updated.id,
            sousBranche: data.sousBranche,
            token: newQrToken(data.sousBranche === "ASSURANCES_ACCIDENTS" ? "acc" : "dom"),
          },
        });
      }
      if (data.sousBranche === "ASSURANCES_DOMMAGES" && !updated.qrIncendie1000Token) {
        await prisma.partenaire.update({
          where: { id: updated.id },
          data: { qrIncendie1000Token: newQrToken("i1k") },
        });
      }
    }

    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "partenaire",
      objetId: updated.id,
      valeurAvant: { ...before, passwordHash: undefined },
      valeurApres: { ...updated, passwordHash: undefined },
    });
    res.json({ ...updated, passwordHash: undefined });
  })
);

const statutSchema = z.object({ statut: z.enum(["actif", "inactif"]) });

partenairesRouter.post(
  "/:id/statut",
  asyncHandler(async (req: AuthedRequest, res) => {
    const before = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!before) return res.status(404).json({ error: "Introuvable" });
    if (!hasBranche(req.user, before.branche ?? "INCENDIE_ACCIDENT")) {
      return res.status(403).json({ error: "Accès refusé pour cette branche" });
    }
    const { statut } = statutSchema.parse(req.body);
    const updated = await prisma.partenaire.update({
      where: { id: req.params.id },
      data: { statut },
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "partenaire",
      objetId: updated.id,
      valeurApres: { statut },
    });
    await notifyAdmins(
      updated.branche ?? "INCENDIE_ACCIDENT",
      "partenaire_statut",
      "Statut partenaire modifié",
      `${updated.nomCommerce} est désormais ${statut}.`,
      "/admin/partenaires"
    );
    res.json({ ...updated, passwordHash: undefined });
  })
);

/**
 * Réinitialisation du mot de passe d'un partenaire par un admin (mot de passe perdu/oublié, aucun
 * parcours « mot de passe oublié » côté partenaire) : un nouveau mot de passe provisoire remplace
 * l'ancien, renvoyé UNE seule fois à l'admin pour qu'il le transmette — jamais stocké en clair ni
 * écrit au journal (seul le fait de la réinitialisation l'est). Même contrôle de branche que la
 * modification d'un partenaire. Un partenaire sans e-mail n'a pas d'accès (la connexion se fait par
 * e-mail) : refus explicite plutôt qu'un mot de passe inutilisable.
 */
partenairesRouter.post(
  "/:id/reinitialiser-mot-de-passe",
  asyncHandler(async (req: AuthedRequest, res) => {
    const p = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    if (!hasBranche(req.user, p.branche ?? "INCENDIE_ACCIDENT")) {
      return res.status(403).json({ error: "Accès refusé pour cette branche" });
    }
    if (!p.email) {
      return res.status(400).json({
        error: "Ce partenaire n'a pas d'adresse e-mail : ajoutez-en une (bouton Modifier) avant de lui donner un accès.",
      });
    }
    const motDePasseProvisoire = genMotDePasseProvisoire();
    await prisma.partenaire.update({
      where: { id: p.id },
      data: { passwordHash: await bcrypt.hash(motDePasseProvisoire, 10) },
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "partenaire",
      objetId: p.id,
      valeurApres: { motDePasseReinitialise: true },
    });
    res.json({ nomCommerce: p.nomCommerce, email: p.email, motDePasseProvisoire });
  })
);

const paiementDesactiveSchema = z.object({ desactive: z.boolean() });

/**
 * Désactive / réactive le paiement (Wave et Djogana) d'un partenaire — Super Administrateur seulement.
 * Désactivé : ses clients souscrivent sans payer, quel que soit le produit, et la souscription est
 * confirmée aussitôt (contrat, carte de prise en charge, accès client, facture).
 * Ne touche jamais aux souscriptions déjà enregistrées. Voir services/paiementDesactive.ts.
 */
partenairesRouter.patch(
  "/:id/paiement-desactive",
  requireSuperAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { desactive } = paiementDesactiveSchema.parse(req.body ?? {});
    const p = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    if (p.paiementDesactive === desactive) return res.json({ id: p.id, paiementDesactive: p.paiementDesactive });
    const maj = await prisma.partenaire.update({ where: { id: p.id }, data: { paiementDesactive: desactive } });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "partenaire",
      objetId: p.id,
      valeurAvant: { paiementDesactive: p.paiementDesactive },
      valeurApres: { paiementDesactive: maj.paiementDesactive },
    });
    res.json({ id: maj.id, paiementDesactive: maj.paiementDesactive });
  })
);

partenairesRouter.delete(
  "/:id",
  requireAnySuperAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    const p = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    if (!estSuperAdminBranche(req.user, p.branche ?? "INCENDIE_ACCIDENT")) {
      return res.status(403).json({ error: "Réservé au Super Administrateur de cette branche" });
    }
    const counts = await withCounts(req.params.id);
    if (counts.clientsIncendie + counts.clientsAccident + counts.clientsRelax > 0) {
      return res
        .status(409)
        .json({ error: "Impossible : des clients sont liés à ce partenaire" });
    }
    await prisma.partenaire.delete({ where: { id: req.params.id } });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "suppression",
      objetType: "partenaire",
      objetId: req.params.id,
    });
    res.json({ ok: true });
  })
);

/**
 * Agents de distribution d'un partenaire (Incendie/Accident) — vue et
 * suppression réservées au Super Administrateur de la branche, pour lui
 * donner un contrôle total sur les agents créés par ses partenaires.
 */
partenairesRouter.get(
  "/:id/agents",
  requireSuperAdminBranche("INCENDIE_ACCIDENT"),
  asyncHandler(async (req, res) => {
    const agents = await prisma.agentDistribution.findMany({
      where: { partenaireId: req.params.id },
      orderBy: { createdAt: "desc" },
    });
    // Voir routes/me.ts::GET /agents — même correctif (audit perf 2026-09-11, N+1 critique #1).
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
      prisma.souscription.groupBy({
        by: ["agentDistributionId"],
        where: { agentDistributionId: { in: agentIds }, waveStatut: "confirme" },
        _count: { _all: true },
      }),
      commissionTotaleAgentsDuPartenaire(req.params.id, agents),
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
    }));
    res.json(rows);
  })
);

partenairesRouter.delete(
  "/:partenaireId/agents/:agentId",
  requireSuperAdminBranche("INCENDIE_ACCIDENT"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const agent = await prisma.agentDistribution.findUnique({ where: { id: req.params.agentId } });
    if (!agent || agent.partenaireId !== req.params.partenaireId) {
      return res.status(404).json({ error: "Introuvable" });
    }
    await prisma.agentDistribution.delete({ where: { id: agent.id } });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "suppression",
      objetType: "agent_distribution",
      objetId: agent.id,
    });
    res.status(204).end();
  })
);

partenairesRouter.get(
  "/:id/qr/:produit",
  asyncHandler(async (req, res) => {
    const partenaire = await prisma.partenaire.findUnique({
      where: { id: req.params.id },
      select: { id: true, orangeMoneyOnly: true },
    });
    if (!partenaire) return res.status(404).json({ error: "Introuvable" });
    if (partenaire.orangeMoneyOnly) {
      return res.status(403).json({ error: "Ce partenaire n'a pas de QR standard; ses ventes passent par l'API Orange Money." });
    }
    const produit = req.params.produit as
      | "incendie1000"
      | "incendie2000"
      | "accident"
      | ProduitRelax
      | ProduitAccidentsGenerique
      | "ASSURANCES_ACCIDENTS"
      | "ASSURANCES_DOMMAGES"
      | "UNIFIE";

    // QR "sélecteur" scopé à une seule Assurance (figé à la création,
    // rétrocompatibilité) : pointe vers l'écran de choix de produit.
    if (produit === "ASSURANCES_ACCIDENTS" || produit === "ASSURANCES_DOMMAGES") {
      const qr = await prisma.qrCode.findFirst({
        where: { partenaireId: req.params.id, sousBranche: produit },
      });
      if (!qr) return res.status(404).json({ error: "QR non disponible pour cette Assurance" });
      const couleur = produit === "ASSURANCES_ACCIDENTS" ? "#15803d" : "#b45309";
      const dataUrl = await qrDataUrl("choisir", qr.token, couleur);
      return res.json({ produit, token: qr.token, dataUrl });
    }

    // QR unique (refonte 2026-08-07) : ni produit précis ni Assurance figée —
    // pointe vers l'écran de choix d'Assurance puis de produit.
    if (produit === "UNIFIE") {
      const qr = await prisma.qrCode.findFirst({
        where: { partenaireId: req.params.id, produitId: null, sousBranche: null },
      });
      if (!qr) return res.status(404).json({ error: "QR non disponible" });
      const dataUrl = await qrDataUrl("choisir", qr.token, "#004b9c");
      return res.json({ produit, token: qr.token, dataUrl });
    }

    if (isProduitGenerique(produit)) {
      const prod = await prisma.produit.findUnique({ where: { code: produit } });
      if (!prod) return res.status(404).json({ error: "Produit inconnu" });
      const qr = await prisma.qrCode.findFirst({
        where: { partenaireId: req.params.id, produitId: prod.id, libelleVariante: null },
      });
      if (!qr) return res.status(404).json({ error: "QR non disponible pour ce produit" });
      const dataUrl = await qrDataUrl(produit, qr.token, prod.couleurQr);
      return res.json({ produit, token: qr.token, dataUrl });
    }

    const p = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    const token =
      produit === "incendie1000" ? p.qrIncendie1000Token
      : produit === "incendie2000" ? p.qrIncendie2000Token
      : p.qrAccidentToken;
    if (!token)
      return res.status(404).json({ error: "QR non disponible pour ce produit" });
    const qrProduit: "incendie" | "accident" = produit === "accident" ? "accident" : "incendie";
    const couleur = qrProduit === "incendie" ? "#b45309" : "#004b9c";
    const dataUrl = await qrDataUrl(qrProduit, token, couleur);
    res.json({ produit, token, dataUrl });
  })
);

/**
 * Activation/désactivation par produit pour un partenaire — ne s'applique
 * qu'aux partenaires au QR sélecteur multi-produits (sousBranche figée ou QR
 * unique) : un produit désactivé apparaît grisé et non cliquable dans le
 * chooser public (voir construireChooserProduits, routes/public.ts) et toute
 * tentative de souscription directe est rejetée côté serveur. N'a pas
 * d'effet sur les partenaires à produit unique (Incendie/Accident historique,
 * RelaxMoto/Auto/RelaxAccidents FM en QR dédié) — leur levier reste le statut
 * Actif/Inactif global du partenaire. Incendie n'apparaît pas dans cette
 * liste : il n'est pas piloté par le catalogue Produit dans le chooser
 * (branche toujours proposée, cas particulier du parcours public).
 * Réservé au Super Administrateur : le SUPER_ADMIN global ou le
 * BRANCH_SUPER_ADMIN de la branche INCENDIE_ACCIDENT (à laquelle appartiennent
 * les partenaires) — élargi le 2026-10-16, comme les autres actions partenaire
 * (agents, accès API). Un simple admin reste exclu.
 */
partenairesRouter.get(
  "/:id/produits",
  requireSuperAdminBranche("INCENDIE_ACCIDENT"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const p = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    if (p.orangeMoneyOnly) {
      return res.status(403).json({ error: "Ce partenaire n'utilise pas le catalogue QR standard." });
    }
    const qrSelecteur = await prisma.qrCode.findFirst({
      where: { partenaireId: p.id, agentDistributionId: null, produitId: null },
      select: { sousBranche: true },
    });
    if (!qrSelecteur) {
      return res.status(400).json({
        error: "Ce partenaire n'a pas de QR sélecteur multi-produits — rien à gérer ici.",
      });
    }
    const sousBranches = qrSelecteur.sousBranche
      ? [qrSelecteur.sousBranche]
      : // QR unique : le partenaire vend dans toutes les Assurances.
        ["ASSURANCES_ACCIDENTS", "ASSURANCES_DOMMAGES", "ASSURANCES_SANTE"];

    const [produits, avecDesactives] = await Promise.all([
      prisma.produit.findMany({
        where: { sousBranche: { in: sousBranches }, apiOnly: false },
        orderBy: { ordre: "asc" },
      }),
      prisma.partenaire.findUnique({
        where: { id: p.id },
        select: { produitsDesactives: { select: { id: true } } },
      }),
    ]);
    const desactivesIds = new Set((avecDesactives?.produitsDesactives ?? []).map((d) => d.id));

    res.json(
      produits.map((prod) => ({
        id: prod.id,
        code: prod.code,
        libelle: prod.libelle,
        sousBranche: prod.sousBranche,
        actif: !desactivesIds.has(prod.id),
      }))
    );
  })
);

partenairesRouter.post(
  "/:id/produits/:produitId/statut",
  requireSuperAdminBranche("INCENDIE_ACCIDENT"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const p = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    if (p.orangeMoneyOnly) {
      return res.status(403).json({ error: "Ce partenaire n'utilise pas le catalogue QR standard." });
    }
    const { actif } = z.object({ actif: z.boolean() }).parse(req.body);
    const produit = await prisma.produit.findUnique({ where: { id: req.params.produitId } });
    if (!produit) return res.status(404).json({ error: "Produit introuvable" });

    await prisma.partenaire.update({
      where: { id: p.id },
      data: {
        produitsDesactives: actif
          ? { disconnect: { id: produit.id } }
          : { connect: { id: produit.id } },
      },
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "partenaire",
      objetId: p.id,
      valeurApres: { produit: produit.code, actif },
    });
    res.json({ ok: true });
  })
);

// ─────────────────────────────────────────────────────────────────────
// Clé d'accès à l'API partenaire — création / consultation / mise à jour /
// révocation. Réservé au Super Administrateur de la branche INCENDIE_ACCIDENT.
// Une seule clé active par partenaire : toute création révoque la précédente
// (révocation immédiate, sans période de grâce).
// ─────────────────────────────────────────────────────────────────────

const scopeEnum = z.enum([...SCOPES_API] as [string, ...string[]]);
const evenementWebhookEnum = z.enum([...EVENEMENTS_WEBHOOK] as [string, ...string[]]);

const apiKeyCreateSchema = z.object({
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

const apiKeyPatchSchema = z.object({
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

/** Projection publique d'une clé : jamais le secret, jamais le hash. */
function vueCleApi(c: {
  id: string;
  canal: string;
  label: string;
  prefix: string;
  environnement: string;
  scopes: string[];
  ipAllowlist: string[];
  statut: string;
  webhookUrl: string | null;
  webhookSecret: string | null;
  webhookEvents: string[];
  dernierUsageAt: Date | null;
  expireAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
}) {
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

/** Clé API active du partenaire (ou `null`). */
partenairesRouter.get(
  "/:id/api-key",
  requireSuperAdminBranche("INCENDIE_ACCIDENT"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const p = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    const cle = await prisma.partnerApiKey.findFirst({
      where: { partenaireId: p.id, statut: "active", canal: "standard" },
      orderBy: { createdAt: "desc" },
    });
    res.json(cle ? vueCleApi(cle) : null);
  })
);

/**
 * Génère une nouvelle clé API. Révoque immédiatement la clé active
 * précédente. Le `secret` (et le `webhookSecret` éventuel) ne sont renvoyés
 * QUE dans cette réponse.
 */
partenairesRouter.post(
  "/:id/api-key",
  requireSuperAdminBranche("INCENDIE_ACCIDENT"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const p = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    if (p.orangeMoneyOnly) {
      return res.status(403).json({ error: "Ce partenaire est limité aux produits Orange Money via API." });
    }
    const data = apiKeyCreateSchema.parse(req.body);

    const { secret, prefix, hash } = genererCleApi(data.environnement);
    const webhookSecret = data.webhookUrl ? randomBytes(32).toString("hex") : null;

    const cle = await prisma.$transaction(async (tx) => {
      await tx.partnerApiKey.updateMany({
        where: { partenaireId: p.id, statut: "active", canal: "standard" },
        data: { statut: "revoquee", revokedAt: new Date() },
      });
      return tx.partnerApiKey.create({
        data: {
          partenaireId: p.id,
          label: data.label,
          prefix,
          hash,
          environnement: data.environnement,
          canal: "standard",
          scopes: data.scopes,
          ipAllowlist: data.ipAllowlist,
          expireAt: data.expireAt ? new Date(data.expireAt) : null,
          webhookUrl: data.webhookUrl ?? null,
          webhookSecret,
          webhookEvents: data.webhookEvents,
        },
      });
    });

    await logAction({
      adminId: req.user!.sub,
      typeAction: "creation",
      objetType: "partner_api_key",
      objetId: cle.id,
      valeurApres: {
        partenaireId: p.id,
        prefix,
        environnement: data.environnement,
        scopes: data.scopes,
      },
    });

    res.status(201).json({ ...vueCleApi(cle), secret, webhookSecret });
  })
);

/** Met à jour la clé active (portées, IP, webhook, expiration, libellé). */
partenairesRouter.patch(
  "/:id/api-key",
  requireSuperAdminBranche("INCENDIE_ACCIDENT"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const p = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    const cle = await prisma.partnerApiKey.findFirst({
      where: { partenaireId: p.id, statut: "active", canal: "standard" },
      orderBy: { createdAt: "desc" },
    });
    if (!cle) return res.status(404).json({ error: "Aucune clé API active pour ce partenaire" });
    const data = apiKeyPatchSchema.parse(req.body);

    // `undefined` = champ non transmis (on garde) ; `null` = retrait explicite.
    const urlFinale = data.webhookUrl === undefined ? cle.webhookUrl : data.webhookUrl;
    let nouveauWebhookSecret: string | null | undefined;
    if (!urlFinale) {
      nouveauWebhookSecret = null; // pas d'URL → pas de secret
    } else if (data.regenererWebhookSecret || !cle.webhookSecret) {
      nouveauWebhookSecret = randomBytes(32).toString("hex");
    }

    const updated = await prisma.partnerApiKey.update({
      where: { id: cle.id },
      data: {
        label: data.label ?? undefined,
        scopes: data.scopes ?? undefined,
        ipAllowlist: data.ipAllowlist ?? undefined,
        expireAt:
          data.expireAt === undefined
            ? undefined
            : data.expireAt === null
              ? null
              : new Date(data.expireAt),
        webhookUrl: data.webhookUrl === undefined ? undefined : data.webhookUrl,
        webhookEvents: data.webhookEvents ?? undefined,
        webhookSecret: nouveauWebhookSecret === undefined ? undefined : nouveauWebhookSecret,
      },
    });

    await logAction({
      adminId: req.user!.sub,
      typeAction: "modification",
      objetType: "partner_api_key",
      objetId: updated.id,
      valeurApres: {
        scopes: updated.scopes,
        ipAllowlist: updated.ipAllowlist,
        webhookUrl: updated.webhookUrl,
        expireAt: updated.expireAt,
      },
    });

    res.json({
      ...vueCleApi(updated),
      ...(nouveauWebhookSecret ? { webhookSecret: nouveauWebhookSecret } : {}),
    });
  })
);

/** Révoque immédiatement la clé active du partenaire. */
partenairesRouter.post(
  "/:id/api-key/revoke",
  requireSuperAdminBranche("INCENDIE_ACCIDENT"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const p = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!p) return res.status(404).json({ error: "Introuvable" });
    const { count } = await prisma.partnerApiKey.updateMany({
      where: { partenaireId: p.id, statut: "active", canal: "standard" },
      data: { statut: "revoquee", revokedAt: new Date() },
    });
    if (count === 0) return res.status(404).json({ error: "Aucune clé API active à révoquer" });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "suppression",
      objetType: "partner_api_key",
      objetId: p.id,
    });
    res.json({ ok: true, revoquees: count });
  })
);

/** Envoie un événement de test à l'URL webhook configurée sur la clé active. */
partenairesRouter.post(
  "/:id/webhook/test",
  requireSuperAdminBranche("INCENDIE_ACCIDENT"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const cle = await prisma.partnerApiKey.findFirst({
      where: { partenaireId: req.params.id, statut: "active", canal: "standard" },
      orderBy: { createdAt: "desc" },
    });
    if (!cle) return res.status(404).json({ error: "Aucune clé API active pour ce partenaire" });
    if (!cle.webhookUrl) return res.status(400).json({ error: "Aucune URL webhook configurée sur cette clé" });

    // `ignorerFiltre` : l'événement de test part même si le partenaire n'a
    // souscrit à aucun événement.
    await emettreWebhook(
      cle.id,
      "test",
      { message: "Événement de test SIM Assurances", horodatage: new Date().toISOString() },
      true
    );
    res.json({ ok: true, url: cle.webhookUrl });
  })
);

partenairesRouter.get(
  "/:id/api-key-orange-money",
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const cle = await prisma.partnerApiKey.findFirst({
      where: { partenaireId: req.params.id, statut: "active", canal: "orange_money" },
      orderBy: { createdAt: "desc" },
    });
    res.json(cle ? vueCleApi(cle) : null);
  })
);

partenairesRouter.post(
  "/:id/api-key-orange-money",
  requireSuperAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    const partenaire = await prisma.partenaire.findUnique({ where: { id: req.params.id } });
    if (!partenaire) return res.status(404).json({ error: "Introuvable" });
    const data = z.object({
      environnement: z.enum(["live", "test"]).default("test"),
      label: z.string().min(1).max(120).default("API Orange Money"),
    }).parse(req.body ?? {});
    const cleGeneree = genererCleApi(data.environnement);
    const cle = await prisma.$transaction(async (tx) => {
      await tx.partnerApiKey.updateMany({
        where: { partenaireId: partenaire.id, statut: "active", canal: "orange_money" },
        data: { statut: "revoquee", revokedAt: new Date() },
      });
      return tx.partnerApiKey.create({
        data: {
          partenaireId: partenaire.id,
          label: data.label,
          prefix: cleGeneree.prefix,
          hash: cleGeneree.hash,
          environnement: data.environnement,
          canal: "orange_money",
          scopes: ["catalogue:read", "souscriptions:write", "souscriptions:read", "documents:read"],
          webhookEvents: [...EVENEMENTS_WEBHOOK],
        },
      });
    });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "creation",
      objetType: "partner_api_key",
      objetId: cle.id,
      valeurApres: { partenaireId: partenaire.id, canal: "orange_money", prefix: cleGeneree.prefix },
    });
    res.status(201).json({ ...vueCleApi(cle), secret: cleGeneree.secret });
  })
);

partenairesRouter.post(
  "/:id/api-key-orange-money/revoke",
  requireSuperAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { count } = await prisma.partnerApiKey.updateMany({
      where: { partenaireId: req.params.id, statut: "active", canal: "orange_money" },
      data: { statut: "revoquee", revokedAt: new Date() },
    });
    if (count === 0) return res.status(404).json({ error: "Aucune clé API Orange Money active pour ce partenaire" });
    await logAction({
      adminId: req.user!.sub,
      typeAction: "suppression",
      objetType: "partner_api_key",
      objetId: req.params.id,
      valeurApres: { canal: "orange_money" },
    });
    res.json({ ok: true, revoquees: count });
  })
);
