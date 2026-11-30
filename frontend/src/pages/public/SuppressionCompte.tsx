import { Link } from "react-router-dom";
import PageLegale, { CONTACT_ADRESSE, CONTACT_EMAIL, NOM_SOCIETE, Section } from "../../components/PageLegale";
import { REGLES_CONSERVATION } from "../../conservationDonnees";

// Demande pré-remplie : le client n'a plus qu'à compléter et envoyer.
const LIEN_DEMANDE = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(
  "Suppression de mon compte SIM Assurances"
)}&body=${encodeURIComponent(
  "Bonjour,\n\nJe demande la suppression de mon compte SIM Assurances.\n\nNom et prénoms :\nNuméro de téléphone du compte :\nNuméro de police (si connu) :\n"
)}`;

export default function SuppressionCompte() {
  const supprimees = REGLES_CONSERVATION.filter((r) => r.sort === "supprimees");
  const conservees = REGLES_CONSERVATION.filter((r) => r.sort === "conservees");

  return (
    <PageLegale titre="Supprimer mon compte">
      <p>
        Cette page concerne le compte « espace client » de l'application mobile « SIMHORIZON » et du site SIM Assurances, édités par{" "}
        {NOM_SOCIETE}.
      </p>

      <Section titre="Comment faire la demande">
        <ol>
          <li>
            Envoyez un e-mail à <b>{CONTACT_EMAIL}</b> avec pour objet « Suppression de mon compte SIM Assurances », ou un courrier à{" "}
            {CONTACT_ADRESSE}.
          </li>
          <li>Indiquez vos nom et prénoms, le numéro de téléphone du compte et, si vous le connaissez, votre numéro de police.</li>
          <li>Nous pouvons vous contacter pour vérifier que la demande vient bien de vous, puis nous vous confirmons son traitement.</li>
        </ol>
        <p>N'envoyez jamais votre mot de passe ni un code de paiement.</p>
        <a
          href={LIEN_DEMANDE}
          style={{ display: "block", textAlign: "center", padding: "13px 16px", background: "#004b9c", color: "#fff", borderRadius: 12, fontWeight: 700, textDecoration: "none" }}
        >
          Préparer l'e-mail de demande
        </a>
      </Section>

      <Section titre="Ce que la suppression entraîne">
        <p>
          Votre accès à l'espace client est fermé. Supprimer le compte ne résilie pas un contrat en cours et ne vaut pas demande de
          remboursement : précisez dans votre message si vous souhaitez aussi traiter ces points.
        </p>
        {supprimees.length > 0 && (
          <>
            <p>
              <b>Données supprimées :</b>
            </p>
            <ul>
              {supprimees.map((r) => (
                <li key={r.donnees}>{r.donnees}</li>
              ))}
            </ul>
          </>
        )}
        {conservees.length > 0 ? (
          <>
            <p>
              <b>Données conservées :</b>
            </p>
            <ul>
              {conservees.map((r) => (
                <li key={r.donnees}>
                  {r.donnees} — <b>{r.duree}</b> ({r.motif})
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>
            Certaines informations liées à vos contrats, paiements et sinistres peuvent être conservées lorsque la loi l'impose. Notre
            réponse précise lesquelles et pour combien de temps.
          </p>
        )}
      </Section>

      <p>
        Voir aussi notre <Link to="/confidentialite">politique de confidentialité</Link>.
      </p>
    </PageLegale>
  );
}
