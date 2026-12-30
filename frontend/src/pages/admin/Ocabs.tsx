import { useState, type CSSProperties } from "react";
import { Car, Bike, Users, Wallet, HandCoins, Download, Search, X, FileText, CalendarCheck } from "lucide-react";
import { PageHeader, Card, StatCard, Badge, Loader, ErrorBox, fmtDate, nb, fcfa } from "../../components/ui";
import { useFetch } from "../../useFetch";
import { api, downloadCsv } from "../../api";
import { useAuth } from "../../auth";
import { exportExcel } from "../../xlsx";

/*
 * Page « O'CABS » (2026-12-30) — suivi des adhésions vendues par l'API O'CABS (packs Chauffeur et
 * Livreur à prime journalière). Résumé du mois (primes prélevées, commission O'CABS, montant à
 * reverser à SIM), liste des adhérents avec leur couverture, détail jour par jour et relevé mensuel
 * exportable en Excel (base du reversement). Données : /ocabs-admin (backend/src/routes/ocabsAdmin.ts).
 * Réservée au super-administrateur (global ou de la branche Incendie/Accident).
 */

interface TotauxPack {
  code: string;
  libelle: string;
  tauxCommission: number;
  primeJour: number;
  joursPreleves: number;
  joursEchec: number;
  primes: number;
  commission: number;
  aReverser: number;
  adherentsPayants: number;
}
interface Resume {
  mois: string;
  adherents: { actifs: number; actifsParPack: Record<string, number>; nouveauxDuMois: number; resilies: number; couvertsAujourdhui: number };
  packs: TotauxPack[];
  total: Omit<TotauxPack, "code" | "libelle" | "tauxCommission" | "primeJour">;
}
interface LigneAdhesion {
  id: string;
  numeroContrat: string;
  pack: string;
  packCode: string;
  nom: string;
  prenom: string;
  telephone: string;
  identifiantOcabs: string | null;
  immatriculation: string | null;
  statut: "actif" | "resilie" | string;
  dateEffet: string;
  joursCouverts: number;
  joursEchec: number;
  dernierJourCouvert: string | null;
  couvertAujourdhui: boolean;
  primesCumulees: number;
  commissionCumulee: number;
}
interface DetailAdhesion {
  id: string;
  numeroContrat: string;
  pack: string;
  nom: string;
  prenom: string;
  telephone: string;
  dateNaissance: string | null;
  statut: string;
  dateEffet: string;
  ocabs: {
    identifiantOcabs: string;
    immatriculation?: string | null;
    consentement: { referenceVerification: string; horodatage: string; versionConditions?: string | null };
    resiliation?: { date: string; motif: string | null } | null;
  } | null;
  beneficiaire: { nom: string; telephone: string } | null;
  primesCumulees: number;
  commissionCumulee: number;
  aReverserCumule: number;
  jours: { jour: string; statut: "preleve" | "echec"; montant: number; reference: string | null; motifEchec: string | null }[];
  sinistres: { id: string; numeroSinistre: string; typeEvenement: string; dateSurvenance: string; statut: string; piecesManquantes: string[] }[];
}
interface LigneReleve {
  jour: string;
  numeroContrat: string;
  pack: string;
  adherent: string;
  telephone: string;
  identifiantOcabs: string | null;
  statut: string;
  montant: number;
  commission: number;
  aReverser: number;
  reference: string | null;
  motifEchec: string | null;
}

const moisCourant = () => new Date().toISOString().slice(0, 7);
const fcfaDecimal = (n: number) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} FCFA`;
const jourFr = (j: string) => new Date(`${j}T00:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "UTC" });
const iconePack = (code: string) => (code === "ocabs_pack_livreur" ? <Bike size={18} /> : <Car size={18} />);
const LIBELLES_EVENEMENT: Record<string, string> = {
  accident_corporel: "Accident corporel",
  hospitalisation: "Hospitalisation",
  deces: "Décès",
  invalidite: "Invalidité",
  dommage_moto: "Dommage à la moto",
  autre: "Autre",
};

