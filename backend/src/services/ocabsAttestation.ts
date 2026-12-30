import type { Souscription } from "@prisma/client";
import { prisma } from "../db.js";
import { esc } from "./contractHtml.js";
import { htmlToPdf } from "./pdf.js";
import { lireBeneficiaire } from "./beneficiaireDeces.js";
import { formatJour, lireDonneesOcabs, packDuCode } from "./ocabs.js";

// Attestation d'adhésion d'un pack O'CABS (2026-12-30) — téléchargée par O'CABS (API) pour
// « Mon assurance » et par l'admin depuis la page O'CABS. Même charte que la facture (logo servi par
// le frontend), contenu tiré de PACKS_OCABS : une seule source pour l'API, l'admin et le PDF.

const APP_PUBLIC_URL = process.env.APP_PUBLIC_URL || "http://localhost:5173";

export const ASSISTANCE_SIM = {
  telephone: "07 99 44 57 57",
  whatsapp: "07 99 44 57 57",
  email: "info@simassurances.com",
  adresse: "08 BP M4141 Abidjan 08",
};

const fcfa = (n: number) => `${n.toLocaleString("fr-FR").replace(/\u202f|\u00a0/g, " ")} FCFA`;
const dateFr = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "UTC" });

export async function renderAttestationOcabsHtml(
  s: Souscription & { produit: { code: string } }
): Promise<string> {
  const pack = packDuCode(s.produit.code);
  const donnees = lireDonneesOcabs(s.donneesSpecifiques);
  if (!pack || !donnees) throw new Error("Cette souscription n'est pas une adhésion O'CABS.");
  const beneficiaire = lireBeneficiaire(s.donneesSpecifiques);
  const [joursCouverts, dernier] = await Promise.all([
    prisma.primeJourOcabs.count({ where: { souscriptionId: s.id, statut: "preleve" } }),
    prisma.primeJourOcabs.findFirst({ where: { souscriptionId: s.id, statut: "preleve" }, orderBy: { jour: "desc" } }),
  ]);
  const resiliee = s.statutAbonnement === "resilie";

  const blocs = new Map<string, typeof pack.garanties>();
  for (const g of pack.garanties) blocs.set(g.produit, [...(blocs.get(g.produit) ?? []), g]);
  const lignesGaranties = [...blocs.entries()]
    .map(
      ([produit, garanties]) =>
        `<tr class="bloc"><td colspan="2">${esc(produit)}</td></tr>` +
        garanties
          .map(
            (g) =>
              `<tr><td>${esc(g.libelle)}${g.detail ? `<div class="detail">${esc(g.detail)}</div>` : ""}</td><td class="num">${esc(g.valeur)}</td></tr>`
          )
          .join("")
    )
    .join("");

  const ligne = (label: string, valeur: string) => `<tr><th>${esc(label)}</th><td>${valeur}</td></tr>`;

  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8" /><title>Attestation ${esc(s.numeroPolice ?? "")}</title>
<style>
  @page { size: A4; margin: 16mm 15mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #16215e; font-size: 11.5px; line-height: 1.45; }
  header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #004b9c; padding-bottom: 10px; }
  header img { height: 46px; }
  .partenaire { text-align: right; font-size: 11px; color: #4a5578; }
  h1 { font-size: 19px; margin: 18px 0 2px; color: #004b9c; }
  .sous-titre { color: #4a5578; margin-bottom: 14px; }
  .statut { display: inline-block; padding: 3px 10px; border-radius: 999px; font-weight: bold; font-size: 11px;
    background: ${resiliee ? "#fdecec" : "#e8f6ec"}; color: ${resiliee ? "#b91c1c" : "#15803d"}; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 14px; }
  .infos th { text-align: left; width: 38%; color: #4a5578; font-weight: normal; padding: 5px 0; border-bottom: 1px solid #e3e8f2; }
  .infos td { padding: 5px 0; border-bottom: 1px solid #e3e8f2; font-weight: bold; }
  .garanties td { padding: 6px 8px; border-bottom: 1px solid #e3e8f2; }
  .garanties .bloc td { background: #eef4fb; color: #004b9c; font-weight: bold; }
  .garanties .num { text-align: right; font-weight: bold; white-space: nowrap; }
  .detail { color: #4a5578; font-size: 10.5px; font-weight: normal; }
  h2 { font-size: 13px; margin: 16px 0 4px; color: #004b9c; }
  .encadre { border: 1px solid #51aee2; background: #f3f9fd; border-radius: 8px; padding: 10px 12px; margin: 10px 0; }
  ul { margin: 4px 0; padding-left: 18px; }
  footer { margin-top: 18px; font-size: 10px; color: #4a5578; border-top: 1px solid #e3e8f2; padding-top: 8px; }
</style></head><body>
<header>
  <img src="${APP_PUBLIC_URL}/logo.webp" alt="SIM Assurances" />
  <div class="partenaire">En partenariat avec <b>O'CABS</b><br />${esc(pack.application)}</div>
</header>
<h1>Attestation d'adhésion — ${esc(pack.libelle)}</h1>
<div class="sous-titre">Contrat n° <b>${esc(s.numeroPolice ?? "")}</b> &nbsp; <span class="statut">${resiliee ? "Résiliée" : "Active"}</span></div>

<table class="infos">
  ${ligne("Adhérent", esc([s.prenom, s.nom].filter(Boolean).join(" ")))}
  ${ligne("Identifiant O'CABS", esc(donnees.identifiantOcabs))}
  ${ligne("Téléphone", esc(s.telephone))}
  ${donnees.immatriculation ? ligne("Immatriculation de la moto", esc(donnees.immatriculation)) : ""}
  ${ligne("Prise d'effet", s.dateDebut ? `${dateFr(s.dateDebut)} à ${s.dateDebut.toLocaleTimeString("fr-FR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" })}` : "—")}
  ${resiliee && donnees.resiliation ? ligne("Résiliée le", dateFr(new Date(donnees.resiliation.date))) : ""}
  ${ligne("Prime", `${fcfa(pack.primeJour)} TTC par jour <span class="detail">(HT ${fcfa(pack.primeHT)}, accessoires ${fcfa(pack.accessoires)}, taxes ${fcfa(pack.taxes)})</span>`)}
  ${ligne("Jours couverts à ce jour", `${joursCouverts}${dernier ? ` — dernier jour couvert : ${dateFr(dernier.jour)}` : ""}`)}
  ${beneficiaire ? ligne("Bénéficiaire en cas de décès", `${esc(beneficiaire.nom)} — ${esc(beneficiaire.telephone)}`) : ""}
</table>

<div class="encadre"><b>Couverture jour par jour.</b> La prime est prélevée sur vos gains par O'CABS, avec votre accord.
Vous êtes couvert chaque jour dont la prime a été prélevée, de 00 h 00 à 23 h 59. Un jour sans prélèvement n'est pas couvert.</div>

<h2>Garanties</h2>
<table class="garanties">${lignesGaranties}</table>

<h2>Principales exclusions</h2>
<ul>${pack.exclusions.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>

<h2>En cas de sinistre</h2>
<p>Déclarez-le depuis « Mon assurance » dans ${esc(pack.application)}, ou contactez SIM Assurances :
tél./WhatsApp ${ASSISTANCE_SIM.telephone}, e-mail ${ASSISTANCE_SIM.email}, ${ASSISTANCE_SIM.adresse}.</p>

<footer>SIM Assurances — Société Ivoirienne de Micro-Assurances. Attestation émise le ${dateFr(new Date())}
(${formatJour(new Date())}). Elle atteste de l'adhésion au contrat ; la couverture d'un jour donné dépend du prélèvement de sa prime.</footer>
</body></html>`;
}

export async function genererAttestationOcabsPdf(s: Souscription & { produit: { code: string } }): Promise<Buffer> {
  return htmlToPdf(await renderAttestationOcabsHtml(s));
}
