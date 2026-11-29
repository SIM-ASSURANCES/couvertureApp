/**
 * Orange Money côté SIM : relie une tentative Orange (TentativeOrangeMoney) à la ligne qu'elle paie
 * et confirme la souscription. Appelé par la notification Orange, par la page de retour et par les
 * routes /verify (filet si la notification se perd). L'API Orange elle-même est dans orangeMoney.ts.
 */
import type { TentativeOrangeMoney } from "@prisma/client";
import { prisma } from "../db.js";
import { confirmerEcheance } from "./paiementWave.js";
import { confirmerAccident } from "./accident.js";
import { emettreWebhook } from "./partnerWebhook.js";
import {
  initierPaiementOrangeMoney,
  interpreterStatutOrangeMoney,
  statutTransactionOrangeMoney,
  MESSAGE_ORANGE_MONEY_INDISPONIBLE,
  type IssueOrangeMoney,
} from "./orangeMoney.js";

export type CibleOrangeMoney = "echeance" | "accident";

/** Échec d'ouverture d'une session Orange : message à montrer tel quel au client (HTTP 502). */
export class ErreurOrangeMoney extends Error {}

function appUrl(): string {
  return (process.env.APP_PUBLIC_URL || "http://localhost:5173").replace(/\/+$/, "");
}

/** La page de retour est-elle sur notre site (même origine que APP_PUBLIC_URL) ? Jamais de redirection ailleurs. */
export function urlDuSite(url: string): boolean {
  try {
    return new URL(url).origin === new URL(appUrl()).origin;
  } catch {
    return false;
  }
}

/**
 * Page d'échec correspondant à une page de retour : les paramètres de succès (`paid` du formulaire,
 * `renouvele` de l'espace client) sont retirés et `paiement=echec` ajouté (format des errorUrl Wave).
 */
export function urlEchecDepuisRetour(retourUrl: string): string {
  const u = new URL(retourUrl);
  u.searchParams.delete("paid");
  u.searchParams.delete("renouvele");
  u.searchParams.set("paiement", "echec");
  return u.toString();
}

/**
 * Ouvre une session Orange pour la ligne à payer et renvoie l'URL de la page Orange. Orange limite
 * return_url/cancel_url/notif_url à 120 caractères : on lui donne des URL courtes de NOTRE serveur
 * (/api/public/orange-money/retour|annulation/:tentative), qui redirigent ensuite vers `retourUrl`.
 * Lève ErreurOrangeMoney si Orange refuse ou ne répond pas (tentative marquée "ERREUR").
 */
export async function ouvrirPaiementOrangeMoney(p: {
  cible: CibleOrangeMoney;
  cibleId: string;
  montant: number;
  retourUrl: string;
}): Promise<string> {
  if (!urlDuSite(p.retourUrl)) throw new ErreurOrangeMoney("URL de retour invalide");
  const t = await prisma.tentativeOrangeMoney.create({
    data: { cible: p.cible, cibleId: p.cibleId, montant: p.montant, retourUrl: p.retourUrl },
  });
  const base = `${appUrl()}/api/public/orange-money`;
  try {
    const session = await initierPaiementOrangeMoney({
      orderId: t.id,
      montant: p.montant,
      returnUrl: `${base}/retour/${t.id}`,
      cancelUrl: `${base}/annulation/${t.id}`,
      notifUrl: process.env.ORANGE_MONEY_NOTIF_URL || `${base}/notification`,
    });
    await prisma.tentativeOrangeMoney.update({
      where: { id: t.id },
      data: { payToken: session.payToken, notifToken: session.notifToken },
    });
    return session.paymentUrl;
  } catch (e) {
    console.error("[OrangeMoney] initiation", t.id, e);
    await prisma.tentativeOrangeMoney.update({ where: { id: t.id }, data: { statut: "ERREUR" } });
    throw new ErreurOrangeMoney(e instanceof Error ? e.message : MESSAGE_ORANGE_MONEY_INDISPONIBLE);
  }
}

/** Statuts Orange définitifs : la tentative n'est plus interrogée. */
const STATUTS_FINAUX = new Set(["SUCCESS", "FAILED", "EXPIRED", "ERREUR"]);

/**
 * Enregistre le statut Orange d'une tentative et, si le paiement a réussi, confirme la ligne payée
 * (idempotent : confirmerEcheance/confirmerAccident ne refont rien sur une ligne déjà confirmée).
 * Le montant payé chez Orange est celui de la tentative ; il doit toujours égaler le montant dû,
 * relu en base — sinon rien n'est confirmé (incident journalisé pour traitement manuel).
 */
