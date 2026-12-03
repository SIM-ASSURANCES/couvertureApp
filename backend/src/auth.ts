import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

// Valeurs d'exemple/développement qu'il faut refuser en production (audit
// sécurité 2026-10-05). Elles passent le test de longueur (la valeur de
// développement locale fait plus de 32 caractères) : si l'une d'elles était
// déployée telle quelle, n'importe qui connaissant le dépôt ou ce motif
// pourrait forger un jeton administrateur valide.
const MOTIFS_SECRET_INTERDITS_EN_PRODUCTION = [
  /change[-_ ]?(me|moi|in[-_ ]?prod)/i,
  /dev[-_ ]?secret/i,
  /^(secret|password|motdepasse|test|example|exemple)/i,
];

function loadSecret(): string {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) {
    throw new Error(
      "JWT_SECRET manquant ou trop court (32 caractères minimum requis). " +
        "Définissez une valeur forte dans les variables d'environnement."
    );
  }
  if (
    process.env.NODE_ENV === "production" &&
    (MOTIFS_SECRET_INTERDITS_EN_PRODUCTION.some((re) => re.test(s)) || new Set(s).size < 12)
  ) {
    throw new Error(
      "JWT_SECRET est une valeur d'exemple/développement (ou trop peu variée) — refus de démarrer en production. " +
        "Générez-en un aléatoire, par exemple : openssl rand -hex 48"
    );
  }
  return s;
}

const SECRET = loadSecret();
// Défense en profondeur (audit sécurité 2026-09-11) : fixe explicitement
// l'algorithme HMAC attendu, plutôt que de laisser jsonwebtoken l'inférer du
// header du token — sans incidence fonctionnelle (signToken n'a jamais signé
// qu'en HS256, l'algorithme par défaut de la lib), juste une garantie
// supplémentaire qu'un token forgé avec `alg` différent est toujours rejeté.
const JWT_ALGORITHM = "HS256" as const;

export type ActorType = "admin" | "partenaire" | "agent_imf" | "client" | "agent_distribution";
export type BrancheAcces = "INCENDIE_ACCIDENT" | "RELAX" | "IMF" | "IMF_PARTENAIRES";
export type RoleImfAcces = "AGENT" | "RESPONSABLE_AGENCE" | "RESPONSABLE_ZONE" | "CHEF_ZONE" | "FINANCE_COMPTABLE";

export interface AuthUser {
  sub: string;
  type: ActorType;
  role?: "ADMIN" | "BRANCH_SUPER_ADMIN" | "SUPER_ADMIN";
  nom?: string;
  branches?: BrancheAcces[];
  // Modèle sous-jacent d'un client (type === "client") — `sub` est l'id de la
  // ligne dans ce modèle : Souscription générique, SouscriptionIncendie ou
  // SouscriptionAccident (voir refonte "espace client universel").
  produitType?: "generique" | "incendie" | "accident";
  // Rattachement d'un agent IMF (uniquement pour type === "agent_imf").
  agenceId?: string;
  // Zone(s) gérée(s) : une seule pour un RESPONSABLE_ZONE, plusieurs pour un
  // CHEF_ZONE — absent/vide pour les autres rôles IMF.
  zoneIds?: string[];
  roleImf?: RoleImfAcces;
  // IMF partenaire de l'agent (branche « IMF Partenaires », phase 4) : absent
  // pour un agent de la branche « Assurances IMF » historique. Quand présent,
  // l'espace agent est scopé à cette IMF (barèmes, produits, portefeuille).
  imfId?: string;
}

// Lien de téléchargement d'une carte NOVELIA : secret distinct de celui des sessions, pour qu'un lien
// (visible dans l'historique du navigateur) ne puisse jamais servir de jeton de connexion.
const SECRET_LIEN_CARTE = `${SECRET}|lien-carte-novelia`;

export function signerLienCarte(souscriptionId: string): string {
  return jwt.sign({ s: souscriptionId }, SECRET_LIEN_CARTE, { expiresIn: "10m", algorithm: JWT_ALGORITHM });
}

