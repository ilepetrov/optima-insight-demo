const path = require('node:path');

// Cartella del repository privato (migrazioni e funzioni): variabile d'ambiente, altrimenti la cartella vicina.
const privateCi = process.env.SOLAR_OAK_PRIVATE_CI || path.join(__dirname, '../../.codex_private_ci');

module.exports = { privateCi };
