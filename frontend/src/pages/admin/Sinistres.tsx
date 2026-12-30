import { useState } from "react";
import { AlertTriangle, X, ShieldCheck, ShieldAlert, ShieldQuestion, Calculator, Plus } from "lucide-react";
import DeclarerSinistreModal from "./DeclarerSinistreModal";
import { PageHeader, Card, Loader, ErrorBox, Badge, fmtDate, fcfa } from "../../components/ui";
import { useFetch } from "../../useFetch";
import { api } from "../../api";

interface AnalyseIA {
  correspondanceNom: boolean | null;
  correspondanceDateNaissance: boolean | null;
  pieceAuthentique: boolean | null;
  photosAccidentAuthentiques: boolean | null;
  niveauRisque: "faible" | "moyen" | "eleve";
  explication: string;
  erreur?: string;
}

interface Sinistre {
  id: string;
  produitType: "generique" | "incendie" | "accident";
  souscriptionId: string;
  numeroSinistre: string;
  typeEvenement: string;
  dateSurvenance: string;
  description: string | null;
  photosAccidentUrls: string[];
  statut: "declare" | "en_cours" | "traite" | "rejete";
  motifRejet: string | null;
  analyseIA: AnalyseIA | null;
  analyseIAAt: string | null;
  createdAt: string;
  clientNom: string | null;
  clientPrenom: string | null;
  clientTelephone: string;
  numeroPolice: string | null;
  produitLibelle: string;
  pieceIdentiteUrl: string | null;
  montantRegle: number | null;
  dateReglement: string | null;
  referenceReglement: string | null;
  // Pièces que le gestionnaire réclame encore (renvoyées à O'CABS pour ses adhérents).
  piecesManquantes?: string[];
  declareParAdmin: boolean;
}

interface LigneSP {
  code: string;
  libelle: string;
  primes: number;
  sinistres: number;
  nombreSinistres: number;
  ratio: number | null;
}
interface Sinistralite {
  annee: number | null;
  global: Omit<LigneSP, "code" | "libelle">;
  parProduit: LigneSP[];
}

/** Ratio S/P en pourcentage, coloré : vert < 40 %, orange < 70 %, rouge au-delà (même seuils que le S/P IMF). */
function ratioSP(r: number | null) {
  if (r === null) return <span className="muted">—</span>;
  const couleur = r > 0.7 ? "var(--danger)" : r > 0.4 ? "#f59e0b" : "var(--success, #16a34a)";
  return <strong style={{ color: couleur }}>{(r * 100).toFixed(1)} %</strong>;
}

const aujourdhui = () => new Date().toISOString().slice(0, 10);

function statutBadge(s: Sinistre["statut"]) {
  if (s === "declare") return <Badge kind="warning">Déclaré</Badge>;
  if (s === "en_cours") return <Badge kind="info">En cours</Badge>;
  if (s === "traite") return <Badge kind="success">Traité</Badge>;
  return <Badge kind="danger">Rejeté</Badge>;
}

function pastilleRisque(a: AnalyseIA | null, analyseIAAt: string | null) {
  if (!analyseIAAt) return <span className="muted" style={{ fontSize: 12 }}>Analyse en cours…</span>;
  if (!a || a.erreur) return <span className="muted" style={{ fontSize: 12 }} title={a?.erreur}>Non disponible</span>;
  if (a.niveauRisque === "eleve")
    return <Badge kind="danger"><ShieldAlert size={12} /> Risque élevé</Badge>;
  if (a.niveauRisque === "moyen")
    return <Badge kind="warning"><ShieldQuestion size={12} /> Risque moyen</Badge>;
  return <Badge kind="success"><ShieldCheck size={12} /> Risque faible</Badge>;
}

function coche(v: boolean | null) {
  if (v === null) return <span className="muted">?</span>;
  return v ? <span style={{ color: "var(--success)" }}>✓</span> : <span style={{ color: "var(--danger)" }}>✗</span>;
}

