Je souhaite créer un addon pour Owlbear Rodeo afin de pouvoir charger en son d'ambiance des musique sur Youtube / des Videos (mais seulement l'audio)
L'audio doit être controlable, pareil pour la timeline (si je veux sauter de 00:00 à 30:00 sur une vidéo d'une heure par exemple)

Voilà la documentations d'Owlbear Rodeo. Je peux potentiellement faire 2 partie à cette application. Un addon Owlbear et un backend python ou autre qui est via API appelé par l'addon
https://docs.owlbear.rodeo/docs/getting-started

# Plan d’architecture

**MVP (100% client-side, sans backend)**

* UI de l’addon (iframe intégrée à OBR) avec : champ URL YouTube, boutons Play/Pause, champ “aller à mm\:ss”, volume, vitesse.
* Lecteur **YouTube IFrame Player API** (on masque la vidéo pour n’avoir “que” l’audio).
* **Sync temps réel** via `OBR.room.setMetadata()` : on partage `videoId`, `isPlaying`, `position`, `playbackRate`, `volume`, `lastUpdateTs`.
* **Autorité** : seules les personnes **GM** contrôlent (vérifier `OBR.player.getRole()`), les joueurs suivent. ([docs.owlbear.rodeo][1])
* **Limitations navigateur** : chaque client doit cliquer une fois “Activer l’audio” pour lever la policy d’autoplay (prévois un bouton qui initialise le player la première fois).

**Optionnel (backend pour sources non-YouTube)**

* Un **FastAPI** qui sert un flux audio (MP3/Opus/HLS) depuis des fichiers auto-hébergés (ou sources libres), afin de piloter un `<audio>` HTML standard.
* ⚠️ **YouTube** : respecte les CGU — intégration *embed* OK, mais **télécharger / ripper l’audio** est interdit par leurs conditions. Pour YT, reste sur l’iframe officielle.

# Références OBR utiles

* Getting started / manifest / action popover / examples. ([docs.owlbear.rodeo][2])
* Room metadata pour synchroniser l’état. ([docs.owlbear.rodeo][3])
* Player API (détecter rôle GM/PLAYER). ([docs.owlbear.rodeo][1])

---

# Squelette de l’extension (Vite + TS/JS)

## `manifest.json`

Point d’entrée de l’addon, visible dans OBR. ([docs.owlbear.rodeo][2])

```json
{
  "name": "Owlbear Ambient Audio (YouTube)",
  "author": "Medhi",
  "version": "0.1.0",
  "manifest_version": 1,
  "action": {
    "title": "Ambient Audio",
    "icon": "/icon.png",
    "popover": {
      "url": "/index.html",
      "height": 420,
      "width": 360
    }
  },
  "background_url": "/background.html"
}
```

## `index.html`

UI minimale + bouton d’amorçage audio.

```html
<!doctype html>
<html>
  <body style="font-family:system-ui;padding:12px">
    <h3 style="margin:0 0 8px">Ambient Audio</h3>
    <div style="display:flex; gap:6px; margin-bottom:8px">
      <input id="yt" placeholder="https://youtu.be/… ou ID" style="flex:1">
      <button id="load">Load</button>
    </div>
    <div style="display:flex; gap:6px; margin-bottom:8px">
      <button id="play">▶︎</button>
      <button id="pause">⏸</button>
      <input id="seek" placeholder="mm:ss" size="6">
      <button id="jump">Go</button>
    </div>
    <div style="display:flex; gap:6px; margin-bottom:8px">
      <label>Vol <input id="vol" type="range" min="0" max="100" value="60"></label>
      <label>Rate
        <select id="rate">
          <option>0.5</option><option>0.75</option><option selected>1</option>
          <option>1.25</option><option>1.5</option><option>2</option>
        </select>
      </label>
    </div>

    <button id="init">Activer l’audio</button>
    <!-- Conteneur YouTube masqué (audio-only) -->
    <div id="player" style="width:0;height:0;overflow:hidden"></div>

    <script src="https://www.youtube.com/iframe_api"></script>
    <script type="module" src="/main.js"></script>
  </body>
</html>
```

