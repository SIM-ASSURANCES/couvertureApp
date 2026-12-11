import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { Check, Copy, ExternalLink, QrCode } from "lucide-react";
import "./OrangePreview.css";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { Card, ErrorBox, Loader, PageHeader, fcfa } from "../../components/ui";
import PhotoCapture from "../../components/PhotoCapture";
import SignaturePad, { type SignaturePadHandle } from "../../components/SignaturePad";
import { useFetch } from "../../useFetch";

/** État du service Orange Money sur le serveur. */
type StatutOrange = { paiementDisponible: boolean; sandboxReady: boolean };

/** Contrat renvoyé par la recherche par téléphone (mêmes champs que l'API Orange). */
type ContratRenouvelable = {
  souscriptionId: string;
  numeroPolice: string | null;
  libelleProduit: string;
  capitalGaranti: number;
  dateFin: string | null;
  statut: "en_cours" | "expire";
  renouvelable: boolean;
  motif: string | null;
  montant: number | null;
  dureeAjoutee: string | null;
  formules: { formule: string; duree: string; montant: number; formuleActuelle: boolean }[];
};

type EtatSouscriptionTest = {
  id: string;
  produit: string;
  statut: "confirmee" | "en_attente_paiement";
  montant: number;
  numeroPolice: string | null;
  dateDebut: string | null;
  dateFin: string | null;
  dernierRenouvellement: { id: string; statut: "paye" | "en_attente"; montant: number } | null;
};

const dateFr = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("fr-FR") : "—");

/** Ouvre la page de paiement Orange Money de la première échéance d'une souscription de test. */
async function payerSouscription(id: string) {
  const { paymentUrl } = await api.post<{ paymentUrl: string }>(`/partenaires/orange-preview/souscriptions/${id}/paiement`);
  window.location.href = paymentUrl;
}

/**
 * Au retour d'Orange (`?suivi=…&souscription=…`) : état du paiement, relu toutes les 4 s tant qu'il
 * est en attente (le serveur interroge Orange si sa notification n'est pas encore arrivée).
 */
