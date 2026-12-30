import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Store, ShieldCheck, Wallet, ArrowUpRight, TrendingUp, TrendingDown, Receipt, FileText, HeartPulse, Coins,
  Trophy, AlertTriangle, Calculator, Percent, CalendarRange, Layers, ShoppingBag, CalendarDays,
} from "lucide-react";
import { BadgeAssurance, type SousBrancheAssurance } from "../../components/BadgeAssurance";
import { Loader, ErrorBox, fcfa, statutIncendieBadge, waveBadge, nb } from "../../components/ui";
import { useFetch } from "../../useFetch";
import type { CatalogueProduitBranche, SouscriptionBranche } from "../../types";
import "./dashboard-cockpit.css";

/*
 * Tableau de bord admin — style « cockpit » sombre aux couleurs SIM (refonte 2026-12-30, d'après un
 * modèle fourni : cartes lumineuses, évolution sur 12 mois, classement, colonne de filtres).
 * Les chiffres sont les mêmes qu'avant (mêmes routes) ; seuls l'agencement et le style changent,
 * plus deux graphiques servis par GET /assurances-branche/tableau-de-bord/graphiques.
 */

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
}

/** Indicateurs de sinistralité (GET /assurances-branche/sinistralite), voir services/sinistralite.ts. */
interface Sinistralite {
  global: { primes: number; sinistres: number; nombreSinistres: number; ratio: number | null };
  declares: { total: number; enCours: number; regles: number; rejetes: number };
}

type Mesure = { nombre: number; montant: number };
interface PointMensuel {
  mois: string;
  accidents: Mesure;
  dommages: Mesure;
  sante: Mesure;
}
interface Graphiques {
  evolution: PointMensuel[];
  partenaires: { partenaireId: string; nom: string; nombre: number; montant: number }[];
}

const SERIES = [
  { cle: "accidents", libelle: "Accidents", couleur: "#51aee2" },
  { cle: "dommages", libelle: "Dommages", couleur: "#f5a524" },
  { cle: "sante", libelle: "Santé", couleur: "#34d399" },
] as const;

const ASSURANCES_FILTRE: { valeur: "" | SousBrancheAssurance; libelle: string; teinte: string }[] = [
  { valeur: "", libelle: "Toutes", teinte: "#51aee2" },
  { valeur: "ASSURANCES_ACCIDENTS", libelle: "Accidents", teinte: "#51aee2" },
  { valeur: "ASSURANCES_DOMMAGES", libelle: "Dommages", teinte: "#f5a524" },
  { valeur: "ASSURANCES_SANTE", libelle: "Santé", teinte: "#34d399" },
];

type Preset = "tout" | "mois" | "trimestre" | "annee" | "perso";
const PRESETS: { valeur: Exclude<Preset, "perso">; libelle: string }[] = [
  { valeur: "tout", libelle: "Toutes périodes" },
  { valeur: "annee", libelle: "Cette année" },
  { valeur: "trimestre", libelle: "Ce trimestre" },
  { valeur: "mois", libelle: "Ce mois" },
];

const MOIS_COURTS = ["Janv.", "Févr.", "Mars", "Avr.", "Mai", "Juin", "Juil.", "Août", "Sept.", "Oct.", "Nov.", "Déc."];

const pad = (n: number) => String(n).padStart(2, "0");
const isoJour = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateFr = (iso: string) => iso.split("-").reverse().join("/");

/** Bornes Du/Au d'un raccourci de période (fin = aujourd'hui). */
function bornesPreset(p: Exclude<Preset, "perso">): { from: string; to: string } {
  if (p === "tout") return { from: "", to: "" };
  const auj = new Date();
  const debut =
    p === "mois"
      ? new Date(auj.getFullYear(), auj.getMonth(), 1)
      : p === "trimestre"
        ? new Date(auj.getFullYear(), Math.floor(auj.getMonth() / 3) * 3, 1)
        : new Date(auj.getFullYear(), 0, 1);
  return { from: isoJour(debut), to: isoJour(auj) };
}

/** Montant abrégé pour les axes et étiquettes : 1,5 M · 850 k. */
function compact(n: number): string {
  const f = (v: number) => v.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
  if (n >= 1e9) return `${f(n / 1e9)} Md`;
  if (n >= 1e6) return `${f(n / 1e6)} M`;
  if (n >= 1e3) return `${f(n / 1e3)} k`;
  return nb(Math.round(n));
}

