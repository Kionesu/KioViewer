# KioViewer

Petit outil de montage dans le navigateur, sur le thème de Frieren.
On choisit le dossier où sont rangés ses recs `.mp4`, on en ouvre un, on coupe
ce qui ne sert à rien (et on zoome si besoin), puis on enregistre le clip.

Tout se passe en local : les vidéos ne sont jamais envoyées sur un serveur.

## Utilisation

Pas d'installation, pas de build. Il suffit d'ouvrir `index.html`, ou de passer
par un petit serveur local (l'extension *Live Server* de VS Code par exemple).

Le site marche mieux sur **Chrome ou Edge** : ils se souviennent des dossiers
choisis d'une visite à l'autre. Sur Firefox et Safari tout fonctionne, mais il
faut rechoisir les dossiers à chaque fois.

1. **Dossiers** : un dossier principal, et d'autres en plus si besoin. Les
   sous-dossiers sont parcourus aussi.
2. **Recs** : tous les `.mp4` trouvés, groupés par dossier, avec miniatures.
   Recherche, tri, et filtre « jamais ouverts ».
3. **Montage** : on coupe, on retire les morceaux en trop, on règle le zoom
   morceau par morceau. L'**Autocut** écoute la bande son et retire tout seul
   les passages sans bruit, en trois intensités : léger, normal, agressif.
4. **Enregistrement** : la vidéo est traitée image par image avec l'encodeur de
   la carte graphique (WebCodecs), bien plus vite que le temps réel. Les coupes
   tombent pile sur la bonne image et le son est recopié sans être réencodé.
   Sur un navigateur trop ancien, le site rejoue le montage en temps réel à la
   place : il faut alors garder l'onglet visible pendant l'enregistrement.

### Raccourcis de l'éditeur

| Touche       | Action                        |
| ------------ | ----------------------------- |
| `Espace`     | Lecture / pause               |
| `S`          | Couper à la tête de lecture   |
| `X` / `Suppr`| Retirer / garder le morceau   |
| `I` / `O`    | Retirer tout avant / après    |
| `←` `→`      | ±1 s (`Maj` : ±5 s)           |
| `,` `.`      | Image par image               |
| `A`          | Autocut                       |
| `P`          | Aperçu du montage             |
| `M` `↑` `↓`  | Son / volume                  |
| `Ctrl+Z`     | Annuler                       |

## Application Windows

KioViewer existe aussi en logiciel Windows (Electron), dans le dossier `app/`.
Le site n'est pas modifié : l'application l'embarque tel quel.

Il faut [Node.js](https://nodejs.org) installé, puis dans le dossier `app/` :

```
npm install
npm start          lance l'application sans l'installer
npm run build      fabrique l'installateur
```

Deux fichiers sont créés dans le dossier `KioViewer-build`, à côté du projet :

- `KioViewer Setup x.x.x.exe` : l'installateur (raccourcis bureau et menu Démarrer) ;
- `KioViewer x.x.x portable.exe` : se lance directement, sans installation.

## Structure

```
index.html                la page (toutes les vues)
css/index.css             les styles
fonts/                    polices hébergées en local

js/
  outils.js               petites fonctions utilisées partout
  memoire.js              ce que le site garde dans le navigateur
  navigation.js           passage d'une page à l'autre
  accueil.js              page d'accueil
  dossiers.js             choix des dossiers et recherche des .mp4
  bibliotheque.js         liste des recs, recherche, tri
  miniatures.js           miniatures des vidéos
  autocut.js              repérage des blancs dans le son
  editeur.js              page de montage
  enregistrement.js       enregistrement du clip final
  confirmation.js         page de fin
  fond.js                 images de fond et diaporama
  animations.js           intro, particules et effets de mouvement
  demarrage.js            lancement du site
  lib/                    Mediabunny, pour lire et écrire les fichiers vidéo

img/
  fonds/                  images de fond des pages
  illustrations/          illustration de la page Dossiers
  inutilisees/            images gardées de côté, pas utilisées par le site

docs/captures/            captures d'écran du README

app/                      application Windows (Electron)
```

Les fichiers de `js/` sont chargés dans cet ordre par `index.html`.

Pour changer les images de fond, il suffit de les mettre dans `img/fonds/` et de
les ajouter à la liste `SCENES` dans `js/fond.js`.

## Données et confidentialité

Aucun cookie, aucune statistique, aucun appel à un service externe. Le site
garde seulement quelques infos dans le navigateur (dossiers choisis, miniatures,
recs déjà ouverts, volume) pour fonctionner. Le détail est sur la page
*Mentions légales* du site.

## Crédits

- *Frieren — Beyond Journey's End* © Kanehito Yamada, Tsukasa Abe / Shogakukan.
  Projet de fan, non officiel et non commercial.
- Les illustrations appartiennent à leurs auteurs respectifs.
- [Mediabunny](https://mediabunny.dev) pour l'export vidéo, sous licence MPL-2.0
  (voir `js/lib/mediabunny-LICENSE.txt`).
- Polices : [Italiana](https://fonts.google.com/specimen/Italiana),
  [Cormorant Garamond](https://fonts.google.com/specimen/Cormorant+Garamond) et
  [Manrope](https://fonts.google.com/specimen/Manrope), sous licence SIL Open Font License.

## Aperçu

**Accueil**

![Accueil](docs/captures/accueil.png)

**Choix des dossiers**

![Choix des dossiers](docs/captures/dossiers.png)

**Montage**

![Montage](docs/captures/montage.png)

