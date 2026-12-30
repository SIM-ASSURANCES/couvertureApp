import { Suspense, lazy } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import "./theme.css";
import { AuthProvider, RequireAuth } from "./auth";
import { Loader } from "./components/ui";

import Login from "./pages/Login";

const PartenaireLogin = lazy(() => import("./pages/partenaire/Login"));

// Découpage par chargement paresseux (audit perf 2026-09-11) : sans lui,
// un visiteur public qui scanne un QR pour souscrire téléchargeait dans le
// même bundle initial tout le back-office admin (dont des pages de
// plusieurs milliers de lignes) — chaque page ci-dessous devient son propre
// chunk, chargé seulement quand la route est visitée.
const Souscription = lazy(() => import("./pages/public/Souscription"));
const SouscriptionComplement = lazy(() => import("./pages/public/SouscriptionComplement"));
const SimulationImfPublique = lazy(() => import("./pages/public/SimulationImf"));
const Devis = lazy(() => import("./pages/public/Devis"));
// Pages légales exigées par le Play Store : leurs URL sont déclarées dans la
// Play Console, ne pas les renommer.
const Confidentialite = lazy(() => import("./pages/public/Confidentialite"));
const SuppressionCompte = lazy(() => import("./pages/public/SuppressionCompte"));
// Assurances Santé : dépôt des pièces (lien SMS de validation) puis paiement.
const SantePieces = lazy(() => import("./pages/public/SantePieces"));
const SanteEntreprise = lazy(() => import("./pages/public/SanteEntreprise"));
const ClientLogin = lazy(() => import("./pages/client/Login"));
const ClientDashboard = lazy(() => import("./pages/client/Dashboard"));
const AgentDistributionLogin = lazy(() => import("./pages/agent-distribution/Login"));
const AgentDistributionDashboard = lazy(() => import("./pages/agent-distribution/Dashboard"));

const AdminLayout = lazy(() => import("./components/layout/AdminLayout"));
const AdminDashboard = lazy(() => import("./pages/admin/Dashboard"));
const Partenaires = lazy(() => import("./pages/admin/Partenaires"));
const AdminOrangePreview = lazy(() => import("./pages/admin/OrangePreview"));
const Carte = lazy(() => import("./pages/admin/Carte"));
const ClientsIncendie = lazy(() => import("./pages/admin/ClientsIncendie"));
const ClientsAccident = lazy(() => import("./pages/admin/ClientsAccident"));
const PaiementsEnAttente = lazy(() => import("./pages/admin/PaiementsEnAttente"));
const DemandesSante = lazy(() => import("./pages/admin/DemandesSante"));
const Contrats = lazy(() => import("./pages/admin/Contrats"));
const Sinistres = lazy(() => import("./pages/admin/Sinistres"));
const Performance = lazy(() => import("./pages/admin/Performance"));
const Journal = lazy(() => import("./pages/admin/Journal"));
const ApiPartenaires = lazy(() => import("./pages/admin/ApiPartenaires"));
const Ocabs = lazy(() => import("./pages/admin/Ocabs"));
const Administrateurs = lazy(() => import("./pages/admin/Administrateurs"));
const Parametres = lazy(() => import("./pages/admin/Parametres"));
const AdminProfil = lazy(() => import("./pages/admin/Profil"));

const AssurancesAccidentsClients = lazy(() => import("./pages/admin/accidents/Clients"));
const AssurancesAccidentsTarifs = lazy(() => import("./pages/admin/accidents/Tarifs"));
const ConditionsGenerales = lazy(() => import("./pages/admin/ConditionsGenerales"));
const RelaxDashboard = lazy(() => import("./pages/admin/relax/Dashboard"));
const RelaxPartenaires = lazy(() => import("./pages/admin/relax/Partenaires"));
const ClientsRelaxMoto = lazy(() => import("./pages/admin/relax/ClientsRelaxMoto"));
const ClientsRelaxAuto = lazy(() => import("./pages/admin/relax/ClientsRelaxAuto"));
const RelaxPaiementsEnAttente = lazy(() => import("./pages/admin/relax/PaiementsEnAttente"));
const RelaxContrats = lazy(() => import("./pages/admin/relax/Contrats"));
const RelaxPerformance = lazy(() => import("./pages/admin/relax/Performance"));