/** Couleur et libellé du S/P : vert ≤ 40 %, orange ≤ 70 %, rouge au-delà (mêmes seuils que la page Sinistres). */
function etatSP(r: number | null): { couleur: string; libelle: string } {
  if (r === null) return { couleur: "#51aee2", libelle: "Aucune prime" };
  if (r > 0.7) return { couleur: "#ff6b6b", libelle: "Élevé" };
  if (r > 0.4) return { couleur: "#f5a524", libelle: "À surveiller" };
  return { couleur: "#3fd68f", libelle: "Maîtrisé" };
}

const variation = (actuel: number, precedent: number) => (precedent > 0 ? (actuel - precedent) / precedent : null);
const totalMois = (p: PointMensuel | undefined, m: keyof Mesure) =>
  p ? p.accidents[m] + p.dommages[m] + p.sante[m] : 0;

function CarteKpi({ titre, icone, lueur, valeur, unite, evolution, detail }: {
  titre: string;
  icone: ReactNode;
  lueur: string;
  valeur: string;
  unite?: string;
  evolution?: number | null;
  detail: ReactNode;
}) {
  const sens = evolution == null ? null : evolution >= 0 ? "hausse" : "baisse";
  return (
    <div className="ck-kpi" style={{ "--lueur": lueur } as CSSProperties}>
      <div className="ck-kpi-titre">
        {icone}{titre}
        {sens && (
          <span className={`ck-fleche ${sens}`} aria-hidden="true">
            {sens === "hausse" ? <TrendingUp size={18} /> : <TrendingDown size={18} />}
          </span>
        )}
      </div>
      <div className="ck-kpi-valeur">
        <strong>{valeur}{unite && <small>{unite}</small>}</strong>
      </div>
      <div className="ck-kpi-tendance">{detail}</div>
    </div>
  );
}

/** Texte « +12,5 % ce mois vs mois précédent », coloré selon le sens. */
function TexteEvolution({ v }: { v: number | null }) {
  if (v === null) return <>Pas de comparaison possible ce mois-ci</>;
  const sens = v >= 0 ? "hausse" : "baisse";
  const pct = (v * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1, signDisplay: "always" });
  return <><b className={sens}>{pct} %</b> ce mois vs mois précédent</>;
}

function Tuile({ icone, titre, valeur, detail, teinte = "#51aee2" }: {
  icone: ReactNode;
  titre: string;
  valeur: string;
  detail?: ReactNode;
  teinte?: string;
}) {
  return (
    <div className="ck-tuile" style={{ "--teinte": teinte } as CSSProperties}>
      <div className="ck-tuile-titre">{icone}{titre}</div>
      <div className="ck-tuile-valeur">{valeur}</div>
      {detail && <div className="ck-tuile-detail">{detail}</div>}
    </div>
  );
}

/** Haut de l'axe vertical arrondi, avec 4 graduations rondes (1, 2, 2,5 ou 5 × 10^n). */
function axeMax(max: number): { haut: number; pas: number } {
  if (max <= 0) return { haut: 4, pas: 1 };
  const brut = max / 4;
  const mag = 10 ** Math.floor(Math.log10(brut));
  const pas = ([1, 2, 2.5, 5, 10].find((m) => m * mag >= brut) ?? 10) * mag;
  return { haut: Math.ceil(max / pas) * pas, pas };
}