## `main.ts` (ou JS)

* Charge l’SDK OBR, vérifie le rôle, publie et consomme le **room metadata**.
* Calcule une position “déduite” pour rester sync (horodatage + delta).

```ts
import OBR from "@owlbear-rodeo/sdk";

type SyncState = {
  videoId: string|null;
  isPlaying: boolean;
  position: number;        // secondes
  playbackRate: number;
  volume: number;          // 0..100
  lastUpdateTs: number;    // Date.now()
};

const META_KEY = "fr.syntheticwaifu.ambient/state";
let isGM = false;
let state: SyncState = {
  videoId: null, isPlaying: false, position: 0,
  playbackRate: 1, volume: 60, lastUpdateTs: Date.now()
};

let player: any; // YT.Player
let ready = false;
let audioPrimed = false;

// --- Helpers ---
const parseYouTubeId = (input: string) => {
  try {
    const u = new URL(input);
    if (u.hostname.includes("youtu.be")) return u.pathname.slice(1);
    if (u.hostname.includes("youtube.com")) return u.searchParams.get("v");
  } catch {}
  return input; // déjà un ID
};

function effectivePosition(s: SyncState): number {
  if (!s.isPlaying) return s.position;
  const dt = (Date.now() - s.lastUpdateTs) / 1000;
  return s.position + dt * s.playbackRate;
}

async function setRoomState(partial: Partial<SyncState>) {
  state = { ...state, ...partial, lastUpdateTs: Date.now() };
  await OBR.room.setMetadata({ [META_KEY]: state });
}

// --- OBR ready ---
OBR.onReady(async () => {
  isGM = (await OBR.player.getRole()) === "GM"; // contrôle réservé GM :contentReference[oaicite:5]{index=5}
  const meta = await OBR.room.getMetadata();     // initial sync :contentReference[oaicite:6]{index=6}
  if (meta[META_KEY]) state = meta[META_KEY] as SyncState;

  // Écoute des changements (suivre le GM)
  OBR.room.onMetadataChange((m) => {
    const next = m[META_KEY] as SyncState | undefined;
    if (!next) return;
    state = next;
    applyStateToPlayer();
  });

  wireUI();
});

function wireUI() {
  const $ = (id: string) => document.getElementById(id)!;

  $("init").addEventListener("click", () => {
    audioPrimed = true;
    if (ready && state.isPlaying) player.playVideo();
  });

  $("load").addEventListener("click", async () => {
    if (!isGM) return;
    const id = parseYouTubeId((document.getElementById("yt") as HTMLInputElement).value.trim());
    if (!id) return;
    await setRoomState({ videoId: id, position: 0, isPlaying: false });
    ensurePlayer();
  });

  $("play").addEventListener("click", async () => {
    if (!isGM) return;
    // Sync la position courante avant de lancer
    const pos = player ? player.getCurrentTime() : state.position;
    await setRoomState({ isPlaying: true, position: pos });
    if (audioPrimed && ready) player.playVideo();
  });

  $("pause").addEventListener("click", async () => {
    if (!isGM) return;
    const pos = player ? player.getCurrentTime() : state.position;
    await setRoomState({ isPlaying: false, position: pos });
    if (ready) player.pauseVideo();
  });

  $("jump").addEventListener("click", async () => {
    if (!isGM) return;
    const v = (document.getElementById("seek") as HTMLInputElement).value.trim();
    const [mm, ss] = v.split(":").map(Number);
    const t = (mm||0) * 60 + (ss||0);
    await setRoomState({ position: t });
    if (ready) player.seekTo(t, true);
    if (state.isPlaying && audioPrimed) player.playVideo();
  });

  $("vol").addEventListener("input", async (e) => {
    if (!isGM) return;
    const vol = Number((e.target as HTMLInputElement).value);
    await setRoomState({ volume: vol });
    if (ready) player.setVolume(vol);
  });

  $("rate").addEventListener("change", async (e) => {
    if (!isGM) return;
    const r = Number((e.target as HTMLSelectElement).value);
    await setRoomState({ playbackRate: r });
    if (ready) player.setPlaybackRate(r);
  });
}

// --- YouTube API bootstrap (global) ---
(window as any).onYouTubeIframeAPIReady = () => ensurePlayer();

function ensurePlayer() {
  if (!state.videoId || (player && ready)) return;
  player = new (window as any).YT.Player("player", {
    videoId: state.videoId,
    playerVars: {
      autoplay: 0, controls: 0, modestbranding: 1
    },
    events: {
      onReady: () => {
        ready = true;
        applyStateToPlayer();
      },
      onStateChange: () => {
        // Quand le GM avance via le scrub local, refléter dans le state
        if (!isGM || !ready) return;
        const pos = player.getCurrentTime();
        const playing = player.getPlayerState() === 1;
        // Déclenche que si l’écart > 0.5s pour éviter le spam
        if (Math.abs(pos - state.position) > 0.5 || playing !== state.isPlaying) {
          setRoomState({ position: pos, isPlaying: playing });
        }
      }
    }
  });
}

function applyStateToPlayer() {
  if (!player || !ready) return;
  if (player.getVideoData()?.video_id !== state.videoId && state.videoId) {
    player.loadVideoById(state.videoId, state.position, "large");
  } else {
    const target = Math.max(0, effectivePosition(state));
    player.seekTo(target, true);
  }
  player.setVolume(state.volume ?? 60);
  player.setPlaybackRate(state.playbackRate ?? 1);
  if (state.isPlaying) {
    if (audioPrimed) player.playVideo();
  } else {
    player.pauseVideo();
  }
}
```

