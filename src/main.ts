import OBR from "@owlbear-rodeo/sdk";

const META_KEY = "com.jdr.io.audio-ambience/state";
const LOCAL_VOLUME_KEY = "com.jdr.io.audio-ambience/localVolume";
const SEEK_THRESHOLD = 0.4; // seconds before we consider resync necessary

type SyncState = {
  videoId: string | null;
  isPlaying: boolean;
  position: number; // seconds
  playbackRate: number;
  volume: number; // 0..100
  lastUpdateTs: number;
};

type MetadataRecord = Record<string, unknown>;

const DEFAULT_STATE: SyncState = {
  videoId: null,
  isPlaying: false,
  position: 0,
  playbackRate: 1,
  volume: 60,
  lastUpdateTs: 0,
};

let state: SyncState = { ...DEFAULT_STATE };
let isGM = false;
let player: YT.Player | null = null;
let playerReady = false;
let audioPrimed = false;
let lastAppliedTimestamp = 0;
let lastVideoId: string | null = null;
let volumeDebounce: number | undefined;
let localVolume = DEFAULT_STATE.volume;
let hasLocalVolumeOverride = false;

const storedVolume = loadLocalVolume();
if (storedVolume !== null) {
  localVolume = storedVolume;
  hasLocalVolumeOverride = true;
}

const elements = {
  source: getElement<HTMLInputElement>("source"),
  load: getElement<HTMLButtonElement>("load"),
  play: getElement<HTMLButtonElement>("play"),
  pause: getElement<HTMLButtonElement>("pause"),
  stop: getElement<HTMLButtonElement>("stop"),
  seek: getElement<HTMLInputElement>("seek"),
  jump: getElement<HTMLButtonElement>("jump"),
  rate: getElement<HTMLSelectElement>("rate"),
  volume: getElement<HTMLInputElement>("volume"),
  volumeValue: getElement<HTMLSpanElement>("volume-value"),
  volumeSync: getElement<HTMLButtonElement>("volume-sync"),
  volumeHint: getElement<HTMLParagraphElement>("volume-hint"),
  role: getElement<HTMLSpanElement>("role"),
  syncStatus: getElement<HTMLSpanElement>("sync-status"),
  prime: getElement<HTMLButtonElement>("prime"),
  currentVideo: getElement<HTMLSpanElement>("current-video"),
  currentTime: getElement<HTMLSpanElement>("current-time"),
  currentState: getElement<HTMLSpanElement>("current-state"),
  playerAnchor: getElement<HTMLDivElement>("player"),
};

declare global {
  interface Window {
    YT: typeof YT;
    onYouTubeIframeAPIReady: () => void;
  }
}

OBR.onReady(async () => {
  await bootstrapRole();
  wireUi();
  await hydrateStateFromMetadata();
  attachListeners();
  updateUi();
  setupTicker();
});

function getElement<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Missing element #${id}`);
  }
  return node as T;
}

async function bootstrapRole(): Promise<void> {
  const role = await OBR.player.getRole();
  isGM = role === "GM";
  updateRoleBadge(role);
}

function updateRoleBadge(role: "GM" | "PLAYER" | undefined): void {
  if (!role) {
    elements.role.textContent = "Role inconnu";
    return;
  }
  elements.role.textContent = role === "GM" ? "GM - Contrôle" : "Joueur";
  elements.role.style.backgroundColor =
    role === "GM" ? "rgba(34,197,94,0.25)" : "rgba(148,163,184,0.3)";
  elements.role.style.borderColor =
    role === "GM" ? "rgba(34,197,94,0.55)" : "rgba(148,163,184,0.35)";
}

