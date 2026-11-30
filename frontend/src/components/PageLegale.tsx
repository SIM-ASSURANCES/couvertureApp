import { useNavigate } from "react-router-dom";

// Coordonnées reprises des contrats et factures PDF (backend/src/services/
// contractHtml.ts et factureHtml.ts) : à garder identiques.
export const CONTACT_EMAIL = "info@simassurances.com";
export const CONTACT_ADRESSE = "08 BP M4141 ABIDJAN 08, Côte d'Ivoire";
export const NOM_SOCIETE = "SIM ASSURANCES CÔTE D'IVOIRE";

const styleTitreSection: React.CSSProperties = { fontSize: 15, fontWeight: 800, color: "#004b9c", margin: "24px 0 8px" };

export function Section({ titre, children }: { titre: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 style={styleTitreSection}>{titre}</h2>
      {children}
    </section>
  );
}

// Gabarit commun aux pages publiques exigées par le Play Store (politique de
// confidentialité, suppression de compte) : lisibles sans être connecté.
export default function PageLegale({ titre, children }: { titre: string; children: React.ReactNode }) {
  const navigate = useNavigate();
  // `idx` est tenu par react-router : à 0, la page a été ouverte directement
  // (lien du Play Store) et « Retour » n'aurait nulle part où mener — « / »
  // est la connexion admin sur le site web.
  const peutRevenir = (window.history.state?.idx ?? 0) > 0;

  return (
    <div style={{ minHeight: "100vh", background: "#f5f8fc", padding: "24px 16px", fontFamily: "'Montserrat', system-ui, sans-serif" }}>
      <main style={{ maxWidth: 720, margin: "0 auto", background: "#fff", borderRadius: 20, overflow: "hidden", boxShadow: "0 12px 32px rgba(0,0,0,0.12)" }}>
        <div style={{ background: "linear-gradient(135deg, #004b9c 0%, #16215e 100%)", padding: "24px", color: "#fff" }}>
          {peutRevenir && (
            <button
              onClick={() => navigate(-1)}
              style={{ background: "rgba(255,255,255,0.15)", border: "none", color: "#fff", padding: "8px 14px", borderRadius: 10, fontSize: 13, cursor: "pointer", marginBottom: 16 }}
            >
              ← Retour
            </button>
          )}
          <img src="/logo_sim.webp" alt="SIM Assurances" style={{ height: 40, marginBottom: 14, display: "block" }} />
          <h1 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>{titre}</h1>
        </div>
        <div style={{ padding: "8px 24px 28px", fontSize: 14, lineHeight: 1.65, color: "#0f1b2d", overflowWrap: "anywhere" }}>{children}</div>
      </main>
    </div>
  );
}
