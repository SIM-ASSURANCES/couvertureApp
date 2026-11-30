import { Link } from "react-router-dom";

const styleLien: React.CSSProperties = { color: "#5b6b80", textDecoration: "underline", padding: "6px 0" };

// Accès aux pages légales depuis l'app et l'espace client : Google exige que la
// politique de confidentialité et la suppression de compte soient accessibles
// depuis l'application elle-même.
export default function LiensLegaux() {
  return (
    <nav style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "4px 18px", fontSize: 12, marginTop: 16 }}>
      <Link to="/confidentialite" style={styleLien}>
        Politique de confidentialité
      </Link>
      <Link to="/suppression-compte" style={styleLien}>
        Supprimer mon compte
      </Link>
    </nav>
  );
}
