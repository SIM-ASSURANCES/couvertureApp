import { useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { API_BASE } from "../../api";

// Assurance Santé de groupe (2026-12-11) — demande d'une entreprise, association ou groupement.
// Pas de prime affichée ni de paiement : la demande part chez SIM Assurances, qui l'étudie et
// recontacte l'entité. Champs et contrôles : backend/src/services/santeGroupe.ts (le serveur arbitre).

type TypeEntite = "entreprise" | "association" | "groupement";
type Categorie = "statistiques" | "questionnaire";
interface Fichier {
  categorie: Categorie;
  nom: string;
  url: string;
}

const TYPES: { valeur: TypeEntite; libelle: string; pictogramme: string }[] = [
  { valeur: "entreprise", libelle: "Entreprise", pictogramme: "🏢" },
  { valeur: "association", libelle: "Association", pictogramme: "🤝" },
  { valeur: "groupement", libelle: "Groupement", pictogramme: "👥" },
];

const MAX_FICHIERS = 6;
const MAX_OCTETS = 3 * 1024 * 1024;
const FORMATS = ".pdf,.png,.jpg,.jpeg,.webp,.xls,.xlsx,.doc,.docx";

const carte: CSSProperties = { background: "#fff", borderRadius: 16, padding: "18px 18px", marginBottom: 14, boxShadow: "0 1px 3px rgba(15,27,45,0.08)" };
const champ: CSSProperties = {
  width: "100%",
  padding: "12px 14px",
  border: "1.5px solid #dde3ec",
  borderRadius: 10,
  fontSize: 15,
  fontFamily: "inherit",
  boxSizing: "border-box",
  background: "#fff",
};

function Etiquette({ children, facultatif }: { children: ReactNode; facultatif?: boolean }) {
  return (
    <div style={{ fontWeight: 700, fontSize: 13, color: "#0f1b2d", margin: "12px 0 6px" }}>
      {children}
      {facultatif ? <span style={{ color: "#5b6b80", fontWeight: 500 }}> (facultatif)</span> : <span style={{ color: "#dc2626" }}> *</span>}
    </div>
  );
}

function Choix({ actif, onClick, children }: { actif: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        flex: "1 1 0",
        minWidth: 0,
        padding: "12px 6px",
        borderRadius: 12,
        border: `2px solid ${actif ? "#004b9c" : "#dde3ec"}`,
        background: actif ? "#e6f1fb" : "#fff",
        color: actif ? "#004b9c" : "#0f1b2d",
        fontWeight: 700,
        fontSize: 13.5,
        cursor: "pointer",
        fontFamily: "inherit",
      }}
    >
      {children}
    </button>
  );
}

function lireFichier(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error(`Lecture impossible : ${f.name}`));
    r.readAsDataURL(f);
  });
}

