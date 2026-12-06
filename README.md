# KioViewer

Un petit atelier de montage dans le navigateur, sur le thème de Frieren :
on choisit le dossier de ses recs `.mp4`, on choisit un rec, on coupe
(et on zoome si on veut), puis on enregistre le clip. Tout reste en local.

## Lancer

Ouvrir `index.html` dans **Chrome ou Edge** (ou via un petit serveur local,
par exemple l'extension *Live Server* de VS Code).

- Chrome / Edge mémorisent les dossiers choisis d'une visite à l'autre.
- Firefox / Safari fonctionnent pour la lecture, mais les dossiers sont à
  rechoisir à chaque visite.

## Parcours

1. **Accueil** : diaporama des illustrations (liste `SCENES` dans `js/app.js`).
2. **Dossiers** : dossier principal + dossiers supplémentaires optionnels.
3. **Recs** : tous les `.mp4`, groupés par dossier, avec miniatures. Une
   pastille dorée « Ouvert » marque ceux que le site a déjà ouverts.
4. **Montage** : couper (`S`), retirer/garder un morceau (`X`), tout retirer
   avant/après (`I` / `O`), zoom par morceau, aperçu du montage (`P`).
5. **Confirmation** : résumé et lecture du clip enregistré.

L'enregistrement rejoue le montage en temps réel (MediaRecorder) : un clip de
2 minutes prend environ 2 minutes. Garder l'onglet visible pendant ce temps.

Preview :
