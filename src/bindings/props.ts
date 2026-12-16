import type { Input, Player, Quality } from '../web/openlipsync.js';
export type { Actor, Frame, Input, Player, Pose, Quality, StillActor, Track } from '../web/openlipsync.js';
export interface Props {
  profile?: string | URL;
  sdkUrl?: string;
  input?: Input;
  quality?: Quality;
  onReady?: (player: Player) => void;
  onError?: (error: Error) => void;
}