export default function SanteEntreprise() {
  const { token } = useParams<{ token?: string }>();
  const navigate = useNavigate();

  const [typeEntite, setTypeEntite] = useState<TypeEntite | null>(null);
  const [nomEntite, setNomEntite] = useState("");
  const [domaineActivite, setDomaineActivite] = useState("");
  const [taux, setTaux] = useState<70 | 80 | null>(null);
  const [dejaAssuree, setDejaAssuree] = useState<boolean | null>(null);
  const [assureurPrecedent, setAssureurPrecedent] = useState("");
  const [statistiques, setStatistiques] = useState("");
  const [email, setEmail] = useState("");
  const [telephone, setTelephone] = useState("");
  const [familles, setFamilles] = useState("");
  const [solos, setSolos] = useState("");
  const [fichiers, setFichiers] = useState<Fichier[]>([]);
  const [erreur, setErreur] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [envoyee, setEnvoyee] = useState(false);

  const [telechargement, setTelechargement] = useState(false);

  /** Même mécanisme que les factures (blob + lien) : fonctionne aussi dans l'app mobile. */
  async function telechargerQuestionnaire() {
    setErreur("");
    setTelechargement(true);
    try {
      const r = await fetch(`${API_BASE}/public/sante/questionnaire-vierge.pdf`);
      if (!r.ok) throw new Error("Téléchargement impossible, réessayez dans un instant.");
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = "questionnaire-sante-SIM-Assurances.pdf";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setErreur((err as Error).message);
    } finally {
      setTelechargement(false);
    }
  }

  async function ajouterFichiers(categorie: Categorie, liste: FileList | null) {
    if (!liste) return;
    setErreur("");
    const nouveaux: Fichier[] = [];
    for (const f of Array.from(liste)) {
      if (fichiers.length + nouveaux.length >= MAX_FICHIERS) {
        setErreur(`${MAX_FICHIERS} fichiers au plus.`);
        break;
      }
      if (f.size > MAX_OCTETS) {
        setErreur(`« ${f.name} » dépasse 3 Mo.`);
        continue;
      }
      nouveaux.push({ categorie, nom: f.name, url: await lireFichier(f) });
    }
    setFichiers((a) => [...a, ...nouveaux]);
  }

  function listeFichiers(categorie: Categorie) {
    const liste = fichiers.map((f, i) => ({ f, i })).filter(({ f }) => f.categorie === categorie);
    if (liste.length === 0) return null;
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
        {liste.map(({ f, i }) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, background: "#f4f7fb", borderRadius: 8, padding: "6px 10px" }}>
            <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>📎 {f.nom}</span>
            <button
              type="button"
              onClick={() => setFichiers((a) => a.filter((_, j) => j !== i))}
              style={{ border: "none", background: "none", color: "#dc2626", cursor: "pointer", fontWeight: 700 }}
              aria-label={`Retirer ${f.nom}`}
            >
              ✕
            </button>
          </div>
        ))}
      </div>
    );
  }

  async function envoyer(e: FormEvent) {
    e.preventDefault();
    setErreur("");
    if (!typeEntite) return setErreur("Choisissez le type d'entité.");
    if (!taux) return setErreur("Choisissez la formule souhaitée (70 % ou 80 %).");
    if (dejaAssuree === null) return setErreur("Indiquez si l'entité était déjà assurée.");
    const nbFamilles = Number(familles || 0);
    const nbSolos = Number(solos || 0);
    if (nbFamilles + nbSolos < 1) return setErreur("Indiquez l'effectif souhaité (familles et/ou solos).");
    if (dejaAssuree && !statistiques.trim() && !fichiers.some((f) => f.categorie === "statistiques")) {
      return setErreur("Joignez ou décrivez les statistiques de la couverture antérieure.");
    }
    setEnvoi(true);
    try {
      const r = await fetch(`${API_BASE}/public/sante/entreprise`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          qrToken: token,
          typeEntite,
          nomEntite: nomEntite.trim(),
          domaineActivite: domaineActivite.trim(),
          tauxPriseEnCharge: taux,
          dejaAssuree,
          assureurPrecedent: dejaAssuree ? assureurPrecedent.trim() || undefined : undefined,
          statistiquesAnterieures: dejaAssuree ? statistiques.trim() || undefined : undefined,
          email: email.trim(),
          telephone: telephone.trim(),
          nombreFamilles: nbFamilles,
          nombreSolos: nbSolos,
          fichiers: fichiers.filter((f) => dejaAssuree || f.categorie !== "statistiques"),
        }),
      });
      const json = await r.json().catch(() => null);
      if (!r.ok) throw new Error(json?.error || "Envoi impossible, réessayez.");
      setEnvoyee(true);
      window.scrollTo(0, 0);
    } catch (err) {
      setErreur((err as Error).message);
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <div style={{ minHeight: "100vh", background: "#f4f7fb", fontFamily: "Montserrat, sans-serif", color: "#0f1b2d" }}>
      <div style={{ background: "linear-gradient(135deg, #004b9c 0%, #16215e 100%)", padding: "24px 20px", color: "#fff" }}>
        <div style={{ maxWidth: 520, margin: "0 auto" }}>
          <img src="/logo_sim.webp" alt="SIM Assurances" style={{ height: 24, display: "block", marginBottom: 10 }} />
          <div style={{ fontSize: 13, opacity: 0.85 }}>Assurances Santé</div>
          <div style={{ fontSize: 17, fontWeight: 700 }}>Assurance santé de groupe</div>
        </div>
      </div>

      <div style={{ maxWidth: 520, margin: "0 auto", padding: "20px 16px 60px" }}>
        {token && !envoyee && (
          <button
            type="button"
            onClick={() => navigate(-1)}
            style={{ background: "none", border: "none", padding: 0, marginBottom: 14, color: "#004b9c", fontWeight: 600, fontSize: 13, cursor: "pointer" }}
          >
            ← Retour aux produits Santé
          </button>
        )}

        {envoyee ? (
          <div style={{ ...carte, textAlign: "center" }}>
            <div style={{ fontSize: 42, marginBottom: 8 }}>✅</div>
            <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 8 }}>Demande envoyée</div>
            <div style={{ color: "#5b6b80", fontSize: 14, lineHeight: 1.5 }}>
              Merci. Votre demande pour <strong>{nomEntite}</strong> a bien été reçue : un conseiller SIM Assurances vous contactera au{" "}
              <strong>{telephone}</strong> ou par e-mail pour vous proposer une offre.
            </div>
          </div>
        ) : (
          <form onSubmit={envoyer}>
            <div style={{ ...carte, background: "#e6f1fb" }}>
              <div style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                Entreprise, association ou groupement : décrivez votre besoin, SIM Assurances étudie votre demande et vous
                propose une offre adaptée à votre effectif. Aucun paiement n'est demandé à cette étape.
              </div>
            </div>

            <div style={carte}>
              <div style={{ fontWeight: 800, fontSize: 15 }}>Votre entité</div>
              <Etiquette>Type d'entité</Etiquette>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {TYPES.map((t) => (
                  <Choix key={t.valeur} actif={typeEntite === t.valeur} onClick={() => setTypeEntite(t.valeur)}>
                    <span style={{ display: "flex", alignItems: "center", gap: 10, padding: "0 6px" }}>
                      <span style={{ fontSize: 20 }}>{t.pictogramme}</span>
                      {t.libelle}
                    </span>
                  </Choix>
                ))}
              </div>
              <Etiquette>Nom de l'entité</Etiquette>
              <input style={champ} value={nomEntite} onChange={(e) => setNomEntite(e.target.value)} required minLength={2} maxLength={160} />
              <Etiquette>Domaine d'activité</Etiquette>
              <input
                style={champ}
                value={domaineActivite}
                onChange={(e) => setDomaineActivite(e.target.value)}
                placeholder="Ex. commerce, transport, éducation…"
                required
                minLength={2}
                maxLength={160}
              />
            </div>

            <div style={carte}>
              <div style={{ fontWeight: 800, fontSize: 15 }}>Formule et effectif</div>
              <Etiquette>Formule souhaitée</Etiquette>
              <div style={{ display: "flex", gap: 8 }}>
                {([70, 80] as const).map((t) => (
                  <Choix key={t} actif={taux === t} onClick={() => setTaux(t)}>
                    <div style={{ fontSize: 18 }}>{t} %</div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>de prise en charge</div>
                  </Choix>
                ))}
              </div>
              <Etiquette>Effectif souhaité</Etiquette>
              <div style={{ display: "flex", gap: 10 }}>
                <label style={{ flex: 1, fontSize: 13, color: "#5b6b80" }}>
                  👨‍👩‍👧‍👦 Familles
                  <input style={{ ...champ, marginTop: 4 }} type="number" inputMode="numeric" min={0} max={100000} value={familles} onChange={(e) => setFamilles(e.target.value)} placeholder="0" />
                </label>
                <label style={{ flex: 1, fontSize: 13, color: "#5b6b80" }}>
                  👤 Solos
                  <input style={{ ...champ, marginTop: 4 }} type="number" inputMode="numeric" min={0} max={100000} value={solos} onChange={(e) => setSolos(e.target.value)} placeholder="0" />
                </label>
              </div>
            </div>

            <div style={carte}>
              <div style={{ fontWeight: 800, fontSize: 15 }}>Couverture antérieure</div>
              <Etiquette>L'entité était-elle déjà assurée ?</Etiquette>
              <div style={{ display: "flex", gap: 8 }}>
                <Choix actif={dejaAssuree === true} onClick={() => setDejaAssuree(true)}>Oui</Choix>
                <Choix actif={dejaAssuree === false} onClick={() => setDejaAssuree(false)}>Non</Choix>
              </div>
              {dejaAssuree && (
                <>
                  <Etiquette facultatif>Assureur précédent</Etiquette>
                  <input style={champ} value={assureurPrecedent} onChange={(e) => setAssureurPrecedent(e.target.value)} maxLength={160} />
                  <Etiquette>Statistiques de la couverture antérieure</Etiquette>
                  <textarea
                    style={{ ...champ, minHeight: 90, resize: "vertical" }}
                    value={statistiques}
                    onChange={(e) => setStatistiques(e.target.value)}
                    maxLength={3000}
                    placeholder="Période couverte, nombre d'assurés, primes payées, sinistres remboursés… ou joignez le document ci-dessous."
                  />
                  <label style={{ display: "inline-block", marginTop: 8, color: "#004b9c", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
                    📎 Joindre les statistiques (PDF, Excel, image)
                    <input type="file" accept={FORMATS} multiple hidden onChange={(e) => { ajouterFichiers("statistiques", e.target.files); e.target.value = ""; }} />
                  </label>
                  {listeFichiers("statistiques")}
                </>
              )}
            </div>

            <div style={carte}>
              <div style={{ fontWeight: 800, fontSize: 15 }}>Contact de l'entité</div>
              <Etiquette>E-mail</Etiquette>
              <input style={champ} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={160} />
              <Etiquette>Téléphone</Etiquette>
              <input style={champ} type="tel" inputMode="tel" value={telephone} onChange={(e) => setTelephone(e.target.value)} required minLength={8} maxLength={30} placeholder="07 00 00 00 00" />
            </div>

            <div style={carte}>
              <div style={{ fontWeight: 800, fontSize: 15 }}>Questionnaire santé</div>
              <div style={{ fontSize: 13, color: "#5b6b80", margin: "6px 0 10px", lineHeight: 1.5 }}>
                Téléchargez le questionnaire santé et faites-le remplir par chaque membre. Vous pouvez joindre les
                questionnaires remplis dès maintenant, ou les remettre plus tard à votre conseiller.
              </div>
              <button
                type="button"
                onClick={telechargerQuestionnaire}
                disabled={telechargement}
                style={{ width: "100%", padding: "12px 14px", borderRadius: 10, border: "2px solid #004b9c", background: "#fff", color: "#004b9c", fontWeight: 700, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}
              >
                {telechargement ? "Préparation du PDF…" : "⬇️ Télécharger le questionnaire santé (PDF)"}
              </button>
              <label style={{ display: "inline-block", marginTop: 12, color: "#004b9c", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
                📎 Joindre des questionnaires remplis <span style={{ color: "#5b6b80", fontWeight: 500 }}>(facultatif)</span>
                <input type="file" accept={FORMATS} multiple hidden onChange={(e) => { ajouterFichiers("questionnaire", e.target.files); e.target.value = ""; }} />
              </label>
              {listeFichiers("questionnaire")}
            </div>

            {erreur && (
              <div style={{ background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", borderRadius: 10, padding: "10px 14px", fontSize: 13.5, marginBottom: 14 }}>
                {erreur}
              </div>
            )}

            <button
              type="submit"
              disabled={envoi}
              style={{
                width: "100%",
                padding: "15px 18px",
                borderRadius: 12,
                border: "none",
                background: envoi ? "#7a9cc6" : "#004b9c",
                color: "#fff",
                fontWeight: 800,
                fontSize: 15,
                cursor: envoi ? "default" : "pointer",
                fontFamily: "inherit",
              }}
            >
              {envoi ? "Envoi en cours…" : "Envoyer ma demande"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
