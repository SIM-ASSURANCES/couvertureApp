import "dotenv/config";
import { ocabsAdminRouter } from "./routes/ocabsAdmin.js";
import { signalerPrimesManquantes } from "./services/ocabs.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import cron from "node-cron";
import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { envoyerRelancesEcheance } from "./services/relances.js";
import { rejouerWebhooksEnAttente } from "./services/partnerWebhook.js";
import { rejouerCartesNoveliaEnAttente } from "./services/novelia.js";

import { authRouter } from "./routes/auth.js";
import { santePiecesRouter } from "./routes/santePieces.js";
import { partenairesRouter } from "./routes/partenaires.js";
import { clesApiRouter } from "./routes/clesApi.js";
import { souscriptionsRouter } from "./routes/souscriptions.js";
import { statsRouter } from "./routes/stats.js";
import { journalRouter } from "./routes/journal.js";
import { adminsRouter } from "./routes/admins.js";
import { parametresRouter } from "./routes/parametres.js";
import { meRouter } from "./routes/me.js";
import { publicRouter } from "./routes/public.js";
import { commissionsRouter } from "./routes/commissions.js";
import { notificationsRouter } from "./routes/notifications.js";
import { relaxRouter } from "./routes/relax.js";
import { assurancesAccidentsRouter } from "./routes/assurancesAccidents.js";
import { assurancesBrancheRouter } from "./routes/assurancesBranche.js";
import { assurancesSanteRouter } from "./routes/assurancesSante.js";
import { agentImfRouter, publicImfRouter } from "./routes/imf.js";
import { imfPartenairesRouter } from "./routes/imfPartenaires.js";
import { clientRouter } from "./routes/client.js";
import { agentDistributionRouter } from "./routes/agentDistribution.js";
import { contratsRouter } from "./routes/contrats.js";
import { cartesRouter } from "./routes/cartes.js";
import { facturesRouter } from "./routes/factures.js";
import { partnerApiRouter } from "./routes/partnerApi.js";
import { requestContext } from "./context.js";
import { authLimiter, publicLimiter } from "./security.js";
import { requireAuth, requireBranche } from "./auth.js";

// Sans WAVE_API_KEY, toute souscription payante est confirmée immédiatement
// sans paiement réel (mode stub — voir routes/public.ts, client.ts). Utile en
// développement, mais un incident de configuration qui déploierait la
// production sans cette clé transformerait l'API en distributeur de polices
// gratuites : on refuse de démarrer plutôt que de laisser passer ce cas.
if (process.env.NODE_ENV === "production" && !process.env.WAVE_API_KEY) {
  throw new Error(
    "WAVE_API_KEY manquant en production — refus de démarrer (le mode stub confirmerait les paiements sans encaissement réel)."
  );
}
// Même logique pour les SMS : sans SMS_API_KEY, le mode stub (services/notify.ts)
// journalise le message tel quel en console — y compris les mots de passe
// provisoires envoyés par SMS à l'activation d'un compte client/agent.
if (process.env.NODE_ENV === "production" && !process.env.SMS_API_KEY) {
  throw new Error(
    "SMS_API_KEY manquant en production — refus de démarrer (le mode stub journalierait les SMS, dont des mots de passe, en clair)."
  );
}

const app = express();
// 1 seul proxy en amont (Traefik). Évite le contournement du rate limiter
// signalé par express-rate-limit quand "trust proxy" vaut true.
app.set("trust proxy", 1);

// En-têtes de sécurité HTTP (anti-clickjacking, MIME-sniffing, HSTS, etc.)
app.use(helmet());

// Compression gzip/brotli des réponses (audit perf 2026-09-11) — surtout
// utile sur les listes JSON volumineuses (contrats, souscriptions IMF) et
// les PDF ; désactivée sous 1kb par défaut (seuil de compression() lui-même).
app.use(compression());