function SuiviPaiement({
  souscriptionId,
  type,
  echec,
  onFermer,
}: {
  souscriptionId: string;
  type: "souscription" | "renouvellement";
  echec: boolean;
  onFermer: () => void;
}) {
  const [etat, setEtat] = useState<EtatSouscriptionTest | null>(null);
  const [erreur, setErreur] = useState("");
  const [lectures, setLectures] = useState(0);
  const [relance, setRelance] = useState(false);
  const paye = !!etat && (type === "renouvellement" ? etat.dernierRenouvellement?.statut === "paye" : etat.statut === "confirmee");

  useEffect(() => {
    let actif = true;
    api
      .get<EtatSouscriptionTest>(`/partenaires/orange-preview/souscriptions/${souscriptionId}`)
      .then((e) => actif && setEtat(e))
      .catch((e: Error) => actif && setErreur(e.message));
    return () => {
      actif = false;
    };
  }, [souscriptionId, lectures]);

  useEffect(() => {
    // 30 lectures × 4 s = 2 minutes, puis bouton « Actualiser ».
    if (!etat || paye || echec || lectures >= 30) return;
    const minuteur = setTimeout(() => setLectures((n) => n + 1), 4000);
    return () => clearTimeout(minuteur);
  }, [etat, paye, echec, lectures]);

  async function reessayer() {
    setErreur("");
    setRelance(true);
    try {
      await payerSouscription(souscriptionId);
    } catch (e) {
      setErreur((e as Error).message);
      setRelance(false);
    }
  }

  return (
    <Card title={type === "renouvellement" ? "Résultat du renouvellement" : "Résultat de la souscription"} style={{ marginTop: 24 }}>
      {erreur && <ErrorBox message={erreur} />}
      {!etat && !erreur && <Loader label="Lecture de l’état du paiement…" />}
      {etat && (
        <div aria-live="polite" style={{ display: "grid", gap: 8, fontSize: 14 }}>
          {paye ? (
            <p className="orange-preview-succes">
              Paiement Orange Money reçu : le contrat {etat.produit} est {type === "renouvellement" ? "renouvelé" : "actif"}.
            </p>
          ) : echec ? (
            <p className="orange-preview-echec">Le paiement a été annulé ou refusé par Orange Money.</p>
          ) : (
            <p className="muted">
              En attente de la confirmation d’Orange Money…{lectures >= 30 && " La confirmation tarde : actualisez dans un moment."}
            </p>
          )}
          <div>Produit : <strong>{etat.produit}</strong></div>
          <div>
            Montant : <strong>{fcfa(type === "renouvellement" ? etat.dernierRenouvellement?.montant ?? 0 : etat.montant)}</strong>
          </div>
          {etat.numeroPolice && <div>N° de police : <strong>{etat.numeroPolice}</strong></div>}
          {etat.statut === "confirmee" && (
            <div>Période : du <strong>{dateFr(etat.dateDebut)}</strong> au <strong>{dateFr(etat.dateFin)}</strong></div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            {!paye && type === "souscription" && etat.statut !== "confirmee" && (
              <button type="button" className="btn btn-primary" disabled={relance} onClick={() => void reessayer()}>
                {relance ? "Ouverture d’Orange Money…" : `Payer ${fcfa(etat.montant)} par Orange Money`}
              </button>
            )}
            {!paye && !echec && lectures >= 30 && (
              <button type="button" className="btn btn-ghost" onClick={() => setLectures(0)}>Actualiser</button>
            )}
            <button type="button" className="btn btn-ghost" onClick={onFermer}>Faire un autre test</button>
          </div>
        </div>
      )}
    </Card>
  );
}

type ProduitApercu = {
  code: string;
  nom: string;
};

type GarantieProduit = { libelle: string; montant: number | null; detail: string | null };
type FormuleProduitOrange = { id: string; prime: number; capitalGaranti: number; dureeContrat?: string | null; garanties: GarantieProduit[] };
type CatalogueProduitsOrange = {
  produits: {
    code: string;
    formules: FormuleProduitOrange[];
    accroche?: string;
    mentionGaranties?: string;
    /** Incendie : texte de la case à cocher. */
    confirmationConstruction?: string;
    /** Accidents : durée affichée sous le champ Profession. */
    dureeParProfession?: Record<string, string>;
  }[];
};
type LienApercu = { url: string; dataUrl: string };

type Prospect = {
  nom: string;
  prenom: string;
  telephone: string;
};

const PRODUITS: ProduitApercu[] = [
  { code: "orange_accidents_frais_medicaux", nom: "Accidents Frais Médicaux" },
  { code: "orange_incendie_habitation", nom: "Forfait Incendie Habitation" },
  { code: "orange_voyage", nom: "Assurance Voyage" },
];

/** Chiffres des garanties et durée du contrat : en gras et en bleu, avec leur unité (2026-12-04). */
function Chiffres({ texte }: { texte: string }) {
  // split() avec un groupe capturant : les chiffres occupent les rangs impairs.
  const morceaux = texte.split(/(\d(?:[\d\s.,]*\d)?(?:\s*(?:FCFA\/kg|FCFA|kg|mois|ans?\b|ampères|heures))?)/);
  return (
    <>
      {morceaux.map((morceau, i) => (i % 2 ? <b key={i} className="orange-preview-chiffre">{morceau}</b> : morceau))}
    </>
  );
}

function ChampTexte({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  min,
  max,
  minLength,
  maxLength,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "tel" | "date" | "number";
  required?: boolean;
  min?: number | string;
  max?: number | string;
  minLength?: number;
  maxLength?: number;
  hint?: string;
}) {
  const telephone = type === "tel";
  const telephoneInvalide = telephone && value.length > 0 && value.length !== 10;
  const dateInvalide =
    type === "date" &&
    !!value &&
    ((min !== undefined && value < String(min)) || (max !== undefined && value > String(max)));

  return (
    <div className="field">
      <label className="label">
        {label} {required && <span className="req">*</span>}
      </label>
      <input
        className="input"
        type={type}
        value={value}
        onChange={(event) =>
          onChange(telephone ? event.target.value.replace(/\D/g, "").slice(0, 10) : event.target.value)
        }
        required={required}
        min={min}
        max={max}
        minLength={telephone ? 10 : minLength}
        maxLength={telephone ? 10 : maxLength}
        inputMode={telephone ? "numeric" : undefined}
        pattern={telephone ? "[0-9]{10}" : undefined}
        aria-invalid={telephoneInvalide || dateInvalide || undefined}
      />
      {(hint || telephone) && (
        <span
          className="muted"
          style={{
            display: "block",
            marginTop: 4,
            fontSize: 12,
            color: telephoneInvalide || dateInvalide ? "var(--danger, #dc2626)" : undefined,
          }}
        >
          {telephoneInvalide
            ? `Numéro invalide : ${value.length}/10 chiffres.`
            : dateInvalide
              ? "Cette date n’est pas valide."
              : hint ?? "Saisissez exactement 10 chiffres."}
        </span>
      )}
    </div>
  );
}

function ChampChoix({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="field">
      <label className="label">{label} <span className="req">*</span></label>
      <select className="select" value={value} onChange={(event) => onChange(event.target.value)} required>
        <option value="">Choisir…</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </div>
  );
}

/**
 * Parcours de renouvellement de la clé Orange : un seul champ (le téléphone), la liste des contrats,
 * le choix de la durée quand il y en a plusieurs, puis le paiement Orange Money réel. Seuls les
 * contrats souscrits depuis cet aperçu sont proposés (jamais ceux des clients d'Orange).
 */
function ApercuRenouvellement({ paiementDisponible }: { paiementDisponible: boolean }) {
  const [telephone, setTelephone] = useState("");
  const [contrats, setContrats] = useState<ContratRenouvelable[] | null>(null);
  const [recherche, setRecherche] = useState(false);
  const [contratId, setContratId] = useState("");
  const [formule, setFormule] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const contrat = contrats?.find((c) => c.souscriptionId === contratId);
  const formuleChoisie =
    contrat?.formules.find((f) => f.formule === formule) ?? contrat?.formules.find((f) => f.formuleActuelle) ?? contrat?.formules[0];
  const montant = formuleChoisie?.montant ?? contrat?.montant ?? null;

  async function chercher(event: FormEvent) {
    event.preventDefault();
    setErreur("");
    setRecherche(true);
    setContratId("");
    try {
      const r = await api.post<{ contrats: ContratRenouvelable[] }>("/partenaires/orange-preview/renouvellement/contrats", { telephone });
      setContrats(r.contrats);
    } catch (e) {
      setErreur((e as Error).message);
      setContrats(null);
    } finally {
      setRecherche(false);
    }
  }

  async function payer() {
    if (!contrat) return;
    setErreur("");
    setEnvoi(true);
    try {
      const { paymentUrl } = await api.post<{ paymentUrl: string }>(
        `/partenaires/orange-preview/souscriptions/${contrat.souscriptionId}/renouvellement`,
        contrat.formules.length > 1 && formuleChoisie ? { formule: formuleChoisie.formule } : {}
      );
      window.location.href = paymentUrl;
    } catch (e) {
      setErreur((e as Error).message);
      setEnvoi(false);
    }
  }

  return (
    <div>
      <form onSubmit={(event) => void chercher(event)}>
        <ChampTexte
          label="Numéro de téléphone"
          type="tel"
          value={telephone}
          onChange={(valeur) => {
            setTelephone(valeur);
            setContrats(null);
          }}
          required
        />
        <button type="submit" className="btn btn-primary" disabled={recherche}>
          {recherche ? "Recherche…" : "Voir mes contrats"}
        </button>
      </form>

      {erreur && <div style={{ marginTop: 12 }}><ErrorBox message={erreur} /></div>}

      {contrats && (
        <section style={{ marginTop: 20 }} aria-live="polite">
          {contrats.length === 0 ? (
            <p className="muted" style={{ fontSize: 13 }}>
              Aucun contrat payé pour ce numéro. Seuls les contrats souscrits depuis cet aperçu sont proposés.
            </p>
          ) : (
            <div className="orange-preview-liste">
              {contrats.map((c) => (
                <button
                  key={c.souscriptionId}
                  type="button"
                  className="orange-preview-produit"
                  aria-pressed={contratId === c.souscriptionId}
                  style={contratId === c.souscriptionId ? { borderColor: "var(--sim-primary, #004b9c)", borderWidth: 2 } : undefined}
                  onClick={() => {
                    setContratId(c.souscriptionId);
                    setFormule("");
                  }}
                >
                  <span>
                    <span className="orange-preview-nom">{c.libelleProduit}</span>
                    <span className="orange-preview-prix">
                      Police {c.numeroPolice} · {c.statut === "expire" ? "expiré le" : "jusqu’au"} {dateFr(c.dateFin)}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
          {contrat && !contrat.renouvelable && (
            <p className="orange-preview-echec" style={{ marginTop: 12 }}>{contrat.motif}</p>
          )}
          {contrat?.renouvelable && contrat.formules.length > 1 && (
            <div style={{ marginTop: 12 }}>
              <ChampChoix
                label="Durée à ajouter"
                value={formuleChoisie?.formule ?? ""}
                onChange={setFormule}
                options={contrat.formules.map((f) => ({ value: f.formule, label: `${f.duree} — ${f.montant.toLocaleString("fr-FR")} FCFA` }))}
              />
            </div>
          )}
          {contrat?.renouvelable && contrat.formules.length <= 1 && contrat.dureeAjoutee && (
            <p style={{ marginTop: 12, fontSize: 13 }}>
              <strong>Durée ajoutée</strong> : <Chiffres texte={contrat.dureeAjoutee} />
            </p>
          )}
          {contrat?.renouvelable && montant !== null && (
            <button
              type="button"
              className="btn btn-primary"
              style={{ marginTop: 12 }}
              disabled={envoi || !paiementDisponible}
              onClick={() => void payer()}
            >
              {envoi ? "Ouverture d’Orange Money…" : `Payer ${fcfa(montant)} par Orange Money`}
            </button>
          )}
        </section>
      )}
    </div>
  );
}

export default function OrangePreview() {
  const { user } = useAuth();
  // Super Admin global et super-admins de branche (2026-12-09) : mêmes droits sur cet aperçu.
  const superAdmin = user?.role === "SUPER_ADMIN" || user?.role === "BRANCH_SUPER_ADMIN";
  const { data: lien, loading: lienLoading, error: lienError } = useFetch<LienApercu>(
    superAdmin ? "/partenaires/orange-preview/link" : null
  );
  const {
    data: catalogueOrange,
    loading: catalogueLoading,
    error: catalogueError,
  } = useFetch<CatalogueProduitsOrange>(superAdmin ? "/partenaires/orange-preview/catalogue" : null);
  const { data: statutOrange } = useFetch<StatutOrange>(superAdmin ? "/partenaires/orange-preview/status" : null);
  const paiementDisponible = statutOrange?.paiementDisponible ?? false;

  // Retour d'Orange : /admin/orange-preview?suivi=souscription|renouvellement&souscription=…[&paiement=echec]
  const [parametres, setParametres] = useSearchParams();
  const suiviSouscription = parametres.get("souscription");
  const suiviType = parametres.get("suivi") === "renouvellement" ? "renouvellement" : "souscription";

  const signatureRef = useRef<SignaturePadHandle>(null);
  const [envoi, setEnvoi] = useState(false);
  const [erreurEnvoi, setErreurEnvoi] = useState("");
  // Souscription créée mais dont la page Orange n'a pas pu s'ouvrir : le paiement peut être relancé.
  const [souscriptionNonPayee, setSouscriptionNonPayee] = useState<string | null>(null);

  const [selectedCode, setSelectedCode] = useState(PRODUITS[0].code);
  // false = accueil (« Je souscris » / « Renouvellement ») ; true = formulaire du produit.
  const [ouvert, setOuvert] = useState(false);
  // Bouton choisi à l'accueil : un seul parcours affiché à la fois sous les deux boutons.
  const [menu, setMenu] = useState<"" | "souscription" | "renouvellement">("");
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [prospect, setProspect] = useState<Prospect>({
    nom: "",
    prenom: "",
    telephone: "",
  });
  const [accidents, setAccidents] = useState({
    civilite: "M.",
    sexe: "",
    dateNaissance: "",
    typePiece: "",
    numeroPieceIdentite: "",
    profession: "",
    ville: "",
    commune: "",
    adresse: "",
    beneficiaireNom: "",
    beneficiaireTelephone: "",
  });
  const [incendie, setIncendie] = useState({
    capital: "",
    formule: "",
    confirmeConstruction: false,
    referenceFacture: "",
    nombrePieces: "",
    ville: "",
    commune: "",
    quartier: "",
  });
  const [voyage, setVoyage] = useState({
    formule: "",
    compagnie: "",
    lieuDepart: "",
    lieuArrivee: "",
    dateDepart: "",
    beneficiaireNom: "",
    beneficiaireTelephone: "",
  });
  const [photoCni, setPhotoCni] = useState<string | null>(null);
  const [photoSelfie, setPhotoSelfie] = useState<string | null>(null);
  const [photoFacture, setPhotoFacture] = useState<string | null>(null);

  const produit = PRODUITS.find((item) => item.code === selectedCode) ?? PRODUITS[0];
  const catalogueProduit = catalogueOrange?.produits.find((item) => item.code === selectedCode);
  const formulesProduit = catalogueProduit?.formules ?? [];
  const dureeSelonProfession = catalogueProduit?.dureeParProfession?.[accidents.profession];
  const formuleChoisieId =
    selectedCode === "orange_accidents_frais_medicaux"
      ? formulesProduit.length === 1
        ? formulesProduit[0].id
        : ""
      : selectedCode === "orange_incendie_habitation"
        ? incendie.formule
        : voyage.formule;
  const formuleChoisie = formulesProduit.find((formule) => formule.id === formuleChoisieId);

  if (!superAdmin) return <Navigate to="/admin" replace />;

  /** Corps envoyé au serveur : exactement celui de POST /api/partner/v1/souscriptions (clé Orange). */
  function corpsSouscription(signature: string): Record<string, unknown> | string {
    const identite = { nom: prospect.nom.trim(), prenom: prospect.prenom.trim(), telephone: prospect.telephone };
    if (selectedCode === "orange_accidents_frais_medicaux") {
      if (!photoCni || !photoSelfie) return "Ajoutez la photo de la pièce d’identité et le selfie.";
      return {
        produit: selectedCode,
        prospect: {
          ...identite,
          civilite: accidents.civilite,
          sexe: accidents.sexe,
          dateNaissance: accidents.dateNaissance,
          numeroPieceIdentite: accidents.numeroPieceIdentite.trim(),
        },
        formulaire: {
          profession: accidents.profession,
          ville: accidents.ville,
          commune: accidents.commune,
          adresse: accidents.adresse,
          typePiece: accidents.typePiece,
          beneficiaire: { nom: accidents.beneficiaireNom, telephone: accidents.beneficiaireTelephone },
          signature,
        },
        pieceIdentiteUrl: photoCni,
        selfieUrl: photoSelfie,
      };
    }
    if (selectedCode === "orange_incendie_habitation") {
      if (!incendie.formule) return "Choisissez l’option et la durée du contrat.";
      return {
        produit: selectedCode,
        formule: incendie.formule,
        prospect: identite,
        formulaire: {
          confirmeConstructionAssurable: incendie.confirmeConstruction,
          referenceFactureCieSodeci: incendie.referenceFacture,
          ...(photoFacture ? { factureCieSodeciUrl: photoFacture } : {}),
          nombrePieces: Number(incendie.nombrePieces),
          ville: incendie.ville,
          commune: incendie.commune,
          quartier: incendie.quartier,
          signature,
        },
      };
    }
    if (!voyage.formule) return "Choisissez une formule.";
    return {
      produit: selectedCode,
      formule: voyage.formule,
      prospect: identite,
      formulaire: {
        compagnie: voyage.compagnie,
        lieuDepart: voyage.lieuDepart,
        lieuArrivee: voyage.lieuArrivee,
        dateDepart: voyage.dateDepart,
        beneficiaire: { nom: voyage.beneficiaireNom, telephone: voyage.beneficiaireTelephone },
        signature,
      },
    };
  }

  /** Crée la souscription (comme Orange par l'API) puis ouvre la page de paiement Orange Money. */
  async function souscrire(event: FormEvent) {
    event.preventDefault();
    setErreurEnvoi("");
    setSouscriptionNonPayee(null);
    const signature = signatureRef.current?.isEmpty() ? null : signatureRef.current?.toDataURL() ?? null;
    if (!signature) return setErreurEnvoi("La signature est obligatoire.");
    const corps = corpsSouscription(signature);
    if (typeof corps === "string") return setErreurEnvoi(corps);

    setEnvoi(true);
    let id: string | null = null;
    try {
      ({ data: { id } } = await api.post<{ data: { id: string } }>("/partenaires/orange-preview/souscriptions", corps));
      await payerSouscription(id);
    } catch (e) {
      setErreurEnvoi((e as Error).message);
      if (id) setSouscriptionNonPayee(id);
      setEnvoi(false);
    }
  }

  /** Prime la plus basse du catalogue réel ; null si le produit n'a pas (encore) de formule. */
  function primeDepart(code: string): number | null {
    const primes = catalogueOrange?.produits.find((p) => p.code === code)?.formules.map((f) => f.prime) ?? [];
    return primes.length ? Math.min(...primes) : null;
  }

  function modifierProspect(champ: keyof Prospect, valeur: string) {
    setProspect((ancien) => ({ ...ancien, [champ]: valeur }));
  }

  async function copierLien() {
    setCopied(false);
    setCopyError("");
    if (!lien) return;
    if (!navigator.clipboard?.writeText) {
      setCopyError("La copie automatique n’est pas disponible dans ce navigateur.");
      return;
    }
    try {
      await navigator.clipboard.writeText(lien.url);
      setCopied(true);
    } catch {
      setCopyError("Impossible de copier le lien; veuillez le sélectionner manuellement.");
    }
  }

  return (
    <div className="orange-preview">
      <PageHeader
        title="Aperçu des produits Orange Money"
        subtitle="Testez le parcours de la clé Orange : souscription et renouvellement avec un vrai paiement Orange Money."
        actions={<Link className="btn btn-ghost" to="/admin/partenaires">Retour aux partenaires</Link>}
      />

      <div
        className={statutOrange && !paiementDisponible ? "orange-preview-avertissement orange-preview-indisponible" : "orange-preview-avertissement"}
        role="note"
      >
        {statutOrange && !paiementDisponible
          ? "Orange Money n’est pas configuré sur ce serveur : les formulaires s’affichent, mais aucun paiement ne peut être lancé."
          : "Paiement réel : le montant est débité du compte Orange Money utilisé et le contrat est émis (police, SMS au client). Les contrats de test sont rattachés au partenaire interne « SIM Assurances »."}
      </div>

      {suiviSouscription && (
        <SuiviPaiement
          key={`${suiviType}-${suiviSouscription}`}
          souscriptionId={suiviSouscription}
          type={suiviType}
          echec={parametres.get("paiement") === "echec"}
          onFermer={() => setParametres({}, { replace: true })}
        />
      )}

      <Card title="Lien et QR code d’aperçu" style={{ marginTop: 24 }}>
        <p style={{ marginTop: 0, color: "var(--text-2)", fontSize: 13 }}>
          Le lien et le QR ouvrent cet aperçu ; il faut être connecté en Super Admin (global ou de branche).
        </p>
        {lienLoading && <Loader label="Génération du lien et du QR code…" />}
        {lienError && <ErrorBox message={lienError} />}
        {lien && (
          <div style={{ display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
            <img
              src={lien.dataUrl}
              alt="QR code d’accès à l’aperçu des produits Orange Money"
              className="orange-preview-qr"
            />
            <div className="orange-preview-link-details">
              <a href={lien.url} target="_blank" rel="noreferrer" style={{ overflowWrap: "anywhere" }}>{lien.url}</a>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn btn-primary" onClick={() => void copierLien()}>
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                  {copied ? "Lien copié" : "Copier le lien"}
                </button>
                <a className="btn btn-ghost" href={lien.url} target="_blank" rel="noreferrer">
                  <ExternalLink size={16} /> Ouvrir
                </a>
                <a className="btn btn-ghost" href={lien.dataUrl} download="apercu-produits-orange.png">
                  <QrCode size={16} /> Télécharger le QR
                </a>
              </div>
              {copyError && <ErrorBox message={copyError} />}
            </div>
          </div>
        )}
      </Card>

      <div className="orange-preview-cadre">
        <div className="orange-preview-entete">
          <img src="/logo_sim.webp" alt="SIM Assurances" />
          <div className="orange-preview-titre">
            {ouvert ? produit.nom : "Assurances Orange Money"}
          </div>
          <div className="orange-preview-via">via SIM Assurances</div>
        </div>
        <div className="orange-preview-corps">
          {!ouvert ? (
            <>
              <div className="orange-preview-menu">
                <button
                  type="button"
                  className="orange-preview-choix"
                  aria-pressed={menu === "souscription"}
                  onClick={() => setMenu("souscription")}
                >
                  Je souscris
                </button>
                <button
                  type="button"
                  className="orange-preview-choix"
                  aria-pressed={menu === "renouvellement"}
                  onClick={() => setMenu("renouvellement")}
                >
                  Renouvellement
                </button>
              </div>

              {menu === "souscription" && (
                <>
                  <div className="orange-preview-invite">Je souscris à un produit</div>
                  <div className="orange-preview-aide">
                    Sélectionnez le produit qui vous intéresse pour poursuivre votre souscription.
                  </div>
                  {catalogueError && <ErrorBox message={`Impossible de charger les produits : ${catalogueError}`} />}
                  {catalogueLoading && <Loader label="Chargement des produits…" />}
                  {!catalogueLoading && !catalogueError && (
                    <div className="orange-preview-liste">
                      {PRODUITS.map((item) => {
                        const prime = primeDepart(item.code);
                        return (
                          <button
                            key={item.code}
                            type="button"
                            className="orange-preview-produit"
                            disabled={prime === null}
                            onClick={() => {
                              setSelectedCode(item.code);
                              setOuvert(true);
                            }}
                          >
                            <span>
                              <span className="orange-preview-nom">{item.nom}</span>
                              {prime === null ? (
                                <span className="orange-preview-bientot">Bientôt disponible</span>
                              ) : (
                                <span className="orange-preview-prix">À partir de {fcfa(prime)}</span>
                              )}
                            </span>
                            {prime !== null && <span className="orange-preview-fleche" aria-hidden="true">→</span>}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {menu === "renouvellement" && (
                <>
                  <div className="orange-preview-invite">Renouveler mon contrat</div>
                  <div className="orange-preview-aide">Saisissez le numéro de téléphone utilisé à la souscription.</div>
                  <ApercuRenouvellement paiementDisponible={paiementDisponible} />
                </>
              )}
            </>
          ) : (
            <form onSubmit={(event) => void souscrire(event)}>
              <button type="button" className="orange-preview-retour" onClick={() => setOuvert(false)}>
                ← Retour au choix du produit
              </button>
          {selectedCode === "orange_incendie_habitation" && (
            <section className="orange-preview-formula">
              <ChampChoix
                label="Option (capital garanti)"
                value={incendie.capital}
                // Une autre option change les primes : la durée est à rechoisir.
                onChange={(capital) => setIncendie((ancien) => ({ ...ancien, capital, formule: "" }))}
                options={[...new Set(formulesProduit.map((formule) => formule.capitalGaranti))]
                  .sort((a, b) => a - b)
                  .map((capital) => ({ value: String(capital), label: `${capital.toLocaleString("fr-FR")} FCFA` }))}
              />
              <ChampChoix
                label="Durée du contrat"
                value={incendie.formule}
                onChange={(formule) => setIncendie((ancien) => ({ ...ancien, formule }))}
                options={formulesProduit
                  .filter((formule) => String(formule.capitalGaranti) === incendie.capital)
                  .map((formule) => ({
                    value: formule.id,
                    label: `${formule.dureeContrat} — ${formule.prime.toLocaleString("fr-FR")} FCFA`,
                  }))}
              />
            </section>
          )}
          {selectedCode === "orange_voyage" && (
            <section className="orange-preview-formula">
              <ChampChoix
                label="Formule"
                value={voyage.formule}
                onChange={(formule) => setVoyage((ancien) => ({ ...ancien, formule }))}
                options={formulesProduit.map((formule) => ({
                  value: formule.id,
                  label: `${formule.prime.toLocaleString("fr-FR")} FCFA`,
                }))}
              />
            </section>
          )}
          <div
            aria-live="polite"
            style={{
              padding: 14,
              marginBottom: 18,
              border: "1px solid var(--border)",
              borderRadius: 8,
              background: "var(--card-bg, #fff)",
            }}
          >
            <strong style={{ fontSize: 14 }}>Garanties</strong>
            {catalogueLoading ? (
              <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>Chargement des garanties…</p>
            ) : catalogueError ? (
              <div style={{ marginTop: 8 }}><ErrorBox message={`Impossible de charger les garanties : ${catalogueError}`} /></div>
            ) : formuleChoisie ? (
              formuleChoisie.garanties.length > 0 ? (
                <ul style={{ margin: "8px 0 0", paddingLeft: 20, fontSize: 13 }}>
                  {formuleChoisie.garanties.map((garantie) => (
                    <li key={garantie.libelle} style={{ marginTop: 4 }}>
                      <strong>{garantie.libelle}</strong>
                      {garantie.montant !== null && <> : <Chiffres texte={`${garantie.montant.toLocaleString("fr-FR")} FCFA`} /></>}
                      {garantie.detail && (
                        <Chiffres texte={garantie.montant !== null ? ` (${garantie.detail})` : ` : ${garantie.detail}`} />
                      )}
                    </li>
                  ))}
                  {formuleChoisie.dureeContrat && !catalogueProduit?.dureeParProfession && (
                    <li style={{ marginTop: 4 }}>
                      <strong>Durée du contrat</strong> : <Chiffres texte={formuleChoisie.dureeContrat} />
                    </li>
                  )}
                </ul>
              ) : (
                <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>Aucune garantie n’est configurée pour cette formule.</p>
              )
            ) : (
              <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>
                {selectedCode === "orange_accidents_frais_medicaux"
                  ? "Aucune formule tarifaire n’est configurée pour ce produit."
                  : "Choisissez une formule pour afficher les garanties correspondantes."}
              </p>
            )}
            {catalogueProduit?.mentionGaranties && (
              <p className="orange-preview-obligatoire" style={{ margin: "10px 0 0", paddingTop: 8, borderTop: "1px solid var(--border)", fontSize: 13 }}>
                <Chiffres texte={catalogueProduit.mentionGaranties} />
              </p>
            )}
          </div>
          {catalogueProduit?.accroche && (
            <div style={{ padding: 12, marginBottom: 18, borderRadius: 8, background: "var(--sim-primary-50, #e6f1fb)", color: "var(--sim-primary, #004b9c)", fontSize: 14, fontWeight: 600, textAlign: "center" }}>
              {catalogueProduit.accroche}
            </div>
          )}

          <section>
            <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>
              {selectedCode === "orange_incendie_habitation" ? "Souscripteur" : "Assuré"}
            </h3>
            <div className="orange-preview-grid">
              <ChampTexte label="Nom" value={prospect.nom} onChange={(value) => modifierProspect("nom", value)} required maxLength={120} />
              <ChampTexte label="Prénom" value={prospect.prenom} onChange={(value) => modifierProspect("prenom", value)} required maxLength={120} />
              <ChampTexte label="Téléphone" type="tel" value={prospect.telephone} onChange={(value) => modifierProspect("telephone", value)} required minLength={10} maxLength={10} />
              {selectedCode === "orange_accidents_frais_medicaux" && (
                <>
                  <ChampChoix
                    label="Civilité"
                    value={accidents.civilite}
                    onChange={(civilite) => setAccidents((ancien) => ({ ...ancien, civilite }))}
                    options={[{ value: "M.", label: "M." }, { value: "MLLE", label: "Mlle" }, { value: "MME", label: "Mme" }]}
                  />
                  <ChampChoix
                    label="Sexe"
                    value={accidents.sexe}
                    onChange={(sexe) => setAccidents((ancien) => ({ ...ancien, sexe }))}
                    options={[{ value: "masculin", label: "Masculin" }, { value: "feminin", label: "Féminin" }]}
                  />
                  <ChampTexte label="Date de naissance" type="date" value={accidents.dateNaissance} onChange={(dateNaissance) => setAccidents((ancien) => ({ ...ancien, dateNaissance }))} required max={new Date().toISOString().slice(0, 10)} />
                  <ChampChoix
                    label="Type de pièce"
                    value={accidents.typePiece}
                    onChange={(typePiece) => setAccidents((ancien) => ({ ...ancien, typePiece }))}
                    options={[{ value: "CNI", label: "CNI" }, { value: "Passeport", label: "Passeport" }, { value: "Autres", label: "Autres" }]}
                  />
                  <ChampTexte label="Numéro de la pièce d’identité" value={accidents.numeroPieceIdentite} onChange={(numeroPieceIdentite) => setAccidents((ancien) => ({ ...ancien, numeroPieceIdentite }))} required maxLength={60} />
                </>
              )}
            </div>
          </section>

          {selectedCode === "orange_accidents_frais_medicaux" && (
            <>
              <section style={{ marginTop: 12 }}>
                <div className="orange-preview-grid">
                  <div>
                    <ChampChoix
                      label="Profession"
                      value={accidents.profession}
                      onChange={(profession) => setAccidents((ancien) => ({ ...ancien, profession }))}
                      options={[
                        { value: "livreur", label: "Livreur" },
                        { value: "moto_taxi", label: "Moto-taxi" },
                        { value: "autre", label: "Autre" },
                      ]}
                    />
                    <div aria-live="polite" style={{ fontSize: 13, marginTop: 6 }}>
                      {dureeSelonProfession && (
                        <>
                          <strong>Durée du contrat</strong> : <Chiffres texte={dureeSelonProfession} />
                        </>
                      )}
                    </div>
                  </div>
                  <ChampTexte label="Ville" value={accidents.ville} onChange={(ville) => setAccidents((ancien) => ({ ...ancien, ville }))} required maxLength={120} />
                  <ChampTexte label="Commune" value={accidents.commune} onChange={(commune) => setAccidents((ancien) => ({ ...ancien, commune }))} required maxLength={120} />
                  <ChampTexte label="Adresse" value={accidents.adresse} onChange={(adresse) => setAccidents((ancien) => ({ ...ancien, adresse }))} required maxLength={200} />
                  <ChampTexte label="Nom & Prénoms du bénéficiaire en cas de décès" value={accidents.beneficiaireNom} onChange={(beneficiaireNom) => setAccidents((ancien) => ({ ...ancien, beneficiaireNom }))} required minLength={2} maxLength={120} />
                  <ChampTexte label="Numéro du bénéficiaire en cas de décès" type="tel" value={accidents.beneficiaireTelephone} onChange={(beneficiaireTelephone) => setAccidents((ancien) => ({ ...ancien, beneficiaireTelephone }))} required minLength={10} maxLength={10} />
                </div>
              </section>
              <section style={{ marginTop: 20 }}>
                <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Pièce d’identité et signature</h3>
                <div className="orange-preview-grid orange-preview-media-grid">
                  <PhotoCapture label="Photo de la pièce d’identité" value={photoCni} onChange={setPhotoCni} required />
                  <PhotoCapture label="Selfie (photo de la carte de prise en charge)" value={photoSelfie} onChange={setPhotoSelfie} required />
                  <SignaturePad ref={signatureRef} label="Signature de l’assuré" />
                </div>
              </section>
            </>
          )}

          {selectedCode === "orange_incendie_habitation" && (
            <>
              <section style={{ marginTop: 20 }}>
                <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Habitation</h3>
                <div className="orange-preview-grid">
                  <ChampTexte label="Nombre de pièces" type="number" value={incendie.nombrePieces} onChange={(nombrePieces) => setIncendie((ancien) => ({ ...ancien, nombrePieces }))} required min={1} max={100} />
                  <ChampTexte label="Ville" value={incendie.ville} onChange={(ville) => setIncendie((ancien) => ({ ...ancien, ville }))} required maxLength={120} />
                  <ChampTexte label="Commune" value={incendie.commune} onChange={(commune) => setIncendie((ancien) => ({ ...ancien, commune }))} required maxLength={120} />
                  <ChampTexte label="Quartier" value={incendie.quartier} onChange={(quartier) => setIncendie((ancien) => ({ ...ancien, quartier }))} required maxLength={120} />
                </div>
                <label style={{ display: "flex", gap: 10, alignItems: "flex-start", marginTop: 12, fontSize: 13, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    style={{ marginTop: 2, flexShrink: 0 }}
                    checked={incendie.confirmeConstruction}
                    onChange={(event) => setIncendie((ancien) => ({ ...ancien, confirmeConstruction: event.target.checked }))}
                    required
                  />
                  <span className="orange-preview-obligatoire">{catalogueProduit?.confirmationConstruction} *</span>
                </label>
              </section>
              <section style={{ marginTop: 20 }}>
                <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Facture CIE/SODECI</h3>
                <p className="muted" style={{ fontSize: 12 }}>La référence est obligatoire ; la photo de la facture est facultative.</p>
                <div className="orange-preview-grid orange-preview-media-grid">
                  <ChampTexte label="Référence CIE/SODECI" value={incendie.referenceFacture} onChange={(referenceFacture) => setIncendie((ancien) => ({ ...ancien, referenceFacture }))} required maxLength={120} />
                  <PhotoCapture label="Photo facture CIE/SODECI (facultative)" value={photoFacture} onChange={setPhotoFacture} />
                  <SignaturePad ref={signatureRef} label="Signature du souscripteur" />
                </div>
              </section>
            </>
          )}

          {selectedCode === "orange_voyage" && (
            <>
              <section style={{ marginTop: 20 }}>
                <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Trajet</h3>
                <div className="orange-preview-grid">
                  <ChampTexte label="Compagnie de transport" value={voyage.compagnie} onChange={(compagnie) => setVoyage((ancien) => ({ ...ancien, compagnie }))} required maxLength={120} />
                  <ChampTexte label="Lieu de départ" value={voyage.lieuDepart} onChange={(lieuDepart) => setVoyage((ancien) => ({ ...ancien, lieuDepart }))} required maxLength={120} />
                  <ChampTexte label="Lieu d’arrivée" value={voyage.lieuArrivee} onChange={(lieuArrivee) => setVoyage((ancien) => ({ ...ancien, lieuArrivee }))} required maxLength={120} />
                  <ChampTexte label="Date de départ" type="date" value={voyage.dateDepart} onChange={(dateDepart) => setVoyage((ancien) => ({ ...ancien, dateDepart }))} required min={new Date().toISOString().slice(0, 10)} />
                  <ChampTexte label="Nom & Prénoms de la personne en cas d’urgence" value={voyage.beneficiaireNom} onChange={(beneficiaireNom) => setVoyage((ancien) => ({ ...ancien, beneficiaireNom }))} required minLength={2} maxLength={120} />
                  <ChampTexte label="Numéro de la personne en cas d’urgence" type="tel" value={voyage.beneficiaireTelephone} onChange={(beneficiaireTelephone) => setVoyage((ancien) => ({ ...ancien, beneficiaireTelephone }))} required minLength={10} maxLength={10} />
                </div>
              </section>
              <section style={{ marginTop: 20 }}>
                <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Signature</h3>
                <SignaturePad ref={signatureRef} label="Signature de l’assuré" />
              </section>
            </>
          )}

              <section className="orange-preview-paiement">
                <div className="orange-preview-moyen" aria-label="Moyen de paiement">
                  <span className="orange-preview-moyen-logo" aria-hidden="true">OM</span>
                  <span>
                    <strong>Orange Money</strong>
                    <span className="muted" style={{ display: "block", fontSize: 12 }}>
                      Seul moyen de paiement de la clé Orange.
                    </span>
                  </span>
                </div>
                {erreurEnvoi && <ErrorBox message={erreurEnvoi} />}
                {souscriptionNonPayee && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setErreurEnvoi("");
                      void payerSouscription(souscriptionNonPayee).catch((e: Error) => setErreurEnvoi(e.message));
                    }}
                  >
                    Réessayer d’ouvrir le paiement
                  </button>
                )}
                <button
                  type="submit"
                  className="btn btn-primary orange-preview-payer"
                  disabled={envoi || !paiementDisponible || !formuleChoisie}
                >
                  {envoi
                    ? "Ouverture d’Orange Money…"
                    : formuleChoisie
                      ? `Payer ${fcfa(formuleChoisie.prime)} par Orange Money`
                      : "Choisissez une formule"}
                </button>
              </section>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
