// Faux serveur de l'API Claude pour les tests (mode « api ») : il vérifie la forme de chaque requête
// (en-têtes, format de réponse imposé) et répond un email construit à partir des données reçues.
const http = require('http');

// L'email que rédigerait Claude, construit à partir des données du dossier.
function rediger(dossier) {
  const flous = dossier.lignes.filter(l => /^VIR SEPA \d+$/.test(l.libelle));
  const r = {
    objet: `Pièces justificatives manquantes : ${dossier.client}`,
    corps: [
      `Bonjour ${dossier.contact},`,
      '',
      'Il nous manque les justificatifs des opérations suivantes :',
      ...dossier.lignes.map(l => `- ${l.date} : ${l.libelle}, ${l.montant}`),
      `Soit un total de ${dossier.total}.`,
      ...flous.map(l => `Pouvez-vous nous préciser à quoi correspond l'opération du ${l.date} ?`),
      '',
      'Bien cordialement,',
      "L'équipe comptable",
    ].join('\n'),
    lignes_citees: dossier.lignes.map(l => l.id),
    questions: flous.map(l => ({ ligne: l.id, raison: 'Le libellé ne permet pas de savoir de quelle opération il s\'agit.' })),
  };
  return r;
}

function repondre(requete) {
  const r = rediger(JSON.parse(requete.messages[0].content.split('\n').slice(1).join('\n')));
  return {
    id: 'msg_test', type: 'message', role: 'assistant', model: requete.model,
    content: [{ type: 'text', text: JSON.stringify(r) }],
    stop_reason: 'end_turn', usage: { input_tokens: 900, output_tokens: 250 },
  };
}

function erreurDeForme(req, corps) {
  if (!req.headers['x-api-key']) return 'en-tête x-api-key absent';
  if (req.headers['anthropic-version'] !== '2026-10-21') return 'anthropic-version incorrect';
  const f = corps.output_config && corps.output_config.format;
  if (!f || f.type !== 'json_schema' || f.schema.additionalProperties !== false) return 'output_config.format attendu (json_schema strict)';
  if (typeof corps.model !== 'string' || typeof corps.max_tokens !== 'number' || typeof corps.system !== 'string') return 'model, max_tokens ou system manquant';
  return null;
}

function demarrer(port) {
  const recues = [];
  const serveur = http.createServer((req, res) => {
    let brut = '';
    req.on('data', c => { brut += c; });
    req.on('end', () => {
      let corps;
      try { corps = JSON.parse(brut); } catch { corps = {}; }
      const erreur = req.url === '/v1/messages' ? erreurDeForme(req, corps) : 'chemin inconnu';
      recues.push({ url: req.url, erreur });
      res.writeHead(erreur ? 400 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(erreur ? { type: 'error', error: { type: 'invalid_request_error', message: erreur } } : repondre(corps)));
    });
  });
  return new Promise(ok => serveur.listen(port, () => ok({ serveur, recues })));
}

module.exports = { demarrer, rediger };