export default function Sinistres() {
  const [statut, setStatut] = useState("");
  const [produitType, setProduitType] = useState("");
  const [detail, setDetail] = useState<Sinistre | null>(null);
  const [toast, setToast] = useState("");
  const [motifRejet, setMotifRejet] = useState("");
  const [afficherRejet, setAfficherRejet] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  // Saisie du règlement (montant réglé) d'un sinistre traité — base du ratio S/P.
  const [saisieReglement, setSaisieReglement] = useState(false);
  const [declaration, setDeclaration] = useState(false);
  const [montant, setMontant] = useState("");
  const [dateReglement, setDateReglement] = useState(aujourdhui());
  const [reference, setReference] = useState("");
  // Pièces manquantes : une par ligne, éditées dans le détail du sinistre.
  const [pieces, setPieces] = useState<string | null>(null);
  const anneeCourante = new Date().getFullYear();
  const [anneeSP, setAnneeSP] = useState(String(anneeCourante));

  const params = new URLSearchParams();
  if (statut) params.set("statut", statut);
  if (produitType) params.set("produitType", produitType);
  const { data, loading, error, reload } = useFetch<Sinistre[]>(`/assurances-branche/sinistres?${params.toString()}`);
  const sp = useFetch<Sinistralite>(`/assurances-branche/sinistralite${anneeSP ? `?annee=${anneeSP}` : ""}`);

  function fermer() {
    setDetail(null);
    setAfficherRejet(false);
    setMotifRejet("");
    setSaisieReglement(false);
    setPieces(null);
  }

  async function enregistrerPieces(s: Sinistre) {
    const liste = (pieces ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
    setEnvoi(true);
    try {
      await api.patch(`/assurances-branche/sinistres/${s.id}/pieces-manquantes`, { piecesManquantes: liste });
      notify(liste.length ? "Pièces manquantes enregistrées ✓" : "Plus aucune pièce manquante ✓");
      setDetail({ ...s, piecesManquantes: liste });
      setPieces(null);
      reload();
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setEnvoi(false);
    }
  }

  function ouvrirSaisieReglement(s: Sinistre) {
    setMontant(s.montantRegle != null ? String(s.montantRegle) : "");
    setDateReglement(s.dateReglement ? s.dateReglement.slice(0, 10) : aujourdhui());
    setReference(s.referenceReglement ?? "");
    setSaisieReglement(true);
  }

  async function enregistrerReglement(s: Sinistre) {
    const valeur = Number(montant.replace(/\s/g, ""));
    if (!Number.isInteger(valeur) || valeur < 0) {
      notify("Montant réglé : nombre entier de FCFA.");
      return;
    }
    setEnvoi(true);
    try {
      await api.post(`/assurances-branche/sinistres/${s.id}/reglement`, {
        montantRegle: valeur,
        dateReglement,
        referenceReglement: reference.trim() || undefined,
      });
      notify("Sinistre enregistré pour le calcul du S/P ✓");
      fermer();
      reload();
      sp.reload();
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setEnvoi(false);
    }
  }

  function notify(m: string) {
    setToast(m);
    setTimeout(() => setToast(""), 3000);
  }

  async function traiter(s: Sinistre) {
    setEnvoi(true);
    try {
      await api.patch(`/assurances-branche/sinistres/${s.id}/statut`, { statut: "traite" });
      notify("Sinistre traité ✓ — saisissez le montant réglé pour le S/P");
      // Enchaîne sur la saisie du règlement : c'est elle qui fait entrer le sinistre dans le S/P.
      const traite = { ...s, statut: "traite" as const };
      setDetail(traite);
      ouvrirSaisieReglement(traite);
      reload();
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setEnvoi(false);
    }
  }

  async function rejeter(s: Sinistre) {
    if (!motifRejet.trim()) return;
    setEnvoi(true);
    try {
      await api.patch(`/assurances-branche/sinistres/${s.id}/statut`, { statut: "rejete", motifRejet: motifRejet.trim() });
      notify("Sinistre rejeté ✓");
      setDetail(null);
      setAfficherRejet(false);
      setMotifRejet("");
      reload();
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Sinistres"
        subtitle="Déclarations reçues depuis l'espace client ou enregistrées par l'administration, tous produits confondus."
        actions={
          <button className="btn btn-primary" onClick={() => setDeclaration(true)}>
            <Plus size={16} /> Déclarer un sinistre
          </button>
        }
      />

      <Card
        title="Sinistralité — ratio Sinistres / Primes (S/P)"
        style={{ marginTop: 24 }}
        noBody
        extra={
          <select className="select" style={{ width: 150, height: 40 }} value={anneeSP} onChange={(e) => setAnneeSP(e.target.value)}>
            {[0, 1, 2].map((i) => (
              <option key={i} value={String(anneeCourante - i)}>Année {anneeCourante - i}</option>
            ))}
            <option value="">Toutes années</option>
          </select>
        }
      >
        {sp.loading && <Loader />}
        {sp.error && <div style={{ padding: 20 }}><ErrorBox message={sp.error} /></div>}
        {sp.data && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, padding: 16 }}>
              <div>
                <div className="muted" style={{ fontSize: 12.5 }}>Primes encaissées</div>
                <div style={{ fontSize: 20, fontWeight: 700 }}>{fcfa(sp.data.global.primes)}</div>
              </div>
              <div>
                <div className="muted" style={{ fontSize: 12.5 }}>Sinistres réglés ({sp.data.global.nombreSinistres})</div>
                <div style={{ fontSize: 20, fontWeight: 700 }}>{fcfa(sp.data.global.sinistres)}</div>
              </div>
              <div>
                <div className="muted" style={{ fontSize: 12.5 }}>Ratio S/P global</div>
                <div style={{ fontSize: 20 }}>{ratioSP(sp.data.global.ratio)}</div>
              </div>
            </div>
            {sp.data.parProduit.length > 0 && (
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Produit</th>
                      <th style={{ textAlign: "right" }}>Primes encaissées</th>
                      <th style={{ textAlign: "right" }}>Sinistres réglés</th>
                      <th style={{ textAlign: "right" }}>Ratio S/P</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sp.data.parProduit.map((l) => (
                      <tr key={l.code}>
                        <td><strong>{l.libelle}</strong></td>
                        <td style={{ textAlign: "right" }}>{fcfa(l.primes)}</td>
                        <td style={{ textAlign: "right" }}>
                          {fcfa(l.sinistres)}
                          {l.nombreSinistres > 0 && <div className="muted" style={{ fontSize: 12 }}>{l.nombreSinistres} sinistre{l.nombreSinistres > 1 ? "s" : ""}</div>}
                        </td>
                        <td style={{ textAlign: "right" }}>{ratioSP(l.ratio)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="muted" style={{ fontSize: 12, padding: "10px 16px 14px" }}>
              S/P = montants réglés des sinistres traités ÷ primes encaissées (échéances payées, renouvellements compris), sur l'année choisie.
              Un sinistre n'entre dans le calcul qu'une fois enregistré avec son montant réglé (bouton « Enregistrer pour le S/P » du sinistre).
            </div>
          </>
        )}
      </Card>

      <Card
        title={data ? `${data.length} sinistres` : "Sinistres"}
        style={{ marginTop: 24 }}
        extra={
          <div style={{ display: "flex", gap: 10 }}>
            <select className="select" style={{ width: 170, height: 40 }} value={statut} onChange={(e) => setStatut(e.target.value)}>
              <option value="">Tous statuts</option>
              <option value="declare">Déclaré</option>
              <option value="en_cours">En cours</option>
              <option value="traite">Traité</option>
              <option value="rejete">Rejeté</option>
              <option value="a_enregistrer">Traité — à enregistrer (S/P)</option>
            </select>
            <select className="select" style={{ width: 170, height: 40 }} value={produitType} onChange={(e) => setProduitType(e.target.value)}>
              <option value="">Tous produits</option>
              <option value="generique">Produits génériques</option>
              <option value="incendie">Incendie</option>
              <option value="accident">Accidents (historique)</option>
            </select>
          </div>
        }
        noBody
      >
        {loading && <Loader />}
        {error && <div style={{ padding: 20 }}><ErrorBox message={error} /></div>}
        {data && (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>N° sinistre</th>
                  <th>Client</th>
                  <th>Produit</th>
                  <th>Événement</th>
                  <th>Date</th>
                  <th>Statut</th>
                  <th>Analyse IA</th>
                  <th style={{ textAlign: "right" }}>Montant réglé</th>
                  <th style={{ width: 90 }}></th>
                </tr>
              </thead>
              <tbody>
                {data.map((s) => (
                  <tr key={s.id}>
                    <td className="muted">
                      {s.numeroSinistre}
                      {s.declareParAdmin && <div style={{ fontSize: 11.5 }}>Saisi par l'admin</div>}
                    </td>
                    <td>
                      <strong>{[s.clientPrenom, s.clientNom].filter(Boolean).join(" ") || "—"}</strong>
                      <div className="muted" style={{ fontSize: 12 }}>{s.clientTelephone}</div>
                    </td>
                    <td>{s.produitLibelle}</td>
                    <td>{s.typeEvenement}</td>
                    <td className="muted">{fmtDate(s.dateSurvenance)}</td>
                    <td>{statutBadge(s.statut)}</td>
                    <td>{pastilleRisque(s.analyseIA, s.analyseIAAt)}</td>
                    <td style={{ textAlign: "right" }}>
                      {s.montantRegle != null ? (
                        <strong>{fcfa(s.montantRegle)}</strong>
                      ) : s.statut === "traite" ? (
                        <button className="btn btn-ghost" style={{ padding: "6px 10px", fontSize: 12.5 }} onClick={() => { setDetail(s); ouvrirSaisieReglement(s); }}>
                          <Calculator size={14} /> Enregistrer
                        </button>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td>
                      <button className="btn btn-ghost" style={{ padding: "7px 10px" }} onClick={() => setDetail(s)}>
                        <AlertTriangle size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
                {data.length === 0 && (
                  <tr><td colSpan={9}><div className="empty">Aucun sinistre.</div></td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {detail && (
        <div
          onClick={fermer}
          style={{ position: "fixed", inset: 0, background: "rgba(15,27,45,.5)", display: "grid", placeItems: "center", zIndex: 60, padding: 16 }}
        >
          <div className="card" onClick={(e) => e.stopPropagation()} style={{ width: 560, maxWidth: "100%", padding: 24, maxHeight: "90vh", overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <strong style={{ fontSize: 17 }}>{detail.numeroSinistre}</strong>
              <button className="btn btn-ghost" style={{ padding: 6 }} onClick={fermer}><X size={18} /></button>
            </div>

            <table className="tbl" style={{ width: "100%", marginBottom: 16 }}>
              <tbody>
                <tr><td className="muted" style={{ width: "42%" }}>Client</td><td><strong>{[detail.clientPrenom, detail.clientNom].filter(Boolean).join(" ") || "—"}</strong></td></tr>
                <tr><td className="muted">Téléphone</td><td>{detail.clientTelephone}</td></tr>
                <tr><td className="muted">Produit</td><td>{detail.produitLibelle}</td></tr>
                <tr><td className="muted">N° police</td><td>{detail.numeroPolice ?? "—"}</td></tr>
                <tr><td className="muted">Type d'événement</td><td>{detail.typeEvenement}</td></tr>
                <tr><td className="muted">Date de survenance</td><td>{fmtDate(detail.dateSurvenance)}</td></tr>
                {detail.description && <tr><td className="muted">Description</td><td>{detail.description}</td></tr>}
                <tr><td className="muted">Statut</td><td>{statutBadge(detail.statut)}</td></tr>
                {detail.motifRejet && <tr><td className="muted">Motif de rejet</td><td>{detail.motifRejet}</td></tr>}
                {detail.montantRegle != null && (
                  <tr>
                    <td className="muted">Règlement (S/P)</td>
                    <td>
                      <strong>{fcfa(detail.montantRegle)}</strong>
                      {detail.dateReglement && <> le {new Date(detail.dateReglement).toLocaleDateString("fr-FR", { timeZone: "UTC" })}</>}
                      {detail.referenceReglement && <div className="muted" style={{ fontSize: 12 }}>Réf. {detail.referenceReglement}</div>}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>

            <div style={{ marginBottom: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>Pièces manquantes</span>
                {pieces === null && detail.statut !== "traite" && detail.statut !== "rejete" && (
                  <button type="button" className="btn btn-ghost" style={{ padding: "4px 10px", fontSize: 12.5 }} onClick={() => setPieces((detail.piecesManquantes ?? []).join("\n"))}>
                    Modifier
                  </button>
                )}
              </div>
              {pieces === null ? (
                (detail.piecesManquantes ?? []).length ? (
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>{detail.piecesManquantes!.map((p) => <li key={p}>{p}</li>)}</ul>
                ) : (
                  <div className="muted" style={{ fontSize: 13 }}>Aucune pièce réclamée.</div>
                )
              ) : (
                <>
                  <textarea className="input" rows={4} value={pieces} onChange={(e) => setPieces(e.target.value)} placeholder={"Une pièce par ligne, ex.\nCertificat médical\nFacture de l'hôpital"} aria-label="Pièces manquantes, une par ligne" style={{ width: "100%", resize: "vertical" }} />
                  <div className="muted" style={{ fontSize: 12, margin: "4px 0 8px" }}>Une pièce par ligne. Laissez vide si plus rien ne manque. Pour un adhérent O'CABS, la liste lui est transmise automatiquement.</div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" className="btn btn-primary" disabled={envoi} onClick={() => enregistrerPieces(detail)}>Enregistrer</button>
                    <button type="button" className="btn btn-ghost" disabled={envoi} onClick={() => setPieces(null)}>Annuler</button>
                  </div>
                </>
              )}
            </div>

            {detail.pieceIdentiteUrl && (
              <div style={{ marginBottom: 16 }}>
                <div className="muted" style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>Pièce d'identité (contrat)</div>
                <img src={detail.pieceIdentiteUrl} alt="Pièce d'identité" style={{ width: 120, height: 120, objectFit: "cover", borderRadius: 8, border: "1px solid var(--border, #e5e7eb)" }} />
              </div>
            )}

            {detail.photosAccidentUrls.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <div className="muted" style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>Photos de l'accident</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {detail.photosAccidentUrls.map((url, i) => (
                    <img key={i} src={url} alt={`Accident ${i + 1}`} style={{ width: 90, height: 90, objectFit: "cover", borderRadius: 8, border: "1px solid var(--border, #e5e7eb)" }} />
                  ))}
                </div>
              </div>
            )}

            <div style={{ background: "var(--bg-2, #f5f8fc)", borderRadius: 10, padding: 14, marginBottom: 16 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>Analyse IA (indicative — la décision finale revient à l'administrateur)</div>
              {!detail.analyseIAAt && <div className="muted" style={{ fontSize: 13 }}>Analyse en cours…</div>}
              {detail.analyseIAAt && detail.analyseIA?.erreur && (
                <div className="muted" style={{ fontSize: 13 }}>{detail.analyseIA.erreur}</div>
              )}
              {detail.analyseIAAt && detail.analyseIA && !detail.analyseIA.erreur && (
                <>
                  <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13, marginBottom: 8 }}>
                    <span>Nom correspond : {coche(detail.analyseIA.correspondanceNom)}</span>
                    <span>Date naissance correspond : {coche(detail.analyseIA.correspondanceDateNaissance)}</span>
                    <span>Pièce authentique : {coche(detail.analyseIA.pieceAuthentique)}</span>
                    <span>Photos accident authentiques : {coche(detail.analyseIA.photosAccidentAuthentiques)}</span>
                  </div>
                  <div style={{ marginBottom: 8 }}>{pastilleRisque(detail.analyseIA, detail.analyseIAAt)}</div>
                  <div style={{ fontSize: 13, color: "var(--text-2)" }}>{detail.analyseIA.explication}</div>
                </>
              )}
            </div>

            {detail.statut === "traite" && (
              saisieReglement ? (
                <div style={{ border: "1px solid var(--border, #e5e7eb)", borderRadius: 10, padding: 14 }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 10 }}>Enregistrer le sinistre pour le calcul du S/P</div>
                  <div className="field">
                    <label className="label">Montant réglé (FCFA) <span className="req">*</span></label>
                    <input className="input" inputMode="numeric" autoFocus value={montant} onChange={(e) => setMontant(e.target.value.replace(/[^\d\s]/g, ""))} placeholder="Ex. 150000" />
                  </div>
                  <div className="field">
                    <label className="label">Date du règlement <span className="req">*</span></label>
                    <input className="input" type="date" max={aujourdhui()} value={dateReglement} onChange={(e) => setDateReglement(e.target.value)} />
                  </div>
                  <div className="field">
                    <label className="label">Référence du règlement (facultatif)</label>
                    <input className="input" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} placeholder="Ex. n° de virement, de chèque ou de transaction" />
                  </div>
                  <div style={{ display: "flex", gap: 10 }}>
                    <button className="btn btn-primary" style={{ flex: 1 }} disabled={envoi || !montant.trim() || !dateReglement} onClick={() => enregistrerReglement(detail)}>
                      {envoi ? "Enregistrement…" : "Enregistrer"}
                    </button>
                    <button className="btn btn-ghost" onClick={() => setSaisieReglement(false)}>Annuler</button>
                  </div>
                </div>
              ) : (
                <button className="btn btn-primary" style={{ width: "100%" }} onClick={() => ouvrirSaisieReglement(detail)}>
                  <Calculator size={16} /> {detail.montantRegle != null ? "Modifier le règlement (S/P)" : "Enregistrer pour le S/P"}
                </button>
              )
            )}

            {(detail.statut === "declare" || detail.statut === "en_cours") && (
              <>
                {afficherRejet ? (
                  <div>
                    <div className="field">
                      <label className="label">Motif du rejet <span className="req">*</span></label>
                      <input className="input" autoFocus value={motifRejet} onChange={(e) => setMotifRejet(e.target.value)} placeholder="Ex. photos non concluantes, incohérence avec le contrat…" />
                    </div>
                    <div style={{ display: "flex", gap: 10 }}>
                      <button className="btn btn-danger-soft" style={{ flex: 1 }} disabled={envoi || !motifRejet.trim()} onClick={() => rejeter(detail)}>
                        {envoi ? "Envoi…" : "Confirmer le rejet"}
                      </button>
                      <button className="btn btn-ghost" onClick={() => { setAfficherRejet(false); setMotifRejet(""); }}>Annuler</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: 10 }}>
                    <button className="btn btn-primary" style={{ flex: 1 }} disabled={envoi} onClick={() => traiter(detail)}>
                      Valider le sinistre
                    </button>
                    <button className="btn btn-danger-soft" style={{ flex: 1 }} disabled={envoi} onClick={() => setAfficherRejet(true)}>
                      Rejeter
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
      {declaration && (
        <DeclarerSinistreModal
          onClose={() => setDeclaration(false)}
          onDeclare={(numero) => {
            setDeclaration(false);
            notify(`Sinistre ${numero} enregistré ✓`);
            reload();
            sp.reload();
          }}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}
