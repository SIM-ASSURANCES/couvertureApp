import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { Check, Copy, ExternalLink, QrCode } from "lucide-react";
import "./OrangePreview.css";
import { useAuth } from "../../auth";
import { Card, ErrorBox, Loader, PageHeader, fcfa } from "../../components/ui";
import PhotoCapture from "../../components/PhotoCapture";
import SignaturePad from "../../components/SignaturePad";
import { useFetch } from "../../useFetch";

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
 * le choix de la durée quand il y en a plusieurs. Les contrats montrés sont des exemples.
 */
function ApercuRenouvellement({ formulesIncendie }: { formulesIncendie: FormuleProduitOrange[] }) {
  const [telephone, setTelephone] = useState("");
  const [recherche, setRecherche] = useState(false);
  const [contrat, setContrat] = useState("");
  const [formule, setFormule] = useState("");
  const durees = formulesIncendie.filter((f) => f.capitalGaranti === 500_000).sort((a, b) => a.prime - b.prime);
  const choisie = durees.find((f) => f.id === formule) ?? durees[0];
  const contrats = [
    { id: "incendie", nom: "Forfait Incendie Habitation", detail: "Police POL-INC-EXEMPLE · capital 500 000 FCFA" },
    { id: "accidents", nom: "Accidents Frais Médicaux", detail: "Police POL-ORA-EXEMPLE · 2 mois — 1 000 FCFA" },
  ];
  const montant = contrat === "accidents" ? 1000 : choisie?.prime;

  return (
    <div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setRecherche(true);
          setContrat("");
        }}
      >
        <ChampTexte
          label="Numéro de téléphone"
          type="tel"
          value={telephone}
          onChange={(valeur) => {
            setTelephone(valeur);
            setRecherche(false);
          }}
          required
        />
        <button type="submit" className="btn btn-primary">Voir mes contrats</button>
      </form>

      {recherche && (
        <section style={{ marginTop: 20 }} aria-live="polite">
          <p className="muted" style={{ fontSize: 12 }}>Exemple d’affichage : aucun contrat réel n’est recherché.</p>
          <div className="orange-preview-liste">
            {contrats.map((c) => (
              <button
                key={c.id}
                type="button"
                className="orange-preview-produit"
                aria-pressed={contrat === c.id}
                style={contrat === c.id ? { borderColor: "var(--sim-primary, #004b9c)", borderWidth: 2 } : undefined}
                onClick={() => setContrat(c.id)}
              >
                <span>
                  <span className="orange-preview-nom">{c.nom}</span>
                  <span className="orange-preview-prix">{c.detail}</span>
                </span>
              </button>
            ))}
          </div>
          {contrat === "incendie" && (
            <div style={{ marginTop: 12 }}>
              <ChampChoix
                label="Durée à ajouter"
                value={choisie?.id ?? ""}
                onChange={setFormule}
                options={durees.map((f) => ({ value: f.id, label: `${f.dureeContrat} — ${f.prime.toLocaleString("fr-FR")} FCFA` }))}
              />
            </div>
          )}
          {contrat && montant !== undefined && (
            <button type="button" className="btn btn-primary" style={{ marginTop: 12 }} disabled>
              Payer {fcfa(montant)} par Orange Money
            </button>
          )}
        </section>
      )}
    </div>
  );
}

export default function OrangePreview() {
  const { user } = useAuth();
  const globalSuperAdmin = user?.role === "SUPER_ADMIN";
  const { data: lien, loading: lienLoading, error: lienError } = useFetch<LienApercu>(
    globalSuperAdmin ? "/partenaires/orange-preview/link" : null
  );
  const {
    data: catalogueOrange,
    loading: catalogueLoading,
    error: catalogueError,
  } = useFetch<CatalogueProduitsOrange>(globalSuperAdmin ? "/partenaires/orange-preview/catalogue" : null);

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
    civilite: "",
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

  if (!globalSuperAdmin) return <Navigate to="/admin" replace />;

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
        subtitle="Consultez les produits, formulaires et garanties. Aucune souscription ni aucun paiement ne peut être lancé depuis cette page."
        actions={<Link className="btn btn-ghost" to="/admin/partenaires">Retour aux partenaires</Link>}
      />

      <Card title="Lien et QR code d’aperçu" style={{ marginTop: 24 }}>
        <p style={{ marginTop: 0, color: "var(--text-2)", fontSize: 13 }}>
          Le lien et le QR sont réservés au Super Admin global connecté et permettent de consulter les trois produits et leurs formulaires.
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
                  <ApercuRenouvellement
                    formulesIncendie={catalogueOrange?.produits.find((p) => p.code === "orange_incendie_habitation")?.formules ?? []}
                  />
                </>
              )}
            </>
          ) : (
            <div>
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
                  <SignaturePad label="Signature de l’assuré" />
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
                  <SignaturePad label="Signature du souscripteur" />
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
                <SignaturePad label="Signature de l’assuré" />
              </section>
            </>
          )}

            </div>
          )}
        </div>
      </div>
    </div>
  );
}
