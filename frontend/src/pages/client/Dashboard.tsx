import { estProduitOrange } from "../../produitsOrange";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { clientApi, clientLogout, getClientUser } from "../../clientAuth";
import { API_BASE } from "../../api";
import PhotoCapture from "../../components/PhotoCapture";
import { telechargerCarte } from "../../carte";
import ReseauSoins from "../../components/ReseauSoins";
import ListeFactures from "../../components/ListeFactures";
import LiensLegaux from "../../components/LiensLegaux";
import { GARANTIES_RELAX_MOTO_AUTO } from "../../garantiesRelaxMotoAuto";
import { garantiesRelaxAccidentsGenerale, INDEMNITE_JOURNALIERE_RELAXACCIDENTS_GENERALE, type Classe } from "../../relaxAccidentsGenerale";
import { genererContratDepuisDonnees, type DonneesContrat } from "../../contract";
import { GARANTIES_SANTE, estProduitSante, type PersonneAssureeSante } from "../../assurancesSante";

function fcfa(n: number) {
  return n.toLocaleString("fr-FR") + " FCFA";
}

interface Moi {
  id: string;
  nom: string | null;
  prenom: string | null;
  telephone: string;
  produitType: "generique" | "incendie" | "accident";
  produitCode?: string;
  carteType: string;
  produitLibelle: string;
  partenaire: string;
  numeroPolice: string | null;
  montantPrime: number;
  capitalGaranti: number;
  cycleFacturation: "annuel" | "mensuel" | null;
  statutAbonnement: "actif" | "suspendu" | "expire" | "resilie" | null;
  dateDebut: string | null;
  dateFin: string | null;
  // RelaxVoyage uniquement — Frais de Santé et Bagages varient selon la
  // formule choisie (250/400/600/1000 FCFA).
  fraisSante?: number | null;
  bagages?: string | null;
  // RelaxAccidents Frais Médicaux uniquement — capital Décès inclus dans la formule
  // (depuis le 2026-10-30), et pour les anciennes souscriptions l'option Décès facultative.
  capitalDeces?: number | null;
  optionDeces?: { capital: number; prime: number; dureeMois: number } | null;
  // RelaxAccidents générale uniquement — classe de risque + statut CNPS,
  // dont dépendent les garanties affichées.
  classe?: number | null;
  cnpsDeclare?: boolean | null;
  // Périodicité choisie à la souscription (annuel/mensuel) — distincte de
  // `cycleFacturation` ci-dessus, qui reste toujours null pour ce produit
  // (pas un abonnement reconductible comme RelaxMoto/Auto).
  periodicite?: "annuel" | "mensuel" | null;
  // Assurances Santé (Solo, Duo, Famille) — taux de prise en charge et
  // personnes couvertes en plus du souscripteur.
  tauxPriseEnCharge?: number | null;
  personnesAssurees?: PersonneAssureeSante[];
}

interface ProduitDisponible {
  code: string;
  libelle: string;
  montantPrime: number | null;
}

interface ContratAccident {
  produitType: "generique" | "accident";
  id: string;
  produitCode: string;
  produitLibelle: string;
  numeroPolice: string | null;
}

interface Sinistre {
  id: string;
  numeroSinistre: string;
  typeEvenement: string;
  dateSurvenance: string;
  description: string | null;
  statut: "declare" | "en_cours" | "traite" | "rejete";
  createdAt: string;
}

function statutLabel(s: Sinistre["statut"]) {
  if (s === "declare") return "Déclaré";
  if (s === "en_cours") return "En cours de traitement";
  if (s === "traite") return "Traité";
  return "Rejeté";
}

const card: React.CSSProperties = {
  background: "#fff",
  borderRadius: 16,
  padding: 20,
  boxShadow: "0 4px 20px rgba(0,0,0,0.06)",
  marginBottom: 20,
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  height: 44,
  border: "1px solid #dde3ec",
  borderRadius: 10,
  padding: "0 12px",
  fontSize: 14,
  fontFamily: "inherit",
  outline: "none",
  boxSizing: "border-box",
  color: "#0f1b2d",
};

/** Formules proposées au renouvellement (GET /client/renouvellement-options) — vide pour les produits à une seule formule. */
interface FormulesRenouvellement {
  options: { formule: string; libelle: string; montant: number; details: string[] }[];
  formuleActuelle: string | null;
}