const ImfPartenairesDashboard = lazy(() => import("./pages/admin/imfs/Dashboard"));
const ImfPartenairesListe = lazy(() => import("./pages/admin/imfs/Liste"));
const ImfFicheLayout = lazy(() => import("./pages/admin/imfs/Fiche"));
// OngletRoutes.tsx n'a que des exports nommés (pas de défaut) — la forme
// `.then(m => ({ default: m.X }))` est la façon standard de lazy-charger un
// export nommé avec React.lazy ; les 8 composants partagent le même chunk
// (un seul module importé), c'est voulu, ils ne sont utilisés qu'ensemble.
const ImfRouteTableauDeBord = lazy(() =>
  import("./pages/admin/imfs/fiche/OngletRoutes").then((m) => ({ default: m.RouteTableauDeBord }))
);
const ImfRouteGeneral = lazy(() =>
  import("./pages/admin/imfs/fiche/OngletRoutes").then((m) => ({ default: m.RouteGeneral }))
);
const ImfRouteReseau = lazy(() =>
  import("./pages/admin/imfs/fiche/OngletRoutes").then((m) => ({ default: m.RouteReseau }))
);
const ImfRouteSimulateur = lazy(() =>
  import("./pages/admin/imfs/fiche/OngletRoutes").then((m) => ({ default: m.RouteSimulateur }))
);
const ImfRoutePortefeuille = lazy(() =>
  import("./pages/admin/imfs/fiche/OngletRoutes").then((m) => ({ default: m.RoutePortefeuille }))
);
const ImfRouteProduits = lazy(() =>
  import("./pages/admin/imfs/fiche/OngletRoutes").then((m) => ({ default: m.RouteProduits }))
);
const ImfRouteBaremes = lazy(() =>
  import("./pages/admin/imfs/fiche/OngletRoutes").then((m) => ({ default: m.RouteBaremes }))
);
const ImfRouteLogo = lazy(() =>
  import("./pages/admin/imfs/fiche/OngletRoutes").then((m) => ({ default: m.RouteLogo }))
);
const ImfRouteDocuments = lazy(() =>
  import("./pages/admin/imfs/fiche/OngletRoutes").then((m) => ({ default: m.RouteDocuments }))
);
const PartenaireLayout = lazy(() => import("./components/layout/PartenaireLayout"));
const PartenaireDashboard = lazy(() => import("./pages/partenaire/Dashboard"));
const PartenaireSouscriptions = lazy(() => import("./pages/partenaire/Souscriptions"));
const PartenaireCommissions = lazy(() => import("./pages/partenaire/Commissions"));
const PartenaireQr = lazy(() => import("./pages/partenaire/QrCode"));
const PartenaireProfil = lazy(() => import("./pages/partenaire/Profil"));
const PartenaireAgents = lazy(() => import("./pages/partenaire/Agents"));
const PartenaireCotations = lazy(() => import("./pages/partenaire/Cotations"));

