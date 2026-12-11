import { useState } from "react";
import { Check, RotateCcw, Paperclip } from "lucide-react";
import { Card, Loader, ErrorBox, fmtDate } from "../../components/ui";
import { useFetch } from "../../useFetch";
import { api, downloadCsv } from "../../api";

// Assurance Santé de groupe (2026-12-11) : demandes des entreprises, associations et groupements,
// déposées depuis /sante/entreprise. Pas de prime ni de paiement : l'admin recontacte l'entité,
// puis marque la demande « traitée ». Routes : backend/src/routes/assurancesSante.ts (/groupes).

type Statut = "nouvelle" | "traitee";

interface DemandeGroupe {
  id: string;
  createdAt: string;
  typeEntiteLibelle: string;
  nomEntite: string;
  domaineActivite: string;
  tauxPriseEnCharge: number;
  dejaAssuree: boolean;
  assureurPrecedent: string | null;
  statistiquesAnterieures: string | null;
  email: string;
  telephone: string;
  nombreFamilles: number;
  nombreSolos: number;
  partenaire: string | null;
  traiteeLe: string | null;
  fichiers: { index: number; categorie: "statistiques" | "questionnaire"; nom: string; type: string }[];
}

interface Reponse {
  demandes: DemandeGroupe[];
  compteurs: Record<Statut, number>;
}

const ONGLETS: { statut: Statut; libelle: string; vide: string }[] = [
  { statut: "nouvelle", libelle: "À traiter", vide: "Aucune demande d'entité à traiter." },
  { statut: "traitee", libelle: "Traitées", vide: "Aucune demande d'entité traitée." },
];

export default function DemandesSanteGroupe({ notify }: { notify: (m: string) => void }) {
  const [statut, setStatut] = useState<Statut>("nouvelle");
  const { data, loading, error, reload } = useFetch<Reponse>(`/assurances-sante/groupes?statut=${statut}`);
  const [enCours, setEnCours] = useState("");

  async function changerStatut(d: DemandeGroupe, nouveau: Statut) {
    const question =
      nouveau === "traitee"
        ? `Marquer la demande de ${d.nomEntite} comme traitée (entité recontactée) ?`
        : `Remettre la demande de ${d.nomEntite} dans « À traiter » ?`;
    if (!confirm(question)) return;
    setEnCours(d.id);
    try {
      await api.post(`/assurances-sante/groupes/${d.id}/statut`, { statut: nouveau });
      notify(nouveau === "traitee" ? "Demande marquée traitée ✓" : "Demande remise à traiter ✓");
      reload();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setEnCours("");
    }
  }

  const onglet = ONGLETS.find((o) => o.statut === statut)!;

  return (
    <>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "0 0 16px" }}>
        {ONGLETS.map((o) => (
          <button key={o.statut} className={statut === o.statut ? "btn btn-primary" : "btn btn-ghost"} onClick={() => setStatut(o.statut)}>
            {o.libelle}
            {data && <span style={{ marginLeft: 8, opacity: 0.8 }}>({data.compteurs[o.statut]})</span>}
          </button>
        ))}
      </div>

      <Card title={`Entités — ${onglet.libelle}`} noBody>
        {loading && <Loader />}
        {error && (
          <div style={{ padding: 20 }}>
            <ErrorBox message={error} />
          </div>
        )}
        {data && (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Demande du</th>
                  <th>Entité</th>
                  <th>Formule</th>
                  <th>Effectif</th>
                  <th>Couverture antérieure</th>
                  <th>Contact</th>
                  <th>Fichiers</th>
                  <th>Partenaire</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.demandes.map((d) => (
                  <tr key={d.id}>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {fmtDate(d.createdAt)}
                      {d.traiteeLe && <div style={{ fontSize: 12, color: "var(--text-muted)" }}>traitée le {fmtDate(d.traiteeLe)}</div>}
                    </td>
                    <td>
                      <div style={{ fontWeight: 700 }}>{d.nomEntite}</div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        {d.typeEntiteLibelle} · {d.domaineActivite}
                      </div>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>{d.tauxPriseEnCharge} %</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {d.nombreFamilles} famille(s)
                      <br />
                      {d.nombreSolos} solo(s)
                    </td>
                    <td style={{ maxWidth: 280 }}>
                      {d.dejaAssuree ? (
                        <>
                          <div style={{ fontWeight: 600 }}>Oui{d.assureurPrecedent ? ` — ${d.assureurPrecedent}` : ""}</div>
                          {d.statistiquesAnterieures && (
                            <div style={{ fontSize: 12, whiteSpace: "pre-wrap", color: "var(--text-muted)" }}>{d.statistiquesAnterieures}</div>
                          )}
                        </>
                      ) : (
                        "Non"
                      )}
                    </td>
                    <td>
                      <div>{d.telephone}</div>
                      <div style={{ fontSize: 12 }}>
                        <a href={`mailto:${d.email}`}>{d.email}</a>
                      </div>
                    </td>
                    <td>
                      {d.fichiers.length === 0
                        ? "—"
                        : d.fichiers.map((f) => (
                            <button
                              key={f.index}
                              className="btn btn-ghost btn-sm"
                              style={{ display: "flex", gap: 4, alignItems: "center", marginBottom: 4 }}
                              title={f.categorie === "statistiques" ? "Statistiques de la couverture antérieure" : "Questionnaire santé rempli"}
                              onClick={() => downloadCsv(`/assurances-sante/groupes/${d.id}/fichiers/${f.index}`, f.nom).catch((e) => alert((e as Error).message))}
                            >
                              <Paperclip size={13} />
                              {f.categorie === "statistiques" ? "Stats" : "Questionnaire"} · {f.nom.length > 24 ? `${f.nom.slice(0, 22)}…` : f.nom}
                            </button>
                          ))}
                    </td>
                    <td>{d.partenaire ?? "—"}</td>
                    <td>
                      {statut === "nouvelle" ? (
                        <button className="btn btn-primary btn-sm" disabled={enCours === d.id} onClick={() => changerStatut(d, "traitee")}>
                          <Check size={14} /> Traitée
                        </button>
                      ) : (
                        <button className="btn btn-ghost btn-sm" disabled={enCours === d.id} onClick={() => changerStatut(d, "nouvelle")}>
                          <RotateCcw size={14} /> À traiter
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {data.demandes.length === 0 && (
                  <tr>
                    <td colSpan={9}>
                      <div className="empty">{onglet.vide}</div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
