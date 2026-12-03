import { estProduitOrange } from "../../../produitsOrange";
import { useMemo, useState } from "react";
import { Download, FileSpreadsheet, Trash2, Send, Camera, Eye, X, Search, RefreshCcw } from "lucide-react";
import { PageHeader, Card, Loader, ErrorBox, Badge, fcfa, fmtDate, fmtDateHeure, waveBadge, EcheanceDate } from "../../../components/ui";
import { useFetch } from "../../../useFetch";
import { downloadCsv, api } from "../../../api";
import { exporterFormatSim } from "../../../exportSim";
import { useAuth } from "../../../auth";
import PhotoCarteModal from "../../../components/PhotoCarteModal";
import AccesClientModal from "../../../components/AccesClientModal";
import PhotosClientModal from "../../../components/PhotosClientModal";
import ActionsDocumentsClient from "../../../components/ActionsDocumentsClient";
import {
  BadgeCarteNovelia,
  PanneauCarteNovelia,
  messageResultat,
  synchronisationPermise,
  synchroniserCarteNovelia,
  type EtatCarteNovelia,
} from "../../../components/CarteNovelia";

interface SouscriptionAssurancesAccidents {
  id: string;
  telephone: string;
  // Identifiant client unique ("CL-XXXXXXXX") — un même client peut avoir
  // plusieurs polices (produits différents) sous ce même identifiant. Peut
  // être absent pour une poignée de lignes historiques pas encore rattachées.
  clientIdentifiant?: string | null;
  nom?: string | null;
  prenom?: string | null;
  montantPrime: number;
  capitalGaranti: number;
  waveStatut: string | null;
  numeroPolice?: string | null;
  // N° de police attribué par NOVELIA à la synchronisation de la carte de prise en charge.
  numeroPoliceNovelia?: string | null;
  // Suivi de la carte NOVELIA ; null pour un produit sans carte NOVELIA.
  carteNovelia?: EtatCarteNovelia | null;
  partenaireNom: string;
  partenaireResponsable?: string | null;
  produit: { code: string; libelle: string };
  createdAt: string;
  dateDebut?: string | null;
  dateFin?: string | null;
  cycleFacturation?: string | null;
  renouvellementEnCoursDepuis?: string | null;
  renouveleAt?: string | null;
  espaceClientActif?: boolean;
}

/** RelaxVoyage (trajet ponctuel de 24h) ne se renouvelle jamais. Tout autre
 * produit confirmé peut être relancé par l'admin, y compris RelaxMoto/Auto
 * (abonnement à cycle — voir POST .../relance-renouvellement, qui recalcule
 * alors le montant au tarif courant du cycle) et y compris bien avant
 * l'échéance (pas seulement dans la liste "à venir"). */
function renouvelable(c: SouscriptionAssurancesAccidents) {
  // Produits Orange Money : jamais de lien Wave (refusé aussi par le serveur).
  return c.produit.code !== "relaxvoyage" && !estProduitOrange(c.produit.code);
}

function statutRenouvellement(c: SouscriptionAssurancesAccidents) {
  if (!renouvelable(c)) return <span className="muted">—</span>;
  if (c.renouvellementEnCoursDepuis) return <Badge kind="warning">Renouvellement en attente</Badge>;
  if (c.renouveleAt) return <Badge kind="success">Renouvelé le {fmtDateHeure(c.renouveleAt)}</Badge>;
  return <span className="muted">—</span>;
}

