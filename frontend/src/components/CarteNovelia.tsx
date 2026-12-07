// Suivi de la carte de prise en charge NOVELIA dans « Clients Accidents » : statut, cause d'un échec,
// synchronisation forcée et saisie des références d'une carte déjà créée chez NOVELIA.
import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { api } from "../api";
import { Badge, ErrorBox, fmtDateHeure } from "./ui";
import CorrectionIdentiteModal from "./CorrectionIdentiteModal";

export type EtatCarteNovelia = {
  etat: "emise" | "en_attente" | "echec" | "non_envoyee" | "non_configure";
  cause: "donnees_manquantes" | "rejet" | "reponse_illisible" | "panne" | null;
  message: string | null;
  tentatives: number;
  prochaineTentative: string | null;
  numeroPolice: string | null;
  numeroCarte: string | null;
  bordereau: string | null;
  peutSynchroniser: boolean;
  confirmationRequise: boolean;
  clientPrevenuParSms?: boolean;
};

const CAUSES: Record<NonNullable<EtatCarteNovelia["cause"]>, string> = {
  donnees_manquantes: "Informations manquantes : complétez la fiche, puis synchronisez.",
  rejet: "NOVELIA a rejeté la demande.",
  reponse_illisible: "Réponse de NOVELIA illisible : la police est sans doute déjà créée. N'envoyez pas à nouveau, saisissez les références obtenues auprès de NOVELIA.",
  panne: "NOVELIA injoignable ou indisponible.",
};

export function BadgeCarteNovelia({ etat }: { etat: EtatCarteNovelia | null | undefined }) {
  if (!etat) return <span className="muted">—</span>;
  if (etat.etat === "emise") return <Badge kind="success">Émise</Badge>;
  if (etat.etat === "echec") return <Badge kind="danger">Échec</Badge>;
  if (etat.etat === "en_attente") return <Badge kind="warning">En attente</Badge>;
  if (etat.etat === "non_envoyee") return <Badge kind="warning">Non envoyée</Badge>;
  return <span className="muted">NOVELIA non configuré</span>;
}

/** Le bouton « Synchroniser » est-il permis à cet administrateur ? */
export function synchronisationPermise(etat: EtatCarteNovelia | null | undefined, superAdmin: boolean): boolean {
  return !!etat?.peutSynchroniser && (!etat.confirmationRequise || superAdmin);
}

/** Demande la synchronisation ; `null` si l'administrateur renonce à la confirmation. */
export async function synchroniserCarteNovelia(souscriptionId: string, etat: EtatCarteNovelia): Promise<EtatCarteNovelia | null> {
  if (
    etat.confirmationRequise &&
    !confirm("NOVELIA a rejeté cette demande. La renvoyer quand même ? Vérifiez d'abord que NOVELIA n'a rien enregistré : un envoi accepté crée une nouvelle police.")
  ) {
    return null;
  }
  return api.post<EtatCarteNovelia>(`/assurances-accidents/souscriptions/${souscriptionId}/carte-novelia/synchroniser`, {
    confirmerRejet: etat.confirmationRequise,
  });
}

export function messageResultat(etat: EtatCarteNovelia): string {
  if (etat.etat === "emise") {
    return etat.clientPrevenuParSms === false ? "Carte NOVELIA émise ✓" : "Carte NOVELIA émise ✓ Le client est prévenu par SMS.";
  }
  if (etat.etat === "en_attente") return "NOVELIA n'a pas répondu : nouvelle tentative automatique programmée.";
  return "Échec de la synchronisation : voir le détail de la carte.";
}

