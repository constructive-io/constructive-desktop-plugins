import type { Vim3DPlayer } from '@vim3d/threejs';

export type Playback = { frame: number; playing: boolean };
export const playbackOf = (player: Vim3DPlayer): Playback => ({
  frame: player.getFrame(),
  playing: player.isPlaying,
});

export function restorePlayback(player: Vim3DPlayer, saved: Partial<Playback>) {
  if (saved.frame !== undefined && saved.frame !== player.getFrame())
    player.seek(saved.frame);
  if (saved.playing) player.play();
  else player.pause();
}
