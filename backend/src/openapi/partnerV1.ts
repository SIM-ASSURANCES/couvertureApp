/**
 * Spécification OpenAPI 3.1 de l'API partenaire (`/api/partner/v1`).
 *
 * Servie telle quelle par `GET /api/partner/v1/openapi.json` (voir
 * routes/partnerApi.ts) et rendue par Redoc sur `GET /api/partner/v1/docs`.
 * Objet TypeScript plutôt que fichier .yaml : aucune dépendance de parsing et
 * l'objet est embarqué dans `dist/` au build.
 */

const enveloppeSucces = (dataSchema: Record<string, unknown>, extra?: Record<string, unknown>) => ({
  type: "object",
  properties: { data: dataSchema, ...(extra ?? {}) },
  required: ["data"],
});

const priseEffet = {
  type: "object",
  properties: {
    delaiAttente72h: { type: "boolean" },
    dateEstimee: { type: "string", format: "date-time" },
    description: { type: "string" },
  },
};

const commissionApi = {
  type: "object",
  properties: {
    montant: { type: "integer", description: "Part commission « canal API », en FCFA." },
    montantAReverser: { type: "integer", description: "Prime encaissée par le partenaire moins la commission." },
  },
};

const formuleCatalogue = {
  type: "object",
  properties: {
    libelleVariante: { type: ["string", "null"] },
    prime: { type: "integer" },
    primeHT: { type: ["number", "null"] },
    capitalGaranti: { type: "integer" },
    cycleFacturation: { type: ["string", "null"] },
    garanties: {},
    dureeContrat: { type: "string", description: "Clé Orange Money : durée du contrat à afficher avec les garanties." },
    decompositionPrime: {
      type: ["object", "null"],
      description: "Clé Orange Money : décomposition de la prime TTC (Incendie et Voyage ; null pour Accidents).",
      properties: { primeNette: { type: "integer" }, accessoires: { type: "integer" }, taxes: { type: "integer" } },
    },
  },
};

/** Textes à afficher au client pour un produit Orange (catalogue, fiche produit et devis). */
const affichageOrange = {
  delaiCarenceHeures: { type: "integer", description: "Clé Orange Money : heures entre le paiement et la prise d'effet. 24 pour Accidents et Incendie, 0 pour Voyage (effet à la date de départ)." },
  accroche: { type: "string", description: "Clé Orange Money : message à afficher juste après les garanties." },
  mentionGaranties: { type: "string", description: "Clé Orange Money : condition à afficher sous les garanties, en rouge (Incendie : maison d'habitation, abonnement CIE de 10 ampères maximum)." },
  confirmationConstruction: { type: "string", description: "orange_incendie_habitation : libellé de la case à cocher obligatoire (formulaire.confirmeConstructionAssurable)." },
  dureeParProfession: {
    type: "object",
    additionalProperties: { type: "string" },
    description: "orange_accidents_frais_medicaux : durée à afficher sous le champ Profession (clés livreur, moto_taxi, autre) à la place de dureeContrat.",
  },
};

const produitCatalogue = {
  type: "object",
  properties: {
    code: { type: "string" },
    libelle: { type: "string" },
    branche: { type: "string" },
    sousBranche: { type: ["string", "null"] },
    typePaiement: { type: "string" },
    actifPourPartenaire: { type: "boolean" },
    kycRequis: { type: "boolean", description: "Indique les pièces requises par le formulaire du produit." },
    tauxCommissionApi: { type: "number" },
    devisCalcule: { type: "boolean", description: "true si la prime est calculée dynamiquement." },
    souscriptionApi: { type: "boolean", description: "Indique si la souscription est disponible via cette clé." },
    moyenPaiement: { type: ["string", "null"], enum: ["orange_money", null] },
    formulaire: { type: ["string", "null"], description: "Pour la clé Orange Money : accidents, incendie_habitation ou voyage." },
    ...affichageOrange,
    formules: { type: "array", items: formuleCatalogue },
  },
};

const souscriptionListe = {
  type: "object",
  properties: {
    id: { type: "string" },
    produit: { type: "string" },
    produitLibelle: { type: "string" },
    formule: { type: ["string", "null"] },
    statut: { type: "string", enum: ["en_attente_confirmation", "confirmee", "echouee"] },
    nom: { type: ["string", "null"] },
    prenom: { type: ["string", "null"] },
    telephone: { type: "string" },
    montantPrime: { type: "integer" },
    montantCommissionApi: { type: ["integer", "null"] },
    montantAReverser: { type: ["integer", "null"] },
    numeroPolice: { type: ["string", "null"] },
    dateDebut: { type: ["string", "null"], format: "date-time" },
    dateFin: { type: ["string", "null"], format: "date-time" },
    referencePaiementPartenaire: { type: ["string", "null"] },
    createdAt: { type: "string", format: "date-time" },
  },
};

