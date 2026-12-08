import { useState } from "react";
import { Download, FileText, Eye, X, FileSpreadsheet, Trash2, CreditCard, Pencil } from "lucide-react";
import CorrectionIdentiteModal from "../../components/CorrectionIdentiteModal";
import { ASSURANCES, BadgeAssurance, type SousBrancheAssurance } from "../../components/BadgeAssurance";
import { estProduitSante } from "../../assurancesSante";
import {
  PageHeader,
  Card,
  Loader,
  ErrorBox,
  fcfa,
  fmtDate,
  EcheanceDate,
} from "../../components/ui";
import { useFetch } from "../../useFetch";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { exporterFormatSim } from "../../exportSim";
import { genererContratDepuisDonnees, type DonneesContrat } from "../../contract";
import { telechargerCarte } from "../../carte";
import PhotosClientModal from "../../components/PhotosClientModal";
import ListeFactures from "../../components/ListeFactures";

// Produits ayant une carte virtuelle de prise en charge (en plus, pour ces
// six, d'un contrat PDF distinct) — SecurHome+ et SecurPro Dommages n'en ont
// pas (assurance de biens, pas d'identité individuelle capturée), ni
// RelaxVoyage (pièce d'identité collectée, pas de selfie — 2026-09-25).
const TYPES_AVEC_CARTE = [
  "incendie",
  "accident",
  "orange_accidents_frais_medicaux",
  "relaxaccidents_fraismedicaux",
  "relaxaccidents_fraismedicaux_livreurs",
  "relaxmoto",
  "relaxauto",
  "relaxaccidents",
] as const;
type TypeCarte =
  | "incendie"
  | "accident"
  | "relaxmoto"
  | "relaxauto"
  | "relaxaccidents_fraismedicaux"
  | "relaxaccidents_fraismedicaux_livreurs"
  | "relaxaccidents"
  | "orange_accidents_frais_medicaux";

interface CatalogueEntry {
  sousBranche: SousBrancheAssurance;
  code: string;
  libelle: string;
}

interface Contrat extends DonneesContrat {
  primeHT?: number | null;
  primeTTC?: number | null;
  taxes?: number | null;
  // Deux sources pour un même libellé « Accessoires » (voir
  // routes/souscriptions.ts), exclusives l'une de l'autre : `accessoires`
  // s'ajoute à la prime nette (produits à devis calculé), tandis que `fg` est
  // déjà compris dedans (produits à tarif fixe).
  fg?: number | null;
  accessoires?: number | null;
  referenceWave?: string | null;
  // Assurances Dommages (2026-11-19) — SecurHome / SecurHome+ et SecurMoto (services/champsDommages.ts).
  refSodeci?: string | null;
  lieuHabitation?: string | null;
  plaqueImmatriculation?: string | null;
}

function produitBadge(c: Contrat, catalogue?: CatalogueEntry[] | null) {
  const entree = catalogue?.find((p) => p.code === c.type);
  const libelle = c.produitLibelle ?? entree?.libelle ?? (c.type === "accident" ? "Accidents (historique)" : c.type);
  // Hors catalogue (Incendie historique, masqué des filtres) : rangé en Dommages.
  const sousBranche = entree?.sousBranche ?? (c.type === "incendie" ? "ASSURANCES_DOMMAGES" : "ASSURANCES_ACCIDENTS");
  return (
    <BadgeAssurance sousBranche={sousBranche} taille={13}>
      {libelle}
    </BadgeAssurance>
  );
}

const genererContrat = genererContratDepuisDonnees;

/** Colonne « Capital garanti » : un produit Santé n'a pas de capital, sa garantie est un taux de prise en charge. */
function garantieContrat(c: Contrat): string {
  if (!estProduitSante(c.type)) return fcfa(c.capitalGaranti);
  return c.tauxPriseEnCharge != null ? `${c.tauxPriseEnCharge} % (prise en charge)` : "—";
}

