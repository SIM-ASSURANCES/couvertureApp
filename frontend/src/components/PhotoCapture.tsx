import { useRef, useState } from "react";

interface Props {
  label: string;
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  /** "environment" = caméra arrière (pièce d'identité), "user" = caméra avant (selfie). */
  capture?: "environment" | "user";
  required?: boolean;
}

/** Taille maximale d'une image acceptée par le serveur (schémas zod `dataUrlImage` : 2 000 000 caractères). */
const TAILLE_MAX_SERVEUR = 2_000_000;
/** Formats acceptés par le serveur. */
const FORMAT_ACCEPTE = /^data:image\/(png|jpeg|jpg|webp);base64,/;
/** Essais successifs (dimension max, qualité JPEG) : du plus net au plus léger. */
const ESSAIS: Array<[number, number]> = [
  [1280, 0.82],
  [1024, 0.7],
  [800, 0.6],
];
/** Au-delà, on abandonne plutôt que de laisser « Traitement… » affiché indéfiniment. */
const DELAI_MAX_MS = 20_000;

const MESSAGE_ECHEC =
  "Cette photo n'a pas pu être préparée. Réessayez, ou choisissez une autre photo.";

function avecDelai<T>(promesse: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const minuteur = setTimeout(() => reject(new Error("Délai dépassé")), ms);
    promesse.then(
      (v) => {
        clearTimeout(minuteur);
        resolve(v);
      },
      (e) => {
        clearTimeout(minuteur);
        reject(e);
      },
    );
  });
}

/** Décode la photo. Repli sur <img> : Safari iOS refuse certaines options de createImageBitmap, et <img> y applique déjà l'orientation EXIF. */
async function decoder(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      return await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Image illisible"));
        img.src = url;
      });
    } finally {
      // L'image décodée reste utilisable après la révocation de l'URL.
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }
  }
}

/**
 * Redimensionne/compresse l'image (photo de téléphone non compressée = plusieurs Mo,
 * dépasse vite la taille max des requêtes) et garantit un JPEG accepté par le serveur.
 *
 * Correctif iPhone (2026-12-28) : avant, un échec ici envoyait en silence la photo
 * d'origine (souvent trop lourde, parfois au format HEIC), refusée ensuite par le
 * serveur au moment du paiement — le client voyait un bouton « bloqué » sans
 * comprendre. Désormais : JPEG vérifié et sous la limite du serveur, sinon
 * message clair sous le bouton photo.
 */
async function compresser(file: File): Promise<string> {
  const image = await decoder(file);
  const w = image.width;
  const h = image.height;
  try {
    if (!w || !h) throw new Error("Image vide");
    for (const [dimensionMax, qualite] of ESSAIS) {
      const scale = Math.min(1, dimensionMax / Math.max(w, h));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      try {
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Contexte canvas indisponible");
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", qualite);
        // Safari renvoie "data:," quand il n'a pas pu produire l'image (mémoire).
        if (FORMAT_ACCEPTE.test(dataUrl) && dataUrl.length <= TAILLE_MAX_SERVEUR) return dataUrl;
      } finally {
        // Libère la mémoire du canvas tout de suite : Safari iOS plafonne la
        // mémoire totale des canvas d'une page et ne la rend pas vite seul.
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    throw new Error("Image trop lourde");
  } finally {
    if ("close" in image) image.close();
  }
}

/** Dernier recours : la photo d'origine, seulement si le serveur peut l'accepter telle quelle. */
function lireOriginal(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const r = typeof reader.result === "string" ? reader.result : "";
      resolve(FORMAT_ACCEPTE.test(r) && r.length <= TAILLE_MAX_SERVEUR ? r : null);
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/**
 * Capture une photo depuis l'appareil du souscripteur (caméra arrière pour
 * une pièce d'identité, avant pour un selfie), la compresse (une photo de
 * téléphone non compressée peut faire plusieurs Mo — trop lourd une fois
 * encodée en base64) puis la convertit en data URL — même approche que
 * SignaturePad : pas de service de stockage de fichiers, la photo voyage et
 * se stocke comme chaîne base64.
 */
export default function PhotoCapture({ label, value, onChange, capture = "environment", required }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [traitement, setTraitement] = useState(false);
  const [erreur, setErreur] = useState("");

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setTraitement(true);
    setErreur("");
    try {
      let resultat: string | null = null;
      try {
        resultat = await avecDelai(compresser(file), DELAI_MAX_MS);
      } catch {
        resultat = await lireOriginal(file);
      }
      if (resultat) onChange(resultat);
      else setErreur(MESSAGE_ECHEC);
    } finally {
      setTraitement(false);
      // Permet de reprendre la même photo après un échec (sinon aucun « change »).
      input.value = "";
    }
  }

  return (
    <div className="field">
      <label className="label">
        {label} {required && <span className="req">*</span>}
      </label>
      {value ? (
        <div style={{ position: "relative", display: "inline-block" }}>
          <img
            src={value}
            alt={label}
            style={{ width: 140, height: 140, objectFit: "cover", borderRadius: 10, border: "1.5px solid var(--border, #e5e7eb)" }}
          />
          <button
            type="button"
            onClick={() => {
              onChange(null);
              setErreur("");
              if (inputRef.current) inputRef.current.value = "";
            }}
            style={{
              position: "absolute", top: -8, right: -8, width: 26, height: 26, borderRadius: "50%",
              border: "none", background: "var(--danger, #dc2626)", color: "#fff", cursor: "pointer", fontSize: 14,
            }}
          >
            ×
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={traitement}
          className="btn btn-ghost"
          style={{ width: "100%", justifyContent: "center", padding: "18px 0", border: "1.5px dashed var(--border, #e5e7eb)", opacity: traitement ? 0.6 : 1 }}
        >
          {traitement ? "Traitement…" : "📷 Prendre une photo"}
        </button>
      )}
      {erreur && (
        <div role="alert" style={{ color: "var(--danger, #dc2626)", fontSize: 13, marginTop: 6 }}>
          {erreur}
        </div>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture={capture}
        onChange={handleFile}
        style={{ display: "none" }}
      />
    </div>
  );
}