function wireUi(): void {
  elements.load.addEventListener("click", () => {
    if (!isGM) {
      notifyOnlyGm();
      return;
    }
    const raw = elements.source.value.trim();
    const parsedId = parseYouTubeId(raw);
    if (!parsedId) {
      void OBR.notification.show(
        "Lien ou identifiant YouTube invalide",
        "WARNING"
      );
      return;
    }
    void setRoomState({
      videoId: parsedId,
      position: 0,
      isPlaying: false,
    });
  });

  elements.play.addEventListener("click", () => {
    if (!isGM) {
      notifyOnlyGm();
      return;
    }
    void setRoomState({
      isPlaying: true,
      position: currentPlaybackPosition(),
    });
  });

  elements.pause.addEventListener("click", () => {
    if (!isGM) {
      notifyOnlyGm();
      return;
    }
    void setRoomState({
      isPlaying: false,
      position: currentPlaybackPosition(),
    });
  });

  elements.stop.addEventListener("click", () => {
    if (!isGM) {
      notifyOnlyGm();
      return;
    }
    destroyPlayer();
    void setRoomState({
      videoId: null,
      isPlaying: false,
      position: 0,
    });
  });

  elements.jump.addEventListener("click", () => {
    if (!isGM) {
      notifyOnlyGm();
      return;
    }
    const target = parseSeekValue(elements.seek.value);
    if (target === null) {
      void OBR.notification.show(
        "Format de temps invalide (utilisez mm:ss ou secondes)",
        "WARNING"
      );
      return;
    }
    void setRoomState({ position: target });
    if (playerReady && player) {
      player.seekTo(target, true);
      if (state.isPlaying && audioPrimed) {
        player.playVideo();
      }
    }
  });

  elements.rate.addEventListener("change", () => {
    if (!isGM) {
      notifyOnlyGm();
      syncRateSelector();
      return;
    }
    const rate = Number(elements.rate.value);
    if (!Number.isFinite(rate)) {
      return;
    }
    void setRoomState({ playbackRate: rate });
    if (playerReady && player) {
      player.setPlaybackRate(rate);
    }
  });

  elements.volume.addEventListener("input", () => {
    const vol = clampVolume(Number(elements.volume.value));
    localVolume = vol;
    hasLocalVolumeOverride = true;
    persistLocalVolume(vol);
    updateVolumeUi();
    if (playerReady && player) {
      player.setVolume(vol);
      if (player.isMuted()) {
        player.unMute();
      }
    }

    if (!isGM) {
      return;
    }

    state = { ...state, volume: vol };

    window.clearTimeout(volumeDebounce);
    volumeDebounce = window.setTimeout(() => {
      void setRoomState({ volume: vol });
    }, 120);
  });

  elements.volumeSync.addEventListener("click", () => {
    if (!state.videoId) {
      return;
    }
    hasLocalVolumeOverride = false;
    clearLocalVolume();
    localVolume = clampVolume(state.volume ?? DEFAULT_STATE.volume);
    updateVolumeUi();
    applyStateToPlayer();
  });

  elements.prime.addEventListener("click", () => {
    audioPrimed = true;
    updatePrimeUi();
    ensurePlayer();
    if (state.isPlaying && playerReady && player) {
      player.playVideo();
    }
  });
}

function notifyOnlyGm(): void {
  void OBR.notification.show(
    "Seul le MJ peut piloter la lecture",
    "WARNING"
  );
}

async function hydrateStateFromMetadata(): Promise<void> {
  const metadata = await OBR.room.getMetadata();
  applyMetadata(metadata);
}

function attachListeners(): void {
  OBR.player.onChange((playerInfo) => {
    if (playerInfo.role) {
      isGM = playerInfo.role === "GM";
      updateRoleBadge(playerInfo.role);
      updateUi();
    }
  });

  OBR.room.onMetadataChange((nextMetadata) => {
    applyMetadata(nextMetadata);
  });

  window.onYouTubeIframeAPIReady = () => {
    ensurePlayer(true);
  };
}

function decorateIframePermissions(instance: YT.Player): void {
  try {
    const iframe = instance.getIframe();
    if (!iframe) {
      return;
    }
    iframe.setAttribute(
      "allow",
      [
        "autoplay",
        "clipboard-write",
        "encrypted-media",
        "fullscreen",
        "accelerometer",
        "gyroscope"
      ].join("; ")
    );
    iframe.setAttribute("allowfullscreen", "true");
  } catch (error) {
    console.warn("Unable to decorate YouTube iframe permissions", error);
  }
}

function applyMetadata(metadata: MetadataRecord): void {
  const incoming = metadata[META_KEY] as SyncState | undefined;
  if (!incoming) {
    return;
  }

  const incomingTs = incoming.lastUpdateTs ?? 0;
  if (incomingTs < lastAppliedTimestamp) {
    return; // stale update
  }
  lastAppliedTimestamp = incomingTs;

  const videoChanged = incoming.videoId !== state.videoId;

  state = { ...state, ...incoming };

  if (!hasLocalVolumeOverride) {
    localVolume = clampVolume(state.volume ?? DEFAULT_STATE.volume);
  }

  if (!state.videoId) {
    destroyPlayer();
  }

  if (state.videoId) {
    if (!player || videoChanged) {
      ensurePlayer(true);
    }
  }

  updateUi();
  applyStateToPlayer();
}

function updateUi(): void {
  updatePrimeUi();
  updateTransportAvailability();
  updateVolumeUi();
  updatePlaybackDetails();
  updateSyncStatus();
}

function updatePrimeUi(): void {
  elements.prime.disabled = audioPrimed;
  elements.prime.textContent = audioPrimed
    ? "Audio activé sur ce poste"
    : "Activer l'audio sur ce poste";
}

