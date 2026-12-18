import { useState } from "react";
import { Link } from "react-router-dom";
import { Store, ShieldCheck, Wallet, ArrowUpRight, TrendingUp, Receipt, FileText, HeartPulse, Coins, Trophy, AlertTriangle, Calculator, Percent } from "lucide-react";
import { BadgeAssurance, OptionsAssurances, type SousBrancheAssurance } from "../../components/BadgeAssurance";
import {
  PageHeader,
  StatCard,
  Card,
  Loader,
  ErrorBox,
  fcfa,
  statutIncendieBadge,
  waveBadge,
  nb,
} from "../../components/ui";
import { useFetch } from "../../useFetch";
import type { CatalogueProduitBranche, SouscriptionBranche } from "../../types";

interface AccidentsOverview {
  partenaires: number;
  produits: { produit: string; libelle: string; confirmes: number; enAttente: number }[];
}

interface Overview {
  partenairesTotal: number;
  partenairesActifs: number;
  incendieTotal: number;
  accidentTotal: number;
  primesAccident: number;
  primesIncendie: number;
  chiffreAffaires: number;
  taxes: number;
  fgTotal: number;
  caIncendie: number;
  caAccident: number;
  budgetIncendie: number;
  budgetAccident: number;
  derniersAccident: {
    id: string;
    prenom: string;
    nom: string;
    telephone: string;
    partenaireNom: string;
    waveStatut: string;
    numeroPolice?: string;
  }[];
  derniersIncendie: {
    id: string;
    telephone: string;
    partenaireNom: string;
    statut: string;
  }[];
}

/** Indicateurs de sinistralité (GET /assurances-branche/sinistralite), voir services/sinistralite.ts. */
interface Sinistralite {
  global: { primes: number; sinistres: number; nombreSinistres: number; ratio: number | null };
  declares: { total: number; enCours: number; regles: number; rejetes: number };
}

/** Couleur du S/P : vert ≤ 40 %, orange ≤ 70 %, rouge au-delà (mêmes seuils que la page Sinistres). */
function couleurSP(r: number | null): { color: string; bg: string } {
  if (r === null) return { color: "#64748b", bg: "#f1f5f9" };
  if (r > 0.7) return { color: "#b91c1c", bg: "#fdecec" };
  if (r > 0.4) return { color: "#b45309", bg: "#fdf3e3" };
  return { color: "#15803d", bg: "#e8f6ec" };
}

