// Test de bout en bout, sans clé API ni abonnement : faux Claude (serveur pour le mode « api »,
// commande `claude` pour le mode « abonnement »), n8n isolé dans un dossier temporaire, trois lancements.
// Usage : node test/bout-en-bout.js   (n8n doit être installé : npm install -g n8n)
// GARDER_SORTIE=1 garde le dossier temporaire pour regarder les fichiers produits.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec } = require('child_process');
const { demarrer } = require('./faux-claude');

const racine = path.resolve(__dirname, '..');
const PORT = 8787;
const lancer = (cmd, opts) => new Promise(ok => exec(cmd, { ...opts, maxBuffer: 1 << 26 }, (err, stdout, stderr) => ok({ code: err ? err.code || 1 : 0, sortie: stdout + stderr })));

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relance-pieces-'));
  const projet = path.join(tmp, 'projet');
  const sortie = path.join(projet, 'sortie');
  fs.mkdirSync(sortie, { recursive: true });
  fs.cpSync(path.join(racine, 'donnees'), path.join(projet, 'donnees'), { recursive: true });

  // Un faux `claude` placé en tête du PATH, qui note chaque appel dans un journal.
  const bin = path.join(tmp, 'bin');
  const faux = path.join(__dirname, 'faux-claude-code.js');
  const journal = path.join(tmp, 'appels-claude-code.txt');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude.cmd'), `@node "${faux}" %*\r\n`);
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec node "${faux}" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(journal, '');

  const wf = JSON.parse(fs.readFileSync(path.join(racine, 'workflows', 'relance-pieces.json'), 'utf8'));
  const config = wf.nodes.find(n => n.name === 'Configuration').parameters.assignments.assignments;
  const regler = (nom, valeur) => { config.find(a => a.name === nom).value = valeur; };
  regler('dossier', projet.replace(/\\/g, '/'));
  regler('api_url', `http://localhost:${PORT}`);
  regler('simuler_erreur', true);
  regler('acces_claude', 'api');
  fs.writeFileSync(path.join(tmp, 'relance.json'), JSON.stringify(wf));
  regler('acces_claude', 'abonnement');
  fs.writeFileSync(path.join(tmp, 'relance-abonnement.json'), JSON.stringify(wf));
  fs.writeFileSync(path.join(tmp, 'cle.json'), JSON.stringify([{ id: 'anthropicCle0001', name: 'Anthropic API', type: 'httpHeaderAuth', data: { name: 'x-api-key', value: 'cle-de-test' } }]));

  const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH, FAUX_CLAUDE_JOURNAL: journal, N8N_USER_FOLDER: path.join(tmp, 'n8n'), N8N_ENCRYPTION_KEY: 'test-local', N8N_DIAGNOSTICS_ENABLED: 'false' };
  const opts = { env, cwd: projet };
  for (const cmd of [
    `n8n import:credentials --input="${path.join(tmp, 'cle.json')}"`,
    `n8n import:workflow --input="${path.join(racine, 'workflows', 'alerte-erreur.json')}"`,
    `n8n import:workflow --input="${path.join(tmp, 'relance.json')}"`,
  ]) {
    const r = await lancer(cmd, opts);
    assert.strictEqual(r.code, 0, `${cmd}\n${r.sortie}`);
  }

  const verifierSorties = (mode) => {
    const fichiers = fs.readdirSync(sortie);
    assert.deepStrictEqual(fichiers.filter(f => f.endsWith('.eml')).sort(), ['2026-12-14-C002-brouillon.eml', '2026-12-14-C003-brouillon.eml'], `${mode} : brouillons de C002 et C003 seulement`);
    assert.match(fs.readFileSync(path.join(sortie, '2026-12-14-C003-brouillon.eml'), 'utf8'), /^X-Unsent: 1\r\nTo: direction@transports-morel\.example\r\n/);
    const recap = fs.readFileSync(path.join(sortie, '2026-12-14-recapitulatif.html'), 'utf8');
    assert.match(recap, /Montant absent des données : 2 450,00 €/, `${mode} : le montant inventé est attrapé`);
    assert.match(recap, /C001 · Atelier Pivoine SARL <span class="statut">À vérifier/);
    assert.match(recap, /C004 · Cabinet Lambert Kinésithérapie <span class="statut">À traiter à la main/);
    assert.match(recap, /Niveau 2 : avant l'échéance de TVA/, 'C001 : TVA mensuelle, échéance proche');
    assert.match(recap, /Niveau 1 : premier rappel/, 'C002 : pièces récentes');
    assert.match(recap, /Niveau 3 : dossier bloqué/, 'C003 : pièce de plus de 60 jours');
    assert.match(recap, /Le libellé ne permet pas de savoir/, 'la question sur le virement flou est affichée');
    for (const f of fichiers) if (f !== '.gitkeep') fs.rmSync(path.join(sortie, f));
  };

  const { serveur, recues } = await demarrer(PORT);
  try {
    // 1. Mode « api », avec un montant inventé simulé dans le premier email.
    const r1 = await lancer('n8n execute --id=relancePieces001', opts);
    assert.strictEqual(r1.code, 0, r1.sortie);
    assert.deepStrictEqual(recues.map(x => x.erreur), [null, null, null], 'api : trois appels bien formés (C004 n\'a pas d\'email)');
    verifierSorties('api');

    // 2. Mode « abonnement » : mêmes résultats, en passant par la commande claude.
    const r2 = await lancer(`n8n import:workflow --input="${path.join(tmp, 'relance-abonnement.json')}"`, opts);
    assert.strictEqual(r2.code, 0, r2.sortie);
    const r3 = await lancer('n8n execute --id=relancePieces001', opts);
    assert.strictEqual(r3.code, 0, r3.sortie);
    assert.deepStrictEqual(fs.readFileSync(journal, 'utf8').trim().split('\n'), ['null', 'null', 'null'], 'abonnement : trois appels bien formés');
    assert.strictEqual(recues.length, 3, 'abonnement : aucun appel à l\'API');
    verifierSorties('abonnement');

    // 3. Fichier absent : le workflow échoue et le workflow d'alerte laisse une trace.
    fs.renameSync(path.join(projet, 'donnees', 'pieces-manquantes.csv'), path.join(projet, 'donnees', 'absent.csv'));
    const r4 = await lancer('n8n execute --id=relancePieces001', opts);
    assert.notStrictEqual(r4.code, 0, 'le lancement doit échouer');
    const alertes = fs.readdirSync(sortie).filter(f => f.startsWith('ALERTE-'));
    assert.strictEqual(alertes.length, 1, 'le workflow d\'alerte écrit un fichier');
    assert.match(fs.readFileSync(path.join(sortie, alertes[0]), 'utf8'), /Message : Le fichier donnees\/pieces-manquantes\.csv est introuvable ou illisible/);
    console.log('OK : tous les contrôles passent (modes api et abonnement, alerte).');
  } finally {
    serveur.close();
    if (process.env.GARDER_SORTIE) console.log(`Sorties gardées dans ${projet}`);
    else fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e.message); process.exit(1); });
