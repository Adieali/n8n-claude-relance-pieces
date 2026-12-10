# Relance des pièces manquantes avec n8n et Claude

Un workflow n8n pour cabinet d'expertise comptable. Chaque lundi, il lit les lignes bancaires sans justificatif, regroupe les pièces manquantes par client et fait rédiger par Claude un email de relance au ton adapté. Chaque email est ensuite contrôlé avant que le brouillon soit préparé. **Rien n'est envoyé automatiquement** : un collaborateur relit les brouillons et décide.

Toutes les données du dépôt sont fictives.

![Récapitulatif produit par le workflow](docs/recapitulatif.png)

*Capture produite par le test automatique : les emails viennent du faux serveur Claude, et l'erreur de C001 est simulée pour montrer le contrôle.*

## Ce que fait le workflow

1. **Lecture** de `donnees/pieces-manquantes.csv`, l'export des lignes bancaires non justifiées (client, contact, date, libellé, montant).
2. **Calculs par le code, pas par l'IA** : regroupement par client, total, ancienneté de la plus vieille pièce et niveau de relance.
   - Niveau 3 (dossier bloqué) : une pièce a plus de 60 jours.
   - Niveau 2 (avant l'échéance de TVA) : le client déclare sa TVA chaque mois et l'échéance tombe dans les 10 jours.
   - Niveau 1 (premier rappel aimable) : tous les autres cas.
3. **Rédaction par Claude** à partir de la consigne du cabinet, avec un format de réponse imposé (schéma JSON) : objet, corps, lignes citées, questions au client. Un libellé ambigu, comme « VIR SEPA 4471 », donne lieu à une question au client, jamais à une supposition.
4. **Contrôle de chaque réponse** : chaque montant, chaque date et chaque ligne cités doivent exister dans les données, et aucune ligne ne doit manquer. Si un contrôle échoue, le client passe en « à vérifier » et aucun brouillon n'est créé.
5. **Sorties** dans `sortie/` : un brouillon `.eml` par client prêt (Outlook dans sa version classique l'ouvre comme un nouvel email, prêt à relire puis envoyer) et un récapitulatif HTML du lancement.
6. **Cas mis de côté** : un client sans adresse email ou un appel à Claude en échec part en « à traiter à la main ». Rien ne disparaît en silence.
7. **Alerte** : si le workflow échoue (fichier absent, par exemple), un second workflow écrit un fichier `sortie/ALERTE-....txt`.

Ces choix viennent d'erreurs réelles rencontrées sur un tri automatique de CV. Des fichiers abandonnés sans que personne ne le sache, une réponse au mauvais format, une sauvegarde qui échouait sans prévenir : chaque étape ci-dessus empêche l'une d'elles.

## Lancer la démo

Prérequis : Node.js 20 ou plus récent, et une clé API Claude créée sur [platform.claude.com](https://platform.claude.com).

```bash
npm install -g n8n
cd n8n-claude-relance-pieces
n8n import:workflow --input=workflows/alerte-erreur.json
n8n import:workflow --input=workflows/relance-pieces.json
n8n start
```

Lancez n8n depuis le dossier du projet : les chemins `donnees/` et `sortie/` sont relatifs à ce dossier. L'import en ligne de commande garde le lien entre les deux workflows.

Ensuite, sur http://localhost:5678 :

1. Créez le compte local demandé au premier lancement.
2. Créez un credential de type **Header Auth** nommé `Anthropic API`, avec `x-api-key` comme nom d'en-tête et votre clé comme valeur.
3. Ouvrez le workflow « Relance des pièces manquantes », puis le nœud **Appeler Claude**, et choisissez ce credential.
4. Cliquez sur **Test workflow**, puis ouvrez `sortie/2026-12-14-recapitulatif.html`.

Pour montrer le contrôle en action, passez `simuler_erreur` à `true` dans le nœud **Configuration** et relancez. Un montant inventé est glissé dans le premier email, et le contrôle le refuse.

Le workflow d'alerte ne se déclenche pas sur un test manuel dans l'éditeur. Pour le voir à l'œuvre, renommez le fichier CSV, puis lancez `n8n execute --id=relancePieces001` dans un terminal.

## Adapter à un vrai cabinet

| Élément | Dans la démo | Dans un cabinet |
|---|---|---|
| Source des lignes | Fichier CSV | Export du logiciel de production, ou un nœud Google Sheets |
| Date de référence | Fixée au 14/12/2026 pour rejouer la démo | Vider `date_reference` : le workflow prend la date du jour |
| Brouillons | Fichiers `.eml` | Nœud Gmail ou Microsoft Outlook, opération « Create draft » |
| Alerte | Fichier texte | Email ou message Teams au responsable |
| Déclenchement | Bouton de test | Activer le workflow : il tourne chaque lundi à 8 h, heure de Paris |

À régler dans **Configuration** : le nom du cabinet, la signature, l'échéance de TVA et les seuils en jours.

**Données envoyées à Claude** : nom du client, nom du contact, dates, libellés et montants. Ni IBAN ni adresse email. Avec une clé API, les conditions commerciales d'Anthropic excluent l'utilisation de ces données pour entraîner les modèles.

## Modèle et coût

Le modèle par défaut est `claude-opus-5-5`, avec un effort de réflexion réglé sur `low`, ce qui suffit pour rédiger un email court. Le paramètre `modele` de la Configuration permet d'en essayer un autre, par exemple `claude-haiku-5-5`, nettement moins cher, à valider sur des exemples du cabinet.

Le bas du récapitulatif indique le nombre de jetons consommés par le lancement, qui donne le coût réel d'après la grille tarifaire d'Anthropic.

La requête active `fallbacks: "default"` (en-tête `server-side-fallback-2026-07-01`) : si un filtre de sécurité refuse une demande, l'API la relance sur un autre modèle. Une réponse refusée malgré tout part en « à traiter à la main ».

## Tests

```bash
node test/bout-en-bout.js
```

Le test se passe de clé API. Il démarre un faux serveur Claude, qui vérifie aussi la forme de chaque requête, puis importe les workflows dans une instance n8n isolée et lance deux exécutions :

- **un lancement normal, avec une erreur simulée** : 3 appels bien formés, 2 brouillons, le montant inventé refusé, le client sans email mis de côté et les 3 niveaux de relance attendus ;
- **un lancement sans fichier CSV** : le workflow échoue et l'alerte est écrite.

`GARDER_SORTIE=1 node test/bout-en-bout.js` garde les fichiers produits pour les regarder.

## Limites connues

- Le contrôle reconnaît les montants suivis de « € » ou « euros », et les dates écrites « 04/11/2026 » ou « 4 novembre 2026 ». Un montant écrit sans unité n'est pas contrôlé.
- Le niveau de relance ne tient pas compte des relances déjà envoyées : il n'y a pas d'historique.
- Le contrôle vérifie les faits (montants, dates, lignes), pas le ton. La relecture humaine reste nécessaire.

Réalisé en décembre 2026 par Maxim ADIE ALI.