const erreur = {
  type: "object",
  properties: {
    error: {
      type: "object",
      properties: {
        code: { type: "string" },
        message: { type: "string" },
        details: {},
      },
      required: ["code", "message"],
    },
  },
  required: ["error"],
};

const reponseErreur = (description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: "#/components/schemas/Erreur" } } },
});

const idempotencyHeader = {
  name: "Idempotency-Key",
  in: "header",
  required: true,
  schema: { type: "string", minLength: 8, maxLength: 255 },
  description:
    "Chaîne unique générée par le partenaire. Rejouer la requête avec la même clé et le même corps renvoie la réponse mémorisée sans recréer la ressource.",
};

export const openapiPartnerV1: Record<string, unknown> = {
  openapi: "3.1.0",
  info: {
    title: "API partenaire SIM Assurances",
    version: "1.0.0",
    description:
      "Accès serveur-à-serveur au catalogue et à la souscription. Les clés standard utilisent le parcours d'encaissement partenaire. Les clés Orange Money dédiées ne voient que les trois produits Orange et doivent initier leur paiement via `paiement-orange-money`. Toutes les réponses de succès sont enveloppées `{ data, meta? }` ; les erreurs `{ error: { code, message, details? } }`.",
  },
  servers: [{ url: "/api/partner/v1" }],
  security: [{ bearerApiKey: [] }],
  tags: [
    { name: "Général" },
    { name: "Catalogue" },
    { name: "Souscriptions" },
    { name: "Renouvellement" },
    { name: "Documents" },
  ],
  paths: {
    "/ping": {
      get: {
        tags: ["Général"],
        summary: "Vérifie la clé API",
        responses: {
          "200": {
            description: "Clé valide.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "object",
                  properties: {
                    environnement: { type: "string", enum: ["live", "test"] },
                    scopes: { type: "array", items: { type: "string" } },
                    partenaire: {
                      type: "object",
                      properties: {
                        id: { type: "string" },
                        nomCommerce: { type: "string" },
                        nomResponsable: { type: "string" },
                      },
                    },
                    horodatage: { type: "string", format: "date-time" },
                  },
                }),
              },
            },
          },
          "401": reponseErreur("Clé absente, invalide, révoquée ou expirée."),
        },
      },
    },
    "/catalogue": {
      get: {
        tags: ["Catalogue"],
        summary: "Produits distribués par le partenaire",
        description: "Portée requise : `catalogue:read`.",
        responses: {
          "200": {
            description: "Liste des produits éligibles (actifs ET désactivés, cf. `actifPourPartenaire`).",
            content: {
              "application/json": {
                schema: enveloppeSucces(
                  { type: "array", items: { $ref: "#/components/schemas/ProduitCatalogue" } },
                  { meta: { type: "object", properties: { total: { type: "integer" } } } }
                ),
              },
            },
          },
          "403": reponseErreur("Portée `catalogue:read` manquante."),
        },
      },
    },
    "/produits/{code}": {
      get: {
        tags: ["Catalogue"],
        summary: "Fiche d'un produit",
        description: "Portée requise : `catalogue:read`.",
        parameters: [{ name: "code", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "Fiche produit.",
            content: {
              "application/json": {
                schema: enveloppeSucces({ $ref: "#/components/schemas/ProduitCatalogue" }),
              },
            },
          },
          "403": reponseErreur("`produit_non_autorise` ou `produit_desactive`."),
          "404": reponseErreur("`produit_inconnu`."),
        },
      },
    },
    "/devis": {
      post: {
        tags: ["Catalogue"],
        summary: "Calcule une prime (rien n'est créé)",
        description: "Portée requise : `catalogue:read`.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["produit"],
                properties: {
                  produit: { type: "string" },
                  formule: { type: "string", description: "Libellé de la formule ; optionnel si le produit n'en a qu'une." },
                  nombrePeriodes: { type: "integer", minimum: 1, maximum: 12, description: "RelaxMoto / RelaxAuto uniquement." },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Devis.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "object",
                  properties: {
                    produit: {
                      type: "object",
                      properties: { code: { type: "string" }, libelle: { type: "string" }, kycRequis: { type: "boolean" } },
                    },
                    formule: { type: ["string", "null"] },
                    cycleFacturation: { type: ["string", "null"] },
                    nombrePeriodes: { type: "integer" },
                    prime: { type: "integer" },
                    primeUnitaire: { type: "integer" },
                    primeHT: { type: "integer" },
                    capitalGaranti: { type: "integer" },
                    garanties: {},
                    dureeContrat: formuleCatalogue.properties.dureeContrat,
                    decompositionPrime: formuleCatalogue.properties.decompositionPrime,
                    ...affichageOrange,
                    priseEffet,
                    commissionApi,
                  },
                }),
              },
            },
          },
          "400": reponseErreur("`formule_requise`, `formule_inconnue` ou `nombre_periodes_non_applicable`."),
          "403": reponseErreur("`produit_non_autorise` / `produit_desactive` ou portée manquante."),
          "404": reponseErreur("`produit_inconnu`."),
        },
      },
    },
    "/souscriptions": {
      get: {
        tags: ["Souscriptions"],
        summary: "Liste paginée des souscriptions du partenaire (canal API)",
        description: "Portée requise : `souscriptions:read`. Pagination par curseur : reporter `meta.nextCursor` dans `cursor`.",
        parameters: [
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 20 } },
          { name: "cursor", in: "query", schema: { type: "string" } },
          { name: "statut", in: "query", schema: { type: "string", enum: ["en_attente_confirmation", "confirmee", "echouee"] } },
          { name: "produit", in: "query", schema: { type: "string" } },
          { name: "depuis", in: "query", schema: { type: "string", format: "date-time" } },
        ],
        responses: {
          "200": {
            description: "Page de souscriptions.",
            content: {
              "application/json": {
                schema: enveloppeSucces(
                  { type: "array", items: { $ref: "#/components/schemas/SouscriptionListe" } },
                  {
                    meta: {
                      type: "object",
                      properties: { limit: { type: "integer" }, nextCursor: { type: ["string", "null"] } },
                    },
                  }
                ),
              },
            },
          },
        },
      },
      post: {
        tags: ["Souscriptions"],
        summary: "Crée une souscription en attente de confirmation de paiement",
        description:
          "Portée requise : `souscriptions:write`. La clé standard n'accepte que les produits standard et utilise `confirmer-paiement`. La clé Orange Money dédiée n'accepte que `orange_accidents_frais_medicaux`, `orange_incendie_habitation` et `orange_voyage`; elle doit transmettre le formulaire spécifique correspondant, puis appeler `paiement-orange-money`. Les identifiants de formule et les garanties sont renvoyés par le catalogue/devis. Pour Orange, `dureeContrat` (catalogue, devis, souscription) est le texte à afficher au client avec les garanties ; Voyage affiche la durée du trajet, la couverture système s'arrêtant 24 h après le départ. Accidents et Incendie prennent effet 24 h après le paiement (délai de carence). Incendie : la formule fixe le capital ET la durée — « 500 » / « 1000 » (2 mois), « 500_6mois » / « 1000_6mois » (6 mois), « 500_12mois » / « 1000_12mois » (1 an) ; le renouvellement d'un contrat Orange se fait par POST /renouvellement/contrats puis /souscriptions/{id}/renouvellement-orange-money.",
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["produit", "prospect"],
                properties: {
                  produit: { type: "string" },
                  formule: { type: "string", description: "= libelleVariante ; « mensuel » ou « annuel » pour RelaxMoto/Auto." },
                  nombrePeriodes: { type: "integer", minimum: 1, maximum: 12 },
                  prospect: {
                    type: "object",
                    required: ["nom", "prenom", "telephone"],
                    properties: {
                      nom: { type: "string" },
                      prenom: { type: "string" },
                      telephone: { type: "string" },
                      dateNaissance: { type: "string", format: "date" },
                      sexe: { type: "string", enum: ["masculin", "feminin"] },
                      civilite: { type: "string", enum: ["M.", "MLLE", "MME"], description: "Obligatoire pour orange_accidents_frais_medicaux." },
                      numeroPieceIdentite: { type: "string", maxLength: 60, description: "Obligatoire pour orange_accidents_frais_medicaux." },
                    },
                  },
                  pieceIdentiteUrl: { type: "string", description: "Data URL image (png/jpeg/webp), ≤ 2 Mo." },
                  selfieUrl: { type: "string", description: "Data URL image." },
                  signature: { type: "string", description: "Data URL image, optionnel." },
                  declarePasLivreur: { type: "boolean", description: "RelaxAccidents Frais Médicaux (grand public) : le souscripteur déclare ne pas être livreur." },
                  beneficiaire: {
                    type: "object",
                    description: "Bénéficiaire de la garantie Décès (RelaxMoto, RelaxAuto, RelaxAccidents Frais Médicaux — Décès inclus dans la formule : 100 000 FCFA pour 1 000 F, 50 000 FCFA pour 500 F). Facultatif ici, imprimé sur le contrat.",
                    required: ["nom", "telephone"],
                    properties: { nom: { type: "string" }, telephone: { type: "string" } },
                  },
                  formulaire: {
                    description: "Obligatoire pour une clé Orange Money. Choisissez la forme selon le code produit. Accidents exige tout ce que demande la carte de prise en charge : pieceIdentiteUrl, selfieUrl, prospect.civilite, prospect.sexe, prospect.dateNaissance, prospect.numeroPieceIdentite, formulaire.typePiece, formulaire.ville, formulaire.commune et formulaire.adresse. La clé formulaire.beneficiaire désigne, pour Accidents, le bénéficiaire en cas de décès et, pour Voyage, la personne en cas d'urgence (nom et prénoms, numéro). Incendie exige la confirmation confirmeConstructionAssurable (maison ni en bois, ni à toiture en paille ou plastique) et la référence d'une facture CIE ou SODECI (referenceFactureCieSodeci) ; la photo de la facture (factureCieSodeciUrl) est facultative.",
                    oneOf: [
                      {
                        title: "Accidents Frais Médicaux",
                        type: "object",
                        required: ["profession", "ville", "commune", "adresse", "typePiece", "beneficiaire", "signature"],
                        properties: {
                          profession: { type: "string", enum: ["livreur", "moto_taxi", "autre"] },
                          ville: { type: "string" },
                          commune: { type: "string" },
                          adresse: { type: "string", maxLength: 200 },
                          typePiece: { type: "string", enum: ["CNI", "Passeport", "Autres"] },
                          beneficiaire: {
                            type: "object",
                            description: "Bénéficiaire en cas de décès : nom et prénoms, numéro de téléphone.",
                            required: ["nom", "telephone"],
                            properties: { nom: { type: "string" }, telephone: { type: "string" } },
                          },
                          signature: { type: "string", description: "Data URL image." },
                        },
                      },
                      {
                        title: "Incendie Habitation",
                        type: "object",
                        required: ["confirmeConstructionAssurable", "referenceFactureCieSodeci", "nombrePieces", "ville", "commune", "quartier", "signature"],
                        properties: {
                          confirmeConstructionAssurable: { type: "boolean", enum: [true], description: "Le client confirme que la maison n'est pas construite en bois et n'a pas de toiture en paille ou en plastique (case à cocher obligatoire)." },
                          nombrePieces: { type: "integer", minimum: 1, maximum: 100 },
                          ville: { type: "string" },
                          commune: { type: "string" },
                          quartier: { type: "string" },
                          referenceFactureCieSodeci: { type: "string", description: "Référence de la facture CIE ou SODECI." },
                          factureCieSodeciUrl: { type: "string", description: "Photo de la facture CIE ou SODECI (data URL image), facultative." },
                          signature: { type: "string", description: "Data URL image." },
                        },
                      },
                      {
                        title: "Voyage",
                        type: "object",
                        required: ["compagnie", "lieuDepart", "lieuArrivee", "dateDepart", "beneficiaire", "signature"],
                        properties: {
                          compagnie: { type: "string" },
                          lieuDepart: { type: "string" },
                          lieuArrivee: { type: "string" },
                          dateDepart: { type: "string", format: "date-time" },
                          beneficiaire: {
                            type: "object",
                            description: "Personne en cas d'urgence : nom et prénoms, numéro de téléphone.",
                            required: ["nom", "telephone"],
                            properties: { nom: { type: "string" }, telephone: { type: "string" } },
                          },
                          signature: { type: "string", description: "Data URL image." },
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Souscription créée.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    statut: { type: "string", enum: ["en_attente_confirmation", "en_attente_paiement"] },
                    produit: { type: "string" },
                    formule: { type: "string" },
                    montantAPercevoir: { type: "integer" },
                    montantCommissionApi: { type: "integer" },
                    montantAReverser: { type: "integer" },
                    echeanceId: { type: ["string", "null"] },
                    priseEffet,
                    moyenPaiement: { type: "string", description: "Clé Orange Money : orange_money." },
                    paiementUrlEndpoint: { type: "string", description: "Clé Orange Money : route à appeler pour payer." },
                    dureeContrat: formuleCatalogue.properties.dureeContrat,
                    garanties: {},
                  },
                }),
              },
            },
          },
          "400": reponseErreur("`formule_requise`, `formule_inconnue`, `nombre_periodes_non_applicable`, `option_deces_supprimee`, `kyc_requis`, `idempotency_key_requis`."),
          "403": reponseErreur("`produit_non_autorise` / `produit_desactive` ou portée manquante."),
          "404": reponseErreur("`produit_inconnu`."),
          "409": reponseErreur("`souscription_doublon`, `cumul_relaxaccidents` (un seul produit RelaxAccidents par client), `idempotency_en_cours`, `idempotency_key_reutilisee`."),
          "501": reponseErreur("`produit_non_supporte_api`."),
        },
      },
    },
    "/souscriptions/{id}": {
      get: {
        tags: ["Souscriptions"],
        summary: "Détail d'une souscription",
        description: "Portée requise : `souscriptions:read`.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "Détail.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  allOf: [
                    { $ref: "#/components/schemas/SouscriptionListe" },
                    {
                      type: "object",
                      properties: {
                        capitalGaranti: { type: "integer" },
                        nombrePeriodes: { type: "integer" },
                        sexe: { type: ["string", "null"] },
                        dateNaissance: { type: ["string", "null"], format: "date-time" },
                        garanties: {},
                        dureeContrat: formuleCatalogue.properties.dureeContrat,
                        telechargements: {
                          type: ["object", "null"],
                          description: "Liens des documents une fois la souscription confirmée ; carteUrl absent pour orange_incendie_habitation et orange_voyage.",
                        },
                        documents: {
                          type: "array",
                          items: {
                            type: "object",
                            properties: { type: { type: "string" }, depuisLe: { type: "string", format: "date-time" } },
                          },
                        },
                      },
                    },
                  ],
                }),
              },
            },
          },
          "404": reponseErreur("`souscription_inconnue`."),
        },
      },
    },
    "/souscriptions/{id}/paiement-orange-money": {
      post: {
        tags: ["Souscriptions"],
        summary: "Initie le paiement Orange Money",
        description: "Réservé aux clés API Orange Money dédiées. Crée une session de paiement pour l'échéance initiale. Après le retour d'Orange, interroger GET /souscriptions/{id}; la confirmation, le contrat et la facture sont traités automatiquement.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          idempotencyHeader,
        ],
        responses: {
          "200": {
            description: "Session Orange Money créée.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "object",
                  properties: {
                    souscriptionId: { type: "string" },
                    paymentUrl: { type: "string", format: "uri" },
                    montant: { type: "integer" },
                  },
                }),
              },
            },
          },
          "403": reponseErreur("Clé d'un canal incompatible."),
          "502": reponseErreur("Orange Money refuse l'initialisation."),
        },
      },
    },
    "/souscriptions/{id}/confirmer-paiement": {
      post: {
        tags: ["Souscriptions"],
        summary: "Déclare l'encaissement de la prime et active la couverture",
        description:
          "Portée requise : `souscriptions:write`. Rejoue la confirmation de paiement (police, dates, carte, compte + SMS client, commission). `montantPercu` doit être STRICTEMENT égal à la prime due.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          idempotencyHeader,
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["referencePaiement", "montantPercu"],
                properties: {
                  referencePaiement: { type: "string", maxLength: 120 },
                  montantPercu: { type: "integer", minimum: 1 },
                  datePaiement: { type: "string", format: "date-time" },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Souscription confirmée.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    statut: { type: "string", enum: ["confirmee", "en_attente_confirmation"] },
                    numeroPolice: { type: ["string", "null"] },
                    dateDebut: { type: ["string", "null"], format: "date-time" },
                    dateFin: { type: ["string", "null"], format: "date-time" },
                    montantAReverser: { type: ["integer", "null"] },
                    documents: {
                      type: ["object", "null"],
                      description: "Liens des documents, une fois la souscription confirmée.",
                      properties: {
                        carteUrl: { type: "string", description: "Absent pour orange_incendie_habitation et orange_voyage, qui n'ont pas de carte." },
                        contratUrl: { type: "string" },
                        factureUrl: { type: "string" },
                        facturesUrl: { type: "string" },
                      },
                    },
                  },
                }),
              },
            },
          },
          "400": reponseErreur("`montant_incoherent` ou `idempotency_key_requis`."),
          "404": reponseErreur("`souscription_inconnue`."),
          "409": reponseErreur("`deja_confirmee`, `idempotency_en_cours`, `idempotency_key_reutilisee`."),
        },
      },
    },
    "/souscriptions/{id}/renouvellement": {
      get: {
        tags: ["Renouvellement"],
        summary: "Offre de renouvellement d'une souscription",
        description:
          "Portée requise : `souscriptions:read`. Dit si la souscription peut être renouvelée maintenant, avec les formules proposées (RelaxAccidents Frais Médicaux : « 1000 » / « 500 » ; RelaxMoto/RelaxAuto : « mensuel » / « annuel »), le montant, la prime nette, la commission du partenaire (20 % de la prime nette) et les modes de paiement disponibles.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "Offre de renouvellement.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "object",
                  properties: {
                    souscriptionId: { type: "string" },
                    produit: { type: "string" },
                    numeroPolice: { type: ["string", "null"] },
                    dateFin: { type: ["string", "null"], format: "date-time" },
                    renouvelable: { type: "boolean" },
                    motif: { type: ["string", "null"] },
                    modesPaiement: { type: "array", items: { type: "string", enum: ["peya_pay", "partenaire"] } },
                    tauxCommission: { type: "number", example: 0.2 },
                    formuleActuelle: { type: ["string", "null"] },
                    options: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          formule: { type: "string" },
                          libelle: { type: "string" },
                          details: { type: "array", items: { type: "string" } },
                          montant: { type: "integer" },
                          primeNette: { type: "integer" },
                          commission: { type: "integer" },
                          montantAReverserSiEncaisseParPartenaire: { type: "integer" },
                        },
                      },
                    },
                    renouvellementEnCours: { type: ["object", "null"] },
                  },
                }),
              },
            },
          },
          "404": reponseErreur("`souscription_inconnue`."),
        },
      },
      post: {
        tags: ["Renouvellement"],
        summary: "Lance un renouvellement",
        description:
          "Portée requise : `souscriptions:write`. `modePaiement` = « peya_pay » : le client reçoit un code Peya pay par SMS, à transmettre ensuite à `confirmer` ; SIM encaisse et doit la commission au partenaire. « partenaire » : le partenaire encaisse lui-même la prime, puis la déclare à `confirmer` ; il reverse `montantAReverser` (prime − commission) à SIM. Une nouvelle demande remplace un renouvellement API encore impayé.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["modePaiement"],
                properties: {
                  modePaiement: { type: "string", enum: ["peya_pay", "partenaire"] },
                  formule: { type: "string", description: "Formule de la prochaine période ; absente = formule actuelle." },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Renouvellement créé, en attente de paiement.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "object",
                  properties: {
                    renouvellementId: { type: "string" },
                    souscriptionId: { type: "string" },
                    modePaiement: { type: "string" },
                    formule: { type: ["string", "null"] },
                    montant: { type: "integer" },
                    primeNette: { type: "integer" },
                    commission: { type: "integer" },
                    montantAReverser: { type: ["integer", "null"] },
                    confirmerUrl: { type: "string" },
                    etapeSuivante: { type: "string" },
                  },
                }),
              },
            },
          },
          "400": reponseErreur("`formule_inconnue` ou `idempotency_key_requis`."),
          "404": reponseErreur("`souscription_inconnue`."),
          "409": reponseErreur("`non_renouvelable` ou `compte_peya_pay_absent`."),
          "502": reponseErreur("`peya_pay_erreur`."),
          "503": reponseErreur("`peya_pay_indisponible`."),
        },
      },
    },
    "/souscriptions/{id}/renouvellement/{renouvellementId}/confirmer": {
      post: {
        tags: ["Renouvellement"],
        summary: "Confirme le paiement du renouvellement et prolonge le contrat",
        description:
          "Portée requise : `souscriptions:write`. Mode « peya_pay » : `{ code }` (code SMS reçu par le client) — débite son compte Peya pay. Mode « partenaire » : `{ referencePaiement, montantPercu }`, `montantPercu` STRICTEMENT égal au montant. Prolonge le contrat (police, dates, carte, facture, SMS) et émet les webhooks `paiement.recu`, `souscription.renouvelee` et `contrat.disponible`. Rejouer un renouvellement déjà payé renvoie son état.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          { name: "renouvellementId", in: "path", required: true, schema: { type: "string" } },
          idempotencyHeader,
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  code: { type: "string", description: "Mode peya_pay." },
                  referencePaiement: { type: "string", maxLength: 120, description: "Mode partenaire." },
                  montantPercu: { type: "integer", minimum: 1, description: "Mode partenaire." },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Contrat renouvelé.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "object",
                  properties: {
                    renouvellementId: { type: "string" },
                    souscriptionId: { type: "string" },
                    statut: { type: "string", enum: ["renouvelee", "en_attente"] },
                    modePaiement: { type: "string" },
                    montant: { type: "integer" },
                    commission: { type: ["integer", "null"] },
                    montantAReverser: { type: ["integer", "null"] },
                    numeroPolice: { type: ["string", "null"] },
                    dateFin: { type: ["string", "null"], format: "date-time" },
                    numeroFacture: { type: ["string", "null"] },
                    documents: { type: ["object", "null"] },
                  },
                }),
              },
            },
          },
          "400": reponseErreur("`code_requis`, `code_invalide`, `champs_requis` ou `montant_incoherent`."),
          "402": reponseErreur("`paiement_refuse` (Peya pay)."),
          "404": reponseErreur("`souscription_inconnue` ou `renouvellement_inconnu`."),
          "502": reponseErreur("`peya_pay_erreur`."),
        },
      },
    },
    "/renouvellement/contrats": {
      post: {
        tags: ["Renouvellement"],
        summary: "Clé Orange Money : contrats d'un client à partir de son numéro",
        description:
          "Portée requise : `souscriptions:read`. Réservé à la clé Orange Money. Un seul champ : `telephone`. Renvoie les contrats confirmés vendus par vous pour ce numéro (échéance la plus proche d'abord), sans nom, pièce ni document. `formules` n'est rempli que si le contrat a plusieurs durées (Incendie, à capital inchangé) : faites alors choisir le client. L'assurance Voyage est listée avec `renouvelable: false`. Le numéro identifie sans authentifier : n'envoyez que le numéro dont vous avez vérifié que l'utilisateur est titulaire.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { type: "object", required: ["telephone"], properties: { telephone: { type: "string", example: "0700000000" } } },
            },
          },
        },
        responses: {
          "200": {
            description: "Contrats du client (liste vide si aucun).",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "object",
                  properties: {
                    contrats: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          souscriptionId: { type: "string" },
                          numeroPolice: { type: "string" },
                          produit: { type: "string" },
                          libelleProduit: { type: "string" },
                          capitalGaranti: { type: "integer" },
                          dateDebut: { type: ["string", "null"], format: "date-time" },
                          dateFin: { type: ["string", "null"], format: "date-time" },
                          statut: { type: "string", enum: ["en_cours", "expire"] },
                          renouvelable: { type: "boolean" },
                          motif: { type: ["string", "null"] },
                          montant: { type: ["integer", "null"], description: "Reconduction à l'identique." },
                          dureeAjoutee: { type: ["string", "null"] },
                          formules: {
                            type: "array",
                            items: {
                              type: "object",
                              properties: {
                                formule: { type: "string" },
                                duree: { type: "string" },
                                montant: { type: "integer" },
                                details: { type: "array", items: { type: "string" } },
                                formuleActuelle: { type: "boolean" },
                              },
                            },
                          },
                          renouvellementUrl: { type: ["string", "null"] },
                        },
                      },
                    },
                  },
                }),
              },
            },
          },
          "400": reponseErreur("`telephone_invalide`."),
          "403": reponseErreur("`canal_api_invalide`."),
        },
      },
    },
    "/souscriptions/{id}/renouvellement-orange-money": {
      post: {
        tags: ["Renouvellement"],
        summary: "Clé Orange Money : lance le renouvellement et ouvre le paiement",
        description:
          "Portée requise : `souscriptions:write`. Redirigez le client vers `paymentUrl`, puis suivez `statutUrl`. `formule` : seulement si le contrat en propose plusieurs ; absente = reconduction à l'identique. Le contrat n'est prolongé qu'une fois le paiement Orange Money confirmé.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }, idempotencyHeader],
        requestBody: {
          required: false,
          content: { "application/json": { schema: { type: "object", properties: { formule: { type: "string" } } } } },
        },
        responses: {
          "201": {
            description: "Paiement Orange Money ouvert.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "object",
                  properties: {
                    renouvellementId: { type: "string" },
                    souscriptionId: { type: "string" },
                    numeroPolice: { type: "string" },
                    formule: { type: ["string", "null"] },
                    duree: { type: "string" },
                    montant: { type: "integer" },
                    statut: { type: "string", enum: ["en_attente"] },
                    paymentUrl: { type: "string", format: "uri" },
                    statutUrl: { type: "string" },
                  },
                }),
              },
            },
          },
          "400": reponseErreur("`formule_inconnue` ou `idempotency_key_requis`."),
          "403": reponseErreur("`canal_api_invalide`."),
          "404": reponseErreur("`souscription_inconnue`."),
          "409": reponseErreur("`non_renouvelable`."),
          "502": reponseErreur("`orange_money_erreur`."),
          "503": reponseErreur("`orange_money_indisponible`."),
        },
      },
    },
    "/souscriptions/{id}/renouvellement/{renouvellementId}": {
      get: {
        tags: ["Renouvellement"],
        summary: "Clé Orange Money : statut d'un renouvellement",
        description:
          "Portée requise : `souscriptions:read`. `renouvelee` quand Orange Money a confirmé le paiement ; `dateFin`, `numeroFacture` et les documents sont alors à jour. Le numéro de police peut changer si le contrat avait expiré depuis plus de 2 jours.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          { name: "renouvellementId", in: "path", required: true, schema: { type: "string" } },
        ],
        responses: {
          "200": {
            description: "Statut du renouvellement.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "object",
                  properties: {
                    renouvellementId: { type: "string" },
                    souscriptionId: { type: "string" },
                    statut: { type: "string", enum: ["renouvelee", "en_attente"] },
                    montant: { type: "integer" },
                    numeroPolice: { type: ["string", "null"] },
                    dateFin: { type: ["string", "null"], format: "date-time" },
                    numeroFacture: { type: ["string", "null"] },
                    documents: { type: ["object", "null"] },
                  },
                }),
              },
            },
          },
          "403": reponseErreur("`canal_api_invalide`."),
          "404": reponseErreur("`souscription_inconnue` ou `renouvellement_inconnu`."),
        },
      },
    },
    "/souscriptions/{id}/evenements": {
      get: {
        tags: ["Souscriptions"],
        summary: "Chronologie d'une souscription",
        description: "Portée requise : `souscriptions:read`.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "Événements triés par date croissante.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      type: {
                        type: "string",
                        enum: ["creee", "paiement_confirme", "renouvellement_confirme", "couverture_debut", "renouvelee"],
                      },
                      date: { type: "string", format: "date-time" },
                      reference: { type: ["string", "null"] },
                    },
                  },
                }),
              },
            },
          },
          "404": reponseErreur("`souscription_inconnue`."),
        },
      },
    },
    "/souscriptions/{id}/carte.png": {
      get: {
        tags: ["Documents"],
        summary: "Carte de prise en charge",
        description:
          "Portée requise : `documents:read`. Disponible une fois la souscription confirmée.\n\n**Produits Accidents (clé standard)** : la carte renvoyée est celle émise par NOVELIA ; son format est donné par `Content-Type` (PDF ou image), malgré le nom de la route. Tant que NOVELIA ne l'a pas émise : `409 carte_novelia_en_attente`, à réessayer plus tard. Pour qu'elle puisse être émise, envoyez dans `prospect` : `civilite`, `sexe`, `dateNaissance`, `ville`, `commune`, `adresse` et `numeroPieceIdentite`.\n\n**Autres cas** (autres produits, clé Orange Money) : image PNG.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "Fichier de la carte.",
            content: {
              "image/png": { schema: { type: "string", format: "binary" } },
              "image/jpeg": { schema: { type: "string", format: "binary" } },
              "application/pdf": { schema: { type: "string", format: "binary" } },
            },
          },
          "400": reponseErreur("`selfie_absent`."),
          "404": reponseErreur("`souscription_inconnue` ou `carte_indisponible`."),
          "409": reponseErreur("`carte_novelia_en_attente`."),
          "502": reponseErreur("`carte_novelia_indisponible`."),
        },
      },
    },
    "/souscriptions/{id}/contrat.pdf": {
      get: {
        tags: ["Documents"],
        summary: "Contrat PDF (conditions particulières)",
        description:
          "Portée requise : `documents:read`. Disponible dès la confirmation du paiement : même contrat que celui de l'espace client (police, dates d'effet et d'échéance, garanties, bénéficiaire Décès, intermédiaire), construit par SIM Assurances à partir de ses données.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Document PDF.", content: { "application/pdf": { schema: { type: "string", format: "binary" } } } },
          "404": reponseErreur("`souscription_inconnue` ou `contrat_indisponible`."),
          "409": reponseErreur("`souscription_non_confirmee` — paiement pas encore confirmé."),
        },
      },
    },
    "/souscriptions/{id}/factures": {
      get: {
        tags: ["Documents"],
        summary: "Factures d'une souscription",
        description:
          "Portée requise : `documents:read`. Une facture par paiement confirmé (souscription, puis chaque renouvellement), la plus récente en tête. Liste vide tant que le paiement n'est pas confirmé.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "Factures.",
            content: {
              "application/json": {
                schema: enveloppeSucces({
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      paiementId: { type: "string" },
                      numeroFacture: { type: "string", description: "Ex. FAC-2026-000096." },
                      datePaiement: { type: ["string", "null"], format: "date-time" },
                      montant: { type: "number" },
                      estRenouvellement: { type: "boolean" },
                      periodeDebut: { type: ["string", "null"], format: "date-time" },
                      periodeFin: { type: ["string", "null"], format: "date-time" },
                      url: { type: "string", description: "Lien du PDF de cette facture." },
                    },
                  },
                }),
              },
            },
          },
          "404": reponseErreur("`souscription_inconnue`."),
        },
      },
    },
    "/souscriptions/{id}/facture.pdf": {
      get: {
        tags: ["Documents"],
        summary: "Facture PDF",
        description:
          "Portée requise : `documents:read`. La facture la plus récente, ou celle d'un paiement précis avec `?paiementId=` (voir `GET /souscriptions/{id}/factures`). Émise dès la confirmation du paiement ; mention « règlement : encaissé par le partenaire ».",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          { name: "paiementId", in: "query", required: false, schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "Document PDF.", content: { "application/pdf": { schema: { type: "string", format: "binary" } } } },
          "404": reponseErreur("`souscription_inconnue` ou `facture_inconnue`."),
          "409": reponseErreur("`souscription_non_confirmee` — aucune facture tant que le paiement n'est pas confirmé."),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerApiKey: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "sk_live_… / sk_test_…",
        description: "Clé API fournie par SIM Assurances. En-tête `Authorization: Bearer <clé>`.",
      },
    },
    schemas: {
      Erreur: erreur,
      ProduitCatalogue: produitCatalogue,
      SouscriptionListe: souscriptionListe,
    },
  },
  "x-webhooks": {
    description:
      "Événements poussés en POST vers l'URL configurée sur la clé. En-tête `X-SIM-Signature: t=<ts>,v1=<hmac_sha256>` calculé sur `<ts>.<corps>` avec le secret webhook. Corps : `{ evenement, cree_le, donnees }`. Retries à backoff croissant (1, 5, 30, 120, 360 min), abandon après 24 h.",
    evenements: [
      "souscription.creee",
      "paiement.recu",
      "souscription.confirmee",
      "contrat.disponible",
      "souscription.rejetee",
    ],
  },
};
