/**
 * Spécification OpenAPI 3.1 de l'API O'CABS (`/api/partner/v1/ocabs`, 2026-12-30).
 * Servie par `GET /api/partner/v1/ocabs/openapi.json` et rendue par Redoc sur
 * `GET /api/partner/v1/ocabs/docs` (routes/partnerApi.ts). Même socle que l'API partenaire :
 * clé `Authorization: Bearer`, enveloppe `{ data, meta? }`, erreurs `{ error: { code, message } }`.
 */

const ok = (data: Record<string, unknown>, meta?: Record<string, unknown>) => ({
  type: "object",
  properties: { data, ...(meta ? { meta } : {}) },
  required: ["data"],
});
const json = (schema: Record<string, unknown>) => ({ "application/json": { schema } });
const ref = (nom: string) => ({ $ref: `#/components/schemas/${nom}` });
const erreurs = (...codes: string[]) =>
  Object.fromEntries(codes.map((c) => [c, { description: "Erreur (message en français affichable tel quel).", content: json(ref("Erreur")) }]));
const idempotence = { $ref: "#/components/parameters/IdempotencyKey" };
const idChemin = { name: "id", in: "path", required: true, schema: { type: "string" }, description: "Identifiant SIM ou numéro de contrat (POL-OCB-…)." };

const garantie = {
  type: "object",
  properties: { produit: { type: "string" }, libelle: { type: "string" }, valeur: { type: "string" }, detail: { type: "string" } },
};

const adhesion = {
  type: "object",
  properties: {
    id: { type: "string" },
    numeroContrat: { type: "string", example: "POL-OCB-2026-1A2B3C4D5E" },
    pack: {
      type: "object",
      properties: { code: { type: "string" }, profil: { type: "string", enum: ["chauffeur", "livreur"] }, libelle: { type: "string" }, primeJour: { type: "integer" } },
    },
    statut: { type: "string", enum: ["active", "resiliee"] },
    adherent: {
      type: "object",
      properties: {
        identifiantOcabs: { type: "string" },
        nom: { type: "string" },
        prenom: { type: "string" },
        telephone: { type: "string" },
        dateNaissance: { type: ["string", "null"], format: "date" },
        immatriculation: { type: ["string", "null"] },
      },
    },
    beneficiaire: { type: ["object", "null"], properties: { nom: { type: "string" }, telephone: { type: "string" } } },
    dateEffet: { type: "string", format: "date-time", description: "Prise d'effet : immédiate à la validation." },
    dateResiliation: { type: ["string", "null"], format: "date-time" },
    couverture: {
      type: "object",
      properties: {
        couvertAujourdhui: { type: "boolean" },
        dernierJourCouvert: { type: ["string", "null"], format: "date" },
        joursCouverts: { type: "integer" },
      },
    },
    totaux: { type: "object", properties: { primesPrelevees: { type: "integer", description: "FCFA TTC cumulés." } } },
    attestationUrl: { type: "string", description: "Chemin de l'attestation PDF (même clé API)." },
    creeLe: { type: "string", format: "date-time" },
  },
};

const sinistre = {
  type: "object",
  properties: {
    id: { type: "string" },
    numeroDossier: { type: "string", example: "SIN-OCABS-2026-1A2B3C4D" },
    adhesionId: { type: "string" },
    numeroContrat: { type: "string" },
    typeEvenement: { type: "string" },
    dateSurvenance: { type: "string", format: "date-time" },
    statut: { type: "string", enum: ["declare", "en_cours", "traite", "rejete"] },
    libelleStatut: { type: "string", example: "En cours d'instruction" },
    piecesManquantes: { type: "array", items: { type: "string" } },
    motifRejet: { type: ["string", "null"] },
    montantRegle: { type: ["integer", "null"] },
    dateReglement: { type: ["string", "null"], format: "date-time" },
    couvertureDuJour: {
      type: "string",
      enum: ["couvert", "en_attente_du_prelevement", "non_couvert"],
      description: "Le jour du sinistre est-il couvert ? « en_attente » tant que la prime du jour peut encore être déclarée.",
    },
    piecesRecues: { type: "integer" },
    declareLe: { type: "string", format: "date-time" },
    misAJourLe: { type: "string", format: "date-time" },
  },
};

const image = { type: "string", description: "Photo en data URL (png, jpeg ou webp, 2 Mo max)." };

