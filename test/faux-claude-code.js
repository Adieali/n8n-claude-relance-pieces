// Faux « claude » en ligne de commande pour les tests (mode « abonnement ») : il vérifie les options
// reçues, lit la demande sur l'entrée standard et répond comme `claude -p --output-format json`.
// Chaque appel est noté dans le fichier désigné par FAUX_CLAUDE_JOURNAL.
const fs = require('fs');
const { rediger } = require('./faux-claude');

const args = process.argv.slice(2);
const valeur = (option) => args[args.indexOf(option) + 1];
const erreurs = [];
if (!args.includes('-p') || valeur('--output-format') !== 'json') erreurs.push('-p et --output-format json attendus');
let schema;
try { schema = JSON.parse(valeur('--json-schema')); } catch { erreurs.push('--json-schema illisible'); }
if (schema && schema.additionalProperties !== false) erreurs.push('schéma non strict');

const demande = fs.readFileSync(0, 'utf8');
const marque = "Prépare l'email de relance pour ce dossier :\n";
if (!demande.includes(marque)) erreurs.push('demande sans données de dossier');
fs.appendFileSync(process.env.FAUX_CLAUDE_JOURNAL, JSON.stringify(erreurs.length ? erreurs.join(', ') : null) + '\n');
if (erreurs.length) {
  console.log(JSON.stringify({ type: 'result', subtype: 'error', is_error: true, result: erreurs.join(', ') }));
  process.exit(1);
}

const r = rediger(JSON.parse(demande.slice(demande.indexOf(marque) + marque.length)));
console.log(JSON.stringify({
  type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(r), structured_output: r,
  usage: { input_tokens: 2, cache_creation_input_tokens: 1200, cache_read_input_tokens: 0, output_tokens: 250 },
  modelUsage: { [valeur('--model')]: {} },
}));
