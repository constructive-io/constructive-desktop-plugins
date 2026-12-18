import type { Constructive3DPlayer } from '@constructive-3d/threejs';

export type Playback = { frame: number; playing: boolean };
export const playbackOf = (player: Constructive3DPlayer): Playback => ({
  frame: player.getFrame(),
  playing: player.isPlaying,
});

export function restorePlayback(
  player: Constructive3DPlayer,
  saved: Partial<Playback>
) {
  if (saved.frame !== undefined && saved.frame !== player.getFrame())
    player.seek(saved.frame);
  if (saved.playing) player.play();
  else player.pause();
}