// CORS restreint au domaine du frontend (configurable via CORS_ORIGIN, sinon APP_PUBLIC_URL).
// Sans l'un des deux, on refuse de démarrer plutôt que de refléter n'importe
// quelle origine (ce que ferait `cors({origin:true})`) alors que `credentials:
// true` est actif — combinaison qui romprait l'isolation cross-origine.
const allowedOrigins = (process.env.CORS_ORIGIN || process.env.APP_PUBLIC_URL || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
if (allowedOrigins.length === 0) {
  throw new Error(
    "CORS_ORIGIN ou APP_PUBLIC_URL doit être défini — aucune origine autorisée n'a été configurée."
  );
}
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);

// Conserve le corps brut des requêtes pour vérifier la signature du webhook Wave
app.use(
  express.json({
    // Deux photos (pièce d'identité + selfie) en base64 dans une même requête
    // peuvent dépasser 5mb avec une photo de téléphone non compressée.
    limit: "15mb",
    verify: (req, _res, buf) => {
      (req as { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

// Capture l'IP de chaque requête dans un contexte async accessible par logAction.
// `req.ip` (et non le premier élément de X-Forwarded-For) : avec `trust proxy 1`
// Express retient l'adresse vue par Traefik, alors que le PREMIER élément de
// l'en-tête est fourni par le client lui-même — il permettait de falsifier l'IP
// inscrite dans le journal d'activité (audit sécurité 2026-10-05).
app.use((req, _res, next) => {
  const ip = req.ip || req.socket.remoteAddress || undefined;
  requestContext.run({ ip }, next);
});

app.get("/api/health", (_req, res) => res.json({ ok: true, publicUrl: process.env.APP_PUBLIC_URL ?? "(non défini)" }));

app.use("/api/auth", authLimiter, authRouter);
// Assurances Santé : dépôt des pièces après validation de la demande, puis
// paiement — voir routes/santePieces.ts. Monté avant /api/public (préfixe plus long).
app.use("/api/public/sante", publicLimiter, santePiecesRouter);
app.use("/api/public", publicLimiter, publicRouter);
// Simulation + souscription IMF publiques, sans compte, rattachées à l'agent
// dont le lien/QR a été scanné — voir routes/imf.ts::publicImfRouter.
app.use("/api/public/imf", publicLimiter, publicImfRouter);
app.use("/api/partenaires", partenairesRouter);
// Page « API » : toutes les clés de l'API partenaire — Super Administrateur global seulement (garde dans le routeur).
app.use("/api/cles-api", clesApiRouter);
// Suivi des adhésions O'CABS (adhérents, primes journalières, commissions) — routes/ocabsAdmin.ts.
app.use("/api/ocabs-admin", ocabsAdminRouter);
// Incendie/Accident et Relax sont deux branches métier distinctes : ces routeurs
// exposent des données exclusives à chacune, donc restreints à l'admin ayant la
// branche correspondante (un SUPER_ADMIN a toujours accès aux deux).
app.use(
  "/api/souscriptions",
  requireAuth("admin"),
  requireBranche("INCENDIE_ACCIDENT"),
  souscriptionsRouter
);
app.use(
  "/api/stats",
  requireAuth("admin"),
  requireBranche("INCENDIE_ACCIDENT"),
  statsRouter
);
app.use("/api/journal", journalRouter);
app.use("/api/admins", adminsRouter);
app.use("/api/parametres", parametresRouter);
app.use("/api/me", meRouter);
app.use("/api/commissions", commissionsRouter);
app.use("/api/notifications", notificationsRouter);
app.use(
  "/api/relax",
  requireAuth("admin"),
  requireBranche("RELAX"),
  relaxRouter
);
// Sous-branche "Assurances Accidents" (refonte Incendie/Accident) — rattachée
// à Branche.INCENDIE_ACCIDENT, même accès que souscriptions/stats ci-dessus.
app.use(
  "/api/assurances-accidents",
  requireAuth("admin"),
  requireBranche("INCENDIE_ACCIDENT"),
  assurancesAccidentsRouter
);
// Vue unifiée tous produits (générique + historiques Incendie/Accident) de la
// même branche — alimente les filtres "type d'assurance"/"type de produit".
app.use(
  "/api/assurances-branche",
  requireAuth("admin"),
  requireBranche("INCENDIE_ACCIDENT"),
  assurancesBrancheRouter
);
// Demandes d'Assurances Santé à valider par un admin avant paiement (le lien
// Wave part par SMS à la validation) — même branche, mêmes accès.
app.use(
  "/api/assurances-sante",
  requireAuth("admin"),
  requireBranche("INCENDIE_ACCIDENT"),
  assurancesSanteRouter
);
// Branche « IMF Partenaires » — gestion multi-IMF (chaque IMF = un Partenaire
// avec son paramétrage propre). Voir routes/imfPartenaires.ts.
app.use(
  "/api/imf-partenaires",
  requireAuth("admin"),
  requireBranche("IMF_PARTENAIRES"),
  imfPartenairesRouter
);
app.use("/api/agent-imf", agentImfRouter);
app.use("/api/client", clientRouter);
app.use("/api/agent-distribution", agentDistributionRouter);
// Accessible sans authentification : utilisé aussi bien juste après une
// souscription publique (avant tout compte) que depuis les espaces admin/agent
// (mêmes données déjà visibles à l'écran, seul le rendu PDF est ici serveur).
app.use("/api/contrats", publicLimiter, contratsRouter);
// Carte virtuelle de prise en charge — même exposition publique/rate-limit que les contrats.
app.use("/api/cartes", publicLimiter, cartesRouter);
// Facture d'un paiement confirmé — accès contrôlé dans le routeur (admin,
// client propriétaire, ou 48 h après paiement), mêmes limites que les cartes.
app.use("/api/factures", publicLimiter, facturesRouter);
// API partenaire (serveur-à-serveur) : authentification par clé API + limiteur
// dédié + journalisation, appliqués dans le routeur lui-même (voir
// routes/partnerApi.ts). Pas de session admin, pas de CORS navigateur.
app.use("/api/partner", partnerApiRouter);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: "Données invalides", details: err.errors });
  }
  if (err instanceof Error && err.name === "PayloadTooLargeError") {
    return res.status(413).json({ error: "Fichier(s) trop volumineux. Réessayez avec des photos plus légères." });
  }
  console.error(err);
  res.status(500).json({ error: "Erreur serveur" });
});

// Relances SMS automatiques d'échéance — voir services/relances.ts.
// Déclenchement manuel (les deux jours) possible via
// POST /parametres/relances/executer (SUPER_ADMIN).
// - J-5 : rappel d'avance, à une heure normale de la journée.
cron.schedule(
  "0 8 * * *",
  () => {
    envoyerRelancesEcheance([5]).catch((e) => console.error("[relances] erreur (J-5)", e));
  },
  { timezone: "Africa/Abidjan" }
);
// - Jour J : le client doit recevoir son SMS dès la toute première heure de
// l'échéance, avant même l'ouverture des boutiques partenaires.
cron.schedule(
  "5 0 * * *",
  () => {
    envoyerRelancesEcheance([0]).catch((e) => console.error("[relances] erreur (J-0)", e));
  },
  { timezone: "Africa/Abidjan" }
);

// API O'CABS : rappel à O'CABS des adhésions dont la prime de la veille n'est pas prélevée (déclarable
// jusqu'à minuit, sinon le jour reste non couvert) — voir services/ocabs.ts.
cron.schedule(
  "0 10 * * *",
  () => {
    signalerPrimesManquantes().catch((e) => console.error("[ocabs] primes manquantes", e));
  },
  { timezone: "Africa/Abidjan" }
);

// Rejeu des webhooks partenaire en échec (backoff croissant, abandon après
// 24 h) — voir services/partnerWebhook.ts.
cron.schedule("*/2 * * * *", () => {
  rejouerWebhooksEnAttente().catch((e) => console.error("[partnerWebhook] rejeu", e));
});

// Rejeu des synchronisations NOVELIA (carte de prise en charge) en échec
// réseau/API — voir services/novelia.ts.
cron.schedule("*/5 * * * *", () => {
  rejouerCartesNoveliaEnAttente().catch((e) => console.error("[novelia] rejeu", e));
});

const PORT = Number(process.env.PORT) || 4000;
app.listen(PORT, () => console.log(`API SIM Assurances sur http://localhost:${PORT}`));