export const openapiOcabsV1: Record<string, unknown> = {
  openapi: "3.1.0",
  info: {
    title: "API O'CABS — SIM Assurances",
    version: "1.0.0",
    description: [
      "API dédiée aux packs **Chauffeur** (225 FCFA/jour) et **Livreur** (200 FCFA/jour) proposés dans O'CABS Pro.",
      "",
      "**Règles de couverture**",
      "- Prise d'effet immédiate à la validation de l'adhésion (`POST /adhesions`).",
      "- La prime est prélevée par O'CABS sur les gains de l'adhérent, avec son accord, puis déclarée chaque jour (`POST /primes`).",
      "- Un jour est couvert de 00 h 00 à 23 h 59 (heure d'Abidjan) **uniquement** si sa prime est déclarée « preleve ». Un jour sans prélèvement (pas d'activité, solde insuffisant, échec) n'est pas couvert.",
      "- Un jour payé se déclare au plus tard le lendemain (J+1). Au-delà, il reste non couvert.",
      "",
      "**Consentement** : O'CABS envoie et vérifie le code SMS. SIM enregistre la preuve (référence, date, version des conditions).",
      "",
      "**Environnement de test** : une clé `sk_test_…` fonctionne sur la même adresse que la production. Aucune donnée de test n'est facturée.",
      "",
      "**Webhooks** (si une URL est configurée sur la clé) : `adhesion.activee`, `adhesion.resiliee`, `prime.manquante` (chaque jour à 10 h pour la veille), `sinistre.statut_modifie`. Signature `X-SIM-Signature: t=<horodatage>,v1=<HMAC-SHA256 de « <horodatage>.<corps> »>` avec le secret webhook de la clé.",
      "",
      "Toute erreur renvoie un `code` stable et un `message` en français, affichable tel quel dans l'application.",
    ].join("\n"),
  },
  servers: [{ url: "/api/partner/v1/ocabs" }],
  security: [{ bearerApiKey: [] }],
  tags: [{ name: "Catalogue" }, { name: "Adhésions" }, { name: "Primes" }, { name: "Sinistres" }],
  paths: {
    "/catalogue": {
      get: {
        tags: ["Catalogue"],
        summary: "Packs, prix, garanties, exclusions et données obligatoires",
        parameters: [{ name: "profil", in: "query", schema: { type: "string", enum: ["chauffeur", "livreur"] }, description: "N'afficher que le pack du profil." }],
        responses: {
          "200": {
            description: "Offres.",
            content: json(
              ok(
                {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      code: { type: "string" },
                      profil: { type: "string" },
                      libelle: { type: "string" },
                      disponible: { type: "boolean" },
                      prime: {
                        type: "object",
                        properties: { montantTTC: { type: "integer" }, periodicite: { type: "string", const: "jour" }, primeHT: { type: "integer" }, accessoires: { type: "integer" }, taxes: { type: "integer" } },
                      },
                      garanties: { type: "array", items: garantie },
                      exclusions: { type: "array", items: { type: "string" } },
                      couverture: { type: "string" },
                      donneesObligatoires: { type: "array", items: { type: "string" } },
                    },
                  },
                },
                { type: "object", properties: { assistance: { type: "object" } } }
              )
            ),
          },
          ...erreurs("400", "401"),
        },
      },
    },
    "/adhesions": {
      post: {
        tags: ["Adhésions"],
        summary: "Créer une adhésion (après acceptation des conditions et code SMS)",
        parameters: [idempotence],
        requestBody: {
          required: true,
          content: json({
            type: "object",
            required: ["profil", "identifiantOcabs", "nom", "prenom", "telephone", "beneficiaire", "consentement"],
            properties: {
              profil: { type: "string", enum: ["chauffeur", "livreur"] },
              identifiantOcabs: { type: "string", description: "Identifiant du compte dans O'CABS Pro. Une seule adhésion active par compte." },
              nom: { type: "string" },
              prenom: { type: "string" },
              telephone: { type: "string", example: "0701020304" },
              dateNaissance: { type: "string", format: "date" },
              sexe: { type: "string", enum: ["masculin", "feminin"] },
              numeroPieceIdentite: { type: "string" },
              ville: { type: "string" },
              immatriculation: { type: "string", description: "Obligatoire pour le Pack Livreur (moto)." },
              beneficiaire: {
                type: "object",
                required: ["nom", "telephone"],
                properties: { nom: { type: "string" }, telephone: { type: "string" }, lien: { type: "string" } },
              },
              consentement: {
                type: "object",
                required: ["acceptationConditions", "methode", "referenceVerification", "horodatage"],
                properties: {
                  acceptationConditions: { type: "boolean", const: true },
                  methode: { type: "string", const: "code_sms" },
                  referenceVerification: { type: "string", description: "Référence de la vérification du code SMS chez O'CABS." },
                  horodatage: { type: "string", format: "date-time", description: "Moins de 24 h." },
                  versionConditions: { type: "string" },
                },
              },
            },
          }),
        },
        responses: {
          "201": { description: "Adhésion active (aucun jour couvert tant qu'aucune prime n'est déclarée).", content: json(ok(adhesion)) },
          ...erreurs("400", "401", "403"),
          "409": { description: "`adhesion_existante` : le compte a déjà une adhésion active (son id est dans `details`).", content: json(ref("Erreur")) },
        },
      },
      get: {
        tags: ["Adhésions"],
        summary: "Rechercher des adhésions",
        parameters: [
          { name: "identifiantOcabs", in: "query", schema: { type: "string" } },
          { name: "telephone", in: "query", schema: { type: "string" } },
          { name: "statut", in: "query", schema: { type: "string", enum: ["active", "resiliee"] } },
          { name: "limite", in: "query", schema: { type: "integer", default: 50, maximum: 200 } },
        ],
        responses: { "200": { description: "Adhésions.", content: json(ok({ type: "array", items: adhesion })) }, ...erreurs("401") },
      },
    },
    "/adhesions/{id}": {
      get: { tags: ["Adhésions"], summary: "Détail d'une adhésion (« Mon assurance »)", parameters: [idChemin], responses: { "200": { description: "Adhésion.", content: json(ok(adhesion)) }, ...erreurs("401", "404") } },
    },
    "/adhesions/{id}/attestation": {
      get: {
        tags: ["Adhésions"],
        summary: "Attestation d'adhésion (PDF)",
        parameters: [idChemin],
        responses: { "200": { description: "PDF.", content: { "application/pdf": { schema: { type: "string", format: "binary" } } } }, ...erreurs("401", "404") },
      },
    },
    "/adhesions/{id}/couverture": {
      get: {
        tags: ["Adhésions"],
        summary: "Le jour donné est-il couvert ?",
        parameters: [idChemin, { name: "jour", in: "query", schema: { type: "string", format: "date" }, description: "Défaut : aujourd'hui." }],
        responses: {
          "200": { description: "Couverture.", content: json(ok({ type: "object", properties: { adhesionId: { type: "string" }, jour: { type: "string", format: "date" }, couvert: { type: "boolean" } } })) },
          ...erreurs("400", "401", "404"),
        },
      },
    },
    "/adhesions/{id}/paiements": {
      get: {
        tags: ["Adhésions"],
        summary: "Historique des prélèvements",
        parameters: [idChemin, { name: "jours", in: "query", schema: { type: "integer", default: 90, maximum: 400 } }],
        responses: {
          "200": {
            description: "Un élément par jour déclaré.",
            content: json(
              ok({
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    jour: { type: "string", format: "date" },
                    statut: { type: "string", enum: ["preleve", "echec"] },
                    montant: { type: "integer" },
                    reference: { type: ["string", "null"] },
                    motifEchec: { type: ["string", "null"] },
                    enregistreLe: { type: "string", format: "date-time" },
                  },
                },
              })
            ),
          },
          ...erreurs("401", "404"),
        },
      },
    },
    "/adhesions/{id}/resilier": {
      post: {
        tags: ["Adhésions"],
        summary: "Résilier une adhésion",
        parameters: [idChemin],
        requestBody: { content: json({ type: "object", properties: { motif: { type: "string" } } }) },
        responses: { "200": { description: "Adhésion résiliée : les jours suivants ne peuvent plus être couverts.", content: json(ok(adhesion)) }, ...erreurs("401", "404", "409") },
      },
    },
    "/primes": {
      post: {
        tags: ["Primes"],
        summary: "Déclarer les prélèvements du jour (lot, 2 000 lignes max)",
        description:
          "Une ligne par adhésion et par jour. Renvoyer un lot déjà reçu ne compte rien deux fois (`deja_enregistre`). Un jour en échec peut passer à « preleve » dans le délai J+1 ; un jour payé ne repasse jamais en échec. Codes de refus par ligne : `jour_invalide`, `jour_futur`, `jour_avant_adhesion`, `jour_trop_ancien`, `adhesion_resiliee`, `montant_invalide`, `deja_preleve`, `adhesion_introuvable`.",
        parameters: [idempotence],
        requestBody: {
          required: true,
          content: json({
            type: "object",
            required: ["primes"],
            properties: {
              primes: {
                type: "array",
                items: {
                  type: "object",
                  required: ["adhesionId", "jour", "statut"],
                  properties: {
                    adhesionId: { type: "string", description: "Identifiant SIM ou numéro de contrat." },
                    jour: { type: "string", format: "date", example: "2026-12-30" },
                    statut: { type: "string", enum: ["preleve", "echec"] },
                    montant: { type: "integer", description: "Obligatoire si « preleve » : 225 (Chauffeur) ou 200 (Livreur)." },
                    reference: { type: "string", description: "Référence du prélèvement chez O'CABS." },
                    motifEchec: { type: "string", example: "Pas d'activité ce jour" },
                  },
                },
              },
            },
          }),
        },
        responses: {
          "200": {
            description: "Résultat ligne par ligne (le lot n'est jamais rejeté en bloc pour une ligne fautive).",
            content: json(
              ok(
                {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      adhesionId: { type: "string" },
                      numeroContrat: { type: "string" },
                      jour: { type: "string" },
                      ok: { type: "boolean" },
                      code: { type: "string", example: "enregistre" },
                      couvert: { type: "boolean" },
                      message: { type: "string" },
                    },
                  },
                },
                { type: "object", properties: { total: { type: "integer" }, acceptees: { type: "integer" }, rejetees: { type: "integer" } } }
              )
            ),
          },
          ...erreurs("400", "401"),
        },
      },
    },
    "/sinistres": {
      post: {
        tags: ["Sinistres"],
        summary: "Déclarer un sinistre",
        parameters: [idempotence],
        requestBody: {
          required: true,
          content: json({
            type: "object",
            required: ["adhesionId", "typeEvenement", "dateSurvenance"],
            properties: {
              adhesionId: { type: "string" },
              typeEvenement: { type: "string", enum: ["accident_corporel", "hospitalisation", "deces", "invalidite", "dommage_moto", "autre"] },
              dateSurvenance: { type: "string", format: "date-time" },
              lieu: { type: "string" },
              referenceCourse: { type: "string", description: "Course O'CABS concernée (l'historique GPS aide à l'instruction)." },
              description: { type: "string" },
              pieces: { type: "array", maxItems: 5, items: image },
            },
          }),
        },
        responses: { "201": { description: "Dossier ouvert.", content: json(ok(sinistre)) }, ...erreurs("400", "401", "404", "422") },
      },
      get: {
        tags: ["Sinistres"],
        summary: "Lister les sinistres",
        parameters: [{ name: "adhesionId", in: "query", schema: { type: "string" } }],
        responses: { "200": { description: "Dossiers (100 derniers).", content: json(ok({ type: "array", items: sinistre })) }, ...erreurs("401") },
      },
    },
    "/sinistres/{id}": {
      get: {
        tags: ["Sinistres"],
        summary: "Suivi d'un dossier (statut, pièces manquantes, règlement)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" }, description: "Identifiant ou numéro de dossier." }],
        responses: { "200": { description: "Dossier.", content: json(ok(sinistre)) }, ...erreurs("401", "404") },
      },
    },
    "/sinistres/{id}/pieces": {
      post: {
        tags: ["Sinistres"],
        summary: "Envoyer des pièces complémentaires (10 par dossier au plus)",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        requestBody: { required: true, content: json({ type: "object", required: ["pieces"], properties: { pieces: { type: "array", minItems: 1, maxItems: 5, items: image } } }) },
        responses: { "200": { description: "Dossier mis à jour.", content: json(ok(sinistre)) }, ...erreurs("400", "401", "404", "409") },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerApiKey: { type: "http", scheme: "bearer", bearerFormat: "sk_live_… / sk_test_…", description: "Clé API O'CABS fournie par SIM Assurances." },
    },
    parameters: {
      IdempotencyKey: {
        name: "Idempotency-Key",
        in: "header",
        required: true,
        schema: { type: "string", minLength: 8, maxLength: 255 },
        description: "Obligatoire sur les créations (adhésions, primes, sinistres) : une valeur unique par opération (ex. un UUID). Rejouer la même requête avec la même clé renvoie la même réponse, sans doublon.",
      },
    },
    schemas: {
      Erreur: {
        type: "object",
        properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, details: {} }, required: ["code", "message"] } },
        required: ["error"],
      },
      Adhesion: adhesion,
      Sinistre: sinistre,
    },
  },
};