export default function ClientDashboard() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const renouveleId = searchParams.get("renouvele");

  const [moi, setMoi] = useState<Moi | null>(null);
  const [sinistres, setSinistres] = useState<Sinistre[]>([]);
  const [loading, setLoading] = useState(true);
  const [erreur, setErreur] = useState("");
  const [toast, setToast] = useState("");
  const [renouvellement, setRenouvellement] = useState(false);
  const [confirmationRenouvellement, setConfirmationRenouvellement] = useState(false);
  const [telechargementCarte, setTelechargementCarte] = useState(false);
  const [telechargementContrat, setTelechargementContrat] = useState(false);
  const [autresProduits, setAutresProduits] = useState<{ qrToken: string | null; produits: ProduitDisponible[] } | null>(null);
  // Produit à deux formules : le client choisit celle de sa prochaine période avant de payer.
  const [formulesRenouvellement, setFormulesRenouvellement] = useState<FormulesRenouvellement>({ options: [], formuleActuelle: null });
  const [choixFormuleOuvert, setChoixFormuleOuvert] = useState(false);
  const [formuleChoisie, setFormuleChoisie] = useState("");
  // Moyen de paiement du renouvellement : Wave, ou Orange Money si le serveur le propose (ses clés
  // Orange sont configurées) — voir GET /public/moyens-paiement.
  const [orangeMoneyDispo, setOrangeMoneyDispo] = useState(false);
  const [moyenRenouvellement, setMoyenRenouvellement] = useState<"wave" | "orange_money">("wave");

  const [afficherFormSinistre, setAfficherFormSinistre] = useState(false);
  const [contratsAccidents, setContratsAccidents] = useState<ContratAccident[] | null>(null);
  // Clé composite "produitType:id" — identifie le contrat sur lequel porte
  // la déclaration en cours, quand le client en détient plusieurs.
  const [cibleSinistre, setCibleSinistre] = useState("");
  const [typeEvenement, setTypeEvenement] = useState("");
  const [dateSurvenance, setDateSurvenance] = useState("");
  const [description, setDescription] = useState("");
  const [photosAccident, setPhotosAccident] = useState<string[]>([]);
  const [envoiSinistre, setEnvoiSinistre] = useState(false);
  const [onglet, setOnglet] = useState<"contrat" | "reseau">("contrat");

  function notify(m: string) {
    setToast(m);
    setTimeout(() => setToast(""), 3000);
  }

  async function charger() {
    try {
      const [m, s, p, c, f] = await Promise.all([
        clientApi.get<Moi>("/moi"),
        clientApi.get<Sinistre[]>("/sinistres"),
        clientApi.get<{ qrToken: string | null; produits: ProduitDisponible[] }>("/produits-disponibles"),
        clientApi.get<ContratAccident[]>("/mes-contrats-accidents"),
        // Les formules proposées au renouvellement ne doivent jamais empêcher l'espace de s'afficher.
        clientApi
          .get<FormulesRenouvellement>("/renouvellement-options")
          .catch((): FormulesRenouvellement => ({ options: [], formuleActuelle: null })),
      ]);
      setFormulesRenouvellement(f);
      setMoi(m);
      setSinistres(s);
      setAutresProduits(p);
      setContratsAccidents(c);
      // Présélectionne le contrat sur lequel le client est connecté, s'il
      // figure dans la liste (cas le plus fréquent) — il reste modifiable.
      const clePropreContrat = `${m.produitType === "incendie" ? "generique" : m.produitType}:${m.id}`;
      setCibleSinistre(c.some((k) => `${k.produitType}:${k.id}` === clePropreContrat) ? clePropreContrat : c[0] ? `${c[0].produitType}:${c[0].id}` : "");
    } catch (err) {
      setErreur(err instanceof Error ? err.message : "Erreur de chargement");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!getClientUser()) {
      navigate("/client/connexion");
      return;
    }
    charger();
    // Hors de charger() : une panne de cette route ne doit jamais empêcher l'espace de s'afficher.
    fetch(`${API_BASE}/public/moyens-paiement`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { orangeMoney?: boolean } | null) => setOrangeMoneyDispo(!!d?.orangeMoney))
      .catch(() => {
        /* Orange Money reste masqué : renouvellement par Wave, comme avant */
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!renouveleId) return;
    const verifier = async () => {
      for (let i = 0; i < 5; i++) {
        try {
          const r = await clientApi.get<{ statut: string }>(`/renouveler/${renouveleId}/verify`);
          if (r.statut === "paye") {
            setConfirmationRenouvellement(true);
            charger();
            return;
          }
          if (r.statut === "echoue") {
            notify("Le paiement de renouvellement a échoué.");
            return;
          }
        } catch {
          /* on réessaie */
        }
        await new Promise((res) => setTimeout(res, 2000));
      }
    };
    verifier();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renouveleId]);

  // Fenêtre de renouvellement : choix de la formule (produit à deux formules) et/ou du moyen de paiement
  // (quand Orange Money est proposé). Incendie : pas de paiement en ligne (SMS, achat en boutique).
  const choixFormuleRenouvellement = formulesRenouvellement.options.length >= 2;
  // Produits Orange Money : un seul moyen de paiement.
  const paiementOrangeSeul = !!moi?.produitCode && estProduitOrange(moi.produitCode);
  const choixMoyenRenouvellement = orangeMoneyDispo && moi?.produitType !== "incendie" && !paiementOrangeSeul;
  // Forfait Incendie Orange : le client prolonge son contrat de la durée de son choix.
  const prolongation = moi?.produitCode === "orange_incendie_habitation";

  /** Clic sur « Renouveler » : fenêtre de choix s'il y a quelque chose à choisir, sinon renouvellement direct. */
  function demanderRenouvellement() {
    // Produit Orange sans durée au choix : paiement direct, pas de fenêtre.
    if (paiementOrangeSeul && !choixFormuleRenouvellement) {
      renouveler(undefined, "orange_money");
      return;
    }
    if (choixFormuleRenouvellement || choixMoyenRenouvellement) {
      setFormuleChoisie(
        choixFormuleRenouvellement ? formulesRenouvellement.formuleActuelle ?? formulesRenouvellement.options[0].formule : ""
      );
      setMoyenRenouvellement("wave");
      setChoixFormuleOuvert(true);
      return;
    }
    renouveler();
  }

  async function renouveler(formule?: string, moyenPaiement?: "wave" | "orange_money") {
    setRenouvellement(true);
    try {
      const corps = { ...(formule ? { formule } : {}), ...(moyenPaiement ? { moyenPaiement } : {}) };
      const r = await clientApi.post<{ checkoutUrl?: string; sms?: boolean }>(
        "/renouveler",
        Object.keys(corps).length ? corps : undefined
      );
      if (r.sms) {
        notify("SMS envoyé — rendez-vous en boutique avec une nouvelle réf.facture pour finaliser le renouvellement.");
        setRenouvellement(false);
        return;
      }
      window.location.href = r.checkoutUrl!;
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erreur");
      setRenouvellement(false);
    }
  }

  async function voirCarte() {
    if (!moi) return;
    setTelechargementCarte(true);
    try {
      await telechargerCarte(moi.carteType, moi.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erreur");
    } finally {
      setTelechargementCarte(false);
    }
  }

  async function telechargerContrat() {
    setTelechargementContrat(true);
    try {
      const c = await clientApi.get<DonneesContrat>("/contrat");
      genererContratDepuisDonnees(c);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erreur");
    } finally {
      setTelechargementContrat(false);
    }
  }

  async function declarerSinistre(e: React.FormEvent) {
    e.preventDefault();
    setEnvoiSinistre(true);
    try {
      const contratChoisi = contratsAccidents?.find((c) => `${c.produitType}:${c.id}` === cibleSinistre);
      await clientApi.post("/sinistres", {
        typeEvenement,
        dateSurvenance,
        description: description || undefined,
        photosAccidentUrls: photosAccident.length ? photosAccident : undefined,
        cible: contratChoisi ? { produitType: contratChoisi.produitType, id: contratChoisi.id } : undefined,
      });
      notify("Sinistre déclaré ✓");
      setTypeEvenement("");
      setDateSurvenance("");
      setDescription("");
      setPhotosAccident([]);
      setAfficherFormSinistre(false);
      charger();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erreur");
    } finally {
      setEnvoiSinistre(false);
    }
  }

  function deconnexion() {
    clientLogout();
    navigate("/client/connexion");
  }

  return (
    <div style={{ minHeight: "100vh", background: "#f5f8fc", fontFamily: "'Montserrat', system-ui, sans-serif" }}>
      <div style={{ background: "linear-gradient(135deg, #004b9c 0%, #16215e 100%)", padding: "24px 20px", color: "#fff" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", maxWidth: 560, margin: "0 auto" }}>
          <div>
            <img src="/logo_sim.webp" alt="SIM Assurances" style={{ height: 36, display: "block", marginBottom: 10 }} />
            <div style={{ fontSize: 15, fontWeight: 700 }}>Bonjour {moi?.prenom || moi?.nom || ""}</div>
          </div>
          <button onClick={deconnexion} style={{ background: "rgba(255,255,255,0.15)", border: "none", color: "#fff", padding: "8px 14px", borderRadius: 10, fontSize: 13, cursor: "pointer" }}>
            Déconnexion
          </button>
        </div>
      </div>

      <div style={{ maxWidth: 560, margin: "0 auto", padding: "20px 16px" }}>
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          {([["contrat", "Mon contrat"], ["reseau", "Réseau de soins"]] as const).map(([cle, libelle]) => (
            <button
              key={cle}
              onClick={() => setOnglet(cle)}
              style={{
                flex: 1, padding: "11px 0", borderRadius: 12, fontSize: 13.5, fontWeight: 700, cursor: "pointer",
                border: onglet === cle ? "none" : "1.5px solid #dde3ec",
                background: onglet === cle ? "#004b9c" : "#fff",
                color: onglet === cle ? "#fff" : "#5b6b80",
              }}
            >
              {libelle}
            </button>
          ))}
        </div>

        {onglet === "reseau" && <ReseauSoins />}

        {onglet === "contrat" && (
          <>
        {loading && <div style={{ textAlign: "center", padding: 40, color: "#5b6b80" }}>Chargement…</div>}
        {erreur && <div style={{ color: "#dc2626", textAlign: "center", padding: 20 }}>{erreur}</div>}

        {confirmationRenouvellement && (
          <div style={{ ...card, background: "#e8f6ec", border: "1px solid #bbf7d0" }}>
            <div style={{ fontWeight: 700, color: "#15803d" }}>
              ✓ Contrat renouvelé{moi?.cycleFacturation ? ` pour ${moi.cycleFacturation === "mensuel" ? "un mois" : "un an"} de plus` : ""}
            </div>
          </div>
        )}

        {moi && (
          <>
            <div style={card}>
              <div style={{ fontSize: 13, color: "#5b6b80", fontWeight: 600, marginBottom: 4 }}>{moi.produitLibelle}</div>
              <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: 1, marginBottom: 12 }}>{moi.numeroPolice}</div>
              {moi.cycleFacturation && (
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#5b6b80", marginBottom: 4 }}>
                  <span>Formule</span>
                  <strong style={{ color: "#0f1b2d" }}>{moi.cycleFacturation === "annuel" ? "Annuelle" : "Mensuelle"} — {fcfa(moi.montantPrime)}</strong>
                </div>
              )}
              {!moi.cycleFacturation && (
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#5b6b80", marginBottom: 4 }}>
                  <span>{moi.periodicite ? "Prime " + (moi.periodicite === "annuel" ? "annuelle" : "mensuelle") : "Prime"}</span>
                  <strong style={{ color: "#0f1b2d" }}>{fcfa(moi.montantPrime)}</strong>
                </div>
              )}
              {/* RelaxMoto/Auto, RelaxVoyage et RelaxAccidents générale
                  détaillent déjà Décès/IPT dans le bloc "Garanties incluses"
                  ci-dessous — cette ligne unique y ferait doublon. */}
              {moi.produitCode !== "relaxmoto" &&
                moi.produitCode !== "relaxauto" &&
                moi.produitCode !== "relaxvoyage" &&
                moi.produitCode !== "relaxaccidents" &&
                // Santé : pas de capital, la garantie est un taux de prise en charge.
                !estProduitSante(moi.produitCode) && (
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#5b6b80", marginBottom: 4 }}>
                  <span>Capital garanti</span>
                  <strong style={{ color: "#0f1b2d" }}>{fcfa(moi.capitalGaranti)}</strong>
                </div>
              )}
              {estProduitSante(moi.produitCode) && moi.tauxPriseEnCharge != null && (
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#5b6b80", marginBottom: 4 }}>
                  <span>Prise en charge</span>
                  <strong style={{ color: "#0f1b2d" }}>{moi.tauxPriseEnCharge} %</strong>
                </div>
              )}
              {moi.dateDebut && (
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#5b6b80", marginBottom: 4 }}>
                  <span>Prise d'effet</span>
                  <strong style={{ color: "#0f1b2d" }}>
                    {new Date(moi.dateDebut).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </strong>
                </div>
              )}
              {moi.dateFin && (
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#5b6b80", marginBottom: 4 }}>
                  <span>Valable jusqu'au</span>
                  <strong style={{ color: "#0f1b2d" }}>{new Date(moi.dateFin).toLocaleDateString("fr-FR")}</strong>
                </div>
              )}

              {(moi.produitCode === "relaxmoto" || moi.produitCode === "relaxauto") && (() => {
                const g = GARANTIES_RELAX_MOTO_AUTO[moi.produitCode as "relaxmoto" | "relaxauto"];
                const lignes: [string, string][] = [
                  [
                    "Indemnité journalière",
                    `${fcfa(g.indemniteJournaliere)} / jour, ${g.dureeMaxJours} jours max (${g.carenceJours} jours de délai de carence)`,
                  ],
                  ["Frais médicaux et pharmaceutiques", fcfa(g.fraisMedicaux)],
                  ["Invalidité permanente totale", fcfa(g.invaliditePermanenteTotale)],
                  ["Décès", fcfa(g.deces)],
                ];
                return (
                  <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid #eef1f5" }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>Garanties incluses</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {lignes.map(([label, valeur]) => (
                        <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12.5 }}>
                          <span style={{ color: "#5b6b80" }}>{label}</span>
                          <strong style={{ textAlign: "right", color: "#0f1b2d" }}>{valeur}</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {moi.produitCode === "relaxvoyage" && (() => {
                const lignes: [string, string][] = [
                  ["Décès / IPT", fcfa(moi.capitalGaranti)],
                  ["Frais de Santé", moi.fraisSante != null ? fcfa(moi.fraisSante) : "—"],
                  ["Bagages", moi.bagages || "—"],
                ];
                return (
                  <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid #eef1f5" }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>Garanties incluses</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {lignes.map(([label, valeur]) => (
                        <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12.5 }}>
                          <span style={{ color: "#5b6b80" }}>{label}</span>
                          <strong style={{ textAlign: "right", color: "#0f1b2d" }}>{valeur}</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {moi.produitCode === "relaxaccidents" && moi.classe != null && (() => {
                const g = garantiesRelaxAccidentsGenerale(moi.classe as Classe);
                const ij = INDEMNITE_JOURNALIERE_RELAXACCIDENTS_GENERALE;
                const lignes: [string, string][] = [
                  ...(moi.cnpsDeclare
                    ? []
                    : ([
                        [
                          "Indemnité journalière",
                          `${fcfa(ij.montant)} / jour, ${ij.dureeMaxJours} jours max (${ij.carenceJours} jours de délai de franchise)`,
                        ],
                      ] as [string, string][])),
                  ["Frais médicaux et pharmaceutiques", fcfa(g.fraisMedicaux)],
                  ["Invalidité Permanente Partielle/Totale", fcfa(g.invaliditePermanenteTotale)],
                  ["Décès non accidentel", fcfa(g.decesNonAccidentel)],
                  ["Décès Accidentel", fcfa(g.decesAccidentel)],
                ];
                return (
                  <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid #eef1f5" }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>Garanties incluses</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {lignes.map(([label, valeur]) => (
                        <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12.5 }}>
                          <span style={{ color: "#5b6b80" }}>{label}</span>
                          <strong style={{ textAlign: "right", color: "#0f1b2d" }}>{valeur}</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {estProduitSante(moi.produitCode) && (
                <>
                  <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid #eef1f5" }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>
                      Personnes assurées ({1 + (moi.personnesAssurees?.length ?? 0)})
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {[
                        { qualite: "Vous", nom: [moi.prenom, moi.nom].filter(Boolean).join(" ") },
                        ...(moi.personnesAssurees ?? []).map((p) => ({
                          qualite: p.lien === "conjoint" ? "Conjoint(e)" : "Enfant",
                          nom: `${p.prenom} ${p.nom}`,
                        })),
                      ].map((a, i) => (
                        <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12.5 }}>
                          <span style={{ color: "#5b6b80" }}>{a.qualite}</span>
                          <strong style={{ textAlign: "right", color: "#0f1b2d" }}>{a.nom}</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid #eef1f5" }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>Garanties incluses</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {GARANTIES_SANTE.map((g) => (
                        <div key={g.rubrique} style={{ fontSize: 12.5 }}>
                          <strong style={{ color: "#0f1b2d" }}>{g.rubrique}</strong>
                          <div style={{ color: "#5b6b80", marginTop: 2 }}>{g.actes.join(" · ")}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {moi.capitalDeces ? (
                <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid #eef1f5" }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>Garantie Décès</div>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12.5 }}>
                    <span style={{ color: "#5b6b80" }}>Capital garanti</span>
                    <strong style={{ textAlign: "right", color: "#0f1b2d" }}>{fcfa(moi.capitalDeces)}</strong>
                  </div>
                </div>
              ) : null}

              {moi.optionDeces && (
                <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid #eef1f5" }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>Option Décès</div>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12.5 }}>
                    <span style={{ color: "#5b6b80" }}>Capital garanti</span>
                    <strong style={{ textAlign: "right", color: "#0f1b2d" }}>
                      {fcfa(moi.optionDeces.capital)} pendant {moi.optionDeces.dureeMois} mois
                    </strong>
                  </div>
                </div>
              )}

              {/* RelaxVoyage : pièce d'identité collectée, pas de photo
                  selfie ni de carte de prise en charge (voir Souscription.tsx). */}
              {moi.produitCode !== "relaxvoyage" &&
                moi.produitCode !== "orange_incendie_habitation" &&
                moi.produitCode !== "orange_voyage" &&
                !estProduitSante(moi.produitCode) && (
                <button
                  onClick={voirCarte}
                  disabled={telechargementCarte}
                  style={{
                    marginTop: 14, width: "100%", padding: "12px 0", background: "#fff", color: "#004b9c",
                    border: "1.5px solid #004b9c", borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: "pointer",
                    opacity: telechargementCarte ? 0.5 : 1,
                  }}
                >
                  {telechargementCarte ? "Génération…" : "🪪 Voir ma carte de prise en charge"}
                </button>
              )}
              <button
                onClick={telechargerContrat}
                disabled={telechargementContrat}
                style={{
                  marginTop: 10, width: "100%", padding: "12px 0", background: "#fff", color: "#004b9c",
                  border: "1.5px solid #004b9c", borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: "pointer",
                  opacity: telechargementContrat ? 0.5 : 1,
                }}
              >
                {telechargementContrat ? "Génération…" : "📄 Télécharger mon contrat (PDF)"}
              </button>
              {/* Une facture par paiement confirmé (souscription + chaque
                  renouvellement). Les anciens modèles Incendie/Accident n'ont
                  pas de ligne de paiement : rien à lister pour eux. */}
              {moi.produitType === "generique" && <ListeFactures souscriptionId={moi.id} onNotify={notify} />}
              {/* RelaxVoyage ne couvre qu'un trajet ponctuel (24h) : rien à
                  reconduire, une nouvelle couverture suppose un nouveau
                  voyage, donc une nouvelle souscription. */}
              {moi.produitCode !== "relaxvoyage" && moi.produitCode !== "orange_voyage" && (
                <button
                  onClick={demanderRenouvellement}
                  disabled={renouvellement}
                  style={{
                    marginTop: 10, width: "100%", padding: "12px 0", background: "#004b9c", color: "#fff",
                    border: "none", borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: "pointer",
                    opacity: renouvellement ? 0.5 : 1,
                  }}
                >
                  {renouvellement
                    ? "Veuillez patienter…"
                    : moi.produitType === "incendie"
                    ? "🔄 Renouveler (nouvelle réf.facture en boutique)"
                    : prolongation
                    ? "🔄 Prolonger mon contrat"
                    : `🔄 Renouveler mon contrat${moi.cycleFacturation ? ` (${moi.cycleFacturation === "mensuel" ? "1 mois" : "1 an"})` : ""}`}
                </button>
              )}
            </div>

            {choixFormuleOuvert && (
              <div
                onClick={() => !renouvellement && setChoixFormuleOuvert(false)}
                style={{ position: "fixed", inset: 0, background: "rgba(15,27,45,.5)", display: "grid", placeItems: "center", zIndex: 60, padding: 16 }}
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{ background: "#fff", borderRadius: 16, padding: 22, width: 420, maxWidth: "100%", maxHeight: "90vh", overflowY: "auto" }}
                >
                  <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 4 }}>
                    {prolongation ? "Prolonger mon contrat" : choixFormuleRenouvellement ? "Choisissez votre formule" : "Renouveler mon contrat"}
                  </div>
                  <div style={{ color: "#5b6b80", fontSize: 13, marginBottom: 14 }}>
                    {prolongation
                      ? "Choisissez la durée à ajouter à votre couverture. Paiement par Orange Money."
                      : choixFormuleRenouvellement
                      ? "Votre contrat se renouvelle avec la formule que vous sélectionnez."
                      : "Choisissez comment payer votre renouvellement."}
                  </div>
                  {choixFormuleRenouvellement && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {formulesRenouvellement.options.map((o) => (
                      <label
                        key={o.formule}
                        style={{
                          display: "flex", gap: 12, alignItems: "flex-start", padding: "14px 16px", cursor: "pointer",
                          border: `2px solid ${formuleChoisie === o.formule ? "#004b9c" : "#d5dbe5"}`, borderRadius: 14,
                          background: formuleChoisie === o.formule ? "#e6f1fb" : "#fff",
                        }}
                      >
                        <input
                          type="radio"
                          name="formule-renouvellement"
                          checked={formuleChoisie === o.formule}
                          onChange={() => setFormuleChoisie(o.formule)}
                          style={{ marginTop: 4 }}
                        />
                        <span style={{ flex: 1 }}>
                          <span style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                            <strong style={{ fontSize: 16, color: "#004b9c" }}>{o.libelle}</strong>
                            {o.formule === formulesRenouvellement.formuleActuelle && (
                              <span style={{ fontSize: 11.5, color: "#5b6b80" }}>{prolongation ? "Durée actuelle" : "Formule actuelle"}</span>
                            )}
                          </span>
                          {o.details.map((d) => (
                            <span key={d} style={{ display: "block", fontSize: 12.5, color: "#5b6b80", marginTop: 3 }}>{d}</span>
                          ))}
                          <span style={{ display: "block", fontSize: 13, marginTop: 6 }}>
                            À payer : <strong>{fcfa(o.montant)}</strong>
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                  )}
                  {choixMoyenRenouvellement && (
                    <div style={{ marginTop: choixFormuleRenouvellement ? 16 : 0 }}>
                      <div style={{ fontSize: 12.5, color: "#5b6b80", fontWeight: 600, marginBottom: 6 }}>Moyen de paiement</div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                        {(
                          [
                            { value: "wave", label: "Wave", logo: "/logo_wave.png" },
                            { value: "orange_money", label: "Orange Money", logo: "/OM.png" },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setMoyenRenouvellement(opt.value)}
                            style={{
                              flex: 1, minWidth: 120, padding: "10px 0", borderRadius: 10, cursor: "pointer",
                              border: moyenRenouvellement === opt.value ? "1.5px solid #004b9c" : "1.5px solid #dde3ec",
                              background: moyenRenouvellement === opt.value ? "#e6f1fb" : "#fff",
                              color: moyenRenouvellement === opt.value ? "#004b9c" : "#5b6b80",
                              fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                            }}
                          >
                            {opt.value === "orange_money" ? (
                              // Même rendu que le formulaire de souscription : logo large recadré, fond blanc fondu.
                              <img src={opt.logo} alt={opt.label} style={{ width: 96, height: 26, objectFit: "cover", mixBlendMode: "multiply" }} />
                            ) : (
                              <>
                                <img src={opt.logo} alt="" style={{ width: 20, height: 20, borderRadius: "50%" }} />
                                {opt.label}
                              </>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
                    <button
                      type="button"
                      onClick={() => setChoixFormuleOuvert(false)}
                      disabled={renouvellement}
                      style={{ flex: 1, padding: "12px 0", background: "#fff", color: "#004b9c", border: "1.5px solid #004b9c", borderRadius: 12, fontWeight: 700, cursor: "pointer" }}
                    >
                      Annuler
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        renouveler(
                          formuleChoisie || undefined,
                          paiementOrangeSeul ? "orange_money" : choixMoyenRenouvellement ? moyenRenouvellement : undefined
                        )
                      }
                      disabled={renouvellement || (choixFormuleRenouvellement && !formuleChoisie)}
                      style={{ flex: 1, padding: "12px 0", background: "#004b9c", color: "#fff", border: "none", borderRadius: 12, fontWeight: 700, cursor: "pointer", opacity: renouvellement ? 0.5 : 1 }}
                    >
                      {renouvellement ? "Veuillez patienter…" : prolongation ? "Prolonger et payer" : "Renouveler et payer"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {autresProduits && autresProduits.produits.length > 0 && (
              <div style={card}>
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12 }}>Autres produits disponibles</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {autresProduits.produits.map((p) => (
                    <div
                      key={p.code}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        if (!autresProduits.qrToken) return;
                        navigate(`/s/${p.code}/${autresProduits.qrToken}?client=1`);
                      }}
                      onKeyDown={(e) => {
                        if ((e.key === "Enter" || e.key === " ") && autresProduits.qrToken) {
                          e.preventDefault();
                          navigate(`/s/${p.code}/${autresProduits.qrToken}?client=1`);
                        }
                      }}
                      style={{
                        display: "flex", justifyContent: "space-between", alignItems: "center",
                        background: "#f5f8fc", borderRadius: 10, padding: "12px 14px",
                        textDecoration: "none", color: "#0f1b2d",
                        cursor: autresProduits.qrToken ? "pointer" : "default",
                        opacity: autresProduits.qrToken ? 1 : 0.5,
                      }}
                    >
                      <span style={{ fontSize: 13.5, fontWeight: 600 }}>{p.libelle}</span>
                      <span style={{ fontSize: 12.5, color: "#004b9c", fontWeight: 700 }}>Souscrire →</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div style={card}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: afficherFormSinistre ? 16 : 0 }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>Sinistres</div>
                <button
                  onClick={() => setAfficherFormSinistre((v) => !v)}
                  style={{ background: "none", border: "1.5px solid #004b9c", color: "#004b9c", padding: "6px 12px", borderRadius: 10, fontSize: 13, cursor: "pointer" }}
                >
                  {afficherFormSinistre ? "Annuler" : "+ Déclarer"}
                </button>
              </div>

              {afficherFormSinistre && (
                <form onSubmit={declarerSinistre} style={{ marginBottom: 20, paddingBottom: 20, borderBottom: "1px solid #eef1f5" }}>
                  {/* Assurances Accidents uniquement (RelaxMoto/Auto, RelaxAccidents
                      Frais Médicaux/générale, RelaxVoyage, Accident historique) — un
                      client Incendie/Dommages n'a pas ce choix, sa déclaration reste
                      rattachée à son unique contrat comme avant. */}
                  {contratsAccidents && contratsAccidents.length > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#5b6b80", marginBottom: 6 }}>
                        Police concernée *
                      </label>
                      <select
                        value={cibleSinistre}
                        onChange={(e) => setCibleSinistre(e.target.value)}
                        style={inputStyle}
                      >
                        {contratsAccidents.map((c) => (
                          <option key={`${c.produitType}:${c.id}`} value={`${c.produitType}:${c.id}`}>
                            {c.numeroPolice ?? "N° en attente"} — {c.produitLibelle}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div style={{ marginBottom: 12 }}>
                    <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#5b6b80", marginBottom: 6 }}>
                      Type d'événement *
                    </label>
                    <input
                      value={typeEvenement}
                      onChange={(e) => setTypeEvenement(e.target.value)}
                      placeholder="Ex. accident, panne, vol…"
                      style={inputStyle}
                    />
                  </div>
                  <div style={{ marginBottom: 12 }}>
                    <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#5b6b80", marginBottom: 6 }}>
                      Date de survenance *
                    </label>
                    <input value={dateSurvenance} onChange={(e) => setDateSurvenance(e.target.value)} type="date" style={inputStyle} />
                  </div>
                  <div style={{ marginBottom: 12 }}>
                    <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#5b6b80", marginBottom: 6 }}>
                      Description
                    </label>
                    <textarea
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      rows={3}
                      style={{ ...inputStyle, height: "auto", padding: 12, resize: "vertical" }}
                    />
                  </div>
                  <div style={{ marginBottom: 12 }}>
                    {photosAccident.map((photo, i) => (
                      <PhotoCapture
                        key={i}
                        label={`Photo accident ${i + 1}`}
                        value={photo}
                        onChange={(dataUrl) => {
                          if (dataUrl) {
                            setPhotosAccident((prev) => prev.map((p, idx) => (idx === i ? dataUrl : p)));
                          } else {
                            setPhotosAccident((prev) => prev.filter((_, idx) => idx !== i));
                          }
                        }}
                        capture="environment"
                      />
                    ))}
                    {photosAccident.length < 5 && (
                      <PhotoCapture
                        label={photosAccident.length === 0 ? "Photos de l'accident" : "+ Ajouter une photo"}
                        value={null}
                        onChange={(dataUrl) => {
                          if (dataUrl) setPhotosAccident((prev) => [...prev, dataUrl]);
                        }}
                        capture="environment"
                      />
                    )}
                  </div>
                  {(() => {
                    const bloque =
                      envoiSinistre || !typeEvenement || !dateSurvenance || (!!contratsAccidents?.length && !cibleSinistre);
                    return (
                      <button
                        disabled={bloque}
                        style={{
                          marginTop: 8, width: "100%", padding: "12px 0", background: "#004b9c", color: "#fff",
                          border: "none", borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: "pointer",
                          opacity: bloque ? 0.5 : 1,
                        }}
                      >
                        {envoiSinistre ? "Envoi…" : "Envoyer la déclaration"}
                      </button>
                    );
                  })()}
                </form>
              )}

              {sinistres.length === 0 ? (
                <div style={{ color: "#5b6b80", fontSize: 13, textAlign: "center", padding: "12px 0" }}>
                  Aucun sinistre déclaré.
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {sinistres.map((s) => (
                    <div key={s.id} style={{ background: "#f5f8fc", borderRadius: 10, padding: "12px 14px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, fontWeight: 700 }}>
                        <span>{s.typeEvenement}</span>
                        <span style={{ color: "#5b6b80" }}>{statutLabel(s.statut)}</span>
                      </div>
                      <div style={{ fontSize: 12, color: "#5b6b80", marginTop: 2 }}>
                        {s.numeroSinistre} · {new Date(s.dateSurvenance).toLocaleDateString("fr-FR")}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
          </>
        )}
        <LiensLegaux />
      </div>
      {toast && (
        // zIndex au-dessus de la fenêtre de renouvellement (60) : une erreur de paiement s'y affiche aussi.
        <div style={{ position: "fixed", bottom: 20, left: "50%", transform: "translateX(-50%)", zIndex: 70, maxWidth: "calc(100% - 32px)", background: "#0f1b2d", color: "#fff", padding: "10px 18px", borderRadius: 10, fontSize: 13 }}>
          {toast}
        </div>
      )}
    </div>
  );
}
