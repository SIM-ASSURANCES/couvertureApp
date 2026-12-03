import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { lireLienCarte, lireTokenOptionnel, signerLienCarte } from "../auth.js";
import { asyncHandler } from "../util.js";
import { htmlToPng } from "../services/pdf.js";
import { renderCarteHtml, CARTE_WIDTH, CARTE_HEIGHT, type CarteData } from "../services/carteHtml.js";
import { SEXE_LABELS, garantieAffichee, resoudreDateNaissance } from "../services/carteRender.js";
import { noveliaConfigure, produitAvecCarteNovelia } from "../services/novelia.js";
import { bordereauEmis, telechargerFichierCarte } from "../services/carteNovelia.js";
import { retourPaiementRecent } from "../services/retourPaiement.js";

export const cartesRouter = Router();

const bodySchema = z.object({
  // RelaxVoyage n'a PAS de carte de prise en charge (pièce d'identité
  // collectée, pas de selfie — 2026-09-25).
  type: z.enum([
    "incendie",
    "accident",
    "relaxmoto",
    "relaxauto",
    "relaxaccidents_fraismedicaux",
    "relaxaccidents_fraismedicaux_livreurs",
    "relaxaccidents",
  ]),
  souscriptionId: z.string().min(10).max(60),
  // Preuve de paiement, pour le parcours public juste après souscription (le
  // client n'a pas encore de compte à ce moment) — voir autoriserAcces.
  paiementId: z.string().min(10).max(60).optional(),
});

/**
 * La carte porte des données personnelles (photo, nom, date de naissance) :
 * elle n'est servie qu'à un demandeur légitime. Trois voies, dans l'ordre où
 * elles se présentent en pratique :
 *   1. un admin authentifié (pages Contrats/Clients) ;
 *   2. le client connecté, pour sa propre souscription (espace client) ;
 *   3. un `paiementId` confirmé rattaché à cette souscription — le seul cas
 *      public, celui du retour de paiement Wave où le compte client vient
 *      tout juste d'être créé (voir pages/public/Souscription.tsx).
 */
async function autoriserAcces(
  req: Request,
  type: string,
  souscriptionId: string,
  paiementId?: string
): Promise<boolean> {
  const user = lireTokenOptionnel(req.headers.authorization);
  if (user?.type === "admin") return true;
  if (user?.type === "client" && user.sub === souscriptionId) return true;

  // Voies PUBLIQUES (sans compte) : toutes limitées à 48 h après le paiement
  // (audit sécurité 2026-10-05, voir services/retourPaiement.ts). Les
  // identifiants qui servent de preuve figurent dans l'URL de retour de Wave
  // (historique du navigateur, journaux…) : sans cette limite, ils ouvriraient la
  // carte — nom, date de naissance, PHOTO — indéfiniment. Passé le délai, le
  // client utilise son espace client (voie 2 ci-dessus).
  if (paiementId) {
    const p = await prisma.paiement.findUnique({ where: { id: paiementId } });
    if (
      p &&
      p.souscriptionId === souscriptionId &&
      p.statut === "paye" &&
      retourPaiementRecent(p.datePaiement ?? p.updatedAt)
    ) {
      return true;
    }
  }

  // Modèles historiques (Incendie/Accident) : ils n'ont pas de lignes Paiement,
  // donc aucune preuve de paiement à présenter, et leur parcours public de
  // complétion dépend d'un accès sans compte. Ces deux produits ne sont plus
  // proposés à la souscription (remplacés par RelaxAccidents Frais Médicaux et
  // le modèle générique) — auparavant ouverts à qui connaissait l'identifiant,
  // sans limite de durée ; désormais seulement juste après la dernière mise à
  // jour de la souscription (complétion du formulaire ou paiement).
  if (type === "incendie") {
    const s = await prisma.souscriptionIncendie.findUnique({ where: { id: souscriptionId }, select: { updatedAt: true } });
    return !!s && retourPaiementRecent(s.updatedAt);
  }
  if (type === "accident") {
    const s = await prisma.souscriptionAccident.findUnique({ where: { id: souscriptionId }, select: { updatedAt: true } });
    return !!s && retourPaiementRecent(s.updatedAt);
  }

  return false;
}

const sanitizeFilename = (s: string) => s.replace(/[^a-zA-Z0-9-_]+/g, "-");

const urlApplication = () => (process.env.APP_PUBLIC_URL || "http://localhost:5173").replace(/\/+$/, "");