export async function appliquerStatutOrangeMoney(
  t: TentativeOrangeMoney,
  status: string,
  txnid?: string | null
): Promise<IssueOrangeMoney> {
  const issue = interpreterStatutOrangeMoney(status);
  await prisma.tentativeOrangeMoney.update({
    where: { id: t.id },
    data: { statut: status.toUpperCase(), txnid: txnid ?? t.txnid },
  });
  if (issue !== "paye") return issue;

  const reference = txnid || t.txnid || `OM-${t.id}`;
  if (t.cible === "echeance") {
    const p = await prisma.paiement.findUnique({ where: { id: t.cibleId } });
    if (!p) return "echoue";
    if (p.statut === "paye") return "paye";
    if (p.montant !== t.montant) {
      console.error(`[OrangeMoney] montant incohérent échéance ${p.id} : payé ${t.montant}, dû ${p.montant} (tentative ${t.id})`);
      return "en_attente";
    }
    await prisma.paiement.update({ where: { id: p.id }, data: { orangeMoneyTransactionId: reference } });
    await confirmerEcheance({ ...p, orangeMoneyTransactionId: reference });
    const souscription = await prisma.souscription.findUnique({
      where: { id: p.souscriptionId },
      include: { produit: { select: { code: true } } },
    });
    if (souscription?.canalVente === "api" && souscription.apiKeyId) {
      await emettreWebhook(souscription.apiKeyId, "paiement.recu", {
        souscriptionId: souscription.id,
        referencePaiement: reference,
        montant: p.montant,
      }).catch((e) => console.error("[partnerWebhook] paiement.recu Orange Money", e));
      if (souscription.waveStatut === "confirme") {
        await emettreWebhook(souscription.apiKeyId, "souscription.confirmee", {
          souscriptionId: souscription.id,
          produit: souscription.produit.code,
          numeroPolice: souscription.numeroPolice,
          dateDebut: souscription.dateDebut,
          dateFin: souscription.dateFin,
          montantAReverser: souscription.montantAReverser,
        }).catch((e) => console.error("[partnerWebhook] souscription.confirmee Orange Money", e));
        await emettreWebhook(souscription.apiKeyId, "contrat.disponible", {
          souscriptionId: souscription.id,
          numeroPolice: souscription.numeroPolice,
          carteUrl: `/api/partner/v1/souscriptions/${souscription.id}/carte.png`,
          contratUrl: `/api/partner/v1/souscriptions/${souscription.id}/contrat.pdf`,
          factureUrl: `/api/partner/v1/souscriptions/${souscription.id}/facture.pdf`,
          facturesUrl: `/api/partner/v1/souscriptions/${souscription.id}/factures`,
        }).catch((e) => console.error("[partnerWebhook] contrat.disponible Orange Money", e));
      }
    }
    return "paye";
  }

  const s = await prisma.souscriptionAccident.findUnique({ where: { id: t.cibleId } });
  if (!s) return "echoue";
  if (s.waveStatut === "confirme" && !s.renouvellementEnCoursDepuis) return "paye";
  if (s.montantPrime !== t.montant) {
    console.error(`[OrangeMoney] montant incohérent accident ${s.id} : payé ${t.montant}, dû ${s.montantPrime} (tentative ${t.id})`);
    return "en_attente";
  }
  await prisma.souscriptionAccident.update({ where: { id: s.id }, data: { orangeMoneyTransactionId: reference } });
  await confirmerAccident(s);
  return "paye";
}

/** Interroge Orange pour une tentative non finale et applique le résultat ; `null` si Orange ne répond pas. */
export async function synchroniserTentativeOrangeMoney(t: TentativeOrangeMoney): Promise<IssueOrangeMoney | null> {
  if (STATUTS_FINAUX.has(t.statut)) return interpreterStatutOrangeMoney(t.statut);
  if (!t.payToken) return null;
  const r = await statutTransactionOrangeMoney({ orderId: t.id, montant: t.montant, payToken: t.payToken });
  if (!r) return null;
  return appliquerStatutOrangeMoney(t, r.status, r.txnid);
}

/**
 * Filet des routes /verify : si une tentative Orange encore ouverte existe pour cette ligne, on
 * demande son statut à Orange. Ne lève jamais (une panne Orange ne doit pas casser la vérification
 * Wave qui suit).
 */
export async function synchroniserOrangeMoneyPour(cible: CibleOrangeMoney, cibleId: string): Promise<void> {
  try {
    const ouvertes = await prisma.tentativeOrangeMoney.findMany({
      where: { cible, cibleId, statut: { in: ["INITIATED", "PENDING"] } },
      orderBy: { createdAt: "desc" },
      take: 3,
    });
    for (const t of ouvertes) {
      if ((await synchroniserTentativeOrangeMoney(t)) === "paye") return;
    }
  } catch (e) {
    console.error("[OrangeMoney] synchronisation", cible, cibleId, e);
  }
}
