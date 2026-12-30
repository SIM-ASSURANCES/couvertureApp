import { useState } from "react";
import { Camera, Download, Image as ImageIcon } from "lucide-react";
import { useFetch } from "../useFetch";
import { useAuth } from "../auth";
import { api, ApiError } from "../api";
import PhotoCapture from "./PhotoCapture";

interface Photos {
  pieceIdentiteUrl: string | null;
  selfieUrl: string | null;
  typePiece: "CNI" | "Permis" | "Passeport" | "Autres" | null;
  // Assurances Dommages (2026-11-19) : facture CIE/SODECI (SecurHome, SecurHome+), carte grise (SecurMoto).
  factureUrl?: string | null;
  carteGriseUrl?: string | null;
}

const sanitize = (s: string) => s.replace(/[^a-zA-Z0-9-_]+/g, "-");

/**
 * Section "Pièces fournies par le client" — comme AccesClientModal, ce n'est
 * pas une modale autonome mais un bloc à intégrer dans une modale de détail
 * existante (ClientsAccident.tsx, ClientsIncendie.tsx, accidents/Clients.tsx).
 * Les photos ne transitent pas dans les listes (data URL volumineuses) : elles
 * sont chargées à l'ouverture du détail via
 * GET /assurances-branche/clients/:produitType/:id/photos.
 */
