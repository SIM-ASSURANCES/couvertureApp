/**
 * Produits réservés à la clé API Orange Money (codes `orange_*`, voir backend
 * services/partnerOrangeProducts.ts). Ils se paient uniquement par Orange Money : l'admin n'y propose
 * ni relance par lien Wave ni paiement manuel (le serveur les refuse aussi).
 */
export function estProduitOrange(code: string): boolean {
  return code.startsWith("orange_");
}