/** Identifiant de souscription porté par un lien de carte encore valide, sinon `null`. */
export function lireLienCarte(jeton: string): string | null {
  try {
    const contenu = jwt.verify(jeton, SECRET_LIEN_CARTE, { algorithms: [JWT_ALGORITHM] }) as { s?: unknown };
    return typeof contenu.s === "string" ? contenu.s : null;
  } catch {
    return null;
  }
}

export function signToken(user: AuthUser): string {
  return jwt.sign(user, SECRET, { expiresIn: "12h", algorithm: JWT_ALGORITHM });
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

/**
 * Décode un en-tête `Authorization` sans imposer l'authentification : rend
 * `null` si absent ou invalide. Pour les routes ouvertes à plusieurs profils
 * (voir routes/cartes.ts, accessible à un admin, au client propriétaire ou au
 * parcours public muni d'une preuve de paiement).
 */
export function lireTokenOptionnel(header: string | undefined): AuthUser | null {
  if (!header?.startsWith("Bearer ")) return null;
  try {
    return jwt.verify(header.slice(7), SECRET, { algorithms: [JWT_ALGORITHM] }) as AuthUser;
  } catch {
    return null;
  }
}

export function requireAuth(...types: ActorType[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Non authentifié" });
    }
    try {
      const payload = jwt.verify(header.slice(7), SECRET, { algorithms: [JWT_ALGORITHM] }) as AuthUser;
      if (types.length && !types.includes(payload.type)) {
        return res.status(403).json({ error: "Accès refusé" });
      }
      req.user = payload;
      next();
    } catch {
      return res.status(401).json({ error: "Session expirée" });
    }
  };
}

export function requireSuperAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
) {
  if (req.user?.role !== "SUPER_ADMIN") {
    return res.status(403).json({ error: "Réservé au Super Administrateur" });
  }
  next();
}

/** Vrai si l'utilisateur a les pleins pouvoirs de super-administrateur sur cette branche : SUPER_ADMIN global, ou BRANCH_SUPER_ADMIN scopé à cette branche. */
export function estSuperAdminBranche(user: AuthUser | undefined, branche: BrancheAcces): boolean {
  if (!user) return false;
  if (user.role === "SUPER_ADMIN") return true;
  return user.role === "BRANCH_SUPER_ADMIN" && !!user.branches?.includes(branche);
}

/**
 * Réserve la route au SUPER_ADMIN global ou à un BRANCH_SUPER_ADMIN scopé à
 * la branche donnée — pour les pouvoirs de super-administrateur qui doivent
 * pouvoir être délégués branche par branche (suppression de contrats,
 * gestion des comptes admin de la branche, etc.).
 */
export function requireSuperAdminBranche(branche: BrancheAcces) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!estSuperAdminBranche(req.user, branche)) {
      return res.status(403).json({ error: "Réservé au Super Administrateur" });
    }
    next();
  };
}

/** Autorise le SUPER_ADMIN global ou n'importe quel BRANCH_SUPER_ADMIN — le filtrage par branche se fait ensuite dans le handler. */
export function requireAnySuperAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
) {
  if (req.user?.role !== "SUPER_ADMIN" && req.user?.role !== "BRANCH_SUPER_ADMIN") {
    return res.status(403).json({ error: "Réservé au Super Administrateur" });
  }
  next();
}

/** Vrai si l'utilisateur (SUPER_ADMIN, ou admin dont le claim branches couvre cette branche) peut accéder à la branche donnée. */
export function hasBranche(user: AuthUser | undefined, branche: BrancheAcces): boolean {
  if (!user) return false;
  if (user.role === "SUPER_ADMIN") return true;
  return !!user.branches?.includes(branche);
}

/**
 * Restreint l'accès aux admins ayant la branche demandée (Incendie/Accident ou Relax).
 * Un SUPER_ADMIN a toujours accès aux deux branches, quel que soit le contenu
 * du token — cohérent avec la règle « les deux branches lui sont assignées
 * automatiquement ».
 */
export function requireBranche(branche: BrancheAcces) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!hasBranche(req.user, branche)) {
      return res.status(403).json({ error: "Accès refusé pour cette branche" });
    }
    next();
  };
}