function updateTransportAvailability(): void {
  const hasVideo = Boolean(state.videoId);
  const controlsDisabled = !hasVideo || !isGM;
  elements.load.disabled = !isGM;
  elements.play.disabled = controlsDisabled || state.isPlaying;
  elements.pause.disabled = controlsDisabled || !state.isPlaying;
  elements.stop.disabled = !isGM || !hasVideo;
  elements.jump.disabled = controlsDisabled;
  elements.rate.disabled = !hasVideo || !isGM;
  elements.seek.disabled = !hasVideo || !isGM;
  elements.volume.disabled = !hasVideo;
  elements.volumeSync.disabled = !hasVideo || !hasLocalVolumeOverride;
  if (isGM && state.videoId && elements.source.value.trim() !== state.videoId) {
    elements.source.value = state.videoId;
  }
}

function updateVolumeUi(): void {
  const baseVolume = clampVolume(state.volume ?? DEFAULT_STATE.volume);
  if (!hasLocalVolumeOverride) {
    localVolume = baseVolume;
  }
  elements.volume.value = String(localVolume);
  elements.volumeValue.textContent = `${Math.round(localVolume)}%`;

  if (isGM) {
    elements.volumeSync.style.display = "none";
    elements.volumeHint.textContent =
      "Ce réglage met à jour le volume partagé pour tout le monde.";
  } else {
    elements.volumeSync.style.display = "inline-flex";
    elements.volumeSync.disabled = !state.videoId || !hasLocalVolumeOverride;
    elements.volumeHint.textContent = hasLocalVolumeOverride
      ? "Ce réglage n'affecte que ce poste. Cliquez sur « Suivre le MJ » pour revenir au volume partagé."
      : "Vous suivez actuellement le volume défini par le MJ.";
  }
}

function updatePlaybackDetails(): void {
  elements.currentVideo.textContent = state.videoId ?? "aucune";
  elements.currentState.textContent = state.videoId
    ? state.isPlaying
      ? audioPrimed
        ? "Lecture"
        : "Lecture distante (activez l'audio)"
      : "En pause"
    : "En veille";
}

function updateSyncStatus(): void {
  if (!state.videoId) {
    elements.syncStatus.textContent = "Aucune vidéo chargée";
    return;
  }
  const effective = formatTimestamp(effectivePosition(state));
  elements.syncStatus.textContent = playerReady
    ? `Synchronisé • ${effective}`
    : "Préparation du lecteur…";
}

function setupTicker(): void {
  window.setInterval(() => {
    if (!state.videoId) {
      elements.currentTime.textContent = "0:00";
      return;
    }
    elements.currentTime.textContent = formatTimestamp(effectivePosition(state));
  }, 500);
}

function parseYouTubeId(raw: string): string | null {
  if (!raw) {
    return null;
  }

  const directId = raw.match(/^[a-zA-Z0-9_-]{11}$/);
  if (directId) {
    return directId[0];
  }

  try {
    const url = new URL(raw);
    if (url.hostname === "youtu.be") {
      const path = url.pathname.replace("/", "");
      return path ? path.slice(0, 11) : null;
    }
    if (url.hostname.includes("youtube.com")) {
      const idParam = url.searchParams.get("v");
      if (idParam && idParam.length === 11) {
        return idParam;
      }
      const segments = url.pathname.split("/").filter(Boolean);
      if (segments[0] === "embed" && segments[1]) {
        return segments[1].slice(0, 11);
      }
    }
  } catch {
    // ignore parsing errors
  }

  return null;
}

function parseSeekValue(input: string): number | null {
  if (!input.trim()) {
    return null;
  }
  if (/^\d+$/.test(input.trim())) {
    return Math.max(0, Number(input.trim()));
  }
  const parts = input.split(":").map((segment) => Number(segment));
  if (parts.some((part) => Number.isNaN(part) || part < 0)) {
    return null;
  }
  return parts.reduce((total, part) => total * 60 + part);
}

function effectivePosition(snapshot: SyncState): number {
  if (!snapshot.isPlaying) {
    return snapshot.position;
  }
  const elapsed = (Date.now() - snapshot.lastUpdateTs) / 1000;
  return snapshot.position + elapsed * snapshot.playbackRate;
}

function formatTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const whole = Math.floor(seconds);
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

async function setRoomState(patch: Partial<SyncState>): Promise<void> {
  const next: SyncState = buildNextState(patch);
  state = next;
  lastAppliedTimestamp = next.lastUpdateTs;

  updateUi();
  applyStateToPlayer();

  if (state.videoId) {
    ensurePlayer();
  }

  try {
    await OBR.room.setMetadata({ [META_KEY]: next });
  } catch (error) {
    console.error("Failed to set metadata", error);
    void OBR.notification.show(
      "Impossible de synchroniser l'audio. Réessayez.",
      "ERROR"
    );
  }
}