/** Carte NOVELIA, relayée par le serveur. Le jeton (10 min) est remis par POST /png après contrôle d'accès. */
cartesRouter.get(
  "/novelia/:jeton",
  asyncHandler(async (req, res) => {
    const souscriptionId = lireLienCarte(req.params.jeton);
    if (!souscriptionId) {
      return res.status(403).type("text/plain; charset=utf-8").send("Lien expiré. Relancez le téléchargement depuis l'application.");
    }
    const bordereau = await bordereauEmis(souscriptionId);
    const fichier = bordereau ? await telechargerFichierCarte(bordereau) : null;
    if (!fichier) {
      return res.status(502).type("text/plain; charset=utf-8").send("NOVELIA est momentanément indisponible. Réessayez dans quelques minutes.");
    }
    // Un PDF ou une image s'affiche tel quel ; tout autre contenu venu de l'extérieur est isolé.
    if (/^(application\/pdf|image\/)/.test(fichier.type)) res.removeHeader("Content-Security-Policy");
    else res.setHeader("Content-Security-Policy", "sandbox");
    res.setHeader("Content-Type", fichier.type);
    res.setHeader("Content-Disposition", `inline; filename="carte-prise-en-charge.${fichier.extension}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(fichier.contenu);
  })
);

/** Génère la carte virtuelle de prise en charge (PNG) — texte réel + photo du souscripteur. */
cartesRouter.post(
  "/png",
  asyncHandler(async (req, res) => {
    const body = bodySchema.parse(req.body);

    if (!(await autoriserAcces(req, body.type, body.souscriptionId, body.paiementId))) {
      return res.status(403).json({ error: "Accès non autorisé à cette carte." });
    }

    let carte: CarteData;

    if (body.type === "incendie") {
      const s = await prisma.souscriptionIncendie.findUnique({ where: { id: body.souscriptionId } });
      if (!s) return res.status(404).json({ error: "Souscription introuvable" });
      if (!s.pieceIdentiteUrl || !s.selfieUrl) {
        return res.status(400).json({ error: "Complétez d'abord vos photos (pièce d'identité + selfie)." });
      }
      const debut = s.createdAt;
      const { label, montant } = garantieAffichee("incendie", s.capitalGaranti);
      carte = {
        matricule: `POL-INC-${debut.getFullYear()}-${s.id.slice(0, 8).toUpperCase()}`,
        nom: s.nom ?? "",
        prenom: s.prenom ?? "",
        dateNaissance: (await resoudreDateNaissance(s.dateNaissance, s.telephone))?.toISOString() ?? null,
        dateDebut: debut.toISOString(),
        sexeLabel: null,
        garantieLabel: label,
        garantieMontant: montant,
        photoDataUrl: s.selfieUrl,
      };
    } else if (body.type === "accident") {
      const s = await prisma.souscriptionAccident.findUnique({ where: { id: body.souscriptionId } });
      if (!s || s.waveStatut !== "confirme") return res.status(404).json({ error: "Souscription non disponible" });
      if (!s.pieceIdentiteUrl || !s.selfieUrl) {
        return res.status(400).json({ error: "Complétez d'abord vos photos (pièce d'identité + selfie)." });
      }
      const { label, montant } = garantieAffichee("accident", s.capitalGaranti);
      carte = {
        matricule: s.numeroPolice ?? "",
        nom: s.nom,
        prenom: s.prenom,
        dateNaissance: (await resoudreDateNaissance(s.dateNaissance, s.telephone))?.toISOString() ?? null,
        dateDebut: s.dateDebut ? s.dateDebut.toISOString() : null,
        sexeLabel: null,
        garantieLabel: label,
        garantieMontant: montant,
        photoDataUrl: s.selfieUrl,
      };
    } else {
      const s = await prisma.souscription.findUnique({
        where: { id: body.souscriptionId },
        include: { documents: true, produit: { select: { code: true } } },
      });
      if (!s || s.waveStatut !== "confirme") return res.status(404).json({ error: "Souscription non disponible" });

      // Produits à carte NOVELIA : jamais la carte du système à la place (2026-12-03). Sans NOVELIA
      // configuré (poste de développement), le rendu local ci-dessous reste la seule carte possible.
      if (noveliaConfigure() && produitAvecCarteNovelia(s.produit.code)) {
        // Le lien pointe vers CE serveur : celui de NOVELIA porte le jeton du compte SIM.
        if (await bordereauEmis(s.id)) {
          return res.json({ lien: `${urlApplication()}/api/cartes/novelia/${signerLienCarte(s.id)}` });
        }
        return res.status(409).json({
          error:
            lireTokenOptionnel(req.headers.authorization)?.type === "admin"
              ? "Carte NOVELIA non émise : voir son statut et le bouton « Synchroniser » dans Clients Accidents."
              : "Votre carte de prise en charge est en cours d'émission. Réessayez dans quelques minutes ; en cas de retard, un SMS vous préviendra dès qu'elle sera disponible.",
          code: "carte_novelia_en_attente",
        });
      }

      const selfie = s.documents
        .filter((d) => d.type === "Selfie")
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      if (!selfie) {
        return res.status(400).json({ error: "Photo selfie introuvable pour cette souscription." });
      }
      const { label, montant } = garantieAffichee(s.produit.code, s.capitalGaranti, s.donneesSpecifiques);
      carte = {
        matricule: s.numeroPolice ?? "",
        nom: s.nom ?? "",
        prenom: s.prenom ?? "",
        dateNaissance: (await resoudreDateNaissance(s.dateNaissance, s.telephone))?.toISOString() ?? null,
        dateDebut: s.dateDebut ? s.dateDebut.toISOString() : null,
        sexeLabel: s.sexe ? SEXE_LABELS[s.sexe] ?? null : null,
        garantieLabel: label,
        garantieMontant: montant,
        photoDataUrl: selfie.url,
      };
    }

    const html = renderCarteHtml(carte);
    const png = await htmlToPng(html, CARTE_WIDTH, CARTE_HEIGHT);
    const filename = `carte-${sanitizeFilename(carte.matricule || "sim")}.png`;
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(png);
  })
);