> Résultat : le/la **GM** charge une vidéo YT, contrôle Play/Pause, **jump** (ex. 30:00), volume et vitesse. Tous les clients reçoivent l’état via **room metadata** et se synchronisent localement. ([docs.owlbear.rodeo][3])

---

# Variante backend (pour sources non-YT)

**Cas d’usage** : tu veux lire uniquement l’audio de fichiers auto-hébergés ou de sources libres (ex. sons d’ambiance CC-BY).

* **FastAPI** avec un endpoint `/stream?url=` qui **remuxe** en audio-only (ffmpeg) et sert un **HLS** (`.m3u8`).
* L’addon remplace le lecteur YT par un `<audio src="...">` et pilote `currentTime`, `playbackRate`, `volume` exactement comme ci-dessus, en réutilisant le **même schéma de metadata**.
* ⚠️ Évite d’inclure YouTube ici (ToS). Garde YouTube via l’iframe officielle.

---

# Points d’attention

* **Quota metadata** : room metadata ≤ **16 kB** au total ; ne stocke que l’état, pas d’historique. ([docs.owlbear.rodeo][3])
* **Autoplay** : exige un clic utilisateur par client (“Activer l’audio”) avant le premier `play()`.
* **Permissions** : si tu veux empêcher un joueur de piloter, vérifie `getRole()` côté client *et* masque les contrôles si `PLAYER`. ([docs.owlbear.rodeo][1])
* **Packaging / install** : héberge le site (Vite dev: `http://localhost:5173/manifest.json`) et installe l’extension depuis ton profil OBR (Add Extension → coller l’URL du manifest). ([docs.owlbear.rodeo][4])
* **Publication** : quand c’est prêt, tu peux le soumettre au store/showcase. ([docs.owlbear.rodeo][5])

---

[1]: https://docs.owlbear.rodeo/extensions/apis/player/?utm_source=chatgpt.com "Player"
[2]: https://docs.owlbear.rodeo/extensions/getting-started/?utm_source=chatgpt.com "Getting Started | Owlbear Rodeo | Documentation"
[3]: https://docs.owlbear.rodeo/extensions/apis/room/?utm_source=chatgpt.com "Room | Owlbear Rodeo | Documentation"
[4]: https://docs.owlbear.rodeo/extensions/tutorial-hello-world/install-your-extension?utm_source=chatgpt.com "Install Your Extension"
[5]: https://docs.owlbear.rodeo/extensions/tutorial-sharing-your-extension/showcase-your-extension/?utm_source=chatgpt.com "Showcase your Extension"