const LIBELLES_STATUT_SINISTRE: Record<string, string> = { declare: "Déclaré", en_cours: "En cours", traite: "Accepté", rejete: "Refusé" };

const ligne: CSSProperties = { display: "flex", justifyContent: "space-between", gap: 12, padding: "7px 0", borderBottom: "1px solid var(--border)", fontSize: 13.5 };
const etiquette: CSSProperties = { color: "var(--text-muted)" };

function DetailAdherent({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, loading, error } = useFetch<DetailAdhesion>(`/ocabs-admin/adhesions/${id}`);
  const [telechargement, setTelechargement] = useState("");

  async function attestation() {
    if (!data) return;
    setTelechargement("");
    try {
      await downloadCsv(`/ocabs-admin/adhesions/${data.id}/attestation`, `attestation-${data.numeroContrat}.pdf`);
    } catch (e) {
      setTelechargement((e as Error).message);
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Détail de l'adhésion" onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(10,20,50,.45)", display: "grid", placeItems: "center", zIndex: 60, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} className="card" style={{ width: "min(720px, 100%)", maxHeight: "90vh", overflowY: "auto", padding: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>{data ? `${data.prenom} ${data.nom}` : "Adhésion"}</h3>
          <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Fermer"><X size={18} /></button>
        </div>
        {loading && <Loader />}
        {error && <ErrorBox message={error} />}
        {data && (
          <>
            <div style={ligne}><span style={etiquette}>Contrat</span><span style={{ fontWeight: 600 }}>{data.numeroContrat}</span></div>
            <div style={ligne}><span style={etiquette}>Pack</span><span>{data.pack} · {data.statut === "resilie" ? <Badge kind="neutral">Résiliée</Badge> : <Badge kind="success">Active</Badge>}</span></div>
            <div style={ligne}><span style={etiquette}>Identifiant O'CABS</span><span>{data.ocabs?.identifiantOcabs ?? "—"}</span></div>
            <div style={ligne}><span style={etiquette}>Téléphone</span><span>{data.telephone}</span></div>
            {data.ocabs?.immatriculation && <div style={ligne}><span style={etiquette}>Immatriculation</span><span>{data.ocabs.immatriculation}</span></div>}
            <div style={ligne}><span style={etiquette}>Prise d'effet</span><span>{fmtDate(data.dateEffet)}</span></div>
            {data.ocabs?.resiliation && <div style={ligne}><span style={etiquette}>Résiliée le</span><span>{fmtDate(data.ocabs.resiliation.date)}{data.ocabs.resiliation.motif ? ` — ${data.ocabs.resiliation.motif}` : ""}</span></div>}
            <div style={ligne}><span style={etiquette}>Bénéficiaire (décès)</span><span>{data.beneficiaire ? `${data.beneficiaire.nom} — ${data.beneficiaire.telephone}` : "—"}</span></div>
            <div style={ligne}><span style={etiquette}>Consentement (code SMS O'CABS)</span><span>{data.ocabs ? `${fmtDate(data.ocabs.consentement.horodatage)} · réf. ${data.ocabs.consentement.referenceVerification}` : "—"}</span></div>
            <div style={ligne}><span style={etiquette}>Primes prélevées</span><span style={{ fontWeight: 600 }}>{fcfa(data.primesCumulees)}</span></div>
            <div style={ligne}><span style={etiquette}>Commission O'CABS</span><span>{fcfaDecimal(data.commissionCumulee)}</span></div>
            <div style={ligne}><span style={etiquette}>À reverser à SIM</span><span>{fcfa(data.aReverserCumule)}</span></div>

            <div style={{ display: "flex", gap: 8, margin: "14px 0" }}>
              <button type="button" className="btn btn-ghost" onClick={attestation}><FileText size={16} /> Attestation PDF</button>
            </div>
            {telechargement && <ErrorBox message={telechargement} />}

            <h4 style={{ margin: "16px 0 8px" }}>90 derniers jours</h4>
            {data.jours.length === 0 ? (
              <p className="muted" style={{ fontSize: 13 }}>Aucune prime déclarée : l'adhérent n'est encore couvert aucun jour.</p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="table">
                  <thead><tr><th>Jour</th><th>Statut</th><th style={{ textAlign: "right" }}>Montant</th><th>Référence / motif</th></tr></thead>
                  <tbody>
                    {data.jours.map((j) => (
                      <tr key={j.jour}>
                        <td>{jourFr(j.jour)}</td>
                        <td>{j.statut === "preleve" ? <Badge kind="success">Couvert</Badge> : <Badge kind="danger">Non prélevé</Badge>}</td>
                        <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{j.statut === "preleve" ? fcfa(j.montant) : "—"}</td>
                        <td className="muted">{j.statut === "preleve" ? j.reference ?? "" : j.motifEchec ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h4 style={{ margin: "16px 0 8px" }}>Sinistres</h4>
            {data.sinistres.length === 0 ? (
              <p className="muted" style={{ fontSize: 13 }}>Aucun sinistre déclaré.</p>
            ) : (
              data.sinistres.map((s) => (
                <div key={s.id} style={ligne}>
                  <span>{s.numeroSinistre} · {LIBELLES_EVENEMENT[s.typeEvenement] ?? s.typeEvenement} · {fmtDate(s.dateSurvenance)}</span>
                  <span>{LIBELLES_STATUT_SINISTRE[s.statut] ?? s.statut}{s.piecesManquantes.length ? ` · ${s.piecesManquantes.length} pièce(s) manquante(s)` : ""}</span>
                </div>
              ))
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function Ocabs() {
  const { user } = useAuth();
  const [mois, setMois] = useState(moisCourant());
  const [q, setQ] = useState("");
  const [recherche, setRecherche] = useState("");
  const [statut, setStatut] = useState<"" | "actif" | "resilie">("");
  const [pack, setPack] = useState("");
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<string | null>(null);
  const [export_, setExport] = useState<{ enCours: boolean; erreur: string }>({ enCours: false, erreur: "" });

  const autorise = user?.role === "SUPER_ADMIN" || (user?.role === "BRANCH_SUPER_ADMIN" && !!user.branches?.includes("INCENDIE_ACCIDENT"));
  const resume = useFetch<Resume>(autorise ? `/ocabs-admin/resume?mois=${mois}` : null);
  const params = new URLSearchParams({ page: String(page) });
  if (recherche) params.set("q", recherche);
  if (statut) params.set("statut", statut);
  if (pack) params.set("pack", pack);
  const liste = useFetch<{ total: number; page: number; parPage: number; adhesions: LigneAdhesion[] }>(autorise ? `/ocabs-admin/adhesions?${params}` : null);

  if (!autorise) {
    return (
      <>
        <PageHeader title="O'CABS" />
        <Card><p style={{ margin: 0 }}>Cette page est réservée au Super Administrateur.</p></Card>
      </>
    );
  }

  async function exporterReleve() {
    setExport({ enCours: true, erreur: "" });
    try {
      const r = await api.get<{ mois: string; lignes: LigneReleve[] }>(`/ocabs-admin/releve?mois=${mois}`);
      if (r.lignes.length === 0) {
        setExport({ enCours: false, erreur: "Aucune prime déclarée sur ce mois : rien à exporter." });
        return;
      }
      await exportExcel(
        r.lignes.map((l) => ({
          Jour: jourFr(l.jour),
          "N° de contrat": l.numeroContrat,
          Pack: l.pack,
          Adhérent: l.adherent,
          Téléphone: l.telephone,
          "Identifiant O'CABS": l.identifiantOcabs ?? "",
          Statut: l.statut === "preleve" ? "Prélevé (couvert)" : "Non prélevé (non couvert)",
          "Prime TTC (FCFA)": l.montant,
          "Commission O'CABS (FCFA)": l.commission,
          "À reverser à SIM (FCFA)": l.aReverser,
          "Référence O'CABS": l.reference ?? "",
          "Motif d'échec": l.motifEchec ?? "",
        })),
        `releve-ocabs-${r.mois}`,
        `Relevé ${r.mois}`
      );
      setExport({ enCours: false, erreur: "" });
    } catch (e) {
      setExport({ enCours: false, erreur: (e as Error).message });
    }
  }

  const r = resume.data;
  const totalPages = liste.data ? Math.max(1, Math.ceil(liste.data.total / liste.data.parPage)) : 1;

  return (
    <>
      <PageHeader
        title="O'CABS"
        subtitle="Packs Chauffeur et Livreur à prime journalière : adhérents, primes prélevées et commissions."
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input type="month" className="input" style={{ width: 170 }} value={mois} max={moisCourant()} onChange={(e) => e.target.value && setMois(e.target.value)} aria-label="Mois" />
            <button type="button" className="btn btn-primary" onClick={exporterReleve} disabled={export_.enCours}>
              <Download size={16} /> {export_.enCours ? "Export…" : "Relevé du mois (Excel)"}
            </button>
          </div>
        }
      />
      {export_.erreur && <ErrorBox message={export_.erreur} />}
      {resume.error && <ErrorBox message={resume.error} />}
      {resume.loading && !r && <Loader />}

      {r && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 14, marginBottom: 18 }}>
            <StatCard icon={<Users size={20} />} label="Adhérents actifs" value={nb(r.adherents.actifs)} trend={`${nb(r.adherents.couvertsAujourdhui)} couverts aujourd'hui`} />
            <StatCard icon={<Wallet size={20} />} label="Primes prélevées du mois" value={fcfa(r.total.primes)} trend={`${nb(r.total.joursPreleves)} jours payés · ${nb(r.total.joursEchec)} non prélevés`} />
            <StatCard icon={<HandCoins size={20} />} label="Commission O'CABS du mois" value={fcfaDecimal(r.total.commission)} color="var(--warning)" bg="var(--warning-50)" />
            <StatCard icon={<CalendarCheck size={20} />} label="À reverser à SIM" value={fcfaDecimal(r.total.aReverser)} color="var(--success)" bg="var(--success-50)" trend={`${nb(r.adherents.nouveauxDuMois)} nouvelles adhésions ce mois`} />
          </div>

          <Card noBody style={{ marginBottom: 18 }}>
            <div style={{ overflowX: "auto" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Pack</th>
                    <th style={{ textAlign: "right" }}>Prime / jour</th>
                    <th style={{ textAlign: "right" }}>Adhérents actifs</th>
                    <th style={{ textAlign: "right" }}>Jours payés</th>
                    <th style={{ textAlign: "right" }}>Non prélevés</th>
                    <th style={{ textAlign: "right" }}>Primes</th>
                    <th style={{ textAlign: "right" }}>Commission</th>
                    <th style={{ textAlign: "right" }}>À reverser</th>
                  </tr>
                </thead>
                <tbody style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                  {r.packs.map((p) => (
                    <tr key={p.code}>
                      <td><span style={{ display: "inline-flex", gap: 8, alignItems: "center", fontWeight: 600 }}>{iconePack(p.code)} {p.libelle}</span></td>
                      <td style={{ textAlign: "right" }}>{fcfa(p.primeJour)}</td>
                      <td style={{ textAlign: "right" }}>{nb(r.adherents.actifsParPack[p.code] ?? 0)}</td>
                      <td style={{ textAlign: "right" }}>{nb(p.joursPreleves)}</td>
                      <td style={{ textAlign: "right" }}>{nb(p.joursEchec)}</td>
                      <td style={{ textAlign: "right" }}>{fcfa(p.primes)}</td>
                      <td style={{ textAlign: "right" }}>{fcfaDecimal(p.commission)} <span className="muted" style={{ fontSize: 12 }}>({Math.round(p.tauxCommission * 100)} % HT)</span></td>
                      <td style={{ textAlign: "right", fontWeight: 600 }}>{fcfaDecimal(p.aReverser)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      <Card noBody>
        <form
          onSubmit={(e) => { e.preventDefault(); setPage(1); setRecherche(q.trim()); }}
          style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: 14, borderBottom: "1px solid var(--border)" }}
        >
          <div style={{ position: "relative", flex: "1 1 240px" }}>
            <Search size={16} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
            <input className="input" style={{ paddingLeft: 32 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, téléphone, contrat ou identifiant O'CABS" aria-label="Rechercher un adhérent" />
          </div>
          <select className="select" style={{ width: 170 }} value={pack} onChange={(e) => { setPage(1); setPack(e.target.value); }} aria-label="Pack">
            <option value="">Tous les packs</option>
            <option value="ocabs_pack_chauffeur">Pack Chauffeur</option>
            <option value="ocabs_pack_livreur">Pack Livreur</option>
          </select>
          <select className="select" style={{ width: 160 }} value={statut} onChange={(e) => { setPage(1); setStatut(e.target.value as typeof statut); }} aria-label="Statut">
            <option value="">Tous les statuts</option>
            <option value="actif">Actives</option>
            <option value="resilie">Résiliées</option>
          </select>
          <button type="submit" className="btn btn-ghost">Rechercher</button>
        </form>

        {liste.error && <div style={{ padding: 14 }}><ErrorBox message={liste.error} /></div>}
        {liste.loading && !liste.data && <Loader />}
        {liste.data && liste.data.adhesions.length === 0 && (
          <p className="muted" style={{ padding: 18, margin: 0 }}>Aucune adhésion O'CABS{recherche || pack || statut ? " pour ces critères" : " pour le moment"}.</p>
        )}
        {liste.data && liste.data.adhesions.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Adhérent</th>
                  <th>Pack</th>
                  <th>Contrat</th>
                  <th>Aujourd'hui</th>
                  <th style={{ textAlign: "right" }}>Jours couverts</th>
                  <th>Dernier jour couvert</th>
                  <th style={{ textAlign: "right" }}>Primes</th>
                  <th style={{ textAlign: "right" }}>Commission</th>
                </tr>
              </thead>
              <tbody style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                {liste.data.adhesions.map((a) => (
                  <tr key={a.id} onClick={() => setDetail(a.id)} style={{ cursor: "pointer" }}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{a.prenom} {a.nom}</div>
                      <div className="muted" style={{ fontSize: 12 }}>{a.telephone}{a.identifiantOcabs ? ` · ${a.identifiantOcabs}` : ""}</div>
                    </td>
                    <td><span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>{iconePack(a.packCode)} {a.pack}</span></td>
                    <td>{a.numeroContrat}</td>
                    <td>
                      {a.statut === "resilie" ? <Badge kind="neutral">Résiliée</Badge> : a.couvertAujourdhui ? <Badge kind="success">Couvert</Badge> : <Badge kind="warning">Non payé</Badge>}
                    </td>
                    <td style={{ textAlign: "right" }}>{nb(a.joursCouverts)}{a.joursEchec ? <span className="muted" style={{ fontSize: 12 }}> · {nb(a.joursEchec)} échec(s)</span> : null}</td>
                    <td>{a.dernierJourCouvert ? jourFr(a.dernierJourCouvert) : "—"}</td>
                    <td style={{ textAlign: "right" }}>{fcfa(a.primesCumulees)}</td>
                    <td style={{ textAlign: "right" }}>{fcfaDecimal(a.commissionCumulee)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {liste.data && totalPages > 1 && (
          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, padding: 12 }}>
            <button type="button" className="btn btn-ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Précédent</button>
            <span className="muted" style={{ fontSize: 13 }}>Page {page} / {totalPages}</span>
            <button type="button" className="btn btn-ghost" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Suivant</button>
          </div>
        )}
      </Card>

      {detail && <DetailAdherent id={detail} onClose={() => setDetail(null)} />}
    </>
  );
}