/** Route de suppression : les deux modèles historiques gardent leurs routes dédiées, tout le reste passe par le modèle générique. */
function routeSuppression(c: Contrat): string {
  if (c.type === "incendie" || c.type === "accident") return `/souscriptions/${c.type}/${c.id}`;
  return `/assurances-branche/souscriptions/${c.id}`;
}

/** Télécharge la carte virtuelle de prise en charge déjà générée pour ce client (même rendu que côté public). */
async function voirCarte(c: Contrat) {
  try {
    await telechargerCarte(c.type as TypeCarte, c.id);
  } catch (err) {
    alert((err as Error).message);
  }
}

export default function Contrats() {
  const { user } = useAuth();
  const isSuper = user?.role === "SUPER_ADMIN" || (user?.role === "BRANCH_SUPER_ADMIN" && user.branches?.includes("INCENDIE_ACCIDENT"));
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [detail, setDetail] = useState<Contrat | null>(null);
  // Contrat dont l'admin corrige les informations du client (nom, date de
  // naissance, téléphone…) — voir components/CorrectionIdentiteModal.tsx.
  const [correction, setCorrection] = useState<Contrat | null>(null);
  const params = new URLSearchParams();
  if (type) params.set("type", type);
  if (q) params.set("q", q);
  if (from) params.set("from", from);
  if (to) params.set("to", to);

  const { data, loading, error, reload } = useFetch<Contrat[]>(
    `/souscriptions/contrats?${params.toString()}`
  );
  const { data: catalogue } = useFetch<CatalogueEntry[]>("/assurances-branche/catalogue");

  async function supprimer(c: Contrat) {
    if (
      !confirm(
        `Supprimer définitivement le contrat ${c.numeroPolice} (${c.prenom} ${c.nom}) ? Cette action est irréversible, même si la prime a été payée.`
      )
    )
      return;
    try {
      await api.del(routeSuppression(c));
      setDetail(null);
      reload();
    } catch (err) {
      alert((err as Error).message);
    }
  }

  /**
   * Nom du fichier exporté : celui du partenaire dès lors que l'export ne
   * concerne qu'un seul partenaire (cas d'une recherche filtrée sur son nom),
   * sinon un nom générique — plusieurs partenaires dans un même fichier ne
   * pouvant pas être résumés par l'un d'eux.
   */
  function nomFichierExport() {
    const partenaires = [...new Set((data ?? []).map((c) => c.partenaireResponsable || c.partenaire).filter(Boolean))];
    if (partenaires.length !== 1) return "contrats";
    return partenaires[0].replace(/[^a-zA-Z0-9-_ ]+/g, "").trim().replace(/\s+/g, "_") || "contrats";
  }

  // Format SIM Assurances (25 colonnes du modèle fourni, « NA » si la donnée
  // n'existe pas) : mêmes filtres que la liste affichée — produit, recherche,
  // fenêtre de date d'effet. Voir services/exportFormatSim.ts côté serveur.
  // Une ligne par émission : l'affaire nouvelle puis chaque renouvellement.
  async function exportXlsx() {
    try {
      await exporterFormatSim({ produit: type, q, from, to, lignes: "emissions" }, `${nomFichierExport()}.xlsx`);
    } catch (err) {
      alert((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader
        title="Contrats"
        subtitle="Polices émises, tous produits de la branche Assurances Accidents et Dommages."
        actions={
          <button className="btn btn-danger-soft" onClick={exportXlsx}>
            <FileSpreadsheet size={16} /> Export Excel
          </button>
        }
      />

      <Card title="Filtrer par date d'effet">
        <div style={{ display: "flex", gap: 16, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label">Du</label>
            <input
              className="input"
              type="date"
              value={from}
              max={to || undefined}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label">Au</label>
            <input
              className="input"
              type="date"
              value={to}
              min={from || undefined}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
          {(from || to) && (
            <button className="btn btn-ghost" onClick={() => { setFrom(""); setTo(""); }}>
              Réinitialiser
            </button>
          )}
          <span className="muted" style={{ fontSize: 13, marginLeft: "auto" }}>
            {from || to ? `Période : ${from || "début"} → ${to || "aujourd'hui"}` : "Toutes périodes"}
          </span>
        </div>
      </Card>

      <Card
        title={data ? `${data.length} contrats` : "Contrats"}
        style={{ marginTop: 24 }}
        extra={
          <div style={{ display: "flex", gap: 10 }}>
            <input
              className="select"
              style={{ width: 220, height: 40 }}
              placeholder="Rechercher (nom, police, tél.)"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <select
              className="select"
              style={{ width: 260, height: 40 }}
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              <option value="">Tous produits</option>
              {ASSURANCES.map((a) => (
                <optgroup key={a.sousBranche} label={a.libelle}>
                  {(catalogue ?? []).filter((p) => p.sousBranche === a.sousBranche).map((p) => (
                    <option key={p.code} value={p.code}>{p.libelle}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        }
        noBody
      >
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
                  <th>Produit</th>
                  <th>N° police</th>
                  <th>Assuré</th>
                  <th>Partenaire</th>
                  <th>Référence Wave</th>
                  <th>Prime</th>
                  <th>Capital garanti</th>
                  <th>Échéance</th>
                  <th style={{ width: 150 }}></th>
                </tr>
              </thead>
              <tbody>
                {data.map((c) => (
                  <tr key={`${c.type}-${c.id}`}>
                    <td>{produitBadge(c, catalogue)}</td>
                    <td>
                      <strong>{c.numeroPolice || "—"}</strong>
                    </td>
                    <td>
                      {c.prenom} {c.nom}
                      <div className="muted" style={{ fontSize: 12 }}>
                        {c.telephone}
                      </div>
                    </td>
                    <td>
                      <strong>{c.partenaire}</strong>
                      {c.identifiantIntermediaire && (
                        <div style={{ fontSize: 12, fontWeight: 700 }}>N° {c.identifiantIntermediaire}</div>
                      )}
                      {c.partenaireResponsable && (
                        <div className="muted" style={{ fontSize: 12 }}>{c.partenaireResponsable}</div>
                      )}
                      {c.partenaireLocalisation && (
                        <div className="muted" style={{ fontSize: 12 }}>{c.partenaireLocalisation}</div>
                      )}
                    </td>
                    <td className="muted">
                      {c.referenceWave ?? "—"}
                    </td>
                    <td>
                      <strong>{fcfa(c.montant)}</strong>
                    </td>
                    <td className="muted">{garantieContrat(c)}</td>
                    <td className="muted">
                      <EcheanceDate date={c.dateFin} />
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          className="btn btn-ghost"
                          style={{ padding: "7px 10px" }}
                          title="Voir les détails"
                          onClick={() => setDetail(c)}
                        >
                          <Eye size={15} />
                        </button>
                        <button
                          className="btn btn-ghost"
                          style={{ padding: "7px 10px" }}
                          title="Télécharger le contrat"
                          onClick={() => genererContrat(c)}
                        >
                          <Download size={15} /> PDF
                        </button>
                        <button
                          className="btn btn-ghost"
                          style={{ padding: "7px 10px" }}
                          title="Corriger les informations du client"
                          onClick={() => setCorrection(c)}
                        >
                          <Pencil size={15} />
                        </button>
                        {TYPES_AVEC_CARTE.includes(c.type as (typeof TYPES_AVEC_CARTE)[number]) && (
                          <button
                            className="btn btn-ghost"
                            style={{ padding: "7px 10px" }}
                            title="Voir la carte de prise en charge"
                            onClick={() => voirCarte(c)}
                          >
                            <CreditCard size={15} /> Carte
                          </button>
                        )}
                        {isSuper && (
                          <button
                            className="btn btn-ghost"
                            style={{ padding: "7px 10px" }}
                            title="Supprimer"
                            onClick={() => supprimer(c)}
                          >
                            <Trash2 size={15} color="var(--danger)" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {data.length === 0 && (
                  <tr>
                    <td colSpan={8}>
                      <div className="empty">
                        <FileText size={28} />
                        <div>Aucun contrat émis pour le moment.</div>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {detail && (
        <div
          onClick={() => setDetail(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15,27,45,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
            zIndex: 1000,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "var(--card, #fff)",
              borderRadius: 16,
              width: "100%",
              maxWidth: 520,
              maxHeight: "90vh",
              overflow: "auto",
              boxShadow: "0 24px 64px rgba(0,0,0,0.25)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "18px 22px",
                borderBottom: "1px solid var(--border)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {produitBadge(detail, catalogue)}
                <strong style={{ fontSize: 16 }}>{detail.numeroPolice || "—"}</strong>
              </div>
              <button
                className="btn btn-ghost"
                style={{ padding: "6px 8px" }}
                onClick={() => setDetail(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ padding: "20px 22px" }}>
              <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", marginBottom: 8, fontWeight: 700 }}>
                Détails de la prime
              </div>
              <div className="grid-2" style={{ gap: 12, marginBottom: 12 }}>
                <div style={{ border: "1px solid var(--border)", borderRadius: 10, padding: "12px 14px" }}>
                  <div className="muted" style={{ fontSize: 11, textTransform: "uppercase" }}>Prime nette</div>
                  <div style={{ fontWeight: 800, fontSize: 18 }}>
                    {detail.primeHT != null ? fcfa(detail.primeHT) : "—"}
                  </div>
                </div>
                <div style={{ border: "1px solid var(--border)", borderRadius: 10, padding: "12px 14px" }}>
                  <div className="muted" style={{ fontSize: 11, textTransform: "uppercase" }}>
                    Accessoires
                  </div>
                  <div style={{ fontWeight: 800, fontSize: 18 }}>
                    {detail.accessoires != null
                      ? fcfa(detail.accessoires)
                      : detail.fg != null
                      ? fcfa(detail.fg)
                      : "—"}
                  </div>
                  {detail.accessoires == null && detail.fg != null && (
                    <div className="muted" style={{ fontSize: 10.5, marginTop: 2 }}>compris dans la prime nette</div>
                  )}
                </div>
                <div style={{ border: "1px solid var(--border)", borderRadius: 10, padding: "12px 14px" }}>
                  <div className="muted" style={{ fontSize: 11, textTransform: "uppercase" }}>Taxes</div>
                  <div style={{ fontWeight: 800, fontSize: 18 }}>
                    {detail.taxes != null ? fcfa(detail.taxes) : "—"}
                  </div>
                </div>
                <div style={{ border: "1px solid var(--border)", borderRadius: 10, padding: "12px 14px" }}>
                  <div className="muted" style={{ fontSize: 11, textTransform: "uppercase" }}>Prime TTC</div>
                  <div style={{ fontWeight: 800, fontSize: 18 }}>{fcfa(detail.primeTTC ?? detail.montant)}</div>
                </div>
              </div>

              <div
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  padding: "12px 14px",
                  marginBottom: 18,
                }}
              >
                <div className="muted" style={{ fontSize: 11, textTransform: "uppercase" }}>
                  {estProduitSante(detail.type) ? "Taux de prise en charge" : "Capital garanti"}
                </div>
                <div style={{ fontWeight: 800, fontSize: 18 }}>
                  {garantieContrat(detail)}
                </div>
                {estProduitSante(detail.type) && (
                  <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>
                    {1 + (detail.personnesAssurees?.length ?? 0)} personne(s) assurée(s)
                    {(detail.personnesAssurees ?? []).length > 0 &&
                      ` : l'assuré(e) principal(e), ${(detail.personnesAssurees ?? [])
                        .map((p) => `${p.prenom} ${p.nom} (${p.lien === "conjoint" ? "conjoint(e)" : "enfant"})`)
                        .join(", ")}`}
                  </div>
                )}
              </div>

              <table className="tbl" style={{ width: "100%" }}>
                <tbody>
                  <tr>
                    <td className="muted" style={{ width: "42%" }}>Assuré(e)</td>
                    <td><strong>{detail.prenom} {detail.nom}</strong></td>
                  </tr>
                  <tr>
                    <td className="muted">Téléphone</td>
                    <td>{detail.telephone}</td>
                  </tr>
                  <tr>
                    <td className="muted">Partenaire</td>
                    <td>
                      {detail.partenaire}
                      {detail.identifiantIntermediaire && (
                        <div style={{ fontSize: 12, fontWeight: 700 }}>N° {detail.identifiantIntermediaire}</div>
                      )}
                      {detail.partenaireResponsable && (
                        <div className="muted" style={{ fontSize: 12 }}>{detail.partenaireResponsable}</div>
                      )}
                      {detail.partenaireLocalisation && (
                        <div className="muted" style={{ fontSize: 12 }}>{detail.partenaireLocalisation}</div>
                      )}
                    </td>
                  </tr>
                  {detail.refFacture && (
                    <tr>
                      <td className="muted">Réf. facture</td>
                      <td>{detail.refFacture}</td>
                    </tr>
                  )}
                  {detail.refSodeci && (
                    <tr>
                      <td className="muted">Réf. SODECI</td>
                      <td>{detail.refSodeci}</td>
                    </tr>
                  )}
                  {detail.lieuHabitation && (
                    <tr>
                      <td className="muted">Lieu d'habitation</td>
                      <td>{detail.lieuHabitation}</td>
                    </tr>
                  )}
                  {detail.plaqueImmatriculation && (
                    <tr>
                      <td className="muted">Plaque d'immatriculation</td>
                      <td>{detail.plaqueImmatriculation}</td>
                    </tr>
                  )}
                  <tr>
                    <td className="muted">Date d'effet</td>
                    <td>{detail.dateDebut ? fmtDate(detail.dateDebut) : "—"}</td>
                  </tr>
                  <tr>
                    <td className="muted">Date d'échéance</td>
                    <td><EcheanceDate date={detail.dateFin} /></td>
                  </tr>
                  <tr>
                    <td className="muted">Souscrit le</td>
                    <td>{fmtDate(detail.date)}</td>
                  </tr>
                </tbody>
              </table>

              <PhotosClientModal
                souscriptionId={detail.id}
                produitType={detail.type === "incendie" ? "incendie" : detail.type === "accident" ? "accident" : "generique"}
                referenceFichier={detail.numeroPolice}
              />

              {/* Une facture par paiement confirmé ; vide (donc masqué) pour les anciens modèles Incendie/Accident. */}
              <ListeFactures souscriptionId={detail.id} onNotify={(m) => alert(m)} />

              <button
                className="btn btn-primary btn-block"
                style={{ marginTop: 18 }}
                onClick={() => genererContrat(detail)}
              >
                <Download size={16} /> Télécharger le contrat
              </button>
              <button className="btn btn-ghost btn-block" style={{ marginTop: 10 }} onClick={() => setCorrection(detail)}>
                <Pencil size={16} /> Corriger les informations du client
              </button>
              {TYPES_AVEC_CARTE.includes(detail.type as (typeof TYPES_AVEC_CARTE)[number]) && (
                <button
                  className="btn btn-ghost btn-block"
                  style={{ marginTop: 10 }}
                  onClick={() => voirCarte(detail)}
                >
                  <CreditCard size={16} /> Voir la carte de prise en charge
                </button>
              )}
              {isSuper && (
                <button
                  className="btn btn-danger-soft btn-block"
                  style={{ marginTop: 10 }}
                  onClick={() => supprimer(detail)}
                >
                  <Trash2 size={16} /> Supprimer le contrat
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {correction && (
        <CorrectionIdentiteModal
          souscriptionId={correction.id}
          modele={correction.type === "incendie" ? "incendie" : correction.type === "accident" ? "accident" : "generique"}
          onClose={() => setCorrection(null)}
          onSaved={(message) => {
            // La fiche de détail affichait les anciennes valeurs : on la ferme
            // et on recharge la liste.
            setCorrection(null);
            setDetail(null);
            reload();
            alert(message);
          }}
        />
      )}
    </>
  );
}
