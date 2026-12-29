# Banque des Champignons

Petite application familiale : l'enfant gagne des champignons en aidant, les parents scannent sa carte, créditent le travail ou une prime, déduisent les achats et suivent ses objectifs.

- Serveur Node.js sans dépendance, base SQLite intégrée (dossier `/data`).
- Comptes parents (identifiant + mot de passe), mises à jour en direct sur tous les téléphones.
- Scan de la carte en direct avec la caméra, installable sur l'écran d'accueil (iPhone et Android).

## Mise en ligne avec Coolify

1. Dans Coolify : **Projects → + Add** → projet « Famille ».
2. **+ New → Public Repository** → colle l'adresse de ce dépôt GitHub.
3. **Build Pack : Docker Compose** → Continue.
4. Dans le service `champignons`, champ **Domains** : `https://champignons.famille.dirollo-apps.fr:3000`
   (le `:3000` indique à Coolify le port interne de l'appli ; l'adresse publique reste sans `:3000`).
5. **Deploy**. Les données sont dans le volume `champignons-data` : elles survivent aux mises à jour.

## Premier lancement

1. Ouvre `https://champignons.famille.dirollo-apps.fr` : crée ton accès parent.
2. **Réglages → Reprendre une sauvegarde** : choisis le fichier `champignons-sauvegarde-claude.json` pour récupérer les comptes de l'ancienne appli.
3. **Réglages → Ajouter un parent** pour l'accès de l'autre parent.

## Lancer en local (pour tester)

```
node server.js        # Node 22.5 ou plus, puis http://localhost:3000
```
