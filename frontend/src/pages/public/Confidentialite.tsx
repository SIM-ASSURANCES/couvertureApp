import { Link } from "react-router-dom";
import PageLegale, { CONTACT_ADRESSE, CONTACT_EMAIL, NOM_SOCIETE, Section } from "../../components/PageLegale";

// Ce texte décrit ce que fait réellement le code : le mettre à jour dès qu'une
// donnée collectée ou un prestataire change (paiement, SMS, carte, analyse IA).
export default function Confidentialite() {
  return (
    <PageLegale titre="Politique de confidentialité">
      <p>
        Dernière mise à jour : 30 novembre 2026. Cette politique s'applique à l'application mobile « SIM Assurances » et au site de
        souscription et d'espace client de {NOM_SOCIETE} ({CONTACT_ADRESSE}), responsable du traitement de vos données.
      </p>

      <Section titre="Les données que nous collectons">
        <p>Selon le produit choisi, vous (ou le partenaire qui vous accompagne) nous communiquez :</p>
        <ul>
          <li>votre identité et vos coordonnées : civilité, nom, prénoms, date de naissance, sexe, téléphone, e-mail, adresse, ville, commune, quartier, profession ;</li>
          <li>vos justificatifs : type et numéro de pièce d'identité, photos de la pièce (CNI, passeport ou permis), selfie et signature ;</li>
          <li>les informations sur le bien assuré : plaque et carte grise d'un véhicule, références CIE ou SODECI, photo de facture, lieu d'habitation ou de commerce ;</li>
          <li>pour l'assurance santé : les réponses au questionnaire médical et les pièces des personnes assurées, y compris les extraits de naissance des enfants ;</li>
          <li>les informations sur d'autres personnes : bénéficiaires (nom, téléphone) et membres de la famille assurés. Assurez-vous qu'elles sont d'accord ;</li>
          <li>en cas de sinistre : la nature et la date de l'événement, les photos et documents fournis ;</li>
          <li>vos paiements : moyen utilisé, numéro de paiement, référence et statut de la transaction. Nous ne collectons aucun code secret ni numéro de carte bancaire.</li>
        </ul>
      </Section>

      <Section titre="Pourquoi nous les utilisons">
        <ul>
          <li>établir votre devis et votre contrat, encaisser la prime, délivrer contrat, facture et carte de prise en charge ;</li>
          <li>gérer votre espace client, vos renouvellements et vos sinistres ;</li>
          <li>vous envoyer les SMS liés à votre contrat (mot de passe, paiement, échéance) ;</li>
          <li>prévenir la fraude et respecter nos obligations légales et réglementaires d'assureur.</li>
        </ul>
        <p>Nous ne vendons pas vos données. L'application ne contient ni publicité ni outil de suivi publicitaire.</p>
      </Section>

      <Section titre="Qui peut les recevoir">
        <ul>
          <li>nos équipes habilitées et, pour les souscriptions qu'il vous a fait réaliser, le partenaire distributeur ou l'institution de microfinance ;</li>
          <li>NOVELIA, pour l'émission de la carte de prise en charge ;</li>
          <li>Wave, Orange Money et Peya pay (Djogana), pour le paiement ;</li>
          <li>notre prestataire d'envoi de SMS ;</li>
          <li>
            un service d'intelligence artificielle (OpenRouter), pour une aide à la détection de la fraude : pièce d'identité, selfie,
            photos de sinistre et identité déclarée peuvent lui être transmis. Son résultat est indicatif ;
          </li>
          <li>les autorités compétentes, lorsque la loi l'impose.</li>
        </ul>
        <p>Certains de ces prestataires peuvent traiter les données hors de Côte d'Ivoire.</p>
      </Section>

      <Section titre="Sécurité et stockage sur votre appareil">
        <p>
          Les échanges avec nos serveurs sont chiffrés (HTTPS) et les mots de passe ne sont pas conservés en clair. Après connexion,
          un jeton de session est enregistré sur votre appareil pour éviter de vous reconnecter à chaque visite.
        </p>
        <p>
          L'application demande uniquement l'accès à Internet. Les photos sont prises ou choisies par vous, au moment où un
          formulaire les demande. Les polices de caractères sont chargées depuis Google Fonts, qui reçoit alors l'adresse IP de votre
          appareil.
        </p>
      </Section>

      <Section titre="Durée de conservation et suppression">
        <p>
          Vous pouvez demander la suppression de votre compte à tout moment : la page{" "}
          <Link to="/suppression-compte">Supprimer mon compte</Link> explique la démarche et ce qui est conservé.
        </p>
      </Section>

      <Section titre="Vos droits">
        <p>
          Conformément à la loi n° 2013-450 du 19 juin 2013 relative à la protection des données à caractère personnel, vous pouvez
          demander l'accès à vos données, leur rectification ou leur suppression, et vous opposer à leur traitement pour un motif
          légitime. Écrivez à <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> ou à {CONTACT_ADRESSE}. Vous pouvez aussi saisir
          l'ARTCI, autorité ivoirienne de protection des données.
        </p>
      </Section>
    </PageLegale>
  );
}