export default function PhotosClientModal({
  souscriptionId,
  produitType,
  referenceFichier,
}: {
  souscriptionId: string;
  produitType: "generique" | "incendie" | "accident";
  /** Utilisé pour nommer les fichiers téléchargés (n° de police de préférence). */
  referenceFichier?: string | null;
}) {
  const { data, loading, reload } = useFetch<Photos>(
    `/assurances-branche/clients/${produitType}/${souscriptionId}/photos`
  );
  const [agrandie, setAgrandie] = useState<{ url: string; titre: string } | null>(null);
  // Remplacement de la photo de la pièce (2026-12-30) — même droit que la photo de la
  // carte : Super Administrateur global ou de branche (requireAnySuperAdmin côté serveur).
  const { user } = useAuth();
  const peutModifier = user?.role === "SUPER_ADMIN" || user?.role === "BRANCH_SUPER_ADMIN";
  const [edition, setEdition] = useState(false);
  const [nouvellePiece, setNouvellePiece] = useState<string | null>(null);
  const [enregistrement, setEnregistrement] = useState(false);
  const [erreurPiece, setErreurPiece] = useState("");
  const [confirmation, setConfirmation] = useState("");

  function fermerEdition() {
    setEdition(false);
    setNouvellePiece(null);
    setErreurPiece("");
  }

  async function enregistrerPiece() {
    if (!nouvellePiece) return;
    setEnregistrement(true);
    setErreurPiece("");
    try {
      await api.patch(`/assurances-branche/souscriptions/${souscriptionId}/photo-piece`, {
        pieceUrl: nouvellePiece,
        produitType,
      });
      fermerEdition();
      setConfirmation("Photo de la pièce enregistrée.");
      reload();
    } catch (err) {
      setErreurPiece(err instanceof ApiError ? err.message : "Échec de l'enregistrement.");
    } finally {
      setEnregistrement(false);
    }
  }

  const base = sanitize(referenceFichier || souscriptionId);
  const libellePiece =
    data?.typePiece === "Permis" ? "Permis de conduire" : data?.typePiece === "Passeport" ? "Passeport" : "Pièce d'identité";

  const vignettes = [
    { url: data?.pieceIdentiteUrl ?? null, titre: libellePiece, fichier: `piece-${base}` },
    { url: data?.selfieUrl ?? null, titre: "Selfie", fichier: `selfie-${base}` },
    { url: data?.factureUrl ?? null, titre: "Facture CIE / SODECI", fichier: `facture-${base}` },
    { url: data?.carteGriseUrl ?? null, titre: "Carte grise", fichier: `carte-grise-${base}` },
  ];
  const aucune = !loading && vignettes.every((v) => !v.url);

  return (
    <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--border, #e5e7eb)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>Pièces fournies par le client</div>
        {peutModifier && !loading && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: "6px 10px", fontSize: 12.5 }}
            onClick={() => {
              setConfirmation("");
              setEdition(true);
            }}
          >
            <Camera size={14} /> {data?.pieceIdentiteUrl ? "Modifier la photo de la pièce" : "Ajouter la photo de la pièce"}
          </button>
        )}
      </div>
      {confirmation && (
        <div role="status" style={{ color: "var(--success, #15803d)", fontSize: 12.5, marginBottom: 8 }}>{confirmation}</div>
      )}

      {loading && <div className="muted" style={{ fontSize: 12.5 }}>Chargement…</div>}
      {aucune && (
        <div className="muted" style={{ fontSize: 12.5, display: "flex", alignItems: "center", gap: 6 }}>
          <ImageIcon size={14} /> Aucune photo fournie pour ce contrat.
        </div>
      )}

      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        {vignettes
          .filter((v) => v.url)
          .map((v) => (
            <div key={v.titre} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="muted" style={{ fontSize: 11.5, fontWeight: 600 }}>{v.titre}</div>
              <img
                src={v.url!}
                alt={v.titre}
                onClick={() => setAgrandie({ url: v.url!, titre: v.titre })}
                style={{
                  width: 132,
                  height: 132,
                  objectFit: "cover",
                  borderRadius: 10,
                  border: "1.5px solid var(--border, #e5e7eb)",
                  cursor: "zoom-in",
                }}
              />
              <a
                className="btn btn-ghost"
                href={v.url!}
                download={`${v.fichier}.jpg`}
                style={{ padding: "6px 10px", fontSize: 12.5, justifyContent: "center" }}
              >
                <Download size={13} /> Télécharger
              </a>
            </div>
          ))}
      </div>

      {edition && (
        <div
          onClick={() => !enregistrement && fermerEdition()}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 23, 42, 0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div className="card" style={{ maxWidth: 420, width: "100%", padding: 24 }} onClick={(e) => e.stopPropagation()}>
            <h3 className="card-title" style={{ marginBottom: 4 }}>
              {data?.pieceIdentiteUrl ? `Modifier la photo : ${libellePiece}` : `Ajouter la photo : ${libellePiece}`}
            </h3>
            <p className="muted" style={{ marginTop: 0, marginBottom: 16, fontSize: 13.5 }}>
              La nouvelle photo remplacera celle de la pièce fournie pour ce contrat.
            </p>
            <PhotoCapture label="Nouvelle photo de la pièce" value={nouvellePiece} onChange={setNouvellePiece} capture="environment" />
            {erreurPiece && <div style={{ color: "var(--danger, #dc2626)", fontSize: 13, marginTop: 8 }}>{erreurPiece}</div>}
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 20 }}>
              <button type="button" className="btn btn-ghost" onClick={fermerEdition} disabled={enregistrement}>
                Annuler
              </button>
              <button type="button" className="btn btn-primary" onClick={enregistrerPiece} disabled={!nouvellePiece || enregistrement}>
                {enregistrement ? "Enregistrement…" : "Enregistrer"}
              </button>
            </div>
          </div>
        </div>
      )}

      {agrandie && (
        <div
          onClick={() => setAgrandie(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15,27,45,.75)",
            display: "grid",
            placeItems: "center",
            zIndex: 80,
            padding: 24,
            cursor: "zoom-out",
          }}
        >
          <img
            src={agrandie.url}
            alt={agrandie.titre}
            style={{ maxWidth: "100%", maxHeight: "90vh", borderRadius: 12, boxShadow: "0 10px 40px rgba(0,0,0,.4)" }}
          />
        </div>
      )}
    </div>
  );
}
