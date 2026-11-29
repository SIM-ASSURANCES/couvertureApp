import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { seedProduitsOrange } from "../src/services/seedProduitsOrange.js";

// Commande manuelle : réapplique le catalogue Orange (tarifs compris). Au démarrage, src/seed.ts se
// contente de créer ce qui manque.
const prisma = new PrismaClient();

seedProduitsOrange(prisma, { resynchroniser: true })
  .catch((error) => {
    console.error("[seed-orange-api-products] Erreur :", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