function ensurePlayer(forceReload = false): void {
  if (!state.videoId) {
    destroyPlayer();
    return;
  }

  if (!(window as unknown as { YT?: typeof YT }).YT || !window.YT.Player) {
    return;
  }

  if (player && !forceReload) {
    const currentId = player.getVideoData()?.video_id;
    if (currentId === state.videoId) {
      applyStateToPlayer();
      return;
    }
  }

  if (player) {
    destroyPlayer();
  }

  playerReady = false;
  player = new window.YT.Player(elements.playerAnchor, {
    width: 0,
    height: 0,
    videoId: state.videoId ?? undefined,
    playerVars: {
      autoplay: 0,
      controls: 0,
      modestbranding: 1,
      rel: 0,
      playsinline: 1,
    },
    events: {
      onReady: () => {
        playerReady = true;
        if (player) {
          decorateIframePermissions(player);
        }
        applyStateToPlayer();
        updateSyncStatus();
      },
      onStateChange: (event: YT.OnStateChangeEvent) => {
        if (!isGM || !player) {
          return;
        }
        if (event.data === window.YT.PlayerState.PLAYING) {
          void setRoomState({
            isPlaying: true,
            position: player.getCurrentTime(),
          });
        } else if (event.data === window.YT.PlayerState.PAUSED) {
          void setRoomState({
            isPlaying: false,
            position: player.getCurrentTime(),
          });
        } else if (event.data === window.YT.PlayerState.ENDED) {
          void setRoomState({
            isPlaying: false,
            position: player.getDuration(),
          });
        }
      },
      onError: (event: YT.OnErrorEvent) => {
        console.error("YouTube player error", event);
        const message = describeYouTubeError(event.data);
        void OBR.notification.show(message, "ERROR");
      },
    },
  });
}

function destroyPlayer(): void {
  if (player) {
    player.destroy();
    player = null;
  }
  playerReady = false;
  lastVideoId = null;
}

function applyStateToPlayer(): void {
  if (!player || !playerReady) {
    return;
  }

  if (!state.videoId) {
    player.stopVideo();
    return;
  }

  const currentVideo = player.getVideoData()?.video_id;
  if (state.videoId !== currentVideo) {
    player.loadVideoById(state.videoId, state.position, "large");
  }

  const targetPosition = effectivePosition(state);
  const currentPosition = player.getCurrentTime();
  if (Math.abs(targetPosition - currentPosition) > SEEK_THRESHOLD) {
    player.seekTo(targetPosition, true);
  }

  if (player.getPlaybackRate() !== state.playbackRate) {
    player.setPlaybackRate(state.playbackRate);
  }

  player.setVolume(localVolume);
  if (player.isMuted()) {
    player.unMute();
  }

  if (state.isPlaying) {
    if (audioPrimed) {
      player.playVideo();
    }
  } else {
    player.pauseVideo();
  }

  if (state.videoId !== lastVideoId) {
    lastVideoId = state.videoId;
    if (isGM && state.videoId) {
      elements.source.value = state.videoId;
    }
  }

  syncRateSelector();
}

function syncRateSelector(): void {
  const rateValue = String(state.playbackRate ?? 1);
  if (!Array.from(elements.rate.options).some((option) => option.value === rateValue)) {
    const custom = document.createElement("option");
    custom.value = rateValue;
    custom.textContent = `${rateValue}×`;
    elements.rate.appendChild(custom);
  }
  elements.rate.value = rateValue;
}

function currentPlaybackPosition(): number {
  if (player && playerReady) {
    return player.getCurrentTime();
  }
  return state.position;
}

function describeYouTubeError(code: number): string {
  switch (code) {
    case 2:
      return "ID YouTube invalide. Vérifiez le lien saisi.";
    case 5:
      return "Le flux ne peut pas être lu dans ce contexte. Réessayez.";
    case 101:
    case 150:
      return "Le propriétaire bloque la lecture hors de YouTube. Choisissez une autre vidéo.";
    default:
      return "Lecteur YouTube indisponible. Vérifiez l'URL.";
  }
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_STATE.volume;
  }
  return Math.min(100, Math.max(0, Math.round(value)));
}

function buildNextState(patch: Partial<SyncState>): SyncState {
  const now = Date.now();
  const basePosition =
    patch.position !== undefined ? patch.position : effectivePosition(state);

  return {
    ...state,
    ...patch,
    position: basePosition,
    lastUpdateTs: now,
  };
}

function loadLocalVolume(): number | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_VOLUME_KEY);
    if (raw === null) {
      return null;
    }
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampVolume(parsed) : null;
  } catch {
    return null;
  }
}

function persistLocalVolume(value: number): void {
  try {
    window.localStorage.setItem(LOCAL_VOLUME_KEY, String(clampVolume(value)));
  } catch {
    // ignore storage errors (private mode, etc.)
  }
}

function clearLocalVolume(): void {
  try {
    window.localStorage.removeItem(LOCAL_VOLUME_KEY);
  } catch {
    // ignore storage errors
  }
}