function CourbesEvolution({ points, mesure }: { points: PointMensuel[]; mesure: keyof Mesure }) {
  const [survol, setSurvol] = useState<number | null>(null);
  const W = 640, H = 250, G = 56, D = 14, HT = 14, B = 30;
  const n = points.length;
  if (n === 0) return null;
  const series = SERIES.filter((s) => points.some((p) => p[s.cle][mesure] > 0));
  const max = Math.max(0, ...points.flatMap((p) => SERIES.map((s) => p[s.cle][mesure])));
  const { haut, pas } = axeMax(max);
  const x = (i: number) => G + (n <= 1 ? 0 : (i * (W - G - D)) / (n - 1));
  const y = (v: number) => HT + (1 - v / haut) * (H - HT - B);
  const libelleAxe = (v: number) => (mesure === "montant" ? compact(v) : nb(v));
  const graduations = Array.from({ length: Math.round(haut / pas) + 1 }, (_, i) => i * pas);
  const moisLib = (m: string) => MOIS_COURTS[Number(m.slice(5, 7)) - 1] ?? m;

  function auSurvol(e: React.MouseEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - G) / (W - G - D)) * (n - 1));
    setSurvol(Math.min(n - 1, Math.max(0, i)));
  }

  const resume = points
    .map((p) => `${moisLib(p.mois)} ${p.mois.slice(0, 4)} : ${libelleAxe(totalMois(p, mesure))}`)
    .join(", ");

  return (
    <div className="ck-courbes">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Évolution sur 12 mois — ${resume}`}
        onMouseMove={auSurvol}
        onMouseLeave={() => setSurvol(null)}
      >
        <defs>
          {series.map((s) => (
            <linearGradient key={s.cle} id={`ck-aire-${s.cle}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.couleur} stopOpacity="0.38" />
              <stop offset="100%" stopColor={s.couleur} stopOpacity="0.02" />
            </linearGradient>
          ))}
        </defs>
        {graduations.map((v) => (
          <g key={v}>
            <line x1={G} x2={W - D} y1={y(v)} y2={y(v)} stroke="rgba(81,174,226,0.13)" strokeDasharray={v === 0 ? undefined : "3 5"} />
            <text x={G - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="#7d93b4">{libelleAxe(v)}</text>
          </g>
        ))}
        {points.map((p, i) => (
          <text key={p.mois} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill={survol === i ? "#eef4fc" : "#7d93b4"}>
            {moisLib(p.mois)}
          </text>
        ))}
        {series.map((s) => {
          const ligne = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p[s.cle][mesure]).toFixed(1)}`).join(" ");
          const aire = `${ligne} L${x(n - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;
          const fin = points[n - 1][s.cle][mesure];
          return (
            <g key={s.cle}>
              <path d={aire} fill={`url(#ck-aire-${s.cle})`} />
              <path d={ligne} fill="none" stroke={s.couleur} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
              <circle cx={x(n - 1)} cy={y(fin)} r="4.5" fill={s.couleur} stroke="#0b1440" strokeWidth="2" />
            </g>
          );
        })}
        {survol !== null && (
          <g>
            <line x1={x(survol)} x2={x(survol)} y1={HT} y2={H - B} stroke="rgba(238,244,252,0.35)" />
            {series.map((s) => (
              <circle key={s.cle} cx={x(survol)} cy={y(points[survol][s.cle][mesure])} r="4" fill={s.couleur} stroke="#0b1440" strokeWidth="2" />
            ))}
          </g>
        )}
      </svg>
      {survol !== null && (
        <div
          className="ck-infobulle"
          style={{
            left: `${(x(survol) / W) * 100}%`,
            transform: survol > n / 2 ? "translateX(calc(-100% - 12px))" : "translateX(12px)",
          }}
        >
          <strong>{moisLib(points[survol].mois)} {points[survol].mois.slice(0, 4)}</strong>
          {SERIES.map((s) => (
            <div key={s.cle}>
              <span style={{ color: s.couleur }}>{s.libelle}</span>
              <b>{mesure === "montant" ? fcfa(points[survol][s.cle].montant) : nb(points[survol][s.cle].nombre)}</b>
            </div>
          ))}
        </div>
      )}
      <div className="ck-legende">
        {SERIES.map((s) => (
          <span key={s.cle}><i style={{ background: s.couleur }} />{s.libelle}</span>
        ))}
      </div>
      {series.length === 0 && <div className="ck-note">Aucune souscription confirmée sur les 12 derniers mois.</div>}
    </div>
  );
}

