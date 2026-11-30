// Shared global sound pool (preloaded once across all notepad columns, never cloned per keystroke)
const SOUND_PATHS = {
  enter: "./sounds/enter.wav",
  delete: "./sounds/delete.wav",
  space: "./sounds/space.wav",
  key: "./sounds/key.wav",
  key2: "./sounds/key2.wav",
};

const POOL_SIZE = 3;
let pools = null;

function ensurePools() {
  if (pools || typeof Audio === "undefined") return;
  pools = {};
  for (const [name, src] of Object.entries(SOUND_PATHS)) {
    pools[name] = {
      index: 0,
      nodes: Array.from({ length: POOL_SIZE }, () => {
        const audio = new Audio(src);
        audio.volume = 0.26;
        audio.preload = "auto";
        return audio;
      }),
    };
  }
}

export function playKeySound(key, isMuted) {
  if (isMuted) return;
  ensurePools();
  const entry = pools?.[key];
  if (!entry) return;
  const audio = entry.nodes[entry.index];
  entry.index = (entry.index + 1) % entry.nodes.length;
  try {
    audio.currentTime = 0;
    audio.play().catch(() => {});
  } catch {
    // Ignore autoplay restrictions
  }
}
