import { useEffect, useState } from "react";
import { X, Search } from "lucide-react";
import { api } from "../../api";
import PhotoCapture from "../../components/PhotoCapture";

/**
 * Déclaration d'un sinistre par l'admin depuis la page Sinistres (2026-12-18) — POST
 * /assurances-branche/sinistres. Le contrat est retrouvé par téléphone, n° de police ou nom ; un
 * sinistre déjà réglé peut être saisi directement « traité » avec son montant (il entre alors dans
 * le S/P sans étape supplémentaire).
 */

interface Contrat {
  produitType: "generique" | "accident" | "incendie";
  id: string;
  produitLibelle: string;
  numeroPolice: string | null;
  clientNom: string;
  telephone: string;
  dateFin: string | null;
}

const aujourdhui = () => new Date().toISOString().slice(0, 10);
const dateCourte = (d: string) => new Date(d).toLocaleDateString("fr-FR", { timeZone: "UTC" });

export default function DeclarerSinistreModal({ onClose, onDeclare }: { onClose: () => void; onDeclare: (numero: string) => void }) {
  const [recherche, setRecherche] = useState("");
  const [resultats, setResultats] = useState<Contrat[] | null>(null);
  const [rechercheEnCours, setRechercheEnCours] = useState(false);
  const [contrat, setContrat] = useState<Contrat | null>(null);

  const [typeEvenement, setTypeEvenement] = useState("");
  const [dateSurvenance, setDateSurvenance] = useState(aujourdhui());
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);

  const [dejaRegle, setDejaRegle] = useState(false);
  const [montant, setMontant] = useState("");
  const [dateReglement, setDateReglement] = useState(aujourdhui());
  const [reference, setReference] = useState("");

  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");

  // Recherche différée (300 ms) pour ne pas interroger le serveur à chaque frappe.
  useEffect(() => {
    const q = recherche.trim();
    if (q.length < 3) {
      setResultats(null);
      return;
    }
    let annule = false;
    const t = setTimeout(async () => {
      setRechercheEnCours(true);
      try {
        const r = await api.get<Contrat[]>(`/assurances-branche/sinistres/contrats?q=${encodeURIComponent(q)}`);
        if (!annule) setResultats(r);
      } catch (e) {
        if (!annule) setErreur((e as Error).message);
      } finally {
        if (!annule) setRechercheEnCours(false);
      }
    }, 300);
    return () => {
      annule = true;
      clearTimeout(t);
    };
  }, [recherche]);

  const montantValide = /^\d+$/.test(montant.replace(/\s/g, ""));
  const pret = !!contrat && !!typeEvenement.trim() && !!dateSurvenance && (!dejaRegle || (montantValide && !!dateReglement));

  async function envoyer() {
    if (!contrat || !pret) return;
    setEnvoi(true);
    setErreur("");
    try {
      const s = await api.post<{ numeroSinistre: string }>("/assurances-branche/sinistres", {
        cible: { produitType: contrat.produitType, id: contrat.id },
        typeEvenement: typeEvenement.trim(),
        dateSurvenance,
        description: description.trim() || undefined,
        photosAccidentUrls: photos.length ? photos : undefined,
        reglement: dejaRegle
          ? { montantRegle: Number(montant.replace(/\s/g, "")), dateReglement, referenceReglement: reference.trim() || undefined }
          : undefined,
      });
      onDeclare(s.numeroSinistre);
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(15,27,45,.5)", display: "grid", placeItems: "center", zIndex: 60, padding: 16 }}
    >
      <div className="card" onClick={(e) => e.stopPropagation()} style={{ width: 600, maxWidth: "100%", padding: 24, maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <strong style={{ fontSize: 17 }}>Déclarer un sinistre</strong>
          <button className="btn btn-ghost" style={{ padding: 6 }} onClick={onClose} aria-label="Fermer"><X size={18} /></button>
        </div>

        {/* 1. Contrat concerné */}
        <div className="field">
          <label className="label">Contrat concerné <span className="req">*</span></label>
          {contrat ? (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, border: "1px solid var(--border, #e5e7eb)", borderRadius: 10, padding: "10px 12px" }}>
              <div>
                <strong>{contrat.clientNom}</strong> · {contrat.telephone}
                <div className="muted" style={{ fontSize: 12.5 }}>
                  {contrat.produitLibelle} — Police {contrat.numeroPolice ?? "—"}
                  {contrat.dateFin && <> — échéance {dateCourte(contrat.dateFin)}</>}
                </div>
              </div>
              <button className="btn btn-ghost" style={{ padding: "6px 10px" }} onClick={() => setContrat(null)}>Changer</button>
            </div>
          ) : (
            <>
              <div style={{ position: "relative" }}>
                <Search size={16} style={{ position: "absolute", left: 12, top: 12, color: "var(--text-2, #6b7280)" }} />
                <input
                  className="input"
                  autoFocus
                  style={{ paddingLeft: 36 }}
                  value={recherche}
                  onChange={(e) => setRecherche(e.target.value)}
                  placeholder="Téléphone, n° de police ou nom du client (3 caractères minimum)"
                />
              </div>
              {rechercheEnCours && <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>Recherche…</div>}
              {resultats && !rechercheEnCours && (
                <div style={{ marginTop: 8, border: "1px solid var(--border, #e5e7eb)", borderRadius: 10, maxHeight: 220, overflowY: "auto" }}>
                  {resultats.length === 0 && <div className="muted" style={{ padding: 12, fontSize: 13 }}>Aucun contrat confirmé ne correspond.</div>}
                  {resultats.map((c) => (
                    <button
                      key={`${c.produitType}:${c.id}`}
                      type="button"
                      onClick={() => setContrat(c)}
                      style={{ display: "block", width: "100%", textAlign: "left", padding: "9px 12px", border: 0, borderBottom: "1px solid var(--border, #eef1f5)", background: "transparent", cursor: "pointer" }}
                    >
                      <strong>{c.clientNom}</strong> · {c.telephone}
                      <div className="muted" style={{ fontSize: 12.5 }}>{c.produitLibelle} — Police {c.numeroPolice ?? "—"}</div>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* 2. Événement */}
        <div className="field">
          <label className="label">Type d'événement <span className="req">*</span></label>
          <input className="input" value={typeEvenement} maxLength={120} onChange={(e) => setTypeEvenement(e.target.value)} placeholder="Ex. accident de la circulation, incendie, vol…" />
        </div>
        <div className="field">
          <label className="label">Date de survenance <span className="req">*</span></label>
          <input className="input" type="date" max={aujourdhui()} value={dateSurvenance} onChange={(e) => setDateSurvenance(e.target.value)} />
        </div>
        <div className="field">
          <label className="label">Description (facultatif)</label>
          <textarea className="input" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Circonstances, dommages constatés, pièces reçues…" style={{ resize: "vertical", height: "auto" }} />
        </div>
        <div className="field">
          <label className="label">Photos (facultatif, 5 au maximum)</label>
          {photos.map((p, i) => (
            <PhotoCapture
              key={i}
              label={`Photo ${i + 1}`}
              value={p}
              onChange={(d) => setPhotos((prev) => (d ? prev.map((x, k) => (k === i ? d : x)) : prev.filter((_, k) => k !== i)))}
            />
          ))}
          {photos.length < 5 && (
            <PhotoCapture label={photos.length ? "+ Ajouter une photo" : "Ajouter une photo"} value={null} onChange={(d) => d && setPhotos((prev) => [...prev, d])} />
          )}
        </div>

        {/* 3. Règlement éventuel */}
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer", margin: "4px 0 12px" }}>
          <input type="checkbox" checked={dejaRegle} onChange={(e) => setDejaRegle(e.target.checked)} style={{ marginTop: 3 }} />
          <span>
            <strong>Sinistre déjà traité et réglé</strong>
            <div className="muted" style={{ fontSize: 12.5 }}>Il est enregistré directement au statut « Traité » avec son montant, et entre dans le calcul du S/P.</div>
          </span>
        </label>
        {dejaRegle && (
          <div style={{ border: "1px solid var(--border, #e5e7eb)", borderRadius: 10, padding: 14, marginBottom: 12 }}>
            <div className="field">
              <label className="label">Montant réglé (FCFA) <span className="req">*</span></label>
              <input className="input" inputMode="numeric" value={montant} onChange={(e) => setMontant(e.target.value.replace(/[^\d\s]/g, ""))} placeholder="Ex. 150000" />
            </div>
            <div className="field">
              <label className="label">Date du règlement <span className="req">*</span></label>
              <input className="input" type="date" max={aujourdhui()} value={dateReglement} onChange={(e) => setDateReglement(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="label">Référence du règlement (facultatif)</label>
              <input className="input" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Ex. n° de virement, de chèque ou de transaction" />
            </div>
          </div>
        )}

        {erreur && <div style={{ color: "var(--danger)", fontSize: 13.5, marginBottom: 10 }}>{erreur}</div>}
        <div style={{ display: "flex", gap: 10 }}>
          <button className="btn btn-primary" style={{ flex: 1 }} disabled={envoi || !pret} onClick={envoyer}>
            {envoi ? "Enregistrement…" : "Enregistrer le sinistre"}
          </button>
          <button className="btn btn-ghost" onClick={onClose}>Annuler</button>
        </div>
      </div>
    </div>
  );
}