export default function AdminDashboard() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const params = new URLSearchParams();
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  const qs = params.toString();
  const { data, loading, error } = useFetch<Overview>(
    `/stats/overview${qs ? `?${qs}` : ""}`
  );
  // Produits de la sous-branche "Assurances Accidents" (refonte, modèle
  // générique) — comptés séparément de data.accidentTotal (ancien modèle).
  const { data: accidents } = useFetch<AccidentsOverview>("/assurances-accidents/overview");
  // Total des souscriptions confirmées du modèle générique (RelaxMoto/Auto,
  // RelaxAccidents Frais Médicaux/générale, RelaxVoyage, SecurHome+, SecurPro
  // Dommages) — sans quoi les partenaires vendant uniquement ces produits
  // (notamment ceux au QR unique) n'étaient comptés nulle part sur ce tableau
  // de bord, qui ne portait jusqu'ici que sur les deux modèles historiques.
  // Agrégat (COUNT côté serveur) plutôt qu'un rapatriement de toutes les
  // lignes pour n'en garder que la longueur.
  const { data: generiqueAgregat } = useFetch<{ nombre: number; montant: number }>(
    "/assurances-branche/souscriptions/agregat?statut=confirme&generiqueSeul=1"
  );
  const generiqueConfirmesTotal = generiqueAgregat?.nombre ?? 0;

  // Filtres "type d'assurance" / "type de produit" des dernières souscriptions
  // (vue unifiée tous produits, modèle générique + historiques Incendie/Accident).
  const [sousBrancheFiltre, setSousBrancheFiltre] = useState<"" | SousBrancheAssurance>("");
  const [produitFiltre, setProduitFiltre] = useState("");
  const { data: catalogue } = useFetch<CatalogueProduitBranche[]>("/assurances-branche/catalogue");

  // Production (nombre de souscriptions confirmées + chiffre d'affaires) par
  // produit — filtre indépendant de celui des "Dernières souscriptions"
  // ci-dessous, et respecte la même période (from/to) que le reste du
  // tableau de bord. "" = tous produits confondus. Agrégat (COUNT/SUM côté
  // serveur) plutôt qu'un rapatriement de toutes les lignes correspondantes
  // (potentiellement l'historique complet quand aucun filtre n'est posé).
  const [produitProduction, setProduitProduction] = useState("");
  const productionParams = new URLSearchParams();
  productionParams.set("statut", "confirme");
  if (produitProduction) productionParams.set("produit", produitProduction);
  if (from) productionParams.set("from", from);
  if (to) productionParams.set("to", to);
  const { data: production, loading: productionLoading } = useFetch<{ nombre: number; montant: number }>(
    `/assurances-branche/souscriptions/agregat?${productionParams.toString()}`
  );
  const productionNombre = production?.nombre ?? 0;
  const productionCa = production?.montant ?? 0;
  // Produit le plus vendu : classement (nombre de souscriptions confirmées, puis chiffre d'affaires)
  // sur la même période, TOUS produits confondus — indépendant du sélecteur de produit ci-dessus,
  // qui ne filtre que les deux autres cartes.
  const classementParams = new URLSearchParams();
  if (from) classementParams.set("from", from);
  if (to) classementParams.set("to", to);
  const classementQs = classementParams.toString();
  const { data: classement } = useFetch<{ code: string; libelle: string; nombre: number; montant: number }[]>(
    `/assurances-branche/souscriptions/classement-produits${classementQs ? `?${classementQs}` : ""}`
  );
  const produitLePlusVendu = classement?.[0] ?? null;
  const produitProductionLabel =
    (catalogue ?? []).find((p) => p.code === produitProduction)?.libelle || "Tous produits";

  // Sinistralité — même période (from/to) que le reste du tableau de bord.
  const { data: sinistralite, loading: sinistraliteLoading } = useFetch<Sinistralite>(
    `/assurances-branche/sinistralite${classementQs ? `?${classementQs}` : ""}`
  );
  const sinistresRegles = sinistralite?.global.nombreSinistres ?? 0;
  const coutMoyen = sinistresRegles > 0 ? Math.round((sinistralite?.global.sinistres ?? 0) / sinistresRegles) : null;
  const ratioSP = sinistralite?.global.ratio ?? null;

  const recentParams = new URLSearchParams();
  // Seules les souscriptions confirmées apparaissent ici — celles en attente
  // de paiement se retrouvent sur la page dédiée "Paiement en attente".
  recentParams.set("statut", "confirme");
  if (sousBrancheFiltre) recentParams.set("sousBranche", sousBrancheFiltre);
  if (produitFiltre) recentParams.set("produit", produitFiltre);
  if (from) recentParams.set("from", from);
  if (to) recentParams.set("to", to);
  recentParams.set("limit", "10");
  const { data: recents } = useFetch<SouscriptionBranche[]>(
    `/assurances-branche/souscriptions?${recentParams.toString()}`
  );

  const periodeLabel =
    from || to
      ? `Période : ${from || "début"} → ${to || "aujourd'hui"}`
      : "Toutes périodes";

  return (
    <>
      <PageHeader
        title="Tableau de bord"
        subtitle="Vue d'ensemble de l'activité du réseau SIM Assurances."
      />

      {/* Filtres de période */}
      <Card title="Filtrer par période" style={{ marginTop: 24 }}>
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
            <button
              className="btn btn-ghost"
              onClick={() => { setFrom(""); setTo(""); }}
            >
              Réinitialiser
            </button>
          )}
          <span className="muted" style={{ fontSize: 13, marginLeft: "auto" }}>
            {periodeLabel}
          </span>
        </div>
      </Card>

      {/* Production par produit — même période que ci-dessus */}
      <Card
        title="Production par produit"
        style={{ marginTop: 16 }}
        extra={
          <select
            className="select"
            style={{ width: 260, height: 40 }}
            value={produitProduction}
            onChange={(e) => setProduitProduction(e.target.value)}
          >
            <option value="">Tous produits</option>
            {(catalogue ?? []).map((p) => (
              <option key={p.code} value={p.code}>{p.libelle}</option>
            ))}
          </select>
        }
      >
        {productionLoading ? (
          <Loader />
        ) : (
          <div className="stat-grid stat-grid-compact" style={{ "--stat-cols": 3 } as React.CSSProperties}>
            <StatCard
              icon={<HeartPulse size={20} />}
              label={`Souscriptions confirmées — ${produitProductionLabel}`}
              value={nb(productionNombre)}
              color="#15803d"
              bg="#e8f6ec"
            />
            <StatCard
              icon={<TrendingUp size={20} />}
              label={`Chiffre d'affaires — ${produitProductionLabel}`}
              value={fcfa(productionCa)}
            />
            <StatCard
              icon={<Trophy size={20} />}
              label="Produit le plus vendu"
              value={produitLePlusVendu ? produitLePlusVendu.libelle : "—"}
              trend={
                produitLePlusVendu
                  ? `${nb(produitLePlusVendu.nombre)} souscription${produitLePlusVendu.nombre > 1 ? "s" : ""} · ${fcfa(produitLePlusVendu.montant)}`
                  : "Aucune souscription confirmée sur la période"
              }
              color="#b45309"
              bg="#fdf3e3"
            />
          </div>
        )}
      </Card>

      {/* Sinistralité — même période que ci-dessus */}
      <Card
        title="Sinistralité"
        style={{ marginTop: 16 }}
        extra={
          <Link className="muted" to="/admin/sinistres" style={{ fontSize: 13 }}>
            Voir les sinistres <ArrowUpRight size={13} style={{ verticalAlign: -2 }} />
          </Link>
        }
      >
        {sinistraliteLoading && !sinistralite ? (
          <Loader />
        ) : sinistralite ? (
          <>
            <div className="stat-grid stat-grid-compact" style={{ "--stat-cols": 4 } as React.CSSProperties}>
              <StatCard
                icon={<AlertTriangle size={20} />}
                label="Nombre de sinistres"
                value={nb(sinistralite.declares.total)}
                trend={`dont ${nb(sinistralite.declares.regles)} réglé${sinistralite.declares.regles > 1 ? "s" : ""} · ${nb(sinistralite.declares.enCours)} en cours`}
                color="#b91c1c"
                bg="#fdecec"
              />
              <StatCard
                icon={<Wallet size={20} />}
                label="Coût total des sinistres"
                value={fcfa(sinistralite.global.sinistres)}
                trend={`${nb(sinistresRegles)} sinistre${sinistresRegles > 1 ? "s" : ""} réglé${sinistresRegles > 1 ? "s" : ""}`}
                color="#b45309"
                bg="#fdf3e3"
              />
              <StatCard
                icon={<Calculator size={20} />}
                label="Coût moyen d'un sinistre"
                value={coutMoyen === null ? "—" : fcfa(coutMoyen)}
                trend="Coût total ÷ sinistres réglés"
                color="#7c3aed"
                bg="#f3eefe"
              />
              <StatCard
                icon={<Percent size={20} />}
                label="Ratio S/P"
                value={ratioSP === null ? "—" : `${(ratioSP * 100).toFixed(1)} %`}
                trend={`Sinistres ÷ primes encaissées (${fcfa(sinistralite.global.primes)})`}
                {...couleurSP(ratioSP)}
              />
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>
              Nombre de sinistres : déclarations dont la survenance tombe dans la période, rejetées exclues. Coût, coût moyen et S/P :
              sinistres réglés dans la période (montant saisi sur la page Sinistres), rapportés aux primes encaissées sur la même période.
            </div>
          </>
        ) : null}
      </Card>

      {loading && <Loader />}
      {error && <ErrorBox message={error} />}
      {data && (
        <>
          <div className="stat-grid stat-grid-7" style={{ marginTop: 24, "--stat-cols": 6 } as React.CSSProperties}>
            <StatCard
              icon={<TrendingUp size={20} />}
              label="Chiffre d'affaires"
              value={fcfa(data.chiffreAffaires)}
            />
            <StatCard
              icon={<Receipt size={20} />}
              label="Taxes"
              value={fcfa(data.taxes)}
              color="#7c3aed"
              bg="#f3eefe"
            />
            <StatCard
              icon={<FileText size={20} />}
              label="Primes Dommages TTC"
              value={fcfa(data.primesIncendie)}
              color="#b45309"
              bg="#fdf3e3"
            />
            <StatCard
              icon={<Wallet size={20} />}
              label="Primes Accidents TTC"
              value={fcfa(data.primesAccident)}
              color="#15803d"
              bg="#e8f6ec"
            />
            <StatCard
              icon={<Store size={20} />}
              label="Partenaires actifs"
              value={`${nb(data.partenairesActifs)}/${nb(data.partenairesTotal)}`}
            />
            <StatCard
              icon={<ShieldCheck size={20} />}
              label="Souscr. Accidents"
              value={nb(data.accidentTotal)}
              color="#15803d"
              bg="#e8f6ec"
            />
          </div>

          <div className="stat-grid stat-grid-compact" style={{ marginTop: 16, "--stat-cols": 2 } as React.CSSProperties}>
            <StatCard
              icon={<HeartPulse size={20} />}
              label="Souscriptions Assurances Accidents, Dommages et Santé"
              value={nb(data.accidentTotal + data.incendieTotal + generiqueConfirmesTotal)}
              trend="Toutes confirmées, Accidents + Dommages + Santé"
              color="#15803d"
              bg="#e8f6ec"
            />
            <StatCard
              icon={<Coins size={20} />}
              label="Accessoires"
              value={fcfa(data.fgTotal)}
              color="#7c3aed"
              bg="#f3eefe"
            />
          </div>
          {accidents && (
            <Link className="muted" to="/admin/clients-accidents" style={{ fontSize: 12, display: "inline-block", marginTop: 6 }}>
              Voir le détail par produit <ArrowUpRight size={12} style={{ verticalAlign: -2 }} />
            </Link>
          )}

          <Card
            title="Dernières souscriptions"
            style={{ marginTop: 24 }}
            extra={
              <div style={{ display: "flex", gap: 10 }}>
                <select
                  className="select"
                  style={{ width: 180, height: 40 }}
                  value={sousBrancheFiltre}
                  onChange={(e) => {
                    setSousBrancheFiltre(e.target.value as "" | SousBrancheAssurance);
                    setProduitFiltre("");
                  }}
                >
                  <option value="">Toutes les Assurances</option>
                  <OptionsAssurances />
                </select>
                <select
                  className="select"
                  style={{ width: 220, height: 40 }}
                  value={produitFiltre}
                  onChange={(e) => setProduitFiltre(e.target.value)}
                >
                  <option value="">Tous produits</option>
                  {(catalogue ?? [])
                    .filter((p) => !sousBrancheFiltre || p.sousBranche === sousBrancheFiltre)
                    .map((p) => (
                      <option key={p.code} value={p.code}>{p.libelle}</option>
                    ))}
                </select>
              </div>
            }
            noBody
          >
            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Produit</th>
                    <th>Client</th>
                    <th>Partenaire</th>
                    <th>Prime</th>
                    <th>Statut</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {(recents ?? []).map((r) => (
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
                      <td>{r.produit === "incendie_historique" ? statutIncendieBadge(r.statut) : waveBadge(r.statut)}</td>
                      <td className="muted">{new Date(r.createdAt).toLocaleDateString("fr-FR")}</td>
                    </tr>
                  ))}
                  {(recents ?? []).length === 0 && (
                    <tr>
                      <td colSpan={6}>
                        <div className="empty">Aucune souscription.</div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </>
  );
}
