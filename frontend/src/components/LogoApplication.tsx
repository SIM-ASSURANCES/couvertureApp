import { NOM_APPLICATION } from "../marque";

/** Logo SIM Assurances (inchangé) suivi du nom de l'application, pour les en-têtes à fond bleu. */
export default function LogoApplication({ hauteur }: { hauteur: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6 }}>
      <img src="/logo_sim.webp" alt="SIM Assurances" style={{ height: hauteur, maxWidth: "100%", objectFit: "contain" }} />
      <span style={{ color: "#fff", fontWeight: 800, fontSize: Math.round(hauteur * 0.3), letterSpacing: ".08em" }}>
        {NOM_APPLICATION}
      </span>
    </div>
  );
}