const AgentImfLayout = lazy(() => import("./components/layout/AgentImfLayout"));
const AgentImfDashboard = lazy(() => import("./pages/agent-imf/Dashboard"));
const AgentImfSimulateur = lazy(() => import("./pages/agent-imf/Simulateur"));
const AgentImfContrats = lazy(() => import("./pages/agent-imf/Contrats"));
const AgentImfSinistres = lazy(() => import("./pages/agent-imf/Sinistres"));
const AgentImfFinance = lazy(() => import("./pages/agent-imf/Finance"));
const AgentImfReseauZone = lazy(() => import("./pages/agent-imf/ReseauZone"));
const AgentImfReseauAgence = lazy(() => import("./pages/agent-imf/ReseauAgence"));

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<Loader />}>
          <Routes>
            <Route path="/" element={<Login />} />
            <Route path="/partenaire/connexion" element={<PartenaireLogin />} />

            <Route
              path="/admin"
              element={
                <RequireAuth type="admin">
                  <AdminLayout />
                </RequireAuth>
              }
            >
              <Route index element={<AdminDashboard />} />
              <Route path="partenaires" element={<Partenaires />} />
              <Route path="orange-preview" element={<AdminOrangePreview />} />
              <Route path="carte" element={<Carte />} />
              <Route path="incendie" element={<ClientsIncendie />} />
              <Route path="accident" element={<ClientsAccident />} />
              <Route path="paiements-en-attente" element={<PaiementsEnAttente />} />
              <Route path="demandes-sante" element={<DemandesSante />} />
              <Route path="contrats" element={<Contrats />} />
              <Route path="sinistres" element={<Sinistres />} />
              <Route path="performance" element={<Performance />} />
              <Route path="journal" element={<Journal />} />
              <Route path="api" element={<ApiPartenaires />} />
              <Route path="ocabs" element={<Ocabs />} />
              <Route path="administrateurs" element={<Administrateurs />} />
              <Route path="parametres" element={<Parametres />} />
              <Route path="profil" element={<AdminProfil />} />

              <Route path="clients-accidents" element={<AssurancesAccidentsClients />} />
              <Route path="tarifs-accidents" element={<AssurancesAccidentsTarifs />} />
              <Route path="conditions-generales" element={<ConditionsGenerales />} />

              <Route path="relax" element={<RelaxDashboard />} />
              <Route path="relax/partenaires" element={<RelaxPartenaires />} />
              <Route path="relax/moto" element={<ClientsRelaxMoto />} />
              <Route path="relax/auto" element={<ClientsRelaxAuto />} />
              <Route path="relax/paiements-en-attente" element={<RelaxPaiementsEnAttente />} />
              <Route path="relax/contrats" element={<RelaxContrats />} />
              <Route path="relax/performance" element={<RelaxPerformance />} />

              <Route path="imfs" element={<ImfPartenairesDashboard />} />
              <Route path="imfs/liste" element={<ImfPartenairesListe />} />
              <Route path="imfs/:imfId" element={<ImfFicheLayout />}>
                <Route index element={<Navigate to="tableau-de-bord" replace />} />
                <Route path="tableau-de-bord" element={<ImfRouteTableauDeBord />} />
                <Route path="general" element={<ImfRouteGeneral />} />
                <Route path="logo" element={<ImfRouteLogo />} />
                <Route path="reseau" element={<ImfRouteReseau />} />
                <Route path="simulateur" element={<ImfRouteSimulateur />} />
                <Route path="portefeuille" element={<ImfRoutePortefeuille />} />
                <Route path="produits" element={<ImfRouteProduits />} />
                <Route path="baremes" element={<ImfRouteBaremes />} />
                <Route path="documents" element={<ImfRouteDocuments />} />
              </Route>
            </Route>

            <Route
              path="/partenaire"
              element={
                <RequireAuth type="partenaire">
                  <PartenaireLayout />
                </RequireAuth>
              }
            >
              <Route index element={<PartenaireDashboard />} />
              <Route path="souscriptions" element={<PartenaireSouscriptions />} />
              <Route path="commissions" element={<PartenaireCommissions />} />
              <Route path="qr" element={<PartenaireQr />} />
              <Route path="agents" element={<PartenaireAgents />} />
              <Route path="cotations" element={<PartenaireCotations />} />
              <Route path="profil" element={<PartenaireProfil />} />
            </Route>

            <Route
              path="/agent-imf"
              element={
                <RequireAuth type="agent_imf">
                  <AgentImfLayout />
                </RequireAuth>
              }
            >
              <Route index element={<AgentImfDashboard />} />
              <Route path="simulateur" element={<AgentImfSimulateur />} />
              <Route path="contrats" element={<AgentImfContrats />} />
              <Route path="sinistres" element={<AgentImfSinistres />} />
              <Route path="finance" element={<AgentImfFinance />} />
              <Route path="reseau-zone" element={<AgentImfReseauZone />} />
              <Route path="reseau-agence" element={<AgentImfReseauAgence />} />
            </Route>

            <Route path="/souscription/:token" element={<Souscription />} />
            <Route path="/sante/pieces/:token" element={<SantePieces />} />
            <Route path="/sante/entreprise/:token" element={<SanteEntreprise />} />
            <Route path="/sante/entreprise" element={<SanteEntreprise />} />
            <Route path="/s/:produit/complement/:token" element={<SouscriptionComplement />} />
            <Route path="/s/:produit/:token" element={<Souscription />} />
            <Route path="/devis/:token/retour" element={<Devis />} />
            <Route path="/devis/:token" element={<Devis />} />
            <Route path="/imf/:token" element={<SimulationImfPublique />} />

            <Route path="/confidentialite" element={<Confidentialite />} />
            <Route path="/suppression-compte" element={<SuppressionCompte />} />

            <Route path="/client/connexion" element={<ClientLogin />} />
            <Route path="/client" element={<ClientDashboard />} />

            <Route path="/agent-distribution/connexion" element={<AgentDistributionLogin />} />
            <Route path="/agent-distribution" element={<AgentDistributionDashboard />} />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}
