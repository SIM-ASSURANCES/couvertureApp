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
type FormuleProduitOrange = { id: string; prime: number; garanties: GarantieProduit[] };
type CatalogueProduitsOrange = {
  produits: { code: string; formules: FormuleProduitOrange[] }[];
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
  // false = liste des produits (comme le choix de produit public) ; true = formulaire du produit.
  const [ouvert, setOuvert] = useState(false);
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
    adresse: "",
    typePiece: "",
    numeroPieceIdentite: "",
    profession: "",
    ville: "",
    commune: "",
    beneficiaireNom: "",
    beneficiaireTelephone: "",
  });
  const [incendie, setIncendie] = useState({
    formule: "",
    typeConstruction: "",
    numeroPieceIdentite: "",
    referenceCie: "",
    referenceSodeci: "",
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
  const [photoCie, setPhotoCie] = useState<string | null>(null);
  const [photoSodeci, setPhotoSodeci] = useState<string | null>(null);

  const produit = PRODUITS.find((item) => item.code === selectedCode) ?? PRODUITS[0];
  const formulesProduit =
    catalogueOrange?.produits.find((item) => item.code === selectedCode)?.formules ?? [];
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
          <div className="orange-preview-titre">{ouvert ? produit.nom : "Assurances Orange Money"}</div>
          <div className="orange-preview-via">via SIM Assurances</div>
        </div>
        <div className="orange-preview-corps">
          {!ouvert ? (
            <>
              <div className="orange-preview-invite">Choisissez votre produit</div>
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
          ) : (
            <div>
              <button type="button" className="orange-preview-retour" onClick={() => setOuvert(false)}>
                ← Retour au choix du produit
              </button>
          {selectedCode === "orange_incendie_habitation" && (
            <section className="orange-preview-formula">
              <ChampChoix
                label="Formule"
                value={incendie.formule}
                onChange={(formule) => setIncendie((ancien) => ({ ...ancien, formule }))}
                options={formulesProduit.map((formule) => ({
                  value: formule.id,
                  label: `${formule.prime.toLocaleString("fr-FR")} FCFA`,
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
            <strong style={{ fontSize: 14 }}>
              Garanties{formuleChoisie ? ` — formule ${formuleChoisie.prime.toLocaleString("fr-FR")} FCFA` : ""}
            </strong>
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
                      {garantie.montant !== null && ` : ${garantie.montant.toLocaleString("fr-FR")} FCFA`}
                      {garantie.detail && ` (${garantie.detail})`}
                    </li>
                  ))}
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
          </div>
          <div style={{ padding: 12, marginBottom: 18, borderRadius: 8, background: "var(--sim-primary-50, #e6f1fb)", color: "var(--sim-primary, #004b9c)", fontSize: 13 }}>
            Aperçu interactif uniquement : les informations saisies et les photos sélectionnées restent dans cette page et ne sont ni envoyées ni enregistrées.
          </div>

          <section>
            <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Souscripteur</h3>
            <div className="orange-preview-grid">
              <ChampTexte label="Nom" value={prospect.nom} onChange={(value) => modifierProspect("nom", value)} required maxLength={120} />
              <ChampTexte label="Prénom" value={prospect.prenom} onChange={(value) => modifierProspect("prenom", value)} required maxLength={120} />
              <ChampTexte label="Téléphone" type="tel" value={prospect.telephone} onChange={(value) => modifierProspect("telephone", value)} required minLength={10} maxLength={10} />
            </div>
          </section>

          {selectedCode === "orange_accidents_frais_medicaux" && (
            <>
              <section style={{ marginTop: 20 }}>
                <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Identité (carte de prise en charge)</h3>
                <div className="orange-preview-grid">
                  <ChampChoix
                    label="Civilité"
                    value={accidents.civilite}
                    onChange={(civilite) => setAccidents((ancien) => ({ ...ancien, civilite }))}
                    options={[{ value: "M.", label: "M." }, { value: "MME", label: "Mme" }, { value: "MLLE", label: "Mlle" }]}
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
                    options={[{ value: "CNI", label: "CNI" }, { value: "Passeport", label: "Passeport" }]}
                  />
                  <ChampTexte label="Numéro de la pièce" value={accidents.numeroPieceIdentite} onChange={(numeroPieceIdentite) => setAccidents((ancien) => ({ ...ancien, numeroPieceIdentite }))} required maxLength={60} />
                </div>
              </section>
              <section style={{ marginTop: 20 }}>
                <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Activité et lieu de résidence</h3>
                <div className="orange-preview-grid">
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
                  <ChampTexte label="Ville" value={accidents.ville} onChange={(ville) => setAccidents((ancien) => ({ ...ancien, ville }))} required maxLength={120} />
                  <ChampTexte label="Commune" value={accidents.commune} onChange={(commune) => setAccidents((ancien) => ({ ...ancien, commune }))} required maxLength={120} />
                  <ChampTexte label="Adresse" value={accidents.adresse} onChange={(adresse) => setAccidents((ancien) => ({ ...ancien, adresse }))} required maxLength={200} />
                  <ChampTexte label="Nom du bénéficiaire" value={accidents.beneficiaireNom} onChange={(beneficiaireNom) => setAccidents((ancien) => ({ ...ancien, beneficiaireNom }))} required minLength={2} maxLength={120} />
                  <ChampTexte label="Téléphone du bénéficiaire" type="tel" value={accidents.beneficiaireTelephone} onChange={(beneficiaireTelephone) => setAccidents((ancien) => ({ ...ancien, beneficiaireTelephone }))} required minLength={10} maxLength={10} />
                </div>
              </section>
              <section style={{ marginTop: 20 }}>
                <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Pièce d’identité et signature</h3>
                <div className="orange-preview-grid orange-preview-media-grid">
                  <PhotoCapture label="Photo de la pièce d’identité" value={photoCni} onChange={setPhotoCni} required />
                  <PhotoCapture label="Selfie (photo de la carte de prise en charge)" value={photoSelfie} onChange={setPhotoSelfie} required />
                  <SignaturePad label="Signature du souscripteur" />
                </div>
              </section>
            </>
          )}

          {selectedCode === "orange_incendie_habitation" && (
            <>
              <section style={{ marginTop: 20 }}>
                <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Habitation</h3>
                <div className="orange-preview-grid">
                  <ChampChoix
                    label="Type de construction"
                    value={incendie.typeConstruction}
                    onChange={(typeConstruction) => setIncendie((ancien) => ({ ...ancien, typeConstruction }))}
                    options={[
                      { value: "bois", label: "Bois" },
                      { value: "dur", label: "Dur" },
                      { value: "toit_paille", label: "Toit en paille" },
                      { value: "banco", label: "Banco" },
                    ]}
                  />
                  <ChampTexte label="Nombre de pièces" type="number" value={incendie.nombrePieces} onChange={(nombrePieces) => setIncendie((ancien) => ({ ...ancien, nombrePieces }))} required min={1} max={100} />
                  <ChampTexte label="Numéro de pièce d’identité" value={incendie.numeroPieceIdentite} onChange={(numeroPieceIdentite) => setIncendie((ancien) => ({ ...ancien, numeroPieceIdentite }))} required maxLength={60} />
                  <ChampTexte label="Ville" value={incendie.ville} onChange={(ville) => setIncendie((ancien) => ({ ...ancien, ville }))} required maxLength={120} />
                  <ChampTexte label="Commune" value={incendie.commune} onChange={(commune) => setIncendie((ancien) => ({ ...ancien, commune }))} required maxLength={120} />
                  <ChampTexte label="Quartier" value={incendie.quartier} onChange={(quartier) => setIncendie((ancien) => ({ ...ancien, quartier }))} required maxLength={120} />
                </div>
              </section>
              <section style={{ marginTop: 20 }}>
                <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Factures CIE et SODECI</h3>
                <p className="muted" style={{ fontSize: 12 }}>Les deux sont demandées : pour chacune, la référence ou une photo.</p>
                <div className="orange-preview-grid orange-preview-media-grid">
                  <div>
                    <ChampTexte label="Référence facture CIE" value={incendie.referenceCie} onChange={(referenceCie) => setIncendie((ancien) => ({ ...ancien, referenceCie }))} maxLength={120} />
                    <PhotoCapture label="Photo facture CIE (facultative si référence saisie)" value={photoCie} onChange={setPhotoCie} />
                  </div>
                  <div>
                    <ChampTexte label="Référence facture SODECI" value={incendie.referenceSodeci} onChange={(referenceSodeci) => setIncendie((ancien) => ({ ...ancien, referenceSodeci }))} maxLength={120} />
                    <PhotoCapture label="Photo facture SODECI (facultative si référence saisie)" value={photoSodeci} onChange={setPhotoSodeci} />
                  </div>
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
                  <ChampTexte label="Nom du bénéficiaire" value={voyage.beneficiaireNom} onChange={(beneficiaireNom) => setVoyage((ancien) => ({ ...ancien, beneficiaireNom }))} required minLength={2} maxLength={120} />
                  <ChampTexte label="Téléphone du bénéficiaire" type="tel" value={voyage.beneficiaireTelephone} onChange={(beneficiaireTelephone) => setVoyage((ancien) => ({ ...ancien, beneficiaireTelephone }))} required minLength={10} maxLength={10} />
                </div>
              </section>
              <section style={{ marginTop: 20 }}>
                <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Signature</h3>
                <SignaturePad label="Signature du souscripteur" />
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