export function PanneauCarteNovelia({
  souscriptionId,
  etat,
  superAdmin,
  onChange,
  onNotify,
  onCorrige,
}: {
  souscriptionId: string;
  etat: EtatCarteNovelia | null | undefined;
  superAdmin: boolean;
  onChange: (etat: EtatCarteNovelia) => void;
  onNotify: (message: string) => void;
  /** La fiche du client vient d'être complétée : la liste est à recharger. */
  onCorrige?: () => void;
}) {
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState("");
  const [saisie, setSaisie] = useState(false);
  const [correction, setCorrection] = useState(false);
  const [references, setReferences] = useState({
    lienOuBordereau: etat?.bordereau ?? "",
    numeroPolice: etat?.numeroPolice ?? "",
    numeroCarte: etat?.numeroCarte ?? "",
  });
  if (!etat) return null;

  async function executer(action: () => Promise<EtatCarteNovelia | null>) {
    setEnCours(true);
    setErreur("");
    try {
      const nouveau = await action();
      if (!nouveau) return;
      onChange(nouveau);
      onNotify(messageResultat(nouveau));
      if (nouveau.etat === "emise") setSaisie(false);
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setEnCours(false);
    }
  }

  const champ = (cle: keyof typeof references, libelle: string) => (
    <div className="field" style={{ marginBottom: 8 }}>
      <label className="label">{libelle}</label>
      <input className="input" value={references[cle]} onChange={(e) => setReferences((r) => ({ ...r, [cle]: e.target.value }))} />
    </div>
  );

  return (
    <div style={{ marginTop: 14, padding: 12, border: "1px solid var(--border)", borderRadius: 8, fontSize: 13 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <strong>Carte de prise en charge NOVELIA</strong>
        <BadgeCarteNovelia etat={etat} />
      </div>
      {etat.cause && <p style={{ margin: "8px 0 0" }}>{CAUSES[etat.cause]}</p>}
      {etat.message && (
        <p className="muted" style={{ margin: "6px 0 0", fontSize: 12, maxHeight: 80, overflow: "auto", overflowWrap: "anywhere" }}>{etat.message}</p>
      )}
      {etat.etat === "en_attente" && (
        <p className="muted" style={{ margin: "6px 0 0", fontSize: 12 }}>
          {etat.tentatives} tentative(s){etat.prochaineTentative ? ` — prochaine le ${fmtDateHeure(etat.prochaineTentative)}` : ""}
        </p>
      )}
      {etat.etat !== "emise" && etat.etat !== "non_configure" && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          {etat.cause === "donnees_manquantes" && (
            <button className="btn btn-ghost" onClick={() => setCorrection(true)}>
              Compléter la fiche
            </button>
          )}
          {synchronisationPermise(etat, superAdmin) && (
            <button className="btn btn-primary" disabled={enCours} onClick={() => void executer(() => synchroniserCarteNovelia(souscriptionId, etat))}>
              <RefreshCw size={14} /> {enCours ? "Envoi…" : "Synchroniser avec NOVELIA"}
            </button>
          )}
          {superAdmin && (
            <button className="btn btn-ghost" onClick={() => setSaisie((v) => !v)}>
              Saisir les références NOVELIA
            </button>
          )}
        </div>
      )}
      {etat.confirmationRequise && !superAdmin && (
        <p className="muted" style={{ margin: "8px 0 0", fontSize: 12 }}>Après un rejet, seul le Super Admin peut renvoyer la demande.</p>
      )}
      {saisie && etat.etat !== "emise" && (
        <form
          style={{ marginTop: 10 }}
          onSubmit={(e) => {
            e.preventDefault();
            void executer(() =>
              api.post<EtatCarteNovelia>(`/assurances-accidents/souscriptions/${souscriptionId}/carte-novelia/references`, references)
            );
          }}
        >
          {champ("lienOuBordereau", "Lien de la carte ou code bordereau")}
          {champ("numeroPolice", "N° de police NOVELIA")}
          {champ("numeroCarte", "N° de carte NOVELIA (facultatif)")}
          <p className="muted" style={{ fontSize: 12, margin: "0 0 8px" }}>
            Vérifiez que la carte est bien celle de ce client : la référence est enregistrée seulement si NOVELIA renvoie un fichier.
          </p>
          <button className="btn btn-primary" type="submit" disabled={enCours || !references.lienOuBordereau.trim() || !references.numeroPolice.trim()}>
            {enCours ? "Vérification…" : "Enregistrer"}
          </button>
        </form>
      )}
      {erreur && <div style={{ marginTop: 8 }}><ErrorBox message={erreur} /></div>}
      {correction && (
        <CorrectionIdentiteModal
          souscriptionId={souscriptionId}
          modele="generique"
          onClose={() => setCorrection(false)}
          onSaved={(message) => {
            setCorrection(false);
            onNotify(`${message.split("\n")[0]} Cliquez sur « Synchroniser avec NOVELIA ».`);
            onCorrige?.();
          }}
        />
      )}
    </div>
  );
}