function BarresPartenaires({ lignes }: { lignes: Graphiques["partenaires"] }) {
  if (lignes.length === 0) return <div className="ck-vide">Aucune vente confirmée sur la période.</div>;
  const max = Math.max(...lignes.map((l) => l.montant), 1);
  return (
    <div className="ck-barres">
      {lignes.map((l) => {
        const pct = Math.max(2, (l.montant / max) * 100);
        const dedans = pct > 58;
        return (
          <div key={l.partenaireId} className="ck-barre" title={`${l.nom} — ${fcfa(l.montant)} · ${nb(l.nombre)} souscription${l.nombre > 1 ? "s" : ""}`}>
            <span className="ck-barre-nom">{l.nom}</span>
            <div className="ck-barre-piste">
              <div className="ck-barre-plein" style={{ width: `${pct}%` }} />
              <span className="ck-barre-valeur" style={dedans ? { right: `calc(${100 - pct}% + 8px)` } : { left: `calc(${pct}% + 8px)` }}>
                {compact(l.montant)} F · {nb(l.nombre)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function AdminDashboard() {
  const [preset, setPreset] = useState<Preset>("tout");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [assurance, setAssurance] = useState<"" | SousBrancheAssurance>("");
  const [mesure, setMesure] = useState<keyof Mesure>("montant");

  function choisirPreset(p: Exclude<Preset, "perso">) {
    const b = bornesPreset(p);
    setPreset(p);
    setFrom(b.from);
    setTo(b.to);
  }

  const periodeParams = new URLSearchParams();
  if (from) periodeParams.set("from", from);
  if (to) periodeParams.set("to", to);
  const periodeQs = periodeParams.toString();

  const { data, loading, error } = useFetch<Overview>(`/stats/overview${periodeQs ? `?${periodeQs}` : ""}`);

  // Souscriptions confirmées et primes, tous modèles (générique + historiques), sur la période.
  const { data: total } = useFetch<Mesure>(
    `/assurances-branche/souscriptions/agregat?statut=confirme${periodeQs ? `&${periodeQs}` : ""}`
  );

  // Graphiques : courbes et classement suivent le filtre Assurance (et la période pour le classement).
  // La tendance des cartes vient toujours de l'évolution « toutes assurances » : demandée à part
  // seulement quand un filtre Assurance est posé.
  const graphParams = new URLSearchParams(periodeParams);
  if (assurance) graphParams.set("sousBranche", assurance);
  const { data: graphiques, loading: graphiquesLoading } = useFetch<Graphiques>(
    `/assurances-branche/tableau-de-bord/graphiques?${graphParams.toString()}`
  );
  const { data: graphiquesTous } = useFetch<Graphiques>(assurance ? "/assurances-branche/tableau-de-bord/graphiques" : null);
  const evolTous = (assurance ? graphiquesTous : graphiques)?.evolution ?? [];
  const moisCourant = evolTous[evolTous.length - 1];
  const moisPrecedent = evolTous[evolTous.length - 2];
  const evolMontant = variation(totalMois(moisCourant, "montant"), totalMois(moisPrecedent, "montant"));
  const evolNombre = variation(totalMois(moisCourant, "nombre"), totalMois(moisPrecedent, "nombre"));
  const moyenne = (p: PointMensuel | undefined) => {
    const nbr = totalMois(p, "nombre");
    return nbr > 0 ? totalMois(p, "montant") / nbr : 0;
  };
  const evolMoyenne = variation(moyenne(moisCourant), moyenne(moisPrecedent));

  const { data: catalogue } = useFetch<CatalogueProduitBranche[]>("/assurances-branche/catalogue");

  // Production par produit — même période ; "" = tous produits confondus.
  const [produitProduction, setProduitProduction] = useState("");
  const productionParams = new URLSearchParams(periodeParams);
  productionParams.set("statut", "confirme");
  if (produitProduction) productionParams.set("produit", produitProduction);
  const { data: production, loading: productionLoading } = useFetch<Mesure>(
    `/assurances-branche/souscriptions/agregat?${productionParams.toString()}`
  );
  // Produit le plus vendu : tous produits confondus, indépendant du sélecteur ci-dessus.
  const { data: classement } = useFetch<{ code: string; libelle: string; nombre: number; montant: number }[]>(
    `/assurances-branche/souscriptions/classement-produits${periodeQs ? `?${periodeQs}` : ""}`
  );
  const produitLePlusVendu = classement?.[0] ?? null;
  const produitProductionLabel = (catalogue ?? []).find((p) => p.code === produitProduction)?.libelle || "Tous produits";

  // Sinistralité — même période.
  const { data: sinistralite, loading: sinistraliteLoading } = useFetch<Sinistralite>(
    `/assurances-branche/sinistralite${periodeQs ? `?${periodeQs}` : ""}`
  );
  const sinistresRegles = sinistralite?.global.nombreSinistres ?? 0;
  const coutMoyen = sinistresRegles > 0 ? Math.round((sinistralite?.global.sinistres ?? 0) / sinistresRegles) : null;
  const ratioSP = sinistralite?.global.ratio ?? null;
  const sp = etatSP(ratioSP);

  // Dernières souscriptions confirmées (celles en attente sont sur « Paiement en attente »).
  const [produitFiltre, setProduitFiltre] = useState("");
  const recentParams = new URLSearchParams(periodeParams);
  recentParams.set("statut", "confirme");
  if (assurance) recentParams.set("sousBranche", assurance);
  if (produitFiltre) recentParams.set("produit", produitFiltre);
  recentParams.set("limit", "10");
  const { data: recents } = useFetch<SouscriptionBranche[]>(`/assurances-branche/souscriptions?${recentParams.toString()}`);

  const periodeLabel = from || to ? `${from ? dateFr(from) : "Début"} → ${to ? dateFr(to) : "aujourd'hui"}` : "Toutes périodes";
  const primeMoyenne = total && total.nombre > 0 ? Math.round(total.montant / total.nombre) : null;

  return (
    <div className="cockpit">
      <div className="ck-entete">
        <div>
          <h1>Tableau de bord</h1>
          <p>Vue d'ensemble de l'activité du réseau SIM Assurances.</p>
        </div>
        <span className="ck-periode"><CalendarDays size={15} /> {periodeLabel}</span>
      </div>

      <div className="ck-grille">
        <div className="ck-colonne">
          {error && <ErrorBox message={error} />}

          {/* Cartes principales */}
          <div className="ck-kpis">
            <CarteKpi
              titre="Chiffre d'affaires"
              icone={<TrendingUp size={17} />}
              lueur="#51aee2"
              valeur={data ? nb(data.chiffreAffaires) : loading ? "…" : "—"}
              unite="FCFA"
              evolution={evolMontant}
              detail={<TexteEvolution v={evolMontant} />}
            />
            <CarteKpi
              titre="Souscriptions"
              icone={<ShieldCheck size={17} />}
              lueur="#2f80e0"
              valeur={total ? nb(total.nombre) : "…"}
              evolution={evolNombre}
              detail={<TexteEvolution v={evolNombre} />}
            />
            <CarteKpi
              titre="Prime moyenne"
              icone={<ShoppingBag size={17} />}
              lueur="#7cc4ec"
              valeur={primeMoyenne === null ? (total ? "—" : "…") : nb(primeMoyenne)}
              unite={primeMoyenne === null ? undefined : "FCFA"}
              evolution={evolMoyenne}
              detail={<TexteEvolution v={evolMoyenne} />}
            />
            <CarteKpi
              titre="Ratio S/P"
              icone={<Percent size={17} />}
              lueur={sp.couleur}
              valeur={ratioSP === null ? (sinistralite ? "—" : "…") : `${(ratioSP * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`}
              detail={
                <>
                  <span className="ck-pastille" style={{ color: sp.couleur, background: `${sp.couleur}22` }}>{sp.libelle}</span>{" "}
                  sinistres ÷ primes
                </>
              }
            />
          </div>

          {/* Graphiques */}
          <div className="ck-graphes">
            <section className="ck-panneau">
              <div className="ck-panneau-tete">
                <h2>Évolution des ventes (12 mois)</h2>
                <div className="ck-bascule" role="group" aria-label="Mesure affichée">
                  <button type="button" aria-pressed={mesure === "montant"} onClick={() => setMesure("montant")}>Primes</button>
                  <button type="button" aria-pressed={mesure === "nombre"} onClick={() => setMesure("nombre")}>Souscriptions</button>
                </div>
              </div>
              <div className="ck-panneau-corps">
                {graphiques ? <CourbesEvolution points={graphiques.evolution} mesure={mesure} /> : graphiquesLoading ? <Loader /> : null}
              </div>
            </section>
            <section className="ck-panneau">
              <div className="ck-panneau-tete">
                <h2>Performance par partenaire</h2>
                <Link className="ck-lien" to="/admin/partenaires">Tous <ArrowUpRight size={12} style={{ verticalAlign: -2 }} /></Link>
              </div>
              <div className="ck-panneau-corps">
                {graphiques ? <BarresPartenaires lignes={graphiques.partenaires} /> : graphiquesLoading ? <Loader /> : null}
                <div className="ck-note">Les 8 premiers par primes confirmées sur la période.</div>
              </div>
            </section>
          </div>

          {/* Production par produit */}
          <section className="ck-panneau">
            <div className="ck-panneau-tete">
              <h2>Production par produit</h2>
              <select
                className="select"
                style={{ width: 260, height: 38 }}
                value={produitProduction}
                onChange={(e) => setProduitProduction(e.target.value)}
                aria-label="Produit"
              >
                <option value="">Tous produits</option>
                {(catalogue ?? []).map((p) => (
                  <option key={p.code} value={p.code}>{p.libelle}</option>
                ))}
              </select>
            </div>
            <div className="ck-panneau-corps">
              {productionLoading && !production ? <Loader /> : (
                <div className="ck-tuiles">
                  <Tuile icone={<HeartPulse size={16} />} teinte="#34d399" titre={`Souscriptions confirmées — ${produitProductionLabel}`} valeur={nb(production?.nombre ?? 0)} />
                  <Tuile icone={<TrendingUp size={16} />} titre={`Chiffre d'affaires — ${produitProductionLabel}`} valeur={fcfa(production?.montant ?? 0)} />
                  <Tuile
                    icone={<Trophy size={16} />}
                    teinte="#f5a524"
                    titre="Produit le plus vendu"
                    valeur={produitLePlusVendu ? produitLePlusVendu.libelle : "—"}
                    detail={
                      produitLePlusVendu
                        ? `${nb(produitLePlusVendu.nombre)} souscription${produitLePlusVendu.nombre > 1 ? "s" : ""} · ${fcfa(produitLePlusVendu.montant)}`
                        : "Aucune souscription confirmée sur la période"
                    }
                  />
                </div>
              )}
            </div>
          </section>

          {/* Sinistralité */}
          <section className="ck-panneau">
            <div className="ck-panneau-tete">
              <h2>Sinistralité</h2>
              <Link className="ck-lien" to="/admin/sinistres">Voir les sinistres <ArrowUpRight size={12} style={{ verticalAlign: -2 }} /></Link>
            </div>
            <div className="ck-panneau-corps">
              {sinistraliteLoading && !sinistralite ? <Loader /> : sinistralite ? (
                <>
                  <div className="ck-tuiles">
                    <Tuile
                      icone={<AlertTriangle size={16} />}
                      teinte="#ff6b6b"
                      titre="Nombre de sinistres"
                      valeur={nb(sinistralite.declares.total)}
                      detail={`dont ${nb(sinistralite.declares.regles)} réglé${sinistralite.declares.regles > 1 ? "s" : ""} · ${nb(sinistralite.declares.enCours)} en cours`}
                    />
                    <Tuile
                      icone={<Wallet size={16} />}
                      teinte="#f5a524"
                      titre="Coût total des sinistres"
                      valeur={fcfa(sinistralite.global.sinistres)}
                      detail={`${nb(sinistresRegles)} sinistre${sinistresRegles > 1 ? "s" : ""} réglé${sinistresRegles > 1 ? "s" : ""}`}
                    />
                    <Tuile icone={<Calculator size={16} />} teinte="#a78bfa" titre="Coût moyen d'un sinistre" valeur={coutMoyen === null ? "—" : fcfa(coutMoyen)} detail="Coût total ÷ sinistres réglés" />
                    <Tuile
                      icone={<Percent size={16} />}
                      teinte={sp.couleur}
                      titre="Ratio S/P"
                      valeur={ratioSP === null ? "—" : `${(ratioSP * 100).toFixed(1)} %`}
                      detail={`Sinistres ÷ primes encaissées (${fcfa(sinistralite.global.primes)})`}
                    />
                  </div>
                  <div className="ck-note">
                    Nombre de sinistres : déclarations dont la survenance tombe dans la période, rejetées exclues. Coût, coût moyen et S/P :
                    sinistres réglés dans la période (montant saisi sur la page Sinistres), rapportés aux primes encaissées sur la même période.
                  </div>
                </>
              ) : null}
            </div>
          </section>

          {/* Indicateurs financiers */}
          {loading && !data && <Loader />}
          {data && (
            <section className="ck-panneau">
              <div className="ck-panneau-tete">
                <h2>Indicateurs financiers</h2>
                <Link className="ck-lien" to="/admin/clients-accidents">Détail par produit <ArrowUpRight size={12} style={{ verticalAlign: -2 }} /></Link>
              </div>
              <div className="ck-panneau-corps">
                <div className="ck-tuiles">
                  <Tuile icone={<Receipt size={16} />} teinte="#a78bfa" titre="Taxes" valeur={fcfa(data.taxes)} />
                  <Tuile icone={<FileText size={16} />} teinte="#f5a524" titre="Primes Dommages TTC" valeur={fcfa(data.primesIncendie)} />
                  <Tuile icone={<Wallet size={16} />} teinte="#34d399" titre="Primes Accidents TTC" valeur={fcfa(data.primesAccident)} />
                  <Tuile icone={<Coins size={16} />} teinte="#a78bfa" titre="Accessoires" valeur={fcfa(data.fgTotal)} />
                  <Tuile icone={<Store size={16} />} titre="Partenaires actifs" valeur={`${nb(data.partenairesActifs)}/${nb(data.partenairesTotal)}`} />
                  <Tuile icone={<ShieldCheck size={16} />} teinte="#34d399" titre="Souscr. Accidents (historique)" valeur={nb(data.accidentTotal)} />
                </div>
              </div>
            </section>
          )}

          {/* Dernières souscriptions */}
          <section className="ck-panneau">
            <div className="ck-panneau-tete" style={{ paddingBottom: 14 }}>
              <h2>Dernières souscriptions</h2>
              <select
                className="select"
                style={{ width: 230, height: 38 }}
                value={produitFiltre}
                onChange={(e) => setProduitFiltre(e.target.value)}
                aria-label="Produit des dernières souscriptions"
              >
                <option value="">Tous produits</option>
                {(catalogue ?? [])
                  .filter((p) => !assurance || p.sousBranche === assurance)
                  .map((p) => (
                    <option key={p.code} value={p.code}>{p.libelle}</option>
                  ))}
              </select>
            </div>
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
                      <td><BadgeAssurance sousBranche={r.sousBranche}>{r.produitLibelle}</BadgeAssurance></td>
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
                    <tr><td colSpan={6}><div className="empty">Aucune souscription.</div></td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* Colonne de filtres */}
        <aside className="ck-filtres" aria-label="Filtres du tableau de bord">
          <div className="ck-filtre" style={{ "--teinte": "#51aee2" } as CSSProperties}>
            <h3>Période <CalendarRange size={16} /></h3>
            <div className="ck-puces">
              {PRESETS.map((p) => (
                <button key={p.valeur} type="button" className="ck-puce" aria-pressed={preset === p.valeur} onClick={() => choisirPreset(p.valeur)}>
                  {p.libelle}
                </button>
              ))}
            </div>
            <div className="ck-dates">
              <label htmlFor="ck-du">Du</label>
              <input id="ck-du" className="input" type="date" value={from} max={to || undefined}
                onChange={(e) => { setFrom(e.target.value); setPreset("perso"); }} />
              <label htmlFor="ck-au">Au</label>
              <input id="ck-au" className="input" type="date" value={to} min={from || undefined}
                onChange={(e) => { setTo(e.target.value); setPreset("perso"); }} />
            </div>
          </div>
          <div className="ck-filtre" style={{ "--teinte": "#2f80e0" } as CSSProperties}>
            <h3>Assurance <Layers size={16} /></h3>
            <div className="ck-puces">
              {ASSURANCES_FILTRE.map((a) => (
                <button
                  key={a.libelle}
                  type="button"
                  className="ck-puce"
                  style={{ "--teinte": a.teinte } as CSSProperties}
                  aria-pressed={assurance === a.valeur}
                  onClick={() => { setAssurance(a.valeur); setProduitFiltre(""); }}
                >
                  {a.libelle}
                </button>
              ))}
            </div>
            <div className="ck-note">S'applique aux graphiques et aux dernières souscriptions.</div>
          </div>
        </aside>
      </div>
    </div>
  );
}
