import { estProduitOrange } from "../../produitsOrange";
import { useState } from "react";
import { RefreshCw, Send, Trash2, Eye, X, FileSpreadsheet, CreditCard } from "lucide-react";
import { BadgeAssurance } from "../../components/BadgeAssurance";
import {
  PageHeader,
  Card,
  Loader,
  ErrorBox,
  waveBadge,
  fcfa,
  fmtDate,
} from "../../components/ui";
import { useFetch } from "../../useFetch";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { exportExcel } from "../../xlsx";
import type { ClientAccident, Partenaire, SouscriptionBranche } from "../../types";

export default function PaiementsEnAttente() {
  const { user } = useAuth();
  const isSuper = user?.role === "SUPER_ADMIN";
  const [part, setPart] = useState("");
  const [toast, setToast] = useState("");
  const params = new URLSearchParams();
  params.set("attente", "1");
  if (part) params.set("partenaireId", part);

  const { data, loading, error, reload } = useFetch<ClientAccident[]>(
    `/souscriptions/accident?${params.toString()}`
  );
  const { data: partenaires } = useFetch<Partenaire[]>("/partenaires");

  // Autres produits de la branche (RelaxMoto/Auto, RelaxAccidents Frais
  // Médicaux/générale, RelaxVoyage, SecurHome+, SecurPro Dommages) — modèle
  // générique, purgé automatiquement 72h après la création côté serveur.
  const genParams = new URLSearchParams();
  genParams.set("statut", "attente");
  if (part) genParams.set("partenaireId", part);
  const { data: genData, loading: genLoading, error: genError, reload: genReload } = useFetch<SouscriptionBranche[]>(
    `/assurances-branche/souscriptions?${genParams.toString()}`
  );

  const [detailFor, setDetailFor] = useState<ClientAccident | null>(null);
  const [detailGenerique, setDetailGenerique] = useState<SouscriptionBranche | null>(null);
  const [verifId, setVerifId] = useState("");
  const [relanceId, setRelanceId] = useState("");
  // Paiement manuel (Super Administrateur) : la souscription visée, le moyen et la référence saisie.
  const [payerPour, setPayerPour] = useState<SouscriptionBranche | null>(null);
  const [moyenManuel, setMoyenManuel] = useState<"wave" | "djogana">("wave");
  const [referenceManuelle, setReferenceManuelle] = useState("");
  const [payerEnCours, setPayerEnCours] = useState(false);
  const [erreurPaiement, setErreurPaiement] = useState("");

  function ouvrirPaiementManuel(r: SouscriptionBranche) {
    setPayerPour(r);
    setMoyenManuel("wave");
    setReferenceManuelle("");
    setErreurPaiement("");
  }

  /** Valide le paiement saisi à la main : la souscription passe en « confirmée » (contrat, carte et facture disponibles). */
  async function validerPaiementManuel() {
    if (!payerPour) return;
    setPayerEnCours(true);
    setErreurPaiement("");
    try {
      await api.post(`/assurances-branche/souscriptions/${payerPour.id}/paiement-manuel`, {
        moyen: moyenManuel,
        reference: referenceManuelle.trim(),
      });
      setPayerPour(null);
      notify("Paiement validé : souscription confirmée ✓ (contrat, carte et facture disponibles)");
      genReload();
    } catch (e) {
      setErreurPaiement((e as Error).message);
    } finally {
      setPayerEnCours(false);
    }
  }

  function notify(m: string) {
    setToast(m);
    setTimeout(() => setToast(""), 3500);
  }

  async function verifier(id: string) {
    setVerifId(id);
    try {
      const r = await api.post<{ statut: string }>(
        `/souscriptions/accident/${id}/verifier`,
        {}
      );
      if (r.statut === "confirme") notify("Paiement confirmé ✓");
      else if (r.statut === "echoue") notify("Paiement échoué côté Wave.");
      else notify("Toujours en attente — paiement non abouti chez Wave.");
      reload();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setVerifId("");
    }
  }

  async function relancer(id: string) {
    setRelanceId(id);
    try {
      await api.post(`/souscriptions/accident/${id}/relance-paiement`, {});
      notify("Lien de paiement Wave envoyé par SMS ✓");
      reload();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setRelanceId("");
    }
  }

  async function supprimer(id: string) {
    if (!confirm("Supprimer définitivement cette souscription ?")) return;
    try {
      await api.del(`/souscriptions/accident/${id}`);
      notify("Souscription supprimée ✓");
      reload();
    } catch (e) {
      notify((e as Error).message);
    }
  }

  async function supprimerGenerique(id: string) {
    if (!confirm("Supprimer définitivement cette souscription ?")) return;
    try {
      await api.del(`/assurances-branche/souscriptions/${id}`);
      notify("Souscription supprimée ✓");
      setDetailGenerique(null);
      genReload();
    } catch (e) {
      notify((e as Error).message);
    }
  }

  function exportXlsx() {
    exportExcel(
      (data ?? []).map((c) => ({
        "Prénom": c.prenom,
        "Nom": c.nom,
        "Téléphone": c.telephone,
        "Partenaire": c.partenaireResponsable || c.partenaireNom,
        "Prime": c.montantPrime,
        "Paiement Wave": c.waveStatut,
        "Date": fmtDate(c.createdAt),
      })),
      "paiements_en_attente.xlsx"
    );
  }

  return (
    <>
      <PageHeader
        title="Paiement en attente"
        subtitle="Souscriptions Accidents dont le paiement Wave n'a pas encore abouti."
        actions={
          <button className="btn btn-danger-soft" onClick={exportXlsx}>
            <FileSpreadsheet size={16} /> Export Excel
          </button>
        }
      />

      <Card
        title={data ? `${data.length} en attente` : "En attente"}
        extra={
          <select className="select" style={{ width: 180, height: 40 }} value={part} onChange={(e) => setPart(e.target.value)}>
            <option value="">Tous partenaires</option>
            {partenaires?.map((p) => (
              <option key={p.id} value={p.id}>{p.nomCommerce}</option>
            ))}
          </select>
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
                  <th>Client</th>
                  <th>Partenaire</th>
                  <th>Prime</th>
                  <th>Paiement Wave</th>
                  <th>Date</th>
                  <th style={{ width: 150 }}></th>
                </tr>
              </thead>
              <tbody>
                {data.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.prenom} {c.nom}</strong>
                      <div className="muted" style={{ fontSize: 12 }}>{c.telephone}</div>
                    </td>
                    <td>
                      <strong>{c.partenaireResponsable || c.partenaireNom}</strong>
                      {c.partenaireResponsable && (
                        <div className="muted" style={{ fontSize: 12 }}>{c.partenaireNom}</div>
                      )}
                      {c.partenaireLocalisation && (
                        <div className="muted" style={{ fontSize: 12 }}>{c.partenaireLocalisation}</div>
                      )}
                    </td>
                    <td><strong>{fcfa(c.montantPrime)}</strong></td>
                    <td>{waveBadge(c.waveStatut)}</td>
                    <td className="muted">{fmtDate(c.createdAt)}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          className="btn btn-ghost"
                          style={{ padding: "7px 10px" }}
                          title="Voir les détails"
                          onClick={() => setDetailFor(c)}
                        >
                          <Eye size={15} />
                        </button>
                        <button
                          className="btn btn-ghost"
                          style={{ padding: "7px 10px" }}
                          title="Vérifier le paiement Wave"
                          disabled={verifId === c.id}
                          onClick={() => verifier(c.id)}
                        >
                          <RefreshCw size={15} className={verifId === c.id ? "spin" : ""} />
                        </button>
                        <button
                          className="btn btn-ghost"
                          style={{ padding: "7px 10px", position: "relative" }}
                          title={
                            c.relanceCount
                              ? `Relancer par SMS (déjà relancé ${c.relanceCount} fois)`
                              : "Relancer par SMS (nouveau lien Wave, montant exact)"
                          }
                          disabled={relanceId === c.id}
                          onClick={() => relancer(c.id)}
                        >
                          <Send size={15} />
                          {!!c.relanceCount && (
                            <span
                              style={{
                                position: "absolute",
                                top: -5,
                                right: -5,
                                background: "var(--danger)",
                                color: "#fff",
                                borderRadius: "999px",
                                fontSize: 10,
                                fontWeight: 700,
                                lineHeight: 1,
                                padding: "3px 5px",
                                minWidth: 16,
                                textAlign: "center",
                              }}
                            >
                              {c.relanceCount}
                            </span>
                          )}
                        </button>
                        {isSuper && (
                          <button
                            className="btn btn-ghost"
                            style={{ padding: "7px 10px" }}
                            title="Supprimer"
                            onClick={() => supprimer(c.id)}
                          >
                            <Trash2 size={15} color="var(--danger)" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {data.length === 0 && (
                  <tr><td colSpan={6}><div className="empty">Aucun paiement en attente.</div></td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title={genData ? `${genData.length} autre(s) produit(s) en attente` : "Autres produits en attente"}
        style={{ marginTop: 24 }}
      >
        <p className="muted" style={{ fontSize: 13, marginTop: -8, marginBottom: 16 }}>
          RelaxMoto/Auto, RelaxAccidents Frais Médicaux/générale, RelaxVoyage, SecurHome+, SecurPro — supprimées
          automatiquement 72h après la souscription si le paiement n'aboutit pas.
        </p>
        {genLoading && <Loader />}
        {genError && <ErrorBox message={genError} />}
        {genData && (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Produit</th>
                  <th>Client</th>
                  <th>Partenaire</th>
                  <th>Prime</th>
                  <th>Paiement Wave</th>
                  <th>Date</th>
                  <th style={{ width: 170 }}></th>
                </tr>
              </thead>
              <tbody>
                {genData.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <BadgeAssurance sousBranche={r.sousBranche}>{r.produitLibelle}</BadgeAssurance>
                    </td>
                    <td>
                      <strong>{[r.prenom, r.nom].filter(Boolean).join(" ") || <span className="muted">—</span>}</strong>
                      <div className="muted" style={{ fontSize: 12 }}>{r.telephone}</div>
                    </td>
                    <td>{r.partenaireResponsable || r.partenaireNom}</td>
                    <td><strong>{fcfa(r.montantPrime)}</strong></td>
                    <td>{waveBadge(r.statut)}</td>
                    <td className="muted">{fmtDate(r.createdAt)}</td>
                    <td>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button
                          className="btn btn-ghost"
                          style={{ padding: "7px 10px" }}
                          title="Voir les détails"
                          onClick={() => setDetailGenerique(r)}
                        >
                          <Eye size={15} />
                        </button>
                        {isSuper && !estProduitOrange(r.produit) && (
                          <button
                            className="btn btn-primary"
                            style={{ padding: "7px 10px", display: "flex", alignItems: "center", gap: 6 }}
                            title="Enregistrer un paiement manuel (référence Wave ou Djogana)"
                            onClick={() => ouvrirPaiementManuel(r)}
                          >
                            <CreditCard size={15} /> Payer
                          </button>
                        )}
                        {isSuper && (
                          <button
                            className="btn btn-ghost"
                            style={{ padding: "7px 10px" }}
                            title="Supprimer"
                            onClick={() => supprimerGenerique(r.id)}
                          >
                            <Trash2 size={15} color="var(--danger)" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {genData.length === 0 && (
                  <tr><td colSpan={7}><div className="empty">Aucun paiement en attente.</div></td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {payerPour && (
        <div
          onClick={() => !payerEnCours && setPayerPour(null)}
          style={{ position: "fixed", inset: 0, background: "rgba(15,27,45,.5)", display: "grid", placeItems: "center", zIndex: 60, padding: 16 }}
        >
          <form
            className="card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              validerPaiementManuel();
            }}
            style={{ width: 440, maxWidth: "100%", padding: 24 }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <strong style={{ fontSize: 17 }}>Paiement manuel</strong>
              <button type="button" className="btn btn-ghost" style={{ padding: 6 }} onClick={() => setPayerPour(null)} disabled={payerEnCours}>
                <X size={18} />
              </button>
            </div>
            <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
              {payerPour.produitLibelle} — {[payerPour.prenom, payerPour.nom].filter(Boolean).join(" ") || payerPour.telephone} —{" "}
              <strong>{fcfa(payerPour.montantPrime)}</strong>
            </p>
            <div style={{ display: "flex", gap: 18, margin: "14px 0" }}>
              {(["wave", "djogana"] as const).map((m) => (
                <label key={m} style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 14, cursor: "pointer" }}>
                  <input type="radio" name="moyen-manuel" checked={moyenManuel === m} onChange={() => setMoyenManuel(m)} />
                  {m === "wave" ? "Wave" : "Djogana"}
                </label>
              ))}
            </div>
            <label style={{ fontSize: 13, fontWeight: 600 }}>
              Référence {moyenManuel === "wave" ? "Wave" : "Djogana"} *
              <input
                className="input"
                style={{ width: "100%", marginTop: 6 }}
                value={referenceManuelle}
                onChange={(e) => setReferenceManuelle(e.target.value)}
                placeholder="Référence de la transaction"
                autoFocus
                required
                minLength={4}
              />
            </label>
            <p className="muted" style={{ fontSize: 12, margin: "10px 0 0" }}>
              En validant, la souscription est confirmée : police, accès client par SMS, carte de prise en charge et facture sont générés.
            </p>
            {erreurPaiement && <div style={{ marginTop: 12 }}><ErrorBox message={erreurPaiement} /></div>}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
              <button type="button" className="btn btn-ghost" onClick={() => setPayerPour(null)} disabled={payerEnCours}>
                Annuler
              </button>
              <button type="submit" className="btn btn-primary" disabled={payerEnCours || referenceManuelle.trim().length < 4}>
                {payerEnCours ? "Validation…" : "Valider le paiement"}
              </button>
            </div>
          </form>
        </div>
      )}

      {detailGenerique && (
        <div
          onClick={() => setDetailGenerique(null)}
          style={{ position: "fixed", inset: 0, background: "rgba(15,27,45,.5)", display: "grid", placeItems: "center", zIndex: 60, padding: 16 }}
        >
          <div className="card" onClick={(e) => e.stopPropagation()} style={{ width: 460, maxWidth: "100%", padding: 24, maxHeight: "90vh", overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <strong style={{ fontSize: 17 }}>{detailGenerique.produitLibelle}</strong>
              <button className="btn btn-ghost" style={{ padding: 6 }} onClick={() => setDetailGenerique(null)}><X size={18} /></button>
            </div>
            <table className="tbl" style={{ width: "100%" }}>
              <tbody>
                <tr><td className="muted" style={{ width: "42%" }}>Nom / Prénom</td><td><strong>{[detailGenerique.prenom, detailGenerique.nom].filter(Boolean).join(" ") || "—"}</strong></td></tr>
                <tr><td className="muted">Téléphone</td><td>{detailGenerique.telephone}</td></tr>
                <tr><td className="muted">Partenaire</td><td>{detailGenerique.partenaireResponsable || detailGenerique.partenaireNom}</td></tr>
                <tr><td className="muted">Prime</td><td><strong>{fcfa(detailGenerique.montantPrime)}</strong></td></tr>
                <tr><td className="muted">Paiement Wave</td><td>{waveBadge(detailGenerique.statut)}</td></tr>
                <tr><td className="muted">Date de souscription</td><td>{fmtDate(detailGenerique.createdAt)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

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
                <tr><td className="muted" style={{ width: "42%" }}>Nom / Prénom</td><td><strong>{detailFor.prenom} {detailFor.nom}</strong></td></tr>
                <tr><td className="muted">Téléphone</td><td>{detailFor.telephone}</td></tr>
                <tr><td className="muted">Date de naissance</td><td>{detailFor.dateNaissance ? fmtDate(detailFor.dateNaissance) : "—"}</td></tr>
                <tr><td className="muted">Partenaire</td><td>{detailFor.partenaireResponsable || detailFor.partenaireNom}</td></tr>
                <tr><td className="muted">Prime</td><td><strong>{fcfa(detailFor.montantPrime)}</strong></td></tr>
                <tr><td className="muted">Capital garanti</td><td>{fcfa(detailFor.capitalGaranti)}</td></tr>
                <tr><td className="muted">Paiement Wave</td><td>{waveBadge(detailFor.waveStatut)}</td></tr>
                <tr><td className="muted">Date de souscription</td><td>{fmtDate(detailFor.createdAt)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </>
  );
}