export default function AssurancesAccidentsClients() {
  const { user } = useAuth();
  const isSuper = user?.role === "SUPER_ADMIN" || (user?.role === "BRANCH_SUPER_ADMIN" && user.branches?.includes("INCENDIE_ACCIDENT"));
  const { data, loading, error, reload } = useFetch<SouscriptionAssurancesAccidents[]>("/assurances-accidents/souscriptions");
  const [toast, setToast] = useState("");
  const [photoFor, setPhotoFor] = useState<SouscriptionAssurancesAccidents | null>(null);
  const [detailFor, setDetailFor] = useState<SouscriptionAssurancesAccidents | null>(null);
  const [recherche, setRecherche] = useState("");
  const [verifId, setVerifId] = useState("");
  const [filtreCarte, setFiltreCarte] = useState("");
  const [syncId, setSyncId] = useState("");

  // Audit perf 2026-09-11 : recalculé seulement quand data/recherche changent,
  // pas à chaque render (refresh silencieux 30s, toast, etc.).
  const donneesFiltrees = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    const parCarte = (data ?? []).filter((c) => !filtreCarte || c.carteNovelia?.etat === filtreCarte);
    if (!q) return parCarte;
    return parCarte.filter((c) =>
      [c.nom, c.prenom, c.telephone, c.clientIdentifiant, c.numeroPolice, c.numeroPoliceNovelia, c.partenaireNom, c.produit.libelle]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [data, recherche, filtreCarte]);

  const nombreEchecs = useMemo(() => (data ?? []).filter((c) => c.carteNovelia?.etat === "echec").length, [data]);

  function notify(m: string) {
    setToast(m);
    setTimeout(() => setToast(""), 3000);
  }

  function carteMiseAJour(id: string, carteNovelia: EtatCarteNovelia) {
    setDetailFor((d) => (d && d.id === id ? { ...d, carteNovelia, numeroPoliceNovelia: carteNovelia.numeroPolice } : d));
    reload();
  }

  async function synchroniser(c: SouscriptionAssurancesAccidents) {
    if (!c.carteNovelia) return;
    setSyncId(c.id);
    try {
      const etat = await synchroniserCarteNovelia(c.id, c.carteNovelia);
      if (!etat) return;
      notify(messageResultat(etat));
      carteMiseAJour(c.id, etat);
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setSyncId("");
    }
  }

  async function remove(s: SouscriptionAssurancesAccidents) {
    if (!confirm(`Supprimer le contrat de ${s.prenom} ${s.nom} ?`)) return;
    try {
      await api.del(`/assurances-accidents/souscriptions/${s.id}`);
      notify("Contrat supprimé");
      reload();
    } catch (err) {
      notify((err as Error).message);
    }
  }

  async function relancerRenouvellement(id: string) {
    try {
      await api.post(`/assurances-branche/souscriptions/${id}/relance-renouvellement`, {});
      notify("SMS de renouvellement envoyé ✓");
      reload();
    } catch (err) {
      notify((err as Error).message);
    }
  }

  // Re-vérifie directement auprès de Wave l'échéance la plus récente (première
  // prime ou renouvellement) — filet de sécurité manuel quand le webhook Wave
  // n'a pas abouti.
  async function verifier(id: string) {
    setVerifId(id);
    try {
      const r = await api.post<{ statut: string; estRenouvellement?: boolean }>(
        `/assurances-branche/souscriptions/${id}/verifier`,
        {}
      );
      if (r.statut === "paye" && r.estRenouvellement === false) {
        notify("Aucun renouvellement en cours — seule la prime initiale est enregistrée pour ce client.");
      } else if (r.statut === "paye") notify("Paiement confirmé ✓");
      else if (r.statut === "echoue") notify("Paiement échoué côté Wave.");
      else notify("Toujours en attente — paiement non abouti chez Wave.");
      reload();
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setVerifId("");
    }
  }

  // Format SIM Assurances (25 colonnes du modèle fourni, « NA » si la donnée
  // n'existe pas) : produits Accidents du modèle générique, contrats confirmés.
  async function exportXlsx() {
    try {
      await exporterFormatSim(
        { modeles: ["generique"], sousBranche: "ASSURANCES_ACCIDENTS", statut: "confirme", q: recherche.trim() },
        "clients_assurances_accidents.xlsx"
      );
    } catch (err) {
      notify((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader
        title="Clients & Contrats — Assurances Accidents"
        subtitle="Contrats confirmés (paiement Wave validé)."
        actions={
          <>
            <button className="btn btn-ghost" onClick={() => downloadCsv("/assurances-accidents/souscriptions/export.csv", "clients_assurances_accidents.csv")}>
              <Download size={16} /> CSV
            </button>
            <button className="btn btn-danger-soft" onClick={exportXlsx}>
              <FileSpreadsheet size={16} /> Export Excel
            </button>
          </>
        }
      />

      <Card
        title={data ? `${donneesFiltrees.length} contrats` : "Contrats"}
        noBody
        style={{ marginTop: 24 }}
        extra={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <select className="select" style={{ height: 40, width: 220 }} aria-label="Filtrer par carte Novelia" value={filtreCarte} onChange={(e) => setFiltreCarte(e.target.value)}>
            <option value="">Toutes les cartes Novelia</option>
            <option value="echec">En échec{nombreEchecs ? ` (${nombreEchecs})` : ""}</option>
            <option value="en_attente">En attente</option>
            <option value="non_envoyee">Non envoyées</option>
            <option value="emise">Émises</option>
          </select>
          <div style={{ position: "relative" }}>
            <Search size={15} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--text-2)" }} />
            <input
              className="input"
              style={{ width: 260, height: 40, paddingLeft: 34 }}
              placeholder="Rechercher (nom, téléphone, identifiant, N° police...)"
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
            />
          </div>
          </div>
        }
      >
        {loading && <Loader />}
        {error && <div style={{ padding: 20 }}><ErrorBox message={error} /></div>}
        {data && (
          <div className="table-wrap table-wrap-scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Identifiant</th>
                  <th>Client</th>
                  <th>Produit</th>
                  <th>Partenaire</th>
                  <th>Prime</th>
                  <th>Statut</th>
                  <th>N° police</th>
                  <th>N° police Novelia</th>
                  <th>Carte Novelia</th>
                  <th>Date d'échéance</th>
                  <th>Renouvellement</th>
                  <th>Date d'effet</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {donneesFiltrees.map((c) => (
                  <tr key={c.id}>
                    <td className="muted" title="Identifiant client unique — commun à toutes les polices de ce client">{c.clientIdentifiant ?? "—"}</td>
                    <td>
                      <strong>{c.prenom} {c.nom}</strong>
                      <div className="muted" style={{ fontSize: 12 }}>{c.telephone}</div>
                    </td>
                    <td>{c.produit.libelle}</td>
                    <td>{c.partenaireResponsable || c.partenaireNom}</td>
                    <td><strong>{fcfa(c.montantPrime)}</strong></td>
                    <td>{waveBadge(c.waveStatut ?? "en_attente")}</td>
                    <td className="muted">{c.numeroPolice ?? "—"}</td>
                    <td className="muted" title="N° de police attribué par Novelia pour la carte de prise en charge">{c.numeroPoliceNovelia ?? "—"}</td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <BadgeCarteNovelia etat={c.carteNovelia} />
                        {synchronisationPermise(c.carteNovelia, !!isSuper) && (
                          <button
                            className="btn btn-ghost"
                            style={{ padding: "4px 8px", fontSize: 12, whiteSpace: "nowrap" }}
                            title="Envoyer maintenant la souscription à Novelia pour obtenir la carte de prise en charge"
                            disabled={syncId === c.id}
                            onClick={() => void synchroniser(c)}
                          >
                            {syncId === c.id ? "Envoi…" : "Synchroniser"}
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="muted"><EcheanceDate date={c.dateFin} /></td>
                    <td>{statutRenouvellement(c)}</td>
                    <td className="muted">{c.dateDebut ? fmtDate(c.dateDebut) : "—"}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button className="btn btn-ghost" style={{ padding: 8 }} title="Voir les détails" onClick={() => setDetailFor(c)}>
                          <Eye size={15} />
                        </button>
                        {renouvelable(c) && (
                          <button
                            className="btn btn-ghost"
                            style={{ padding: 8 }}
                            title="Envoyer un SMS de renouvellement dès maintenant (sans attendre l'échéance)"
                            disabled={!!c.renouvellementEnCoursDepuis}
                            onClick={() => relancerRenouvellement(c.id)}
                          >
                            <Send size={15} />
                          </button>
                        )}
                        <button
                          className="btn btn-ghost"
                          style={{ padding: 8 }}
                          title="Vérifier le paiement Wave (souscription ou renouvellement)"
                          disabled={verifId === c.id}
                          onClick={() => verifier(c.id)}
                        >
                          <RefreshCcw size={15} />
                        </button>
                        {isSuper && (
                          <>
                            <button className="btn btn-ghost" style={{ padding: 8 }} title="Modifier la photo de la carte" onClick={() => setPhotoFor(c)}>
                              <Camera size={15} />
                            </button>
                            <button className="btn btn-ghost" style={{ padding: 8 }} title="Supprimer" onClick={() => remove(c)}>
                              <Trash2 size={15} color="var(--danger)" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {donneesFiltrees.length === 0 && (
                  <tr><td colSpan={13}><div className="empty">{recherche || filtreCarte ? "Aucun résultat pour cette recherche." : "Aucun client pour l'instant."}</div></td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {detailFor && (
        <div
          onClick={() => setDetailFor(null)}
          style={{ position: "fixed", inset: 0, background: "rgba(15,27,45,.5)", display: "grid", placeItems: "center", zIndex: 60, padding: 16 }}
        >
          <div className="card" onClick={(e) => e.stopPropagation()} style={{ width: 460, maxWidth: "100%", padding: 24, maxHeight: "90vh", overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <strong style={{ fontSize: 17 }}>Détails du client</strong>
              <button className="btn btn-ghost" style={{ padding: 6 }} onClick={() => setDetailFor(null)}><X size={18} /></button>
            </div>
            <table className="tbl" style={{ width: "100%" }}>
              <tbody>
                <tr><td className="muted" style={{ width: "42%" }}>Identifiant client</td><td><strong>{detailFor.clientIdentifiant ?? "—"}</strong></td></tr>
                <tr><td className="muted">Nom / Prénom</td><td>{[detailFor.prenom, detailFor.nom].filter(Boolean).join(" ") || "—"}</td></tr>
                <tr><td className="muted">Téléphone</td><td>{detailFor.telephone}</td></tr>
                <tr><td className="muted">Produit</td><td>{detailFor.produit.libelle}</td></tr>
                <tr><td className="muted">Partenaire</td><td>{detailFor.partenaireResponsable || detailFor.partenaireNom}</td></tr>
                <tr><td className="muted">Prime</td><td><strong>{fcfa(detailFor.montantPrime)}</strong></td></tr>
                <tr><td className="muted">Capital garanti</td><td>{fcfa(detailFor.capitalGaranti)}</td></tr>
                <tr><td className="muted">Statut</td><td>{waveBadge(detailFor.waveStatut ?? "en_attente")}</td></tr>
                <tr><td className="muted">N° police</td><td>{detailFor.numeroPolice ?? "—"}</td></tr>
                <tr><td className="muted">N° police Novelia</td><td>{detailFor.numeroPoliceNovelia ?? "—"}</td></tr>
                <tr><td className="muted">Date d'effet</td><td>{detailFor.dateDebut ? fmtDate(detailFor.dateDebut) : "—"}</td></tr>
                <tr><td className="muted">Date d'échéance</td><td><EcheanceDate date={detailFor.dateFin} /></td></tr>
                <tr>
                  <td className="muted">Renouvellement</td>
                  <td style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {statutRenouvellement(detailFor)}
                    <button
                      className="btn btn-ghost"
                      style={{ padding: "4px 8px", fontSize: 12 }}
                      disabled={verifId === detailFor.id}
                      onClick={() => verifier(detailFor.id)}
                      title="Vérifier le paiement Wave auprès de Wave"
                    >
                      <RefreshCcw size={12} /> Vérifier
                    </button>
                  </td>
                </tr>
                <tr><td className="muted">Date de souscription</td><td>{fmtDate(detailFor.createdAt)}</td></tr>
              </tbody>
            </table>
            {isSuper && (
              <button className="btn btn-ghost" style={{ marginTop: 12 }} onClick={() => setPhotoFor(detailFor)}>
                <Camera size={15} /> Modifier la photo de la carte
              </button>
            )}
            <PanneauCarteNovelia
              key={detailFor.id}
              souscriptionId={detailFor.id}
              etat={detailFor.carteNovelia}
              superAdmin={!!isSuper}
              onChange={(etat) => carteMiseAJour(detailFor.id, etat)}
              onNotify={notify}
              onCorrige={reload}
            />
            <ActionsDocumentsClient
              souscriptionId={detailFor.id}
              type={detailFor.produit.code}
              numeroPolice={detailFor.numeroPolice}
              onNotify={notify}
            />
            <PhotosClientModal
              souscriptionId={detailFor.id}
              produitType="generique"
              referenceFichier={detailFor.numeroPolice}
            />
            <AccesClientModal
              souscriptionId={detailFor.id}
              produitType="generique"
              espaceClientActif={!!detailFor.espaceClientActif}
              onNotify={notify}
            />
          </div>
        </div>
      )}
      {photoFor && (
        <PhotoCarteModal
          souscriptionId={photoFor.id}
          produit={photoFor.produit.code}
          onClose={() => setPhotoFor(null)}
          onSaved={() => {
            notify("Photo mise à jour ✓");
            reload();
          }}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}
