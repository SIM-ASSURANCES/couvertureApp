import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import {
  KeyRound, Plus, Eye, Pencil, RefreshCw, Trash2, Send, X, Copy, Check, Activity, Users, AlertTriangle, ShieldCheck, Search,
} from "lucide-react";
import { PageHeader, Card, StatCard, Badge, Loader, ErrorBox, fmtDate, nb } from "../../components/ui";
import { useFetch } from "../../useFetch";
import { api } from "../../api";
import { useAuth } from "../../auth";

/*
 * Page « API » (2026-12-30) — réservée au Super Administrateur global.
 * Liste toutes les clés de l'API partenaire (standard et Orange Money) avec leur activité,
 * et permet de les créer, modifier, régénérer, révoquer et de tester leur webhook.
 * Données : GET/POST/PATCH /cles-api (backend/src/routes/clesApi.ts).
 */

type Canal = "standard" | "orange_money" | "ocabs";
interface CleApi {
  id: string;
  canal: Canal;
  label: string;
  prefix: string;
  environnement: "live" | "test";
  scopes: string[];
  ipAllowlist: string[];
  statut: "active" | "revoquee";
  webhookUrl: string | null;
  webhookEvents: string[];
  webhookSecretDefini: boolean;
  dernierUsageAt: string | null;
  expireAt: string | null;
  createdAt: string;
  revokedAt: string | null;
}
interface LigneCle extends CleApi {
  partenaire: { id: string; nom: string; commerce: string; identifiant: string | null; statut: string };
  appels30j: number;
  erreurs30j: number;
  webhooksEchec30j: number;
}
interface ListeCles {
  resume: { clesActives: number; partenairesConnectes: number; appels30j: number; erreurs30j: number };
  cles: LigneCle[];
}
interface PartenaireApi {
  id: string;
  nom: string;
  commerce: string;
  identifiant: string | null;
  orangeMoneyOnly: boolean;
  cleStandard: boolean;
  cleOrange: boolean;
  cleOcabs: boolean;
}
interface Activite {
  requetes: { id: string; methode: string; chemin: string; statusCode: number; ip: string | null; dureeMs: number; createdAt: string }[];
  webhooks: { id: string; evenement: string; statut: string; tentatives: number; dernierStatusCode: number | null; createdAt: string; livreAt: string | null }[];
}
type Secrets = { secret?: string; webhookSecret?: string | null; titre: string };

const SCOPES: { v: string; l: string; court: string }[] = [
  { v: "catalogue:read", l: "Catalogue et devis", court: "Catalogue" },
  { v: "souscriptions:write", l: "Créer et confirmer des souscriptions", court: "Souscrire" },
  { v: "souscriptions:read", l: "Lire les souscriptions", court: "Lire" },
  { v: "documents:read", l: "Documents (carte, contrat)", court: "Documents" },
];
const EVENEMENTS = [
  { v: "souscription.creee", l: "Souscription créée" },
  { v: "paiement.recu", l: "Paiement reçu" },
  { v: "souscription.confirmee", l: "Souscription confirmée" },
  { v: "contrat.disponible", l: "Contrat disponible" },
  { v: "souscription.rejetee", l: "Souscription rejetée" },
  { v: "souscription.renouvelee", l: "Souscription renouvelée" },
];
// Événements de l'API O'CABS (adhésions à prime journalière) — proposés pour une clé O'CABS.
const EVENEMENTS_OCABS = [
  { v: "adhesion.activee", l: "Adhésion activée" },
  { v: "adhesion.resiliee", l: "Adhésion résiliée" },
  { v: "prime.manquante", l: "Prime du jour non prélevée" },
  { v: "sinistre.statut_modifie", l: "Sinistre mis à jour" },
];
const evenementsDuCanal = (c: Canal) => (c === "ocabs" ? EVENEMENTS_OCABS : EVENEMENTS);

const libelleCanal = (c: Canal) => (c === "orange_money" ? "Orange Money" : c === "ocabs" ? "O'CABS" : "Standard");
const pourcent = (n: number, total: number) => (total > 0 ? `${((n / total) * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % des appels` : "Aucun appel");

function Fenetre({ titre, onClose, largeur = 560, children }: { titre: ReactNode; onClose: () => void; largeur?: number; children: ReactNode }) {
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,27,45,.5)", display: "grid", placeItems: "center", zIndex: 60, padding: 16 }}>
      <div
        className="card"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        style={{ width: largeur, maxWidth: "100%", padding: 24, maxHeight: "90vh", overflowY: "auto" }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14 }}>
          <strong style={{ fontSize: 17 }}>{titre}</strong>
          <button className="btn btn-ghost" style={{ padding: 6 }} onClick={onClose} aria-label="Fermer"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Secret affiché une seule fois, avec bouton Copier. */
function SecretsAffiches({ secrets, onFermer }: { secrets: Secrets; onFermer: () => void }) {
  const [copie, setCopie] = useState<string | null>(null);
  function copier(v: string, k: string) {
    navigator.clipboard?.writeText(v);
    setCopie(k);
    setTimeout(() => setCopie(null), 1500);
  }
  const champ = (label: string, valeur: string, k: string) => (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>{label}</div>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
        <code style={{ flex: 1, fontSize: 12, background: "var(--sim-primary-50)", border: "1px solid var(--border-strong)", borderRadius: 8, padding: "8px 10px", wordBreak: "break-all", lineHeight: 1.5 }}>{valeur}</code>
        <button type="button" className="btn btn-ghost" style={{ padding: 8 }} title="Copier" aria-label={`Copier ${label}`} onClick={() => copier(valeur, k)}>
          {copie === k ? <Check size={15} color="var(--success)" /> : <Copy size={15} />}
        </button>
      </div>
    </div>
  );
  return (
    <Fenetre titre={secrets.titre} onClose={onFermer}>
      <div style={{ border: "1px solid var(--warning)", background: "var(--warning-50)", borderRadius: 12, padding: 16 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--warning)", marginBottom: 10 }}>
          À copier maintenant : ces valeurs ne seront plus jamais affichées.
        </div>
        {secrets.secret && champ("Clé API (secret)", secrets.secret, "secret")}
        {secrets.webhookSecret && champ("Secret webhook (vérification X-SIM-Signature)", secrets.webhookSecret, "wh")}
        <button className="btn btn-primary" style={{ width: "100%", marginTop: 4 }} onClick={onFermer}>J'ai copié — fermer</button>
      </div>
    </Fenetre>
  );
}

/** Formulaire de création (partenaire + type) ou de modification d'une clé. */
function FormulaireCle({ cle, onClose, onFait }: {
  cle: LigneCle | null;
  onClose: () => void;
  onFait: (secrets: Secrets | null) => void;
}) {
  const edition = !!cle;
  const { data: partenaires } = useFetch<PartenaireApi[]>(edition ? null : "/cles-api/partenaires");
  const [partenaireId, setPartenaireId] = useState("");
  const [canal, setCanal] = useState<Canal>(cle?.canal ?? "standard");
  const [label, setLabel] = useState(cle?.label ?? "Intégration API");
  const [environnement, setEnvironnement] = useState<"live" | "test">(cle?.environnement ?? "live");
  const [scopes, setScopes] = useState<string[]>(cle?.scopes ?? SCOPES.map((s) => s.v));
  const [ips, setIps] = useState((cle?.ipAllowlist ?? []).join("\n"));
  const [expireAt, setExpireAt] = useState(cle?.expireAt ? cle.expireAt.slice(0, 10) : "");
  const [webhookUrl, setWebhookUrl] = useState(cle?.webhookUrl ?? "");
  const [evenements, setEvenements] = useState<string[]>(cle?.webhookEvents.length ? cle.webhookEvents : evenementsDuCanal(cle?.canal ?? "standard").map((e) => e.v));
  const [regenererSecretWebhook, setRegenererSecretWebhook] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");

  const partenaire = (partenaires ?? []).find((p) => p.id === partenaireId);
  const orange = canal === "orange_money";
  const remplaceCle = partenaire && (orange ? partenaire.cleOrange : canal === "ocabs" ? partenaire.cleOcabs : partenaire.cleStandard);
  const choisirCanal = (c: Canal) => {
    setCanal(c);
    setEvenements(evenementsDuCanal(c).map((e) => e.v));
    if (c === "orange_money") setEnvironnement("test");
  };
  const basculer = (liste: string[], v: string) => (liste.includes(v) ? liste.filter((x) => x !== v) : [...liste, v]);
  const listeIps = () => ips.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  const expirationIso = () => (expireAt ? new Date(`${expireAt}T23:59:59.000Z`).toISOString() : null);

  async function enregistrer() {
    setErreur("");
    if (!edition && !partenaireId) return setErreur("Choisissez un partenaire.");
    if (!orange && scopes.length === 0) return setErreur("Choisissez au moins une portée.");
    setEnvoi(true);
    try {
      if (edition) {
        const body: Record<string, unknown> = { label, ipAllowlist: listeIps(), expireAt: expirationIso() };
        if (!orange) {
          body.scopes = scopes;
          body.webhookUrl = webhookUrl.trim() || null;
          body.webhookEvents = webhookUrl.trim() ? evenements : [];
          if (regenererSecretWebhook) body.regenererWebhookSecret = true;
        }
        const r = await api.patch<CleApi & { webhookSecret?: string }>(`/cles-api/${cle!.id}`, body);
        onFait(r.webhookSecret ? { webhookSecret: r.webhookSecret, titre: "Nouveau secret webhook" } : null);
      } else {
        const body: Record<string, unknown> = { partenaireId, canal, label, environnement, ipAllowlist: listeIps() };
        const exp = expirationIso();
        if (exp) body.expireAt = exp;
        if (!orange) {
          body.scopes = scopes;
          if (webhookUrl.trim()) {
            body.webhookUrl = webhookUrl.trim();
            body.webhookEvents = evenements;
          }
        }
        const r = await api.post<CleApi & { secret: string; webhookSecret?: string | null }>("/cles-api", body);
        onFait({ secret: r.secret, webhookSecret: r.webhookSecret, titre: `Clé créée — ${partenaire?.nom ?? ""}` });
      }
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <Fenetre titre={edition ? `Modifier la clé — ${cle!.partenaire.nom}` : "Nouvelle clé API"} onClose={onClose}>
      {!edition && (
        <>
          <div className="field">
            <label className="label" htmlFor="api-partenaire">Partenaire <span className="req">*</span></label>
            <select id="api-partenaire" className="select" value={partenaireId} onChange={(e) => {
              setPartenaireId(e.target.value);
              const p = (partenaires ?? []).find((x) => x.id === e.target.value);
              if (p?.orangeMoneyOnly) choisirCanal("orange_money");
            }}>
              <option value="">— Choisir —</option>
              {(partenaires ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nom}{p.commerce !== p.nom ? ` (${p.commerce})` : ""}{p.identifiant ? ` · ${p.identifiant}` : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <span className="label">Type de clé</span>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className={`btn ${canal === "standard" ? "btn-primary" : "btn-ghost"}`} disabled={partenaire?.orangeMoneyOnly} onClick={() => choisirCanal("standard")}>API standard</button>
              <button type="button" className={`btn ${orange ? "btn-primary" : "btn-ghost"}`} onClick={() => choisirCanal("orange_money")}>API Orange Money</button>
              <button type="button" className={`btn ${canal === "ocabs" ? "btn-primary" : "btn-ghost"}`} disabled={partenaire?.orangeMoneyOnly} onClick={() => choisirCanal("ocabs")}>API O'CABS</button>
            </div>
            {canal === "ocabs" && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Packs Chauffeur et Livreur à prime journalière : cette clé n'ouvre que l'API O'CABS (/v1/ocabs).</div>}
            {partenaire?.orangeMoneyOnly && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Ce partenaire est limité aux produits Orange Money.</div>}
          </div>
          {remplaceCle && (
            <div style={{ fontSize: 12.5, color: "var(--warning)", background: "var(--warning-50)", borderRadius: 8, padding: "8px 10px", marginBottom: 14 }}>
              Ce partenaire a déjà une clé {libelleCanal(canal)} active : elle sera révoquée immédiatement.
            </div>
          )}
        </>
      )}

      <div className="field">
        <label className="label" htmlFor="api-label">Libellé</label>
        <input id="api-label" className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="ex. Intégration site partenaire" />
      </div>

      {!edition && (
        <div className="field">
          <label className="label" htmlFor="api-env">Environnement</label>
          <select id="api-env" className="select" value={environnement} onChange={(e) => setEnvironnement(e.target.value as "live" | "test")}>
            <option value="live">Production (vraies ventes)</option>
            <option value="test">Test (bac à sable)</option>
          </select>
        </div>
      )}

      {orange ? (
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
          Clé limitée aux trois produits Orange Money (Accidents Frais Médicaux, Incendie Habitation, Voyage) :
          toutes les portées, paiement par Orange Money seulement, pas de webhook.
        </p>
      ) : (
        <div className="field">
          <span className="label">Portées <span className="req">*</span></span>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
            {SCOPES.map((s) => (
              <label key={s.v} style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer", fontSize: 13 }}>
                <input type="checkbox" checked={scopes.includes(s.v)} onChange={() => setScopes(basculer(scopes, s.v))} />
                <span>{s.l} <code style={{ fontSize: 11, color: "var(--text-2)" }}>{s.v}</code></span>
              </label>
            ))}
          </div>
        </div>
      )}

      <div className="field">
        <label className="label" htmlFor="api-ips">Adresses IP autorisées</label>
        <textarea id="api-ips" className="input" style={{ height: 72, padding: 10, resize: "vertical" }} value={ips} onChange={(e) => setIps(e.target.value)} placeholder={"Une par ligne (ex. 41.202.10.5 ou 41.202.10.0/24)\nVide = toutes les adresses"} />
      </div>

      <div className="field">
        <label className="label" htmlFor="api-exp">Expiration</label>
        <input id="api-exp" className="input" type="date" value={expireAt} onChange={(e) => setExpireAt(e.target.value)} />
        <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Vide = la clé n'expire pas.</div>
      </div>

      {!orange && (
        <>
          <div className="field">
            <label className="label" htmlFor="api-wh">Webhook (URL HTTPS du partenaire)</label>
            <input id="api-wh" className="input" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="https://partenaire.example/webhooks/sim" />
          </div>
          {webhookUrl.trim() && (
            <div className="field">
              <span className="label">Événements envoyés</span>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 6, marginTop: 4 }}>
                {evenementsDuCanal(canal).map((ev) => (
                  <label key={ev.v} style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer", fontSize: 13 }}>
                    <input type="checkbox" checked={evenements.includes(ev.v)} onChange={() => setEvenements(basculer(evenements, ev.v))} />
                    {ev.l}
                  </label>
                ))}
              </div>
              {edition && cle!.webhookSecretDefini && (
                <label style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer", fontSize: 13, marginTop: 10 }}>
                  <input type="checkbox" checked={regenererSecretWebhook} onChange={(e) => setRegenererSecretWebhook(e.target.checked)} />
                  Générer un nouveau secret webhook
                </label>
              )}
            </div>
          )}
        </>
      )}

      {erreur && <div role="alert" style={{ color: "var(--danger)", fontSize: 13, marginBottom: 12 }}>{erreur}</div>}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button>
        <button type="button" className="btn btn-primary" onClick={enregistrer} disabled={envoi}>
          {envoi ? "Enregistrement…" : edition ? "Enregistrer" : "Créer la clé"}
        </button>
      </div>
    </Fenetre>
  );
}

/** Détails d'une clé : réglages + derniers appels + derniers webhooks. */
function DetailsCle({ cle, onClose }: { cle: LigneCle; onClose: () => void }) {
  const { data, loading, error } = useFetch<Activite>(`/cles-api/${cle.id}/activite`);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const [envoi, setEnvoi] = useState(false);

  async function testerWebhook() {
    setEnvoi(true);
    setMessage(null);
    try {
      await api.post(`/cles-api/${cle.id}/webhook-test`);
      setMessage({ ok: true, texte: "Événement de test envoyé à l'URL du webhook." });
    } catch (e) {
      setMessage({ ok: false, texte: (e as Error).message });
    } finally {
      setEnvoi(false);
    }
  }

  const ligne: CSSProperties = { display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 0", borderBottom: "1px solid var(--border)", fontSize: 13 };
  const etiquette: CSSProperties = { fontSize: 11, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase", letterSpacing: "0.04em" };

  return (
    <Fenetre titre={<>{cle.partenaire.nom} · <code style={{ fontSize: 14 }}>{cle.prefix}…</code></>} onClose={onClose} largeur={760}>
      <div style={{ marginBottom: 16 }}>
        <div style={ligne}><span style={etiquette}>Libellé</span><span>{cle.label}</span></div>
        <div style={ligne}><span style={etiquette}>Type</span><span>{libelleCanal(cle.canal)} · {cle.environnement === "live" ? "Production" : "Test"}</span></div>
        <div style={ligne}><span style={etiquette}>Portées</span><span style={{ textAlign: "right" }}>{cle.scopes.join(", ")}</span></div>
        <div style={ligne}><span style={etiquette}>IP autorisées</span><span style={{ textAlign: "right" }}>{cle.ipAllowlist.length ? cle.ipAllowlist.join(", ") : "Toutes"}</span></div>
        <div style={ligne}>
          <span style={etiquette}>Webhook</span>
          <span style={{ textAlign: "right", wordBreak: "break-all" }}>
            {cle.webhookUrl ? <>{cle.webhookUrl}<br /><span className="muted" style={{ fontSize: 12 }}>{cle.webhookEvents.length} événement(s){cle.webhookSecretDefini ? " · secret défini" : ""}</span></> : "Non configuré"}
          </span>
        </div>
        <div style={ligne}><span style={etiquette}>Expiration</span><span>{cle.expireAt ? fmtDate(cle.expireAt) : "Aucune"}</span></div>
        <div style={ligne}><span style={etiquette}>Créée le</span><span>{fmtDate(cle.createdAt)}</span></div>
        {cle.revokedAt && <div style={ligne}><span style={etiquette}>Révoquée le</span><span>{fmtDate(cle.revokedAt)}</span></div>}
      </div>

      {cle.statut === "active" && cle.webhookUrl && (
        <div style={{ marginBottom: 16 }}>
          <button className="btn btn-ghost" onClick={testerWebhook} disabled={envoi}><Send size={14} style={{ marginRight: 6 }} />{envoi ? "Envoi…" : "Tester le webhook"}</button>
          {message && <span role="status" style={{ marginLeft: 10, fontSize: 13, color: message.ok ? "var(--success)" : "var(--danger)" }}>{message.texte}</span>}
        </div>
      )}

      <h3 style={{ fontSize: 14, margin: "8px 0" }}>Derniers appels reçus</h3>
      {loading && <Loader />}
      {error && <ErrorBox message={error} />}
      {data && (
        <>
          <div className="table-wrap table-wrap-scroll" style={{ maxHeight: 260, border: "1px solid var(--border)", borderRadius: 10 }}>
            <table className="tbl">
              <thead><tr><th>Date</th><th>Requête</th><th>Code</th><th>Durée</th><th>IP</th></tr></thead>
              <tbody>
                {data.requetes.map((r) => (
                  <tr key={r.id}>
                    <td className="muted" style={{ whiteSpace: "nowrap" }}>{fmtDate(r.createdAt)}</td>
                    <td><code style={{ fontSize: 12 }}>{r.methode} {r.chemin}</code></td>
                    <td><Badge kind={r.statusCode >= 500 ? "danger" : r.statusCode >= 400 ? "warning" : "success"}>{r.statusCode}</Badge></td>
                    <td className="muted">{nb(r.dureeMs)} ms</td>
                    <td className="muted">{r.ip ?? "—"}</td>
                  </tr>
                ))}
                {data.requetes.length === 0 && <tr><td colSpan={5}><div className="empty">Aucun appel avec cette clé.</div></td></tr>}
              </tbody>
            </table>
          </div>

          <h3 style={{ fontSize: 14, margin: "18px 0 8px" }}>Derniers webhooks envoyés</h3>
          <div className="table-wrap" style={{ border: "1px solid var(--border)", borderRadius: 10 }}>
            <table className="tbl">
              <thead><tr><th>Date</th><th>Événement</th><th>Résultat</th><th>Tentatives</th></tr></thead>
              <tbody>
                {data.webhooks.map((w) => (
                  <tr key={w.id}>
                    <td className="muted" style={{ whiteSpace: "nowrap" }}>{fmtDate(w.createdAt)}</td>
                    <td><code style={{ fontSize: 12 }}>{w.evenement}</code></td>
                    <td>
                      <Badge kind={w.statut === "livre" ? "success" : w.statut === "echec" ? "danger" : "warning"}>
                        {w.statut === "livre" ? "Livré" : w.statut === "echec" ? "Échec" : "En attente"}
                      </Badge>
                      {w.dernierStatusCode != null && <span className="muted" style={{ fontSize: 12, marginLeft: 6 }}>HTTP {w.dernierStatusCode}</span>}
                    </td>
                    <td className="muted">{w.tentatives}</td>
                  </tr>
                ))}
                {data.webhooks.length === 0 && <tr><td colSpan={4}><div className="empty">Aucun webhook envoyé.</div></td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Fenetre>
  );
}

export default function ApiPartenaires() {
  const { user } = useAuth();
  const [statut, setStatut] = useState<"active" | "revoquee" | "toutes">("active");
  const [canal, setCanal] = useState<"" | Canal>("");
  const [env, setEnv] = useState<"" | "live" | "test">("");
  const [recherche, setRecherche] = useState("");
  const [formulaire, setFormulaire] = useState<{ cle: LigneCle | null } | null>(null);
  const [details, setDetails] = useState<LigneCle | null>(null);
  const [secrets, setSecrets] = useState<Secrets | null>(null);
  const [action, setAction] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);

  const estSuperAdminGlobal = user?.role === "SUPER_ADMIN";
  const { data, loading, error, reload } = useFetch<ListeCles>(estSuperAdminGlobal ? `/cles-api?statut=${statut}` : null);

  const lignes = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return (data?.cles ?? []).filter((c) =>
      (!canal || c.canal === canal) &&
      (!env || c.environnement === env) &&
      (!q || [c.partenaire.nom, c.partenaire.commerce, c.partenaire.identifiant ?? "", c.prefix, c.label].some((t) => t.toLowerCase().includes(q)))
    );
  }, [data, canal, env, recherche]);

  if (!estSuperAdminGlobal) {
    return (
      <>
        <PageHeader title="API" />
        <ErrorBox message="Cette page est réservée au Super Administrateur." />
      </>
    );
  }

  async function regenerer(c: LigneCle) {
    if (!window.confirm(`Régénérer la clé de ${c.partenaire.nom} ?\n\nL'ancienne clé est révoquée immédiatement : le partenaire devra installer la nouvelle.`)) return;
    setAction(c.id); setMessage(null);
    try {
      const r = await api.post<CleApi & { secret: string; webhookSecret?: string | null }>(`/cles-api/${c.id}/regenerer`);
      setSecrets({ secret: r.secret, webhookSecret: r.webhookSecret, titre: `Nouvelle clé — ${c.partenaire.nom}` });
      reload();
    } catch (e) {
      setMessage({ ok: false, texte: (e as Error).message });
    } finally {
      setAction(null);
    }
  }

  async function revoquer(c: LigneCle) {
    if (!window.confirm(`Révoquer la clé ${c.prefix}… de ${c.partenaire.nom} ?\n\nSes appels seront refusés immédiatement. Cette action est définitive.`)) return;
    setAction(c.id); setMessage(null);
    try {
      await api.post(`/cles-api/${c.id}/revoquer`);
      setMessage({ ok: true, texte: `Clé de ${c.partenaire.nom} révoquée.` });
      reload();
    } catch (e) {
      setMessage({ ok: false, texte: (e as Error).message });
    } finally {
      setAction(null);
    }
  }

  const resume = data?.resume;

  return (
    <>
      <PageHeader
        title="API"
        subtitle="Clés d'accès des partenaires à l'API SIM Assurances : qui est connecté, ce qu'ils peuvent faire, et leur activité."
        actions={
          <button className="btn btn-primary" onClick={() => setFormulaire({ cle: null })}>
            <Plus size={16} style={{ marginRight: 6 }} />Nouvelle clé API
          </button>
        }
      />

      {resume && (
        <div className="stat-grid" style={{ marginTop: 24 }}>
          <StatCard icon={<KeyRound size={20} />} label="Clés actives" value={nb(resume.clesActives)} />
          <StatCard icon={<Users size={20} />} label="Partenaires connectés" value={nb(resume.partenairesConnectes)} color="#15803d" bg="#e8f6ec" />
          <StatCard icon={<Activity size={20} />} label="Appels reçus (30 jours)" value={nb(resume.appels30j)} color="#7c3aed" bg="#f3eefe" />
          <StatCard
            icon={<AlertTriangle size={20} />}
            label="Appels en erreur (30 jours)"
            value={nb(resume.erreurs30j)}
            trend={pourcent(resume.erreurs30j, resume.appels30j)}
            color={resume.erreurs30j > 0 ? "#b91c1c" : "#15803d"}
            bg={resume.erreurs30j > 0 ? "#fdecec" : "#e8f6ec"}
          />
        </div>
      )}

      <Card style={{ marginTop: 20 }} noBody>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", padding: "16px 18px", borderBottom: "1px solid var(--border)" }}>
          <div style={{ position: "relative", flex: "1 1 240px" }}>
            <Search size={16} style={{ position: "absolute", left: 12, top: 13, color: "var(--text-3)" }} />
            <input className="input" style={{ paddingLeft: 36 }} placeholder="Rechercher (partenaire, identifiant, clé)" value={recherche} onChange={(e) => setRecherche(e.target.value)} aria-label="Rechercher" />
          </div>
          <select className="select" style={{ width: 170 }} value={statut} onChange={(e) => setStatut(e.target.value as typeof statut)} aria-label="Statut">
            <option value="active">Clés actives</option>
            <option value="revoquee">Clés révoquées</option>
            <option value="toutes">Toutes les clés</option>
          </select>
          <select className="select" style={{ width: 170 }} value={canal} onChange={(e) => setCanal(e.target.value as typeof canal)} aria-label="Type">
            <option value="">Tous les types</option>
            <option value="standard">API standard</option>
            <option value="orange_money">API Orange Money</option>
            <option value="ocabs">API O'CABS</option>
          </select>
          <select className="select" style={{ width: 170 }} value={env} onChange={(e) => setEnv(e.target.value as typeof env)} aria-label="Environnement">
            <option value="">Production et test</option>
            <option value="live">Production</option>
            <option value="test">Test</option>
          </select>
        </div>

        {message && (
          <div role="status" style={{ padding: "10px 18px", fontSize: 13, color: message.ok ? "var(--success)" : "var(--danger)", borderBottom: "1px solid var(--border)" }}>
            {message.texte}
          </div>
        )}
        {loading && !data && <Loader />}
        {error && <div style={{ padding: 16 }}><ErrorBox message={error} /></div>}

        {data && (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Partenaire</th>
                  <th>Clé</th>
                  <th>Type</th>
                  <th>Droits</th>
                  <th>Activité (30 j)</th>
                  <th>Dernier appel</th>
                  <th>Statut</th>
                  <th style={{ textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {lignes.map((c) => {
                  const active = c.statut === "active";
                  const expiree = !!c.expireAt && new Date(c.expireAt) < new Date();
                  const sousTitre = [c.partenaire.commerce !== c.partenaire.nom ? c.partenaire.commerce : "", c.partenaire.identifiant ?? ""].filter(Boolean).join(" · ");
                  return (
                    <tr key={c.id}>
                      <td>
                        <strong>{c.partenaire.nom}</strong>
                        {sousTitre && <div className="muted" style={{ fontSize: 12 }}>{sousTitre}</div>}
                      </td>
                      <td>
                        <div>{c.label}</div>
                        <code className="muted" style={{ fontSize: 12 }}>{c.prefix}…</code>
                      </td>
                      <td>
                        <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
                          <Badge kind={c.canal === "orange_money" ? "warning" : c.canal === "ocabs" ? "success" : "info"}>{libelleCanal(c.canal)}</Badge>
                          <Badge kind={c.environnement === "live" ? "success" : "neutral"}>{c.environnement === "live" ? "Production" : "Test"}</Badge>
                        </div>
                      </td>
                      <td style={{ maxWidth: 220 }}>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                          {c.scopes.map((s) => (
                            <span key={s} title={s} style={{ background: "var(--sim-primary-50)", color: "var(--sim-primary)", borderRadius: 999, padding: "2px 8px", fontSize: 11, fontWeight: 600 }}>
                              {SCOPES.find((x) => x.v === s)?.court ?? s}
                            </span>
                          ))}
                        </div>
                        <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                          {c.ipAllowlist.length ? `${c.ipAllowlist.length} IP autorisée${c.ipAllowlist.length > 1 ? "s" : ""}` : "Toutes IP"}
                          {c.webhookUrl ? " · webhook" : ""}
                        </div>
                      </td>
                      <td>
                        <strong>{nb(c.appels30j)}</strong> <span className="muted" style={{ fontSize: 12 }}>appel{c.appels30j > 1 ? "s" : ""}</span>
                        {c.erreurs30j > 0 && <div style={{ fontSize: 12, color: "var(--danger)" }}>{nb(c.erreurs30j)} en erreur</div>}
                        {c.webhooksEchec30j > 0 && <div style={{ fontSize: 12, color: "var(--warning)" }}>{nb(c.webhooksEchec30j)} webhook(s) en échec</div>}
                      </td>
                      <td className="muted" style={{ whiteSpace: "nowrap" }}>{c.dernierUsageAt ? fmtDate(c.dernierUsageAt) : "Jamais"}</td>
                      <td>
                        {!active ? <Badge kind="neutral">Révoquée</Badge> : expiree ? <Badge kind="danger">Expirée</Badge> : <Badge kind="success"><ShieldCheck size={12} /> Active</Badge>}
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 4, justifyContent: "flex-end" }}>
                          <button className="btn btn-ghost" style={{ padding: 7 }} title="Détails et activité" aria-label="Détails et activité" onClick={() => setDetails(c)}><Eye size={15} /></button>
                          {active && (
                            <>
                              <button className="btn btn-ghost" style={{ padding: 7 }} title="Modifier" aria-label="Modifier" onClick={() => setFormulaire({ cle: c })} disabled={action === c.id}><Pencil size={15} /></button>
                              <button className="btn btn-ghost" style={{ padding: 7 }} title="Régénérer la clé" aria-label="Régénérer la clé" onClick={() => regenerer(c)} disabled={action === c.id}><RefreshCw size={15} /></button>
                              <button className="btn btn-ghost" style={{ padding: 7, color: "var(--danger)" }} title="Révoquer" aria-label="Révoquer" onClick={() => revoquer(c)} disabled={action === c.id}><Trash2 size={15} /></button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {lignes.length === 0 && (
                  <tr>
                    <td colSpan={8}>
                      <div className="empty">
                        {data.cles.length === 0 ? "Aucune clé API pour le moment. Créez-en une avec « Nouvelle clé API »." : "Aucune clé ne correspond aux filtres."}
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="muted" style={{ fontSize: 12.5, marginTop: 12 }}>
        Une seule clé active par partenaire et par type : créer ou régénérer une clé révoque l'ancienne. Le secret n'est affiché
        qu'une fois ; en cas de perte, régénérez la clé. Toutes les actions sont inscrites au Journal d'activité.
      </p>

      {formulaire && (
        <FormulaireCle
          cle={formulaire.cle}
          onClose={() => setFormulaire(null)}
          onFait={(s) => {
            setFormulaire(null);
            if (s) setSecrets(s);
            else setMessage({ ok: true, texte: "Clé mise à jour." });
            reload();
          }}
        />
      )}
      {details && <DetailsCle cle={details} onClose={() => setDetails(null)} />}
      {secrets && <SecretsAffiches secrets={secrets} onFermer={() => setSecrets(null)} />}
    </>
  );
}
